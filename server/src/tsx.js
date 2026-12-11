// Canadian (TSX) market: what is trending on heavy volume, and a short list of candidates for
// the day. Data: Yahoo's Canada screeners (no login needed) + the app's own signal (analysis.js).
//
// The Canada lists are full of TSX Venture / CSE penny stocks (+60% on a few thousand dollars of
// trades). Only the main Toronto board is kept, with a price and volume floor, so the list
// shows stocks a person could actually trade.

import { analyse } from './analysis.js';
import { getQuotes } from './yahoo.js';

const HEADERS = { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json' };
export const TSX_RULES = { minPrice: 1, minVolume: 150_000, minRvol: 1.2 };

// Large, liquid names that are always worth scoring (banks, energy, tech, mining, rails, telecom).
export const TSX_CORE = [
  'RY.TO', 'TD.TO', 'BNS.TO', 'BMO.TO', 'CM.TO', 'SHOP.TO', 'ENB.TO', 'CNQ.TO', 'SU.TO', 'CNR.TO',
  'CP.TO', 'ABX.TO', 'BCE.TO', 'T.TO', 'MFC.TO', 'TRP.TO', 'CSU.TO', 'ATD.TO', 'NTR.TO', 'WCP.TO',
];

const cache = new Map();
async function cached(key, ttlMs, fn) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.value;
  const value = await fn();
  cache.set(key, { at: Date.now(), value });
  return value;
}

async function screener(id) {
  for (const host of ['query1', 'query2']) {
    try {
      const r = await fetch(`https://${host}.finance.yahoo.com/v1/finance/screener/predefined/saved?scrIds=${id}&count=100`, { headers: HEADERS });
      if (r.ok) return (await r.json())?.finance?.result?.[0]?.quotes || [];
    } catch {
      /* try the next host */
    }
  }
  return [];
}

/** Keep real, tradable TSX rows and add the volume ratio. Exported for tests. */
export function shapeTsx(quotes) {
  const seen = new Set();
  const out = [];
  for (const q of quotes) {
    const symbol = q.symbol;
    if (!symbol || seen.has(symbol) || !/\.TO$/i.test(symbol)) continue; // .TO = Toronto main board
    seen.add(symbol);
    const price = q.regularMarketPrice;
    const volume = q.regularMarketVolume;
    const avg = q.averageDailyVolume3Month || q.averageDailyVolume10Day;
    if (!(price >= TSX_RULES.minPrice) || !(volume >= TSX_RULES.minVolume)) continue;
    out.push({
      symbol,
      name: q.shortName || q.longName || symbol,
      price,
      change: q.regularMarketChange,
      changePct: q.regularMarketChangePercent,
      volume,
      avgVolume: avg || null,
      rvol: avg ? Math.round((volume / avg) * 10) / 10 : null,
      dollarVolume: Math.round(price * volume),
      marketCap: q.marketCap ?? null,
    });
  }
  return out;
}

/** Trending on volume: unusual activity first (volume vs its 3-month average), then size of the move. */
export function rankTrending(rows) {
  return rows
    .filter((r) => r.rvol != null && r.rvol >= TSX_RULES.minRvol)
    .sort((a, b) => b.rvol * (1 + Math.abs(b.changePct || 0) / 20) - a.rvol * (1 + Math.abs(a.changePct || 0) / 20));
}

export function getTsxTrending(limit = 8) {
  return cached('tsx:trending', 60_000, async () => {
    const [gainers, active] = await Promise.all([screener('day_gainers_ca'), screener('most_actives_ca')]);
    if (!gainers.length && !active.length) throw Object.assign(new Error('Canadian market lists are unreachable right now'), { status: 502 });
    const rows = shapeTsx([...active, ...gainers]);
    return { movers: rankTrending(rows).slice(0, limit), scanned: rows.length, rules: TSX_RULES, updatedAt: Date.now() };
  });
}

/** Run `fn` over `items` with at most `n` in flight. */
async function pool(items, n, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (i < items.length) {
        const k = i++;
        out[k] = await fn(items[k]).catch(() => null);
      }
    }),
  );
  return out;
}

/** A pick must be a real Buy: price trend and analysts agree (see verdictView.js). Exported for tests. */
export const qualifies = (a) => a?.view?.basis === 'agree' && /Buy$/.test(a.view.label) && a.probability?.evidence?.verdict !== 'against';

export function getTsxPicks(max = 5) {
  return cached('tsx:picks', 5 * 60_000, async () => {
    const trending = await getTsxTrending(8).catch(() => ({ movers: [] }));
    const byVol = new Map(trending.movers.map((m) => [m.symbol, m]));
    const symbols = [...new Set([...trending.movers.map((m) => m.symbol), ...TSX_CORE])].slice(0, 26);
    const results = await pool(symbols, 4, (s) => analyse(s));
    const picks = [];
    results.forEach((a, i) => {
      if (!qualifies(a)) return;
      const m = byVol.get(symbols[i]);
      picks.push({
        symbol: symbols[i],
        name: m?.name || a.analyst?.name || symbols[i],
        price: a.price,
        label: a.view.label,
        score: a.live.score,
        reason: a.view.reason,
        analysts: a.view.analysts,
        trend: a.view.trend.label,
        rvol: m?.rvol ?? null,
        changePct: m?.changePct ?? null,
        earningsSoon: !!a.earnings?.soon,
      });
    });
    // Strong Buy first, then the higher score; stocks reporting earnings within a week go last.
    const names = await getQuotes(picks.map((p) => p.symbol)).catch(() => []);
    for (const q of names) if (q.ok && q.name) picks.find((p) => p.symbol === q.symbol).name = q.name;
    picks.sort((a, b) => a.earningsSoon - b.earningsSoon || (b.label === 'Strong Buy') - (a.label === 'Strong Buy') || b.score - a.score);
    return { picks: picks.slice(0, max), scored: results.filter(Boolean).length, checked: symbols.length, updatedAt: Date.now() };
  });
}
