// Market context for the stock on screen: is the market behind it rising or falling, how calm is
// it (VIX), and how is the stock's own sector doing. A Buy on a stock that is swimming against a
// falling market is a weaker call, and this is the part of the picture the price signal lacks.
// It is shown next to the stock; it does not change the Buy/Sell label.

import { getQuotes, getChart, getSector } from './yahoo.js';
import { sma, last } from './indicators.js';

const US = [{ symbol: '^GSPC', label: 'S&P 500' }, { symbol: '^IXIC', label: 'Nasdaq' }];
const CA = [{ symbol: '^GSPTSE', label: 'TSX' }, { symbol: '^GSPC', label: 'S&P 500' }];
const COIN = [{ symbol: 'BTC-USD', label: 'Bitcoin' }, { symbol: 'ETH-USD', label: 'Ethereum' }, { symbol: '^IXIC', label: 'Nasdaq' }];

const SECTOR_US = { Technology: 'XLK', 'Financial Services': 'XLF', Healthcare: 'XLV', 'Consumer Cyclical': 'XLY', 'Consumer Defensive': 'XLP', Energy: 'XLE', Industrials: 'XLI', 'Basic Materials': 'XLB', Utilities: 'XLU', 'Real Estate': 'XLRE', 'Communication Services': 'XLC' };
const SECTOR_CA = { Technology: 'XIT.TO', 'Financial Services': 'XFN.TO', Healthcare: 'XHC.TO', Energy: 'XEG.TO', 'Basic Materials': 'XMA.TO', Utilities: 'XUT.TO', 'Real Estate': 'XRE.TO' };

export const vixLevel = (v) => (v == null ? null : v >= 30 ? 'High fear' : v >= 25 ? 'Elevated' : v >= 16 ? 'Normal' : 'Calm');

/**
 * One word for the backdrop. Each index votes for its trend (above/below its 50-day average) and
 * for a big day (1% or more); a high VIX pulls it down, a calm one nudges it up.
 * @param indexes [{ above50: bool|null, changePct }]
 */
export function regimeOf(indexes, vix) {
  let score = 0;
  for (const i of indexes) {
    if (i.above50 != null) score += i.above50 ? 1 : -1;
    if (i.changePct != null) score += i.changePct >= 1 ? 1 : i.changePct <= -1 ? -1 : 0;
  }
  if (vix != null) score += vix >= 30 ? -2 : vix >= 25 ? -1 : vix < 16 ? 1 : 0;
  return score >= 2 ? { key: 'up', label: 'Supportive', score } : score <= -2 ? { key: 'down', label: 'Risky', score } : { key: 'flat', label: 'Mixed', score };
}

/** Plain words for how the stock is doing against a reference (market or sector). */
export function relative(stockPct, refPct) {
  if (stockPct == null || refPct == null) return null;
  const d = Math.round((stockPct - refPct) * 100) / 100;
  return { diff: d, word: d >= 0.5 ? 'ahead of' : d <= -0.5 ? 'behind' : 'in line with' };
}

/** What the backdrop means for a Buy on this stock, in one sentence (null when nothing to say). */
export function adviceFor(regime, vix, stockPct, benchPct) {
  const rel = relative(stockPct, benchPct);
  if (regime.key === 'down') return 'The market is weak, so a Buy here has a headwind. Smaller size and a tighter stop are worth considering.';
  if (vix != null && vix >= 25) return 'Volatility is high: prices swing more than usual, so stops get hit more easily.';
  if (regime.key === 'up' && rel?.word === 'behind') return 'The market is rising but this stock is lagging it.';
  if (regime.key === 'up') return 'The market is supportive.';
  return null;
}

async function indexRow(def, quotes) {
  const q = quotes.get(def.symbol);
  let above50 = null;
  try {
    const bars = (await getChart(def.symbol, '1y', { ttlMs: 10 * 60_000 })).bars;
    const m50 = last(sma(bars.map((b) => b.close), 50));
    if (m50 != null && q?.price != null) above50 = q.price > m50;
  } catch {
    /* trend unknown: that index just does not vote on trend */
  }
  return { ...def, ok: !!q?.ok, price: q?.price ?? null, changePct: q?.changePct ?? null, above50 };
}

export async function getMarketContext(symbol) {
  const sym = symbol.toUpperCase();
  const coin = /-USD$/.test(sym);
  const canada = /\.TO$/.test(sym);
  const defs = (coin ? COIN : canada ? CA : US).filter((d) => d.symbol !== sym); // never compare a stock with itself
  const sector = coin ? null : await getSector(sym).catch(() => null);
  const etf = sector ? (canada ? SECTOR_CA : SECTOR_US)[sector] || null : null;
  const need = [...new Set([...defs.map((d) => d.symbol), '^VIX', sym, ...(etf ? [etf] : [])])];
  const quotes = new Map((await getQuotes(need)).map((q) => [q.symbol, q]));

  const indexes = await Promise.all(defs.map((d) => indexRow(d, quotes)));
  const usable = indexes.filter((i) => i.ok);
  if (!usable.length) throw Object.assign(new Error('Market data is unavailable right now'), { status: 502 });

  const vq = quotes.get('^VIX');
  const vix = vq?.ok ? { value: vq.price, changePct: vq.changePct, level: vixLevel(vq.price) } : null;
  const regime = regimeOf(usable, vix?.value ?? null);

  const sq = quotes.get(sym);
  const stockPct = sq?.ok ? sq.changePct : null;
  const bench = usable[0];
  const eq = etf ? quotes.get(etf) : null;
  return {
    symbol: sym,
    indexes: indexes.map(({ symbol: s, label, price, changePct, above50, ok }) => ({ symbol: s, label, price, changePct, above50, ok })),
    vix,
    regime,
    sector: etf && eq?.ok ? { name: sector, etf, changePct: eq.changePct, vsMarket: relative(eq.changePct, bench.changePct), stockVsSector: relative(stockPct, eq.changePct) } : sector ? { name: sector, etf: null } : null,
    stock: { changePct: stockPct, vsMarket: relative(stockPct, bench.changePct), benchmark: bench.label },
    advice: adviceFor(regime, vix?.value ?? null, stockPct, bench.changePct),
    updatedAt: Date.now(),
  };
}
