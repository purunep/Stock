// What does "above the 200-day line = buy, below = sell" mean in probability terms?
// 10 years of daily bars, 39 stocks. For every day, record whether price was above or below its
// 200-day average, and what happened over the next 5, 20 and 60 trading days.
//   node scripts/eval-200d.mjs
import { sma } from '../server/src/indicators.js';

const BASKET = ['AAPL','MSFT','NVDA','AMZN','GOOGL','META','TSLA','AMD','INTC','IBM','JPM','BAC','XOM','CVX','JNJ','PFE','KO','PEP','WMT','COST','DIS','NFLX','BA','CAT','GE','F','T','VZ','PLTR','UBER','SHOP','CRM','ORCL','ADBE','QCOM','MU','SBUX','NKE','MRK'];
const get = async (sym) => {
  const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${sym}?range=10y&interval=1d`, { headers: { 'User-Agent': 'Mozilla/5.0' } });
  if (!r.ok) throw new Error(sym);
  const j = (await r.json()).chart.result[0];
  const c = j.indicators.quote[0].close;
  return c.filter((v) => v != null);
};
const H = [5, 20, 60];
const rows = { above: Object.fromEntries(H.map((h) => [h, []])), below: Object.fromEntries(H.map((h) => [h, []])), nearAbove: Object.fromEntries(H.map((h) => [h, []])), nearBelow: Object.fromEntries(H.map((h) => [h, []])) };
let used = 0;
for (const sym of BASKET) {
  let c; try { c = await get(sym); } catch { continue; }
  if (c.length < 600) continue;
  used++;
  const s = sma(c, 200);
  for (let i = 200; i + 60 < c.length; i++) {
    const dist = (c[i] - s[i]) / s[i]; // how far from the line
    const side = dist > 0 ? 'above' : 'below';
    for (const h of H) rows[side][h].push(c[i + h] / c[i] - 1);
    if (Math.abs(dist) < 0.03) for (const h of H) rows[dist > 0 ? 'nearAbove' : 'nearBelow'][h].push(c[i + h] / c[i] - 1);
  }
}
const mean = (a) => a.reduce((x, y) => x + y, 0) / (a.length || 1);
const up = (a) => a.filter((x) => x > 0).length / (a.length || 1);
const worst = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length * 0.1)]; // 10th percentile
console.log(`stocks ${used}\n`);
console.log('state'.padEnd(26), 'horizon | days  | went UP | avg move | bad case (1 in 10 days worse than)');
for (const [k, label] of [['above', 'Above the 200-day line'], ['below', 'Below the 200-day line'], ['nearAbove', 'Just above (within 3%)'], ['nearBelow', 'Just below (within 3%)']]) {
  for (const h of H) {
    const a = rows[k][h];
    console.log(label.padEnd(26), String(h + ' days').padEnd(7), '|', String(a.length).padStart(6), '|', (up(a) * 100).toFixed(1).padStart(5) + '% |', ((mean(a) * 100).toFixed(2) + '%').padStart(7), ' |', (worst(a) * 100).toFixed(1) + '%');
  }
}
