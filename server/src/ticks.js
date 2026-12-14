// Real-time trade stream.
//
// Two upstream sources feed one hub, which relays micro-batches to the browsers that are
// watching a symbol, over the app's existing WebSocket:
//   - Finnhub trades (needs FINNHUB_API_KEY): every trade, with price, size and ms time.
//     US stocks and a few major crypto pairs.
//   - Yahoo's public price stream (no key): a price update every few seconds per symbol, for
//     everything incl. non-US tickers and extended hours.
// When Finnhub is delivering for a symbol, Yahoo's slower updates for it are dropped.
//
// Browsers get at most one message per symbol every FLUSH_MS, carrying the batch's first,
// last, high and low price, so no high/low is lost when many trades arrive in a burst.

import WebSocket from 'ws';
import { convertTickToCad, currentRate } from './fx.js';

const FLUSH_MS = 100;
const LINGER_MS = 20_000; // keep an upstream subscription this long after the last viewer leaves
const FINNHUB_PREFERRED_MS = 10_000; // Finnhub counts as "active" for a symbol for this long after a trade
const MAX_FINNHUB_SYMBOLS = 40; // free plan allows 50

// ---------------------------------------------------------------------------------------
// Yahoo stream messages are base64 protobuf. We only need a few fields.
// ---------------------------------------------------------------------------------------
function readVarint(buf, pos) {
  let result = 0n;
  let shift = 0n;
  for (;;) {
    const b = buf[pos++];
    result |= BigInt(b & 0x7f) << shift;
    if (!(b & 0x80)) break;
    shift += 7n;
  }
  return [result, pos];
}
const zigzag = (n) => Number((n >> 1n) ^ -(n & 1n));

export function decodeYahoo(b64) {
  const buf = Buffer.from(b64, 'base64');
  const f = {};
  let pos = 0;
  while (pos < buf.length) {
    let tag;
    [tag, pos] = readVarint(buf, pos);
    const field = Number(tag >> 3n);
    const wire = Number(tag & 7n);
    if (wire === 0) {
      let v;
      [v, pos] = readVarint(buf, pos);
      f[field] = v;
    } else if (wire === 5) {
      f[field] = buf.readFloatLE(pos);
      pos += 4;
    } else if (wire === 2) {
      let len;
      [len, pos] = readVarint(buf, pos);
      f[field] = buf.subarray(pos, pos + Number(len)).toString('utf8');
      pos += Number(len);
    } else if (wire === 1) {
      pos += 8;
    } else {
      break;
    }
  }
  if (typeof f[1] !== 'string' || typeof f[2] !== 'number' || f[3] == null) return null;
  // Yahoo prices are 32-bit floats; trim the float noise (59453.9609375 -> 59453.96).
  // Field 9 is the running total of the day's volume (it only rises during a session).
  return { symbol: f[1], p: Number(f[2].toPrecision(7)), t: zigzag(f[3]), dayVol: f[9] != null ? zigzag(f[9]) : null };
}

// ---------------------------------------------------------------------------------------
// A reconnecting upstream socket with a heartbeat. Subclasses say how to (un)subscribe.
// ---------------------------------------------------------------------------------------
class Upstream {
  constructor(name, onTick) {
    this.name = name;
    this.onTick = onTick;
    this.symbols = new Set();
    this.ws = null;
    this.retry = 0;
    this.timer = null;
    this.beat = null;
    this.stats = { connected: false, messages: 0, lastMessageAt: 0, reconnects: 0, error: null };
    this.enabled = true;
  }
  url() {
    throw new Error('not implemented');
  }
  sendSub() {}
  sendUnsub() {}
  handle() {}

  connect() {
    if (!this.enabled || this.ws || !this.symbols.size) return;
    const ws = new WebSocket(this.url(), { handshakeTimeout: 10_000 });
    this.ws = ws;
    ws.on('open', () => {
      this.retry = 0;
      this.stats.connected = true;
      this.stats.error = null;
      ws.isAlive = true;
      for (const s of this.symbols) this.sendSub(s);
      clearInterval(this.beat);
      // Heartbeat: drop a silent connection so it reconnects instead of hanging.
      this.beat = setInterval(() => {
        if (ws.isAlive === false) return ws.terminate();
        ws.isAlive = false;
        try {
          ws.ping();
        } catch {
          /* closing */
        }
      }, 25_000);
      this.beat.unref?.();
    });
    ws.on('pong', () => (ws.isAlive = true));
    ws.on('message', (data) => {
      ws.isAlive = true;
      this.stats.messages++;
      this.stats.lastMessageAt = Date.now();
      try {
        this.handle(data.toString());
      } catch {
        /* ignore a malformed frame */
      }
    });
    ws.on('error', (e) => (this.stats.error = e.message));
    ws.on('unexpected-response', (_req, res) => {
      this.stats.error = `Unexpected server response: ${res.statusCode}`;
      // Rate-limited or refused: wait several minutes before trying again.
      this.refusedUntil = Date.now() + (res.statusCode === 429 ? 5 * 60_000 : 15 * 60_000);
    });
    ws.on('close', (code) => {
      clearInterval(this.beat);
      this.stats.connected = false;
      if (code === 4001 || code === 1008) this.stats.error = `closed by server (${code})`;
      this.ws = null;
      if (!this.enabled || !this.symbols.size) return;
      this.stats.reconnects++;
      const wait = Math.max(this.refusedUntil ? this.refusedUntil - Date.now() : 0, Math.min(30_000, 1000 * 2 ** this.retry++));
      this.timer = setTimeout(() => this.connect(), wait);
      this.timer.unref?.();
    });
  }
  add(symbol) {
    if (this.symbols.has(symbol)) return;
    this.symbols.add(symbol);
    if (this.ws?.readyState === WebSocket.OPEN) this.sendSub(symbol);
    else this.connect();
  }
  remove(symbol) {
    if (!this.symbols.delete(symbol)) return;
    if (this.ws?.readyState === WebSocket.OPEN) this.sendUnsub(symbol);
    if (!this.symbols.size && this.ws) {
      clearTimeout(this.timer);
      this.ws.close();
    }
  }
  send(obj) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(obj));
  }
}

class YahooStream extends Upstream {
  constructor(onTick) {
    super('yahoo', onTick);
    this.dayVol = new Map(); // symbol -> Yahoo's running day-volume total at the last update
  }
  url() {
    return 'wss://streamer.finance.yahoo.com/?version=2';
  }
  // A new subscription (or a reconnect) starts a fresh baseline, so the first update doesn't count
  // volume traded while nobody was listening.
  sendSub(s) {
    this.dayVol.delete(s);
    this.send({ subscribe: [s] });
  }
  sendUnsub(s) {
    this.dayVol.delete(s);
    this.send({ unsubscribe: [s] });
  }
  handle(text) {
    const m = JSON.parse(text);
    if (m.type !== 'pricing' || !m.message) return;
    const { dayVol, ...d } = decodeYahoo(m.message) ?? {};
    if (!d.symbol || !this.symbols.has(d.symbol)) return;
    // Yahoo sends no trade sizes, but its running day total rises with every trade, so the change
    // since the last update is the volume traded in between. Its per-minute sums match Yahoo's own
    // minute bars. Crypto is left out: Yahoo's crypto volume units are not confirmed here.
    const prev = this.dayVol.get(d.symbol);
    if (dayVol != null) this.dayVol.set(d.symbol, dayVol);
    const v = !CRYPTO.test(d.symbol) && prev != null && dayVol != null && dayVol >= prev ? dayVol - prev : 0;
    this.onTick({ ...d, v, src: 'yahoo' });
  }
}

// Finnhub uses its own names for crypto pairs: BTC-USD -> COINBASE:BTC-USD.
const CRYPTO = /^([A-Z0-9]{2,6})-USD$/;
export const toFinnhub = (s) => (/^[A-Z]{1,5}$/.test(s) ? s : CRYPTO.test(s) ? `COINBASE:${s}` : null);
const fromFinnhub = (s) => (s.startsWith('COINBASE:') ? s.slice(9) : s);

class FinnhubStream extends Upstream {
  constructor(onTick, key) {
    super('finnhub', onTick);
    this.key = key;
    this.enabled = Boolean(key);
    this.names = new Map(); // finnhub name -> our symbol
  }
  url() {
    return `wss://ws.finnhub.io?token=${encodeURIComponent(this.key)}`;
  }
  sendSub(s) {
    this.send({ type: 'subscribe', symbol: s });
  }
  sendUnsub(s) {
    this.send({ type: 'unsubscribe', symbol: s });
  }
  handle(text) {
    const m = JSON.parse(text);
    if (m.type !== 'trade' || !Array.isArray(m.data)) return;
    for (const x of m.data) {
      const symbol = this.names.get(x.s) || fromFinnhub(x.s);
      if (typeof x.p === 'number' && typeof x.t === 'number') {
        // Yahoo reports crypto bar volume in dollars; Finnhub reports coins. Convert so they agree.
        const v = (x.v || 0) * (CRYPTO.test(symbol) ? x.p : 1);
        this.onTick({ symbol, p: x.p, t: x.t, v, src: 'finnhub' });
      }
    }
  }
  // Finnhub symbols are mapped, so track the reverse mapping.
  addMapped(symbol) {
    const name = toFinnhub(symbol);
    if (!name || this.symbols.size >= MAX_FINNHUB_SYMBOLS) return false;
    this.names.set(name, symbol);
    this.add(name);
    return true;
  }
  removeMapped(symbol) {
    const name = toFinnhub(symbol);
    if (name) {
      this.remove(name);
      this.names.delete(name);
    }
  }
}

// ---------------------------------------------------------------------------------------
// The hub: viewers per symbol, upstream subscriptions, micro-batching.
// ---------------------------------------------------------------------------------------
export class TickHub {
  constructor({ finnhubKey = '' } = {}) {
    this.viewers = new Map(); // symbol -> Set<ws>
    this.pending = new Map(); // symbol -> batch being built
    this.last = new Map(); // symbol -> { p, t, src, at } latest accepted trade
    this.finnhubSeen = new Map(); // symbol -> ms timestamp of the last Finnhub trade
    this.lingering = new Map(); // symbol -> timeout to drop its upstream subscriptions
    this.yahoo = new YahooStream((t) => this.ingest(t));
    this.finnhub = new FinnhubStream((t) => this.ingest(t), finnhubKey);
    this.flushTimer = setInterval(() => this.flush(), FLUSH_MS);
    this.flushTimer.unref?.();
  }

  /**
   * Start sending live trades for `symbol` to this browser connection. `currency: 'CAD'`
   * converts a coin's trades to Canadian dollars at the current USD/CAD rate as they go out.
   */
  watch(ws, symbol, { currency = 'USD' } = {}) {
    this.unwatch(ws);
    ws.tickSymbol = symbol;
    ws.tickCurrency = currency === 'CAD' && /-USD$/.test(symbol) ? 'CAD' : 'USD';
    let set = this.viewers.get(symbol);
    if (!set) this.viewers.set(symbol, (set = new Set()));
    set.add(ws);
    clearTimeout(this.lingering.get(symbol));
    this.lingering.delete(symbol);
    this.yahoo.add(symbol);
    this.finnhub.addMapped(symbol);
  }

  unwatch(ws) {
    const symbol = ws.tickSymbol;
    if (!symbol) return;
    ws.tickSymbol = null;
    const set = this.viewers.get(symbol);
    set?.delete(ws);
    if (set && set.size === 0) {
      this.viewers.delete(symbol);
      const t = setTimeout(() => {
        this.lingering.delete(symbol);
        if (!this.viewers.has(symbol)) {
          this.yahoo.remove(symbol);
          this.finnhub.removeMapped(symbol);
          this.last.delete(symbol);
          this.finnhubSeen.delete(symbol);
        }
      }, LINGER_MS);
      t.unref?.();
      this.lingering.set(symbol, t);
    }
  }

  ingest({ symbol, p, t, v, src }) {
    if (!this.viewers.has(symbol) || !(p > 0) || !Number.isFinite(t)) return;
    const now = Date.now();
    if (src === 'finnhub') this.finnhubSeen.set(symbol, now);
    // While Finnhub is delivering this symbol, Yahoo's coarser updates would only add noise.
    else if (now - (this.finnhubSeen.get(symbol) || 0) < FINNHUB_PREFERRED_MS) return;
    if (t > now + 60_000) return; // clock-skewed or bogus

    const prev = this.last.get(symbol);
    // Late-reported trades (older than the latest) still count toward high/low but must not
    // pull the "last price" backwards.
    const isNewest = !prev || t >= prev.t;
    if (isNewest) this.last.set(symbol, { p, t, src, at: now });

    let b = this.pending.get(symbol);
    if (!b) this.pending.set(symbol, (b = { o: p, p, hi: p, lo: p, v: 0, n: 0, t, src }));
    b.hi = Math.max(b.hi, p);
    b.lo = Math.min(b.lo, p);
    b.v += v || 0;
    b.n++;
    if (isNewest) {
      b.p = p;
      b.t = t;
      b.src = src;
    }
  }

  flush() {
    if (!this.pending.size) return;
    for (const [symbol, b] of this.pending) {
      const msg = { type: 'px', symbol, ...b };
      let cadMsg; // converted once per batch, shared by every CAD viewer
      for (const ws of this.viewers.get(symbol) || []) {
        if (ws.tickCurrency === 'CAD') {
          cadMsg ??= convertTickToCad(msg, currentRate()) ?? null;
          // No rate yet: send nothing rather than USD prices into a CAD chart.
          if (cadMsg) this.sendTo(ws, { ...cadMsg, currency: 'CAD' });
        } else {
          this.sendTo(ws, msg);
        }
      }
    }
    this.pending.clear();
  }

  sendTo(ws, msg) {
    // Skip slow clients rather than let their buffer grow.
    if (ws.readyState === ws.OPEN && ws.bufferedAmount < 256 * 1024) ws.send(JSON.stringify(msg));
  }

  status() {
    const s = (u) => ({ connected: u.stats.connected, symbols: u.symbols.size, messages: u.stats.messages, reconnects: u.stats.reconnects, error: u.stats.error, lastMessageSecAgo: u.stats.lastMessageAt ? Math.round((Date.now() - u.stats.lastMessageAt) / 1000) : null });
    return { watching: this.viewers.size, finnhub: this.finnhub.enabled ? s(this.finnhub) : 'off (no FINNHUB_API_KEY)', yahoo: s(this.yahoo) };
  }

  close() {
    clearInterval(this.flushTimer);
    this.yahoo.enabled = this.finnhub.enabled = false;
    this.yahoo.ws?.close();
    this.finnhub.ws?.close();
  }
}
