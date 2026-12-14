// Turns a stream of trades into the forming candle, the way trading platforms do:
//   - a trade inside the current time bucket moves that candle's close and stretches its
//     high/low (the open never changes)
//   - the first trade of a new bucket starts a new candle (open = high = low = close = price)
// and merges in the periodically polled bars, which are authoritative for open and volume
// but lag the stream by a few seconds, so they must not drag the close backwards.
//
// Times here are RAW epoch seconds (the chart adds the exchange offset when drawing).

// Seconds per candle for each range button.
export const BAR_SECONDS = { '1d': 60, '5d': 300, '1mo': 1800, '6mo': 86400, '1y': 86400, '5y': 604800 };

export class LiveCandle {
  // this.bar = { time, open, high, low, close, volume }
  // this.volBase = volume of the bar as of the last poll; this.volAdd = volume from trades since
  // this.lastTradeAt = wall-clock ms of the last accepted trade

  /**
   * `interval` (seconds) snaps the bar to its bucket start: Yahoo stamps the still-forming
   * bar with the time of its last trade (e.g. 12:00:17), not the bucket (12:00:00), and the
   * chart would otherwise draw it as a separate, misplaced candle.
   */
  constructor(interval = 0) {
    this.interval = interval;
    this.bar = null;
    this.volBase = 0;
    this.volAdd = 0;
    this.lastTradeAt = 0;
  }

  snap(bar) {
    const iv = this.interval;
    return iv && iv < 86400 ? { ...bar, time: Math.floor(bar.time / iv) * iv } : { ...bar };
  }

  reset(bar) {
    this.bar = bar ? this.snap(bar) : null;
    this.volBase = bar?.volume || 0;
    this.volAdd = 0;
    this.lastTradeAt = 0;
  }

  /** Merge the newest polled bar. */
  syncPoll(p0, now = Date.now()) {
    if (!p0) return;
    const p = this.snap(p0);
    if (!this.bar || p.time > this.bar.time) return this.reset(p0);
    if (p.time < this.bar.time) return; // we are already ahead of the poll
    const b = this.bar;
    // The open is NOT taken from polls: Yahoo reports a still-forming bar with an "open" that
    // drifts toward the latest price, which would make the candle's open jump every few
    // seconds. A candle's open is fixed the moment it exists (first trade, or first sight).
    b.high = Math.max(p.high, b.high);
    b.low = Math.min(p.low, b.low);
    // Keep the streamed close while trades are flowing; otherwise trust the poll.
    if (now - this.lastTradeAt > 15_000) b.close = p.close;
    // The polled volume lags the stream, and Yahoo reports the still-forming minute as 0. Only take
    // it when it is higher than what the trades have already added, so the counter doesn't drop
    // back to 0 on every poll.
    const polled = p.volume || 0;
    if (polled > b.volume) {
      this.volBase = polled;
      this.volAdd = 0;
    }
    b.volume = this.volBase + this.volAdd;
  }

  /**
   * Apply one batch from the server: { o, p, hi, lo, v, t(ms) } = first / last / high / low
   * price, volume and time of the last trade in the batch.
   * @returns 'none' | 'update' (current candle changed) | 'new' (a new candle started)
   */
  apply(tick, { interval, session = null, anyTime = false, now = Date.now() } = {}) {
    const b = this.bar;
    if (!b || !(tick.p > 0)) return 'none';
    const ts = Math.floor(tick.t / 1000);
    // Only regular-session trades belong in daily/weekly candles and in the multi-day
    // intraday ranges; the 1D chart also shows pre-market and after hours.
    if (!anyTime && session && !(ts >= session.start && ts < session.end)) return 'none';

    if (interval < 86400) {
      const bucket = Math.floor(ts / interval) * interval;
      if (bucket < b.time) return 'none'; // late trade for an older candle: can't be redrawn
      if (bucket > b.time) {
        this.bar = { time: bucket, open: tick.o ?? tick.p, high: tick.hi ?? tick.p, low: tick.lo ?? tick.p, close: tick.p, volume: tick.v || 0 };
        this.volBase = 0;
        this.volAdd = tick.v || 0;
        this.lastTradeAt = now;
        return 'new';
      }
    } else if (ts < b.time) {
      return 'none';
    }
    b.high = Math.max(b.high, tick.hi ?? tick.p);
    b.low = Math.min(b.low, tick.lo ?? tick.p);
    b.close = tick.p;
    this.volAdd += tick.v || 0;
    b.volume = this.volBase + this.volAdd;
    this.lastTradeAt = now;
    return 'update';
  }
}

/**
 * Smooth movement for the forming candle. Each frame the DRAWN candle moves a fraction of the way
 * toward the REAL one (`b`), the way trading terminals animate the live bar. The real candle is
 * never changed; this only decides what is painted.
 *
 * Rules that keep it honest and safe:
 *   - a different bar object (new candle, new symbol, new snapshot) snaps, so a symbol switch never
 *     swoops from the old price to the new one
 *   - the drawn high/low only ever stretch toward the real ones and always contain open and close,
 *     so the candle is always a valid candle
 *   - it settles exactly on the real values (never stops 0.01 short)
 * @returns { bar, settled } where `bar` is what to paint now
 */
export function easeBar(shown, b, { k = 0.35, snap = false } = {}) {
  if (!b) return { bar: null, settled: true };
  if (snap || !shown || shown.time !== b.time || shown._src !== b) {
    return { bar: { ...b, _src: b }, settled: true };
  }
  const eps = Math.max(1e-9, Math.abs(b.close) * 1e-6);
  const close = Math.abs(b.close - shown.close) <= eps ? b.close : shown.close + (b.close - shown.close) * k;
  const open = b.open;
  const hiGoal = b.high;
  const loGoal = b.low;
  let high = Math.abs(hiGoal - shown.high) <= eps ? hiGoal : shown.high + (hiGoal - shown.high) * k;
  let low = Math.abs(loGoal - shown.low) <= eps ? loGoal : shown.low + (loGoal - shown.low) * k;
  high = Math.max(high, open, close);
  low = Math.min(low, open, close);
  const settled = close === b.close && high === b.high && low === b.low;
  return { bar: { time: b.time, open, high: settled ? b.high : high, low: settled ? b.low : low, close, volume: b.volume, _src: b }, settled };
}

// ---------------------------------------------------------------------------------------
// A tiny event bus carrying the raw trade batches from the WebSocket to whoever draws them.
// Trades never go through React state (that would re-render the whole page ~10x a second).
// ---------------------------------------------------------------------------------------
export function createTickBus() {
  const listeners = new Set();
  const bus = {
    symbol: null,
    last: null, // { p, t, src, at } latest trade seen
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    emit(msg) {
      bus.last = { p: msg.p, t: msg.t, src: msg.src, at: Date.now() };
      for (const fn of listeners) fn(msg);
    },
    /** New symbol: forget the old one's trades and tell listeners (they get null). */
    reset(symbol) {
      bus.symbol = symbol;
      bus.last = null;
      for (const fn of listeners) fn(null);
    },
  };
  return bus;
}
