// Replays the app's daily technical score over 10 years for a basket of stocks and reports
// how the Buy / Hold / Sell verdicts would have done 5 trading days later. No look-ahead:
// each day's score uses only bars up to that day.
//   node scripts/eval-signal.mjs
import { technicalSignals } from '../server/src/analysis.js';
import { aggregate } from '../server/src/scoring.js';
import { atr } from '../server/src/indicators.js';

const BASKET = ['AAPL','MSFT','NVDA','AMZN','GOOGL','META','TSLA','AMD','INTC','IBM','JPM','BAC','XOM','CVX','JNJ','PFE','KO','PEP','WMT','COST','DIS','NFLX','BA','CAT','GE','F','T','VZ','PLTR','UBER','SHOP','SQ','CRM','ORCL','ADBE','QCOM','MU','SBUX','NKE','MRK'];
const H = 5; // forward horizon in trading days
const WARM = 200;

async function bars(sym) {
  const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${sym}?range=10y&interval=1d`, { headers: { 'User-Agent': 'Mozilla/5.0' } });
  if (!r.ok) throw new Error(sym + ' ' + r.status);
  const j = (await r.json()).chart.result[0];
  const q = j.indicators.quote[0];
  const out = [];
  j.timestamp.forEach((t, i) => {
    if (q.close[i] != null && q.high[i] != null && q.low[i] != null && q.open[i] != null) out.push({ time: t, open: q.open[i], high: q.high[i], low: q.low[i], close: q.close[i], volume: q.volume[i] || 0 });
  });
  return out;
}

const verdict = (s) => (s >= 45 ? 'Strong Buy' : s >= 15 ? 'Buy' : s >= -15 ? 'Hold' : s >= -45 ? 'Sell' : 'Strong Sell');
const rows = []; // {sym, score, fwd, sig:{name:score}, barrier}
let fetched = 0;
for (const sym of BASKET) {
  let b;
  try { b = await bars(sym); } catch (e) { console.error('skip', e.message); continue; }
  fetched++;
  for (let i = WARM; i + H < b.length; i += 1) {
    const hist = b.slice(0, i + 1);
    const t = technicalSignals(hist.slice(-260));
    const score = aggregate(t.signals);
    if (score == null) continue;
    const sig = Object.fromEntries(t.signals.map((s) => [s.name, s.score]));
    const a = atr(hist, 14);
    // barrier: +1.5 ATR before -1.5 ATR within 10 days
    let first = 0;
    for (let j = i + 1; j <= Math.min(i + 10, b.length - 1); j++) {
      const up = b[i].close + 1.5 * a, dn = b[i].close - 1.5 * a;
      const hu = b[j].high >= up, hd = b[j].low <= dn;
      if (hu && hd) break;
      if (hu) { first = 1; break; }
      if (hd) { first = -1; break; }
    }
    rows.push({ sym, score, fwd: (b[i + H].close - b[i].close) / b[i].close, sig, first, year: new Date(b[i].time * 1000).getUTCFullYear() });
  }
}
console.log(`symbols ${fetched}, samples ${rows.length}`);

const mean = (a) => a.reduce((x, y) => x + y, 0) / (a.length || 1);
const base = rows.filter((r) => r.fwd > 0).length / rows.length;
console.log(`\nBase rate (any day, up after ${H}d): ${(base * 100).toFixed(1)}%   avg ${H}d return ${(mean(rows.map((r) => r.fwd)) * 100).toFixed(2)}%`);

console.log('\n== Verdict buckets (daily technical score only) ==');
for (const v of ['Strong Buy', 'Buy', 'Hold', 'Sell', 'Strong Sell']) {
  const s = rows.filter((r) => verdict(r.score) === v);
  if (!s.length) { console.log(v.padEnd(12), 'none'); continue; }
  const up = s.filter((r) => r.fwd > 0).length / s.length;
  const dec = s.filter((r) => r.first !== 0);
  console.log(v.padEnd(12), `n=${String(s.length).padStart(6)}  up ${(up * 100).toFixed(1)}%  avg ${(mean(s.map((r) => r.fwd)) * 100).toFixed(2)}%  +1.5ATR-first ${(dec.filter((r) => r.first === 1).length / (dec.length || 1) * 100).toFixed(0)}%`);
}

console.log('\n== Score deciles (low -> high) ==');
const sorted = rows.slice().sort((a, b) => a.score - b.score);
const N = 10;
for (let d = 0; d < N; d++) {
  const s = sorted.slice(Math.floor((d * sorted.length) / N), Math.floor(((d + 1) * sorted.length) / N));
  console.log(`D${d + 1}  score ${String(s[0].score).padStart(4)}..${String(s[s.length - 1].score).padStart(4)}  up ${(s.filter((r) => r.fwd > 0).length / s.length * 100).toFixed(1)}%  avg ${(mean(s.map((r) => r.fwd)) * 100).toFixed(2)}%`);
}

function corr(x, y) {
  const mx = mean(x), my = mean(y);
  let n = 0, dx = 0, dy = 0;
  for (let i = 0; i < x.length; i++) { n += (x[i] - mx) * (y[i] - my); dx += (x[i] - mx) ** 2; dy += (y[i] - my) ** 2; }
  return n / Math.sqrt(dx * dy || 1);
}
console.log('\n== Each signal: correlation of its score with the next-5-day return (positive = works as designed) ==');
const names = Object.keys(rows[0].sig);
const fw = rows.map((r) => r.fwd);
for (const n of names) {
  const sub = rows.filter((r) => r.sig[n] != null);
  console.log(n.padEnd(18), (corr(sub.map((r) => r.sig[n]), sub.map((r) => r.fwd)) * 100).toFixed(2).padStart(7), ` n=${sub.length}`);
}
console.log('TOTAL score'.padEnd(18), (corr(rows.map((r) => r.score), fw) * 100).toFixed(2).padStart(7));

console.log('\n== Per year: Buy+StrongBuy vs Sell+StrongSell, up% / avg (base up%) ==');
for (const y of [...new Set(rows.map((r) => r.year))].sort()) {
  const ys = rows.filter((r) => r.year === y);
  const B = ys.filter((r) => r.score >= 15), S = ys.filter((r) => r.score <= -15);
  const f = (a) => (a.length ? `${(a.filter((r) => r.fwd > 0).length / a.length * 100).toFixed(0)}% / ${(mean(a.map((r) => r.fwd)) * 100).toFixed(2)}%` : '-');
  console.log(y, ' Buy', f(B).padEnd(16), ' Sell', f(S).padEnd(16), ' base', (ys.filter((r) => r.fwd > 0).length / ys.length * 100).toFixed(0) + '%');
}

// Alternatives, same data
const alt = (label, fn) => {
  const sc = rows.map(fn);
  const buy = rows.filter((_, i) => sc[i] >= 15), sell = rows.filter((_, i) => sc[i] <= -15);
  const f = (a) => (a.length ? `n=${a.length} up ${(a.filter((r) => r.fwd > 0).length / a.length * 100).toFixed(1)}% avg ${(mean(a.map((r) => r.fwd)) * 100).toFixed(2)}%` : 'none');
  console.log(label.padEnd(34), 'BUY', f(buy).padEnd(34), 'SELL', f(sell), ' corr', (corr(sc, fw) * 100).toFixed(2));
};
console.log('\n== Alternative weightings (same data) ==');
alt('current', (r) => r.score);
const w = { 'Price trend': 2, '50/200-day cross': 1, 'RSI (14)': 1.5, MACD: 1.5, 'Bollinger %B': 0.75, Momentum: 1.25, Volume: 0.5 };
const wavg = (r, ww, flip = {}) => {
  let s = 0, t = 0;
  for (const k of Object.keys(ww)) if (r.sig[k] != null) { s += (flip[k] ? -1 : 1) * r.sig[k] * ww[k]; t += ww[k]; }
  return (s / t) * 100;
};
alt('flip RSI + Bollinger (mean-revert)', (r) => wavg(r, w, { 'RSI (14)': true, 'Bollinger %B': true }));
alt('trend+momentum+cross only', (r) => wavg(r, { 'Price trend': 2, '50/200-day cross': 1, Momentum: 1.25 }));
alt('RSI+Bollinger only (reversion)', (r) => wavg(r, { 'RSI (14)': 1.5, 'Bollinger %B': 0.75 }));
alt('drop MACD+cross+volume', (r) => wavg(r, { 'Price trend': 2, 'RSI (14)': 1.5, 'Bollinger %B': 0.75, Momentum: 1.25 }));
