// USD -> CAD conversion for coins.
//
// Coins are quoted in USD everywhere upstream (and keep their BTC-USD symbols internally, so
// signals, news and live trades keep working). For a CAD view the app converts prices at the
// USD/CAD rate: each bar uses the rate in force AT ITS OWN TIME, so a 5-year chart isn't
// distorted by today's rate, and the day's change is measured CAD-to-CAD.
//
// Rates come from Yahoo's USD/CAD chart ("CAD=X") in three resolutions, loaded lazily:
//   fine: last 5 days at 1 min   (today's chart and its warm-up)
//   mid : last month at 5 min    (the 5-day and 1-month charts)
//   day : last 10 years at 1 day (longer charts, and anything older)
// Forex is closed at weekends while crypto trades, so the rate is held flat over a weekend.

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36';
const BASE = 'https://query2.finance.yahoo.com';

export const isCoin = (s) => /-USD$/i.test(String(s || ''));

const SERIES = {
  fine: { range: '5d', interval: '1m', ttl: 60_000 },
  mid: { range: '1mo', interval: '5m', ttl: 5 * 60_000 },
  day: { range: '10y', interval: '1d', ttl: 60 * 60_000 },
};
const store = { fine: null, mid: null, day: null }; // { times: number[], rates: number[], at }
const inflight = {};
let live = { rate: null, at: 0 };

async function fetchJson(url) {
  const r = await fetch(url, { headers: { 'User-Agent': UA, 'Cache-Control': 'no-cache' }, signal: AbortSignal.timeout(15_000) });
  if (!r.ok) throw new Error(`FX source ${r.status}`);
  return r.json();
}

async function loadSeries(name) {
  const s = SERIES[name];
  const cur = store[name];
  if (cur && Date.now() - cur.at < s.ttl) return cur;
  if (inflight[name]) return inflight[name];
  inflight[name] = (async () => {
    try {
      const j = await fetchJson(`${BASE}/v8/finance/chart/CAD=X?range=${s.range}&interval=${s.interval}&_=${Date.now()}`);
      const r = j?.chart?.result?.[0];
      const closes = r?.indicators?.quote?.[0]?.close || [];
      const times = [];
      const rates = [];
      (r?.timestamp || []).forEach((t, i) => {
        if (closes[i] > 0) {
          times.push(t);
          rates.push(closes[i]);
        }
      });
      if (!times.length) throw new Error('empty FX series');
      store[name] = { times, rates, at: Date.now() };
    } catch {
      // Keep serving the previous copy (even if stale) rather than lose the conversion.
      if (store[name]) store[name].at = Date.now() - s.ttl + 15_000; // retry in 15 s
    } finally {
      inflight[name] = null;
    }
    return store[name];
  })();
  return inflight[name];
}

async function loadLive() {
  if (live.rate && Date.now() - live.at < 10_000) return live.rate;
  try {
    const j = await fetchJson(`${BASE}/v7/finance/spark?symbols=CAD=X&range=1d&interval=1d&_=${Date.now()}`);
    const p = j?.spark?.result?.[0]?.response?.[0]?.meta?.regularMarketPrice;
    if (p > 0) live = { rate: p, at: Date.now() };
  } catch {
    /* keep the last known rate */
  }
  return live.rate;
}

/** Load / refresh every rate series. Resolves true when at least one usable rate exists. */
export async function loadFx() {
  await Promise.all([loadSeries('fine'), loadSeries('mid'), loadSeries('day'), loadLive()]);
  return currentRate() != null;
}

// Last point at or before t (binary search); beyond the end the last rate holds.
function lookup(s, t) {
  const { times, rates } = s;
  let lo = 0;
  let hi = times.length - 1;
  if (t <= times[0]) return rates[0];
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (times[mid] <= t) lo = mid;
    else hi = mid - 1;
  }
  return rates[lo];
}

/** USD->CAD rate in force at unix-seconds `t` (finest series that covers t). */
export function rateAt(t) {
  for (const k of ['fine', 'mid', 'day']) {
    const s = store[k];
    if (s && t >= s.times[0]) return lookup(s, t);
  }
  const any = store.day || store.mid || store.fine;
  return any ? any.rates[0] : null;
}

/** The latest rate we know (sync, for the live trade relay). */
export function currentRate() {
  if (live.rate && Date.now() - live.at < 10 * 60_000) return live.rate;
  const s = store.fine || store.mid || store.day;
  return s ? s.rates[s.rates.length - 1] : live.rate;
}

/** Test hook: install synthetic rate series. */
export function __setFxForTests({ fine = null, mid = null, day = null, liveRate = null } = {}) {
  const mk = (x) => (x ? { ...x, at: Date.now() + 1e12 } : null);
  store.fine = mk(fine);
  store.mid = mk(mid);
  store.day = mk(day);
  live = liveRate ? { rate: liveRate, at: Date.now() + 1e12 } : { rate: null, at: 0 };
}

const stripUsd = (name) => String(name || '').replace(/\s+USD$/i, '');

/**
 * Convert a USD chart payload ({ quote, bars }) to CAD. Pure: returns new objects and never
 * touches the (cached) input. Throws if no rate is available.
 */
export function convertChartToCad(data) {
  const rNow = currentRate();
  if (!rNow) throw new Error('CAD rate unavailable');
  const q = data.quote;
  const bars = data.bars.map((b) => {
    const r = rateAt(b.time) ?? rNow;
    // Volume is in dollars for coins, so it converts too.
    return { time: b.time, open: b.open * r, high: b.high * r, low: b.low * r, close: b.close * r, volume: b.volume * r };
  });

  // Day change is CAD-to-CAD: the previous close (00:00 UTC for coins) at the rate of that moment.
  const dayStart = q.session?.start ?? data.bars[0]?.time;
  const rStart = dayStart != null ? rateAt(dayStart) ?? rNow : rNow;
  const price = q.price != null ? q.price * rNow : null;
  const prevClose = q.prevClose != null ? q.prevClose * rStart : null;
  const change = price != null && prevClose != null ? price - prevClose : null;

  // Today's high / low from the converted bars when we have today's minute bars; otherwise scale.
  const end = q.session?.end ?? Infinity;
  const today = dayStart != null ? bars.filter((b) => b.time >= dayStart && b.time < end) : [];
  const haveToday = today.length > 10;
  const dayHigh = haveToday ? Math.max(...today.map((b) => b.high)) : q.dayHigh != null ? q.dayHigh * rNow : null;
  const dayLow = haveToday ? Math.min(...today.map((b) => b.low)) : q.dayLow != null ? q.dayLow * rNow : null;

  return {
    ...data,
    bars,
    quote: {
      ...q,
      name: stripUsd(q.name),
      currency: 'CAD',
      fxRate: rNow,
      price,
      prevClose,
      change,
      changePct: change != null && prevClose ? (change / prevClose) * 100 : null,
      dayHigh,
      dayLow,
      fiftyTwoWeekHigh: q.fiftyTwoWeekHigh != null ? q.fiftyTwoWeekHigh * rNow : null,
      fiftyTwoWeekLow: q.fiftyTwoWeekLow != null ? q.fiftyTwoWeekLow * rNow : null,
      volume: q.volume != null ? q.volume * rNow : null,
      extPrice: q.extPrice != null ? q.extPrice * rNow : null,
    },
  };
}

/** Convert a list of warm-up bars (older history for indicators). */
export function convertBarsToCad(bars) {
  const rNow = currentRate();
  if (!rNow) throw new Error('CAD rate unavailable');
  return bars.map((b) => {
    const r = rateAt(b.time) ?? rNow;
    return { time: b.time, open: b.open * r, high: b.high * r, low: b.low * r, close: b.close * r, volume: b.volume * r };
  });
}

/** Convert one live trade batch ({o,p,hi,lo,v,...}) at the current rate. */
export function convertTickToCad(tick, rate = currentRate()) {
  if (!(rate > 0)) return null;
  return { ...tick, o: tick.o * rate, p: tick.p * rate, hi: tick.hi * rate, lo: tick.lo * rate, v: (tick.v || 0) * rate };
}
