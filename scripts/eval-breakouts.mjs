// Does "buy above resistance, sell below support" work? Walk-forward on 10 years of daily bars.
// On each day, detect zones from past bars only. A BREAKOUT is a close above the nearest
// resistance zone (yesterday's close was at or below it); a BREAKDOWN is a close below the
// nearest support zone. We record the return over the next 5 and 10 days in the direction of
// the break, and compare with:
//   - all days (the market's drift), and
//   - CONTROL breaks: the same event at a random level 0.7-1.5 ATR away from the real zone.
//   node scripts/eval-breakouts.mjs
import { supportResistance } from '../server/src/levels.js';
import { atr } from '../server/src/indicators.js';

const BASKET = ['AAPL','MSFT','NVDA','AMZN','GOOGL','META','TSLA','AMD','INTC','IBM','JPM','BAC','XOM','CVX','JNJ','PFE','KO','PEP','WMT','COST','DIS','NFLX','BA','CAT','GE','F','T','VZ','PLTR','UBER','SHOP','CRM','ORCL','ADBE','QCOM','MU','SBUX','NKE','MRK'];
const get = async (sym) => {
  const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${sym}?range=10y&interval=1d`, { headers: { 'User-Agent': 'Mozilla/5.0' } });
  if (!r.ok) throw new Error(sym);
  const j = (await r.json()).chart.result[0];
  const q = j.indicators.quote[0];
  return j.timestamp.map((t, i) => ({ time: t, open: q.open[i], high: q.high[i], low: q.low[i], close: q.close[i], volume: q.volume[i] || 0 })).filter((b) => b.close != null && b.high != null && b.low != null && b.open != null);
};
let seed = 777;
const rnd = () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

const mk = () => ({ n: 0, r5: [], r10: [], failed: 0 });
const ev = { breakout: mk(), breakdown: mk(), cBreakout: mk(), cBreakdown: mk() };
const allR5 = [], allR10 = [];
const add = (bucket, dirSign, b, i, a, level) => {
  bucket.n++;
  bucket.r5.push(dirSign * (b[i + 5].close / b[i].close - 1));
  bucket.r10.push(dirSign * (b[i + 10].close / b[i].close - 1));
  // "failed": back through the level within 5 days
  const back = dirSign === 1 ? b.slice(i + 1, i + 6).some((x) => x.close < level) : b.slice(i + 1, i + 6).some((x) => x.close > level);
  if (back) bucket.failed++;
};
for (const sym of BASKET) {
  let b; try { b = await get(sym); } catch { continue; }
  for (let i = 300; i + 10 < b.length; i++) {
    allR5.push(b[i + 5].close / b[i].close - 1);
    allR10.push(b[i + 10].close / b[i].close - 1);
    const hist = b.slice(0, i); // zones from bars BEFORE today, so today's close can break them
    const a = atr(hist, 14);
    const prev = b[i - 1].close, close = b[i].close;
    const sr = supportResistance(hist.slice(-500), prev, a);
    if (!sr) continue;
    const R = sr.resistance, S = sr.support;
    if (R && prev <= R.hi && close > R.hi) add(ev.breakout, 1, b, i, a, R.hi);
    if (S && prev >= S.lo && close < S.lo) add(ev.breakdown, -1, b, i, a, S.lo);
    // controls: a random level near the zone, same crossing rule
    if (R) { const lv = R.hi + (0.7 + rnd() * 0.8) * a * (rnd() < 0.5 ? 1 : -1); if (lv > prev && prev <= lv && close > lv) add(ev.cBreakout, 1, b, i, a, lv); }
    if (S) { const lv = S.lo + (0.7 + rnd() * 0.8) * a * (rnd() < 0.5 ? 1 : -1); if (lv < prev && prev >= lv && close < lv) add(ev.cBreakdown, -1, b, i, a, lv); }
  }
}
const mean = (a) => a.reduce((x, y) => x + y, 0) / (a.length || 1);
const upShare = (a) => a.filter((x) => x > 0).length / (a.length || 1);
console.log('Return in the direction of the break (a breakdown that keeps falling counts as positive).');
console.log('All days for reference: 5d avg', (mean(allR5) * 100).toFixed(2) + '%', 'up', (upShare(allR5) * 100).toFixed(1) + '%', '| 10d avg', (mean(allR10) * 100).toFixed(2) + '%', 'up', (upShare(allR10) * 100).toFixed(1) + '%');
console.log('(for a breakdown, the fair comparison is the NEGATIVE of the all-days figure)\n');
const row = (label, e) => console.log(label.padEnd(22), 'n', String(e.n).padStart(5), '| 5d avg', (mean(e.r5) * 100).toFixed(2).padStart(6) + '%', 'went the break way', (upShare(e.r5) * 100).toFixed(1).padStart(5) + '%', '| 10d avg', (mean(e.r10) * 100).toFixed(2).padStart(6) + '%', 'went the break way', (upShare(e.r10) * 100).toFixed(1).padStart(5) + '%', '| back through level in 5d', (e.n ? (e.failed / e.n * 100).toFixed(0) : '-') + '%');
row('breakout (real)', ev.breakout); row('breakout (control)', ev.cBreakout);
row('breakdown (real)', ev.breakdown); row('breakdown (control)', ev.cBreakdown);
// Result (10 years, 39 stocks): breakouts above resistance rose no more often than at random
// levels (52.5% vs 53.7% after 5 days); breakdowns below support fell no more often (47.1% vs 46.3%).
// So the app labels these states as "not confirmed", not as buy or sell signals.
