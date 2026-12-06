// How much does history length matter? For several stocks, run the app's hit-rate on the last
// 2, 3, 5 and 10 years of daily bars and compare the "similar days" count and the margin luck
// can produce.   node scripts/eval-history-length.mjs
import { technicalSignals } from '../server/src/analysis.js';
import { aggregate } from '../server/src/scoring.js';
import { buildSamples, hitRate } from '../server/src/backtest.js';

const SYMS = ['AAPL', 'TSLA', 'KO', 'INTC', 'NVDA', 'JPM'];
for (const sym of SYMS) {
  const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${sym}?range=10y&interval=1d`, { headers: { 'User-Agent': 'Mozilla/5.0' } });
  const j = (await r.json()).chart.result[0];
  const q = j.indicators.quote[0];
  const all = j.timestamp.map((t, i) => ({ time: t, open: q.open[i], high: q.high[i], low: q.low[i], close: q.close[i], volume: q.volume[i] || 0 })).filter((b) => b.close != null && b.high != null && b.low != null);
  const row = [];
  for (const years of [2, 3, 5, 10]) {
    const bars = all.slice(-(years * 252 + 200)); // `years` of samples after the 200-day warm-up
    const samples = buildSamples(`${sym}:${years}`, bars, (h) => aggregate(technicalSignals(h.slice(-260)).signals));
    const score = aggregate(technicalSignals(bars.slice(-260)).signals);
    const h = hitRate(samples, score);
    row.push(h ? `${years}y: n=${String(h.cases).padStart(3)} win ${h.upRate}% vs ${h.baseUpRate}% ±${h.marginPts}` : `${years}y: none`);
  }
  console.log(sym.padEnd(5), row.join(' | '));
}
