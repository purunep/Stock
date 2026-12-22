// Thin wrapper around Yahoo Finance's public chart + search endpoints.
// No API key needed. Responses are normalised into a compact shape for the client.

const BASE = 'https://query1.finance.yahoo.com';
const HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36',
  Accept: 'application/json',
};

// Range presets exposed to the client -> Yahoo range/interval pairs.
export const RANGES = {
  '1d': { range: '1d', interval: '1m', prePost: true },
  '5d': { range: '5d', interval: '5m', prePost: false },
  '1mo': { range: '1mo', interval: '30m', prePost: false },
  '6mo': { range: '6mo', interval: '1d', prePost: false },
  '1y': { range: '1y', interval: '1d', prePost: false },
  '2y': { range: '2y', interval: '1d', prePost: false },
  '5y': { range: '5y', interval: '1wk', prePost: false },
};

// Longer fetch at the same interval, used only to warm up moving averages (EMA 150 needs
// 150+ earlier bars to be accurate from the first bar on screen).
const WARMUP = {
  '1d': { range: '5d', interval: '1m', prePost: true },
  '5d': { range: '1mo', interval: '5m', prePost: false },
  '1mo': { range: '3mo', interval: '30m', prePost: false },
  '6mo': { range: '2y', interval: '1d', prePost: false },
  '1y': { range: '2y', interval: '1d', prePost: false },
  '5y': { range: '10y', interval: '1wk', prePost: false },
};
// ~3x the longest EMA period so the seed has washed out. For 1-minute bars we send ~3 full
// sessions instead, because the volume-spike baseline needs earlier days at the same time of day.
const WARMUP_BARS = 450;
const WARMUP_BARS_1M = 3 * 390;

const SYMBOL_RE = /^[A-Za-z0-9.\-^=]{1,20}$/;
export const isValidSymbol = (s) => typeof s === 'string' && SYMBOL_RE.test(s);

import { isCoin, loadFx, convertChartToCad, convertBarsToCad, currentRate, rateAt } from './fx.js';
import { pickWakingUp, sessionWindow, expectedShare, RULES as WAKING_RULES, WAKING_NOTE } from './wakingUp.js';

// Tiny TTL cache so many clients / rapid range switches don't hammer Yahoo.
const cache = new Map();
async function cached(key, ttlMs, fn) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.value;
  const value = await fn();
  cache.set(key, { at: Date.now(), value });
  return value;
}

async function getJson(url) {
  const res = await fetch(url, { headers: HEADERS });
  if (!res.ok) {
    const err = new Error(res.status === 404 ? 'Symbol not found' : `Data source error (${res.status})`);
    err.status = res.status === 404 ? 404 : 502;
    throw err;
  }
  return res.json();
}

function marketState(meta, nowSec) {
  const p = meta.currentTradingPeriod;
  if (!p) return 'UNKNOWN';
  if (nowSec >= p.regular.start && nowSec < p.regular.end) return 'REGULAR';
  if (p.pre && nowSec >= p.pre.start && nowSec < p.pre.end) return 'PRE';
  if (p.post && nowSec >= p.post.start && nowSec < p.post.end) return 'POST';
  return 'CLOSED';
}

/**
 * Yahoo's intraday feed sometimes puts the running day total into a single minute bar
 * (e.g. 276M on a bar that really traded ~600k). Replace bars wildly above the median
 * of their neighbours with that median so the volume chart and RVOL stay meaningful.
 */
function sanitiseVolume(bars) {
  const W = 30;
  const vols = bars.map((b) => b.volume);
  for (let i = 0; i < bars.length; i++) {
    const v = vols[i];
    if (!v) continue;
    const win = vols.slice(Math.max(0, i - W), i + W + 1).filter((x, j) => x > 0 && j !== i - Math.max(0, i - W));
    if (win.length < 10) continue;
    win.sort((a, b) => a - b);
    const med = win[win.length >> 1];
    if (v > med * 60) bars[i].volume = med;
  }
}

const intervalSeconds = (iv) => ({ '1m': 60, '2m': 120, '5m': 300, '15m': 900, '30m': 1800, '60m': 3600, '1h': 3600, '1d': 86400, '1wk': 604800 })[iv] ?? 0;

function normalise(json, { intraday = false, interval = '' } = {}) {
  const result = json?.chart?.result?.[0];
  if (!result) {
    const err = new Error(json?.chart?.error?.description || 'Symbol not found');
    err.status = 404;
    throw err;
  }
  const { meta, timestamp = [], indicators } = result;
  const q = indicators?.quote?.[0] || {};
  const bars = [];
  for (let i = 0; i < timestamp.length; i++) {
    const o = q.open?.[i], h = q.high?.[i], l = q.low?.[i], c = q.close?.[i];
    if (o == null || h == null || l == null || c == null) continue; // Yahoo pads gaps with nulls
    // Yahoo stamps the still-forming bar with its last trade time (e.g. 12:00:17), not the
    // bucket start. Snap to the bucket so the chart never draws a second, misplaced candle.
    const iv = intervalSeconds(interval);
    const time = iv && iv < 86400 ? Math.floor(timestamp[i] / iv) * iv : timestamp[i];
    const bar = { time, open: o, high: h, low: l, close: c, volume: q.volume?.[i] ?? 0 };
    // If snapping makes two bars share a time (the forming bar plus the previous last one),
    // merge them: the chart requires strictly increasing times.
    const prev = bars[bars.length - 1];
    if (prev && prev.time === time) {
      prev.high = Math.max(prev.high, bar.high);
      prev.low = Math.min(prev.low, bar.low);
      prev.close = bar.close;
      prev.volume += bar.volume;
    } else {
      bars.push(bar);
    }
  }

  if (intraday) sanitiseVolume(bars);

  const nowSec = Math.floor(Date.now() / 1000);
  const prevClose = meta.previousClose ?? meta.chartPreviousClose ?? null;
  const price = meta.regularMarketPrice ?? bars.at(-1)?.close ?? null;
  const state = marketState(meta, nowSec);
  const lastBar = bars.at(-1);
  // Outside regular hours the latest 1m bar carries the extended-hours price.
  const extPrice =
    (state === 'PRE' || state === 'POST') && lastBar && lastBar.time > (meta.regularMarketTime ?? 0)
      ? lastBar.close
      : null;
  // Change of the extended-hours price vs. the reference it trades against:
  // after hours vs today's close; pre-market vs the previous close.
  const extRef = state === 'POST' ? price : state === 'PRE' ? prevClose : null;
  const extChangePct = extPrice != null && extRef ? ((extPrice - extRef) / extRef) * 100 : null;
  const tp = meta.currentTradingPeriod;

  return {
    quote: {
      symbol: meta.symbol,
      name: meta.longName || meta.shortName || meta.symbol,
      exchange: meta.fullExchangeName || meta.exchangeName,
      currency: meta.currency,
      instrumentType: meta.instrumentType,
      timezone: meta.exchangeTimezoneName,
      gmtOffset: meta.gmtoffset ?? 0,
      price,
      prevClose,
      change: price != null && prevClose != null ? price - prevClose : null,
      changePct: price != null && prevClose ? ((price - prevClose) / prevClose) * 100 : null,
      dayHigh: meta.regularMarketDayHigh ?? null,
      dayLow: meta.regularMarketDayLow ?? null,
      volume: meta.regularMarketVolume ?? null,
      fiftyTwoWeekHigh: meta.fiftyTwoWeekHigh ?? null,
      fiftyTwoWeekLow: meta.fiftyTwoWeekLow ?? null,
      extPrice,
      extChangePct,
      marketState: state,
      // Pre-market (4:00-9:30 ET) and after-hours (16:00-20:00 ET) windows, unix sec.
      pre: tp?.pre ? { start: tp.pre.start, end: tp.pre.end } : null,
      post: tp?.post ? { start: tp.post.start, end: tp.post.end } : null,
      // Regular-session window (unix sec) for the current/most recent trading day.
      session: meta.currentTradingPeriod?.regular
        ? { start: meta.currentTradingPeriod.regular.start, end: meta.currentTradingPeriod.regular.end }
        : null,
      marketTime: meta.regularMarketTime ?? null,
      updatedAt: Date.now(),
    },
    bars,
  };
}

const chartUrl = (symbol, p) =>
  `${BASE}/v8/finance/chart/${encodeURIComponent(symbol)}` +
  `?range=${p.range}&interval=${p.interval}&includePrePost=${p.prePost}`;

/**
 * Bars immediately before `firstTime` at the same interval as `rangeKey`, for warming up
 * indicators. Cached for 10 minutes (the history doesn't change). Never throws.
 */
export async function getWarmup(symbol, rangeKey, firstTime, { currency = 'USD' } = {}) {
  const p = WARMUP[rangeKey];
  if (!p || firstTime == null) return [];
  if (currency === 'CAD' && isCoin(symbol)) {
    const usd = await getWarmup(symbol, rangeKey, firstTime);
    try {
      await loadFx();
      return convertBarsToCad(usd);
    } catch {
      return []; // never mix USD history into a CAD chart
    }
  }
  try {
    const data = await cached(`warmup:${symbol}:${rangeKey}`, 10 * 60_000, async () =>
      normalise(await getJson(chartUrl(symbol, p)), { intraday: /m$/.test(p.interval), interval: p.interval }),
    );
    const keep = p.interval === '1m' ? WARMUP_BARS_1M : WARMUP_BARS;
    // 1m: regular-session bars only (pre/post volume would distort the time-of-day baseline).
    const rows = data.bars.filter((b) => b.time < firstTime);
    const regular = p.interval === '1m' ? rows.filter((b) => b.volume > 0) : rows;
    return regular.slice(-keep);
  } catch {
    return [];
  }
}

/**
 * Up to 10 years of daily bars, for the historical hit-rate. Always USD: the score is built from
 * percentages, so it doesn't depend on the currency. History barely changes, so cache for hours.
 */
export async function getHistory(symbol) {
  return cached(`history:${symbol}`, 6 * 3600_000, async () =>
    normalise(await getJson(chartUrl(symbol, { range: '10y', interval: '1d', prePost: false })), { intraday: false, interval: '1d' }),
  );
}

/**
 * Chart + quote for a symbol. `currency: 'CAD'` converts a coin's USD data to Canadian dollars
 * (see fx.js): the USD copy stays cached once and is converted on the way out.
 */
export async function getChart(symbol, rangeKey = '1d', { ttlMs = 4000, currency = 'USD' } = {}) {
  if (currency === 'CAD' && isCoin(symbol)) {
    const usd = await getChart(symbol, rangeKey, { ttlMs });
    await loadFx();
    return convertChartToCad(usd);
  }
  const preset = RANGES[rangeKey] || RANGES['1d'];
  const url = chartUrl(symbol, preset);
  return cached(`chart:${symbol}:${rangeKey}`, ttlMs, async () => {
    const data = normalise(await getJson(url), { intraday: /m$/.test(preset.interval), interval: preset.interval });
    // For multi-day ranges Yahoo's "previous close" is the close before the range starts,
    // so the quote header (price, day change, day range) always comes from the 1d feed.
    if (rangeKey !== '1d') {
      try {
        data.quote = (await getChart(symbol, '1d', { ttlMs })).quote;
      } catch {
        /* keep range-derived quote */
      }
    }
    return data;
  });
}

// ---------------------------------------------------------------------------
// Analyst data (quoteSummary) needs a session cookie + "crumb" token.
// ---------------------------------------------------------------------------
let session = null; // { cookie, crumb, at }
let sessionFailedAt = 0; // back off after a failure so every request doesn't retry the handshake
export const sessionStatus = { ok: null, error: null, at: null };

const cookiesFrom = (res) => (res.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]);

/**
 * Yahoo hands out a cookie + "crumb" token for its authenticated endpoints. Some hosting
 * IPs (e.g. cloud providers) get no cookie from fc.yahoo.com, so try a couple of sources
 * and both query hosts before giving up. Callers must treat failure as "feature unavailable".
 */
async function getSession(force = false) {
  if (!force && session && Date.now() - session.at < 30 * 60_000) return session;
  if (!force && Date.now() - sessionFailedAt < 5 * 60_000) throw new Error(sessionStatus.error || 'Yahoo session unavailable');

  const ua = { 'User-Agent': HEADERS['User-Agent'] };
  const attempts = [];
  const cookieSources = [
    () => fetch('https://fc.yahoo.com', { headers: ua, redirect: 'manual' }),
    () => fetch('https://login.yahoo.com/', { headers: { ...ua, Accept: 'text/html' }, redirect: 'manual' }),
  ];
  for (const src of cookieSources) {
    let cookie = '';
    try {
      cookie = cookiesFrom(await src()).join('; ');
    } catch (e) {
      attempts.push(`cookie: ${e.message}`);
      continue;
    }
    if (!cookie) {
      attempts.push('no cookie');
      continue;
    }
    for (const host of ['https://query1.finance.yahoo.com', 'https://query2.finance.yahoo.com']) {
      try {
        // getcrumb returns text/plain and rejects `Accept: application/json` with 406.
        const r = await fetch(`${host}/v1/test/getcrumb`, { headers: { ...ua, Accept: '*/*', Cookie: cookie } });
        const crumb = (await r.text()).trim();
        if (r.ok && crumb && !crumb.includes('<') && !crumb.includes('{')) {
          session = { cookie, crumb, at: Date.now() };
          Object.assign(sessionStatus, { ok: true, error: null, at: Date.now() });
          return session;
        }
        attempts.push(`crumb ${r.status}`);
      } catch (e) {
        attempts.push(`crumb: ${e.message}`);
      }
    }
  }
  sessionFailedAt = Date.now();
  const error = `Could not obtain Yahoo session (${attempts.join(', ')})`;
  Object.assign(sessionStatus, { ok: false, error, at: Date.now() });
  throw new Error(error);
}

const raw = (v) => (v && typeof v === 'object' ? v.raw ?? null : v ?? null);

/** Analyst consensus + price targets. Resolves to null when unavailable (ETFs, crypto, …). */
export async function getAnalyst(symbol) {
  try {
    return await fetchAnalyst(symbol);
  } catch {
    return null; // transient failure: not cached, retried on the next request
  }
}

function fetchAnalyst(symbol) {
  return cached(`analyst:${symbol}`, 30 * 60_000, async () => {
    const fetchOnce = async (force) => {
      const s = await getSession(force);
      const url =
        `${BASE}/v10/finance/quoteSummary/${encodeURIComponent(symbol)}` +
        `?modules=financialData,recommendationTrend,calendarEvents&crumb=${encodeURIComponent(s.crumb)}`;
      return fetch(url, { headers: { ...HEADERS, Cookie: s.cookie } });
    };
    {
      let res = await fetchOnce(false);
      if (res.status === 401 || res.status === 403) res = await fetchOnce(true);
      if (res.status === 404) return null; // genuinely no coverage — cache that
      if (!res.ok) throw new Error(`quoteSummary ${res.status}`);
      const r = (await res.json())?.quoteSummary?.result?.[0];
      if (!r) return null;
      const fd = r.financialData || {};
      const trend = r.recommendationTrend?.trend?.find((t) => t.period === '0m') || null;
      const earnings = r.calendarEvents?.earnings?.earningsDate?.map(raw).filter(Boolean) || [];
      const out = {
        nextEarnings: earnings.find((t) => t * 1000 > Date.now() - 86400_000) ?? null,
        recommendationMean: raw(fd.recommendationMean), // 1 = strong buy … 5 = strong sell
        recommendationKey: fd.recommendationKey || null,
        analystCount: raw(fd.numberOfAnalystOpinions),
        targetMean: raw(fd.targetMeanPrice),
        targetHigh: raw(fd.targetHighPrice),
        targetLow: raw(fd.targetLowPrice),
        trend: trend && {
          strongBuy: trend.strongBuy,
          buy: trend.buy,
          hold: trend.hold,
          sell: trend.sell,
          strongSell: trend.strongSell,
        },
      };
      return out.recommendationMean == null && !out.trend && !out.nextEarnings ? null : out;
    }
  });
}

/** The company's sector as Yahoo names it ("Technology", "Energy", ...), or null (ETFs, coins, no data). */
export function getSector(symbol) {
  return cached(`sector:${symbol}`, 24 * 3600_000, async () => {
    try {
      const fetchOnce = async (force) => {
        const s = await getSession(force);
        return fetch(`${BASE}/v10/finance/quoteSummary/${encodeURIComponent(symbol)}?modules=assetProfile&crumb=${encodeURIComponent(s.crumb)}`, { headers: { ...HEADERS, Cookie: s.cookie } });
      };
      let res = await fetchOnce(false);
      if (res.status === 401 || res.status === 403) res = await fetchOnce(true);
      if (!res.ok) return null;
      return (await res.json())?.quoteSummary?.result?.[0]?.assetProfile?.sector || null;
    } catch {
      return null;
    }
  });
}

// ---------------------------------------------------------------------------
// Top movers: today's biggest gainers that are trading on unusually high volume.
// ---------------------------------------------------------------------------
// Main US listing venues (Yahoo codes): Nasdaq GS/GM/CM, NYSE, NYSE American, Cboe BZX, NYSE Arca.
// Excludes OTC / pink sheets, where sub-penny "gainers" of +1000% are noise.
const US_EXCHANGES = ['NMS', 'NGM', 'NCM', 'NYQ', 'ASE', 'BTS', 'PCX'];

const MOVER_RULES = {
  minPrice: 1, // no sub-$1 stocks
  minVolume: 500_000, // shares traded today
  minMarketCap: 50e6, // drops shells / near-delisted names
  minRvol: 1.5, // today's volume vs 3-month average
  smallCap: 300e6, // flagged as higher-risk in the UI
};

/**
 * Yahoo's full equity screener (the one behind finance.yahoo.com's Gainers page), sorted by
 * % change. The predefined "day_gainers" list only covers ~$2B+ companies, so it misses
 * small caps that lead the real gainers board.
 */
async function gainersScreener(size = 100) {
  const body = {
    size,
    offset: 0,
    sortField: 'percentchange',
    sortType: 'DESC',
    quoteType: 'EQUITY',
    query: {
      operator: 'AND',
      operands: [
        { operator: 'eq', operands: ['region', 'us'] },
        { operator: 'or', operands: US_EXCHANGES.map((e) => ({ operator: 'eq', operands: ['exchange', e] })) },
        { operator: 'gt', operands: ['percentchange', 0] },
        { operator: 'gte', operands: ['intradayprice', MOVER_RULES.minPrice] },
        { operator: 'gt', operands: ['dayvolume', MOVER_RULES.minVolume] },
      ],
    },
    userId: '',
    userIdType: 'guid',
  };
  const fetchOnce = async (force) => {
    const s = await getSession(force);
    return fetch(`${BASE}/v1/finance/screener?crumb=${encodeURIComponent(s.crumb)}`, {
      method: 'POST',
      headers: { ...HEADERS, Cookie: s.cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  };
  let res = await fetchOnce(false);
  if (res.status === 401 || res.status === 403) res = await fetchOnce(true);
  if (!res.ok) throw Object.assign(new Error(`Screener error (${res.status})`), { status: 502 });
  return (await res.json())?.finance?.result?.[0]?.quotes || [];
}

/** Yahoo's predefined screeners. These work without a session (unlike the full screener). */
async function predefinedScreener(scrId, count = 100) {
  for (const host of ['https://query2.finance.yahoo.com', 'https://query1.finance.yahoo.com']) {
    try {
      const r = await fetch(`${host}/v1/finance/screener/predefined/saved?scrIds=${scrId}&count=${count}`, { headers: HEADERS });
      if (r.ok) return (await r.json())?.finance?.result?.[0]?.quotes || [];
    } catch {
      /* try next host */
    }
  }
  return [];
}

const NASDAQ_HEADERS = {
  'User-Agent': HEADERS['User-Agent'],
  Accept: 'application/json',
  Origin: 'https://www.nasdaq.com',
  Referer: 'https://www.nasdaq.com/',
};

/** Nasdaq.com's public "most advanced" list (all US exchanges, includes small caps). */
async function nasdaqAdvancers() {
  const r = await fetch('https://api.nasdaq.com/api/marketmovers?assetclass=stocks&limit=50', { headers: NASDAQ_HEADERS });
  if (!r.ok) throw new Error(`Nasdaq movers ${r.status}`);
  const rows = (await r.json())?.data?.STOCKS?.MostAdvanced?.table?.rows || [];
  const num = (s) => Number(String(s ?? '').replace(/[$,%+]/g, ''));
  return rows
    .map((x) => ({ symbol: x.symbol, name: x.name, price: num(x.lastSalePrice), changePct: num(x.change) }))
    .filter((x) => /^[A-Z.]{1,6}$/.test(x.symbol) && x.price >= MOVER_RULES.minPrice && x.changePct > 0);
}

/**
 * Pre-market / after-hours session totals from Nasdaq.com. Yahoo's free feed carries
 * extended-hours *prices* but reports their volume as 0, so this is the volume source for
 * those sessions. US-listed stocks and ETFs only; resolves to null otherwise. Never throws.
 */
export async function getExtendedSession(symbol, session /* 'pre' | 'post' */) {
  if (!/^[A-Z.]{1,6}$/.test(symbol) || (session !== 'pre' && session !== 'post')) return null;
  return cached(`ext:${symbol}:${session}`, 30_000, async () => {
    const num = (s) => {
      const v = Number(String(s ?? '').replace(/[^0-9.\-]/g, ''));
      return Number.isFinite(v) ? v : null;
    };
    for (const assetclass of ['stocks', 'etf']) {
      try {
        const r = await fetch(
          `https://api.nasdaq.com/api/quote/${encodeURIComponent(symbol)}/extended-trading?markettype=${session}&assetclass=${assetclass}&time=0`,
          { headers: NASDAQ_HEADERS, signal: AbortSignal.timeout(4000) },
        );
        if (!r.ok) continue;
        const row = (await r.json())?.data?.infoTable?.rows?.[0];
        if (!row?.volume) continue;
        // "consolidated" looks like "$344.98 +2.61 (+0.76%)"; high/low like "$350.7 (04:00:42 PM)".
        const last = num(String(row.consolidated).split(' ')[0]);
        return {
          session,
          volume: num(row.volume),
          last,
          high: num(String(row.highPrice).split(' ')[0]),
          low: num(String(row.lowPrice).split(' ')[0]),
          source: 'nasdaq',
        };
      } catch {
        /* try the next asset class */
      }
    }
    return null;
  }).catch(() => null);
}

/** Market cap from Nasdaq's quote summary (used when Yahoo's screener data is unavailable). */
async function nasdaqMarketCap(symbol) {
  return cached(`nasdaqcap:${symbol}`, 30 * 60_000, async () => {
    const r = await fetch(`https://api.nasdaq.com/api/quote/${encodeURIComponent(symbol)}/summary?assetclass=stocks`, {
      headers: NASDAQ_HEADERS,
    });
    if (!r.ok) return null;
    const v = Number(String((await r.json())?.data?.summaryData?.MarketCap?.value ?? '').replace(/[^0-9.]/g, ''));
    return v > 0 ? v : null;
  });
}

/**
 * Volume/market data for one symbol from the chart endpoint (no session needed):
 * today's volume, 3-month average daily volume, exchange, and an approximate market cap.
 */
async function moverDetails(symbol) {
  return cached(`moverdetail:${symbol}`, 60_000, async () => {
    const j = await getJson(chartUrl(symbol, { range: '3mo', interval: '1d', prePost: false }));
    const res = j?.chart?.result?.[0];
    const m = res?.meta;
    const vols = (res?.indicators?.quote?.[0]?.volume || []).filter((v) => v > 0);
    if (!m || vols.length < 10) return null;
    const prior = vols.slice(0, -1);
    return {
      symbol: m.symbol,
      name: m.longName || m.shortName || m.symbol,
      exchangeCode: m.exchangeName,
      exchange: m.fullExchangeName || m.exchangeName,
      type: m.instrumentType,
      price: m.regularMarketPrice,
      prevClose: m.chartPreviousClose ?? m.previousClose,
      volume: m.regularMarketVolume ?? vols.at(-1),
      avgVolume: prior.reduce((a, b) => a + b, 0) / prior.length,
    };
  });
}

// Yahoo exchange codes as reported by the chart endpoint for the same venues as US_EXCHANGES.
const CHART_EXCHANGES = new Set([...US_EXCHANGES, 'NYS', 'NAS', 'NGS', 'NIM', 'NSQ', 'AMEX', 'NYSEArca']);

function toMover(q) {
  const rvol = q.volume / q.avgVolume;
  return {
    symbol: q.symbol,
    name: q.name,
    exchange: q.exchange,
    price: q.price,
    change: q.change,
    changePct: q.changePct,
    volume: q.volume,
    avgVolume: q.avgVolume,
    rvol,
    marketCap: q.marketCap ?? null,
    smallCap: q.marketCap != null ? q.marketCap < MOVER_RULES.smallCap : null,
  };
}

const passesRules = (q) =>
  q.symbol &&
  q.changePct > 0 &&
  q.price >= MOVER_RULES.minPrice &&
  q.volume >= MOVER_RULES.minVolume &&
  q.avgVolume > 0 &&
  q.volume / q.avgVolume >= MOVER_RULES.minRvol &&
  (q.marketCap == null || q.marketCap >= MOVER_RULES.minMarketCap);

/** Source 1: Yahoo full screener (needs a session). Same data as finance.yahoo.com Gainers. */
async function moversFromYahooScreener() {
  const quotes = await gainersScreener(100);
  return quotes
    .map((q) => ({
      symbol: q.symbol,
      name: q.shortName || q.longName || q.symbol,
      exchange: q.fullExchangeName || q.exchange,
      price: q.regularMarketPrice,
      change: q.regularMarketChange,
      changePct: q.regularMarketChangePercent,
      volume: q.regularMarketVolume,
      // 3-month average is the "normal" baseline; the 10-day one is inflated by recent spikes.
      avgVolume: q.averageDailyVolume3Month || q.averageDailyVolume10Day,
      marketCap: q.marketCap ?? 0,
    }))
    .filter(passesRules);
}

/**
 * Source 2 (no session needed): candidates from Nasdaq's advancers plus Yahoo's predefined
 * gainer lists, each verified via the chart endpoint for exchange, volume and average volume.
 */
async function moversWithoutSession() {
  const [nasdaq, dayGainers, smallGainers] = await Promise.all([
    nasdaqAdvancers().catch(() => []),
    predefinedScreener('day_gainers'),
    predefinedScreener('small_cap_gainers'),
  ]);
  const caps = new Map(); // market cap is known for Yahoo-listed candidates
  const candidates = new Map();
  for (const q of [...dayGainers, ...smallGainers]) {
    if (!q.symbol || !(q.regularMarketChangePercent > 0)) continue;
    caps.set(q.symbol, q.marketCap ?? null);
    candidates.set(q.symbol, q.regularMarketChangePercent);
  }
  for (const n of nasdaq) if (!candidates.has(n.symbol)) candidates.set(n.symbol, n.changePct);
  if (!candidates.size) throw new Error('No mover sources reachable');

  // Verify the biggest gainers first; 40 parallel chart calls is quick and cached for 60 s.
  const top = [...candidates.entries()].sort((a, b) => b[1] - a[1]).slice(0, 40);
  const details = await Promise.all(top.map(([s]) => moverDetails(s).catch(() => null)));
  const prelim = details
    .filter((d) => d && d.type === 'EQUITY' && CHART_EXCHANGES.has(d.exchangeCode) && d.prevClose)
    .map((d) => ({
      ...d,
      change: d.price - d.prevClose,
      changePct: ((d.price - d.prevClose) / d.prevClose) * 100,
      marketCap: caps.get(d.symbol) ?? null,
    }))
    .filter(passesRules);

  // Fill in any missing market caps (only for the few that already pass), then re-apply the rules.
  await Promise.all(
    prelim
      .filter((q) => q.marketCap == null)
      .slice(0, 8)
      .map(async (q) => {
        q.marketCap = await nasdaqMarketCap(q.symbol).catch(() => null);
      }),
  );
  return prelim.filter(passesRules);
}

// ---------------------------------------------------------------------------
// Extended-hours movers (pre-market 4:00-9:30 / after hours 16:00-20:00 ET).
// Neither Yahoo nor Nasdaq offers a free "after-hours gainers" list, so we build one:
//   1. universe: every plain US-listed stock symbol (Nasdaq's directory, cached 15 min)
//   2. latest price for all of them via Yahoo's batch spark endpoint (20 symbols per call,
//      no session needed): today's close, today's volume and the extended-hours last trade
//   3. the biggest gainers are checked for real extended-hours volume via Nasdaq
// The directory's own price / market cap / volume are the *previous* session's, so they're
// only used as a sanity floor; every filter that matters runs on today's live numbers.
// (A stock that ran from $1.76 to $13 today, e.g. SMX, would otherwise be screened out.)
// ---------------------------------------------------------------------------
// Liquidity is judged on *this session's* trading, because news-driven movers often traded
// little during the day and all the action is after the bell (e.g. TANH: 183k shares in the
// regular session, then 250k shares / $5M+ in the first 45 minutes after hours).
const EXT_RULES = {
  minPrice: 1, // extended-hours price
  minExtVolume: 50_000, // shares traded in this pre-market / after-hours session
  minExtDollarVolume: 1_000_000, // $ traded in this session (shares x price)
  minPrevActivity: 10_000, // directory: last session's volume, only to drop dead listings
  smallCap: 300e6,
};

async function nasdaqUniverse() {
  return cached('nasdaq:universe', 15 * 60_000, async () => {
    const r = await fetch('https://api.nasdaq.com/api/screener/stocks?tableonly=true&limit=10000&offset=0&download=true', {
      headers: NASDAQ_HEADERS,
      signal: AbortSignal.timeout(20_000),
    });
    if (!r.ok) throw new Error(`Nasdaq list ${r.status}`);
    const num = (s) => Number(String(s ?? '').replace(/[^0-9.\-]/g, '')) || 0;
    return ((await r.json())?.data?.rows || [])
      .map((x) => {
        const lastSale = num(x.lastsale);
        const marketCap = num(x.marketCap);
        return {
          symbol: x.symbol,
          name: String(x.name || x.symbol).replace(/ (Common Stock|Common Shares|Ordinary Shares|Class [A-Z] .*Stock).*$/i, ''),
          // Shares outstanding barely changes day to day, so cap / price gives a live cap later.
          shares: lastSale > 0 && marketCap > 0 ? marketCap / lastSale : null,
          prevVolume: num(x.volume),
        };
      })
      // Plain common-stock symbols only (no warrants / units / preferreds like ABCDW, ABC.U).
      // Very loose activity floor on the *previous* session: just drops dead listings.
      .filter((x) => /^[A-Z]{1,5}$/.test(x.symbol) && x.prevVolume >= EXT_RULES.minPrevActivity);
  });
}

/** Latest price per symbol incl. extended hours, via Yahoo spark (batches of 20). */
async function extendedLastPrices(symbols) {
  const batches = [];
  for (let i = 0; i < symbols.length; i += 20) batches.push(symbols.slice(i, i + 20));
  const out = new Map();
  let next = 0, failures = 0;
  const worker = async () => {
    while (next < batches.length) {
      const b = batches[next++];
      try {
        // Spark responses are CDN-cacheable ("public, max-age=300"), so add a cache-buster:
        // otherwise a repeated batch URL can return a price several minutes old.
        const r = await fetch(
          `https://query2.finance.yahoo.com/v7/finance/spark?symbols=${b.join(',')}&range=1d&interval=1m&includePrePost=true&_=${Date.now()}`,
          { headers: { ...HEADERS, 'Cache-Control': 'no-cache' }, signal: AbortSignal.timeout(10_000) },
        );
        if (!r.ok) {
          failures++;
          continue;
        }
        for (const res of (await r.json())?.spark?.result || []) {
          const resp = res.response?.[0];
          const m = resp?.meta;
          const closes = resp?.indicators?.quote?.[0]?.close || [];
          const ts = resp?.timestamp || [];
          let i = closes.length - 1;
          while (i >= 0 && closes[i] == null) i--;
          if (!m || i < 0 || !m.regularMarketPrice) continue;
          out.set(res.symbol, {
            ref: m.regularMarketPrice, // last regular-session price (today's or yesterday's close)
            refTime: m.regularMarketTime,
            prevClose: m.chartPreviousClose ?? m.previousClose ?? null,
            todayVolume: m.regularMarketVolume ?? 0,
            last: closes[i],
            lastTime: ts[i],
            exchange: m.fullExchangeName || m.exchangeName,
            exchangeCode: m.exchangeName,
            type: m.instrumentType,
            name: m.shortName || m.longName || null,
          });
        }
      } catch {
        failures++;
      }
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
  if (!out.size) throw new Error(`Extended-hours prices unavailable (${failures} failed batches)`);
  return out;
}

/** Map a quote marketState onto which extended session's movers to show. */
async function moversSession() {
  const q = (await getChart('SPY', '1d')).quote;
  if (q.marketState === 'PRE') return { mode: 'pre', live: true };
  if (q.marketState === 'POST') return { mode: 'post', live: true };
  if (q.marketState === 'REGULAR') return { mode: 'regular', live: true };
  // Overnight / weekend: the most recent extended session is the last after-hours one.
  return { mode: 'post', live: false };
}

/**
 * Rank extended-hours gainers from a price map (symbol -> spark row).
 * Pure apart from the Nasdaq volume lookups (each cached for 30 s).
 */
async function rankExtended(mode, prices, info, win) {
  const inWindow = (t) => (win ? t >= win.start && t < win.end : true);
  // % change of the latest trade vs the reference close (after hours: today's 4:00 PM close;
  // pre-market: the previous close). The last trade must be inside *this* session's window.
  const ranked = [];
  for (const [symbol, p] of prices) {
    if (!(p.lastTime > (p.refTime ?? 0) + 60) || !inWindow(p.lastTime) || p.last < EXT_RULES.minPrice) continue;
    if (p.type && p.type !== 'EQUITY') continue; // skip ETFs/funds that slipped into the directory
    if (p.exchangeCode && !CHART_EXCHANGES.has(p.exchangeCode)) continue; // main US exchanges only
    if (!p.ref) continue;
    const changePct = ((p.last - p.ref) / p.ref) * 100;
    if (changePct > 0) ranked.push({ symbol, ...p, changePct });
  }
  ranked.sort((a, b) => b.changePct - a.changePct);

  // Check this session's real volume for the top gainers (Nasdaq; Yahoo reports 0).
  const rows = [];
  const pool = ranked.slice(0, 40);
  let next = 0;
  const worker = async () => {
    while (next < pool.length) {
      const c = pool[next++];
      const ext = await getExtendedSession(c.symbol, mode);
      const u = info.get(c.symbol);
      if (!ext?.volume || !u) continue;
      const dollars = ext.volume * c.last;
      if (ext.volume < EXT_RULES.minExtVolume || dollars < EXT_RULES.minExtDollarVolume) continue;
      // Price: Yahoo's latest 1-minute close (Nasdaq's extended "last trade" lags), so the
      // % change matches TradingView's post-/pre-market change.
      const dayVolume = mode === 'post' ? c.todayVolume : u.prevVolume;
      const marketCap = u.shares ? u.shares * c.last : null;
      rows.push({
        symbol: c.symbol,
        name: c.name || u.name,
        exchange: c.exchange,
        price: c.last,
        refPrice: c.ref,
        change: c.last - c.ref,
        changePct: c.changePct,
        volume: ext.volume,
        dollarVolume: dollars,
        dayVolume,
        volPctOfDay: dayVolume ? (ext.volume / dayVolume) * 100 : null,
        rvol: null,
        marketCap,
        smallCap: marketCap != null && marketCap < EXT_RULES.smallCap,
        lastTradeTime: c.lastTime,
      });
    }
  };
  await Promise.all(Array.from({ length: 8 }, worker));
  rows.sort((a, b) => b.changePct - a.changePct);
  return { rows, movedUp: ranked.length, pool: pool.map((c) => c.symbol) };
}

// ---------------------------------------------------------------------------
// Live extended-hours scanner. Runs in the background while someone is looking:
//   - full scan of every stock every FULL_MS (finds new movers anywhere in the market)
//   - fast refresh of the current top-40 candidates every FAST_MS (keeps prices live)
// Requests just read the latest snapshot, so they return instantly.
// It stops itself when nobody has asked for movers for IDLE_MS.
// ---------------------------------------------------------------------------
const SCAN = { FULL_MS: 20_000, FAST_MS: 2_000, IDLE_MS: 60_000 };
const scanner = { mode: null, snapshot: null, pool: [], prices: new Map(), info: null, win: null, lastAsked: 0, timers: [], busyFull: false, busyFast: false, lastFull: 0 };

async function scannerContext(mode) {
  const universe = await nasdaqUniverse();
  const spy = (await getChart('SPY', '1d').catch(() => null))?.quote;
  return { info: new Map(universe.map((u) => [u.symbol, u])), symbols: universe.map((u) => u.symbol), win: mode === 'pre' ? spy?.pre : spy?.post };
}

function publish(mode, live, result, scanned) {
  scanner.snapshot = {
    mode,
    live,
    movers: result.rows.slice(0, 3),
    candidates: result.rows.length,
    scanned,
    movedUp: result.movedUp,
    source: 'yahoo-spark+nasdaq',
    rules: EXT_RULES,
    fullScanAt: scanner.lastFull,
    updatedAt: Date.now(),
  };
  scanner.pool = result.pool;
}

async function fullScan(mode, live) {
  if (scanner.busyFull) return;
  scanner.busyFull = true;
  try {
    const ctx = await scannerContext(mode);
    scanner.info = ctx.info;
    scanner.win = ctx.win;
    // Merge rather than replace, so a few failed batches don't drop stocks from the list.
    const fresh = await extendedLastPrices(ctx.symbols);
    for (const [s, p] of fresh) scanner.prices.set(s, p);
    scanner.lastFull = Date.now();
    publish(mode, live, await rankExtended(mode, scanner.prices, scanner.info, scanner.win), scanner.prices.size);
  } finally {
    scanner.busyFull = false;
  }
}

async function fastRefresh(mode, live) {
  if (scanner.busyFast || scanner.busyFull || !scanner.pool.length || !scanner.info) return;
  scanner.busyFast = true;
  try {
    // Re-price only the candidates (2 spark calls) and merge into the last full scan.
    const fresh = await extendedLastPrices(scanner.pool);
    for (const [s, p] of fresh) scanner.prices.set(s, p);
    publish(mode, live, await rankExtended(mode, scanner.prices, scanner.info, scanner.win), scanner.prices.size);
  } catch {
    /* keep the previous snapshot */
  } finally {
    scanner.busyFast = false;
  }
}

function stopScanner() {
  scanner.timers.forEach(clearInterval);
  scanner.timers = [];
  scanner.mode = null;
}

/** Latest extended-hours movers; starts/keeps the background scanner running. */
async function getExtendedSnapshot(mode, live) {
  scanner.lastAsked = Date.now();
  if (scanner.mode !== mode) {
    stopScanner();
    scanner.mode = mode;
    scanner.snapshot = null;
    scanner.pool = [];
    scanner.prices = new Map();
    const tickFull = () => fullScan(mode, live).catch(() => {});
    const tickFast = () => fastRefresh(mode, live);
    const idle = () => Date.now() - scanner.lastAsked > SCAN.IDLE_MS && stopScanner();
    scanner.timers = [setInterval(tickFull, SCAN.FULL_MS), setInterval(tickFast, SCAN.FAST_MS), setInterval(idle, 10_000)];
    scanner.timers.forEach((t) => t.unref?.());
  }
  if (!scanner.snapshot) await fullScan(mode, live); // first request waits for one scan
  if (!scanner.snapshot) throw new Error('Extended-hours scan failed');
  return scanner.snapshot;
}

/**
 * Top gainers on high volume for whichever US session is on now:
 *   regular hours -> today's gainers vs their 3-month average volume
 *   pre-market / after hours -> gainers in that extended session, on real session volume
 * `forceMode` ('pre' | 'post' | 'regular') overrides the clock, for testing.
 */
/**
 * "Volume waking up": stocks with volume well ahead of their normal pace for this time of day while
 * the price is up more than 10%. Regular session only, 15 minutes after the open to 3:30 PM ET.
 * Pool: the full screener filtered to more than +10% on real volume (needs a session); if Yahoo will not
 * give one, the most-active list is used instead (big names only). Cached for 30 s.
 */
export async function getWakingUp(limit = 3) {
  return cached('wakingup', 30_000, async () => {
    const chart = await getChart('SPY', '1d');
    const win = sessionWindow(chart.quote.session, Math.floor(Date.now() / 1000));
    if (!win.ok) return { available: false, reason: win.reason, rules: WAKING_RULES, updatedAt: Date.now() };

    let quotes, source;
    try {
      quotes = await wakingScreener(150);
      source = 'yahoo-screener';
    } catch {
      quotes = await predefinedScreener('most_actives', 100);
      source = 'most-actives';
    }
    const rows = quotes.map((q) => ({
      symbol: q.symbol,
      name: q.shortName || q.longName || q.symbol,
      exchange: q.fullExchangeName || q.exchange,
      price: q.regularMarketPrice,
      changePct: q.regularMarketChangePercent,
      volume: q.regularMarketVolume,
      avgVolume: q.averageDailyVolume3Month || q.averageDailyVolume10Day,
      marketCap: q.marketCap ?? null,
    }));
    // Top gainers already shows the biggest risers. This list is meant to show OTHER stocks, so the ones
    // Top gainers is showing are left out. If that list cannot be read, nothing is left out.
    const inTopGainers = await getRegularMovers(3).then((d) => (d.movers || []).map((m) => m.symbol)).catch(() => []);
    const picked = pickWakingUp(rows, win.minutes, limit, inTopGainers).map((r) => ({ ...r, smallCap: r.marketCap != null ? r.marketCap < MOVER_RULES.smallCap : null }));
    return {
      available: true,
      movers: picked,
      candidates: rows.length,
      leftOut: inTopGainers, // the Top gainers stocks skipped here
      minutesIntoSession: Math.round(win.minutes),
      expectedSharePct: Math.round(expectedShare(win.minutes) * 1000) / 10,
      source,
      rules: WAKING_RULES,
      note: WAKING_NOTE,
      updatedAt: Date.now(),
    };
  });
}

/** The full screener, asked for stocks up more than 10% on real volume, most traded first. Needs a session. */
async function wakingScreener(size = 150) {
  const body = {
    size,
    offset: 0,
    sortField: 'dayvolume',
    sortType: 'DESC',
    quoteType: 'EQUITY',
    query: {
      operator: 'AND',
      operands: [
        { operator: 'eq', operands: ['region', 'us'] },
        { operator: 'or', operands: US_EXCHANGES.map((e) => ({ operator: 'eq', operands: ['exchange', e] })) },
        { operator: 'gt', operands: ['percentchange', WAKING_RULES.minChangePct] },
        { operator: 'gte', operands: ['intradayprice', WAKING_RULES.minPrice] },
        { operator: 'gt', operands: ['dayvolume', WAKING_RULES.minVolume] },
      ],
    },
    userId: '',
    userIdType: 'guid',
  };
  const fetchOnce = async (force) => {
    const s = await getSession(force);
    return fetch(`${BASE}/v1/finance/screener?crumb=${encodeURIComponent(s.crumb)}`, {
      method: 'POST',
      headers: { ...HEADERS, Cookie: s.cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  };
  let res = await fetchOnce(false);
  if (res.status === 401 || res.status === 403) res = await fetchOnce(true);
  if (!res.ok) throw Object.assign(new Error(`Screener error (${res.status})`), { status: 502 });
  const quotes = (await res.json())?.finance?.result?.[0]?.quotes || [];
  if (!quotes.length) throw new Error('Screener returned nothing');
  return quotes;
}

export async function getTopMovers(limit = 3, forceMode = null) {
  const sess = forceMode ? { mode: forceMode, live: true } : await moversSession().catch(() => ({ mode: 'regular', live: true }));
  if (sess.mode === 'pre' || sess.mode === 'post') {
    try {
      return await getExtendedSnapshot(sess.mode, sess.live);
    } catch (e) {
      // Fall back to the regular-session list, and say so.
      const reg = await getRegularMovers(limit);
      return { ...reg, note: `${sess.mode === 'pre' ? 'Pre-market' : 'After-hours'} data unavailable (${e.message}); showing regular-session gainers.` };
    }
  }
  return getRegularMovers(limit);
}

async function getRegularMovers(limit = 3) {
  return cached('movers', 30_000, async () => {
    let rows, source;
    try {
      rows = await moversFromYahooScreener();
      source = 'yahoo-screener';
    } catch (e) {
      rows = await moversWithoutSession();
      source = 'nasdaq+yahoo-chart';
    }
    rows.sort((a, b) => b.changePct - a.changePct);
    return {
      mode: 'regular',
      live: true,
      movers: rows.slice(0, limit).map(toMover),
      candidates: rows.length,
      source,
      rules: MOVER_RULES,
      updatedAt: Date.now(),
    };
  });
}

async function yahooSearch(query) {
  for (const host of ['https://query2.finance.yahoo.com', 'https://query1.finance.yahoo.com']) {
    try {
      const json = await getJson(
        `${host}/v1/finance/search?q=${encodeURIComponent(query)}&quotesCount=8&newsCount=0&listsCount=0&enableFuzzyQuery=true`,
      );
      const rows = (json.quotes || [])
        .filter((q) => q.symbol && q.isYahooFinance !== false)
        .map((q) => ({
          symbol: q.symbol,
          name: q.longname || q.shortname || q.symbol,
          exchange: q.exchDisp || q.exchange,
          type: q.typeDisp || q.quoteType,
        }));
      if (rows.length) return rows;
    } catch {
      /* try the next host */
    }
  }
  return [];
}

/** Fallback: Nasdaq's symbol lookup (US stocks and ETFs only). */
async function nasdaqSearch(query) {
  const r = await fetch(`https://api.nasdaq.com/api/autocomplete/slookup/8?search=${encodeURIComponent(query)}`, {
    headers: NASDAQ_HEADERS,
  });
  if (!r.ok) return [];
  return ((await r.json())?.data || [])
    .filter((x) => x.symbol && (x.asset === 'STOCKS' || x.asset === 'ETF') && /^[A-Z.]{1,6}$/.test(x.symbol))
    .map((x) => ({
      symbol: x.symbol,
      name: String(x.name || x.symbol).replace(/ (Common Stock|Common Shares|Ordinary Shares).*$/i, ''),
      exchange: x.exchange || 'US',
      type: x.asset === 'ETF' ? 'ETF' : 'Equity',
    }));
}

/**
 * Compact quotes for a list of symbols (the user's watchlist), incl. the extended-hours price.
 * Uses Yahoo's batch spark endpoint (20 symbols per call, no session needed), cached 5 s.
 */
export async function getQuotes(symbols, { currency = 'USD' } = {}) {
  const list = [...new Set(symbols.map((s) => String(s).toUpperCase()))].filter(isValidSymbol).slice(0, 50);
  if (!list.length) return [];
  const cad = currency === 'CAD';
  if (cad) await loadFx();
  return cached(`quotes:${cad ? 'CAD:' : ''}${list.join(',')}`, 5_000, async () => {
    const prices = await extendedLastPrices(list);
    const now = Math.floor(Date.now() / 1000);
    return list.map((symbol) => {
      const p = prices.get(symbol);
      if (!p) return { symbol, ok: false };
      // Last regular-session price vs previous close = today's change; a later trade = ext hours.
      const ext = p.lastTime > (p.refTime ?? 0) + 60 && now - p.lastTime < 6 * 3600 ? p.last : null;
      const prev = p.prevClose;
      const out = {
        symbol,
        ok: true,
        name: p.name,
        price: p.ref,
        prevClose: prev,
        changePct: prev ? ((p.ref - prev) / prev) * 100 : null,
        extPrice: ext,
        extChangePct: ext != null && p.ref ? ((ext - p.ref) / p.ref) * 100 : null,
        type: p.type,
      };
      if (cad && isCoin(symbol)) {
        const rNow = currentRate();
        if (!rNow) return { symbol, ok: false };
        // The day's reference close is 00:00 UTC; convert it at that moment's rate so the
        // percent is a real CAD change.
        const rStart = rateAt(Math.floor(now / 86400) * 86400) ?? rNow;
        out.price = p.ref * rNow;
        out.prevClose = prev != null ? prev * rStart : null;
        out.changePct = out.prevClose ? ((out.price - out.prevClose) / out.prevClose) * 100 : null;
        out.extPrice = null; // coins have no extended hours
        out.extChangePct = null;
        out.name = String(p.name || '').replace(/\s+USD$/i, '');
        out.currency = 'CAD';
      }
      return out;
    });
  });
}

export async function search(query) {
  const key = `search:${query.toLowerCase()}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 60_000) return hit.value;
  let rows = await yahooSearch(query);
  if (!rows.length) rows = await nasdaqSearch(query).catch(() => []);
  // Don't cache an empty result for long: it may be a temporary upstream problem.
  cache.set(key, { at: rows.length ? Date.now() : Date.now() - 50_000, value: rows });
  return rows;
}

/** Quick self-check of every upstream, for the /api/diagnostics endpoint. */
export async function diagnose() {
  const t = async (name, fn) => {
    const t0 = Date.now();
    try {
      const detail = await fn();
      return { name, ok: true, ms: Date.now() - t0, detail };
    } catch (e) {
      return { name, ok: false, ms: Date.now() - t0, error: e.message };
    }
  };
  return Promise.all([
    t('yahoo chart', async () => (await getJson(chartUrl('AAPL', { range: '1d', interval: '1d', prePost: false }))).chart.result[0].meta.symbol),
    t('yahoo search', async () => (await yahooSearch('apple')).length + ' results'),
    t('yahoo session (crumb)', async () => ((await getSession(true)).crumb ? 'ok' : 'none')),
    t('yahoo predefined screener', async () => (await predefinedScreener('day_gainers', 5)).length + ' rows'),
    t('nasdaq movers', async () => (await nasdaqAdvancers()).length + ' rows'),
    t('nasdaq search', async () => (await nasdaqSearch('apple')).length + ' results'),
  ]);
}
