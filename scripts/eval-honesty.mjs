// Walk-forward check of the "evidence" rating: on each test day, use ONLY outcomes already
// known by then (a 5-day outcome is known 5 days later, a 20-day one 20 days later), classify
// the setup as edge / weak / chance / against exactly like the app, and record what then
// happened. If the rating is honest, "edge" calls should beat the average day out of sample
// and "chance" calls should look like the average day.   node scripts/eval-honesty.mjs
import { technicalSignals } from '../server/src/analysis.js';
import { aggregate } from '../server/src/scoring.js';
import { hitRate } from '../server/src/backtest.js';
import { atr } from '../server/src/indicators.js';

const BASKET = ['AAPL','MSFT','NVDA','AMZN','GOOGL','META','TSLA','AMD','INTC','IBM','JPM','BAC','XOM','CVX','JNJ','PFE','KO','PEP','WMT','COST','DIS','NFLX','BA','CAT','GE','F','T','VZ','PLTR','UBER','SHOP','CRM','ORCL','ADBE','QCOM','MU','SBUX','NKE','MRK'];
const get = async (sym) => {
  const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${sym}?range=10y&interval=1d`, { headers: { 'User-Agent': 'Mozilla/5.0' } });
  if (!r.ok) throw new Error(sym);
  const j = (await r.json()).chart.result[0];
  const q = j.indicators.quote[0];
  return j.timestamp.map((t, i) => ({ time: t, open: q.open[i], high: q.high[i], low: q.low[i], close: q.close[i], volume: q.volume[i] || 0 })).filter((b) => b.close != null && b.high != null && b.low != null && b.open != null);
};

const out = []; // {kind, side, fwd5, fwd20}
for (const sym of BASKET) {
  let b; try { b = await get(sym); } catch { continue; }
  // score for every day, no look-ahead
  const sc = [];
  for (let i = 200; i < b.length; i++) sc[i] = aggregate(technicalSignals(b.slice(Math.max(0, i - 259), i + 1)).signals);
  const sample = (i) => ({ i, score: sc[i], fwd5: (b[i + 5].close - b[i].close) / b[i].close, fwd20: i + 20 < b.length ? (b[i + 20].close - b[i].close) / b[i].close : null, first: 0 });
  // test days: from index ~1000 (so >=800 days of matured history), every 3rd day
  for (let t = 1000; t + 20 < b.length; t += 3) {
    const s = sc[t];
    if (s == null || Math.abs(s) < 15) continue; // Hold: no call
    const matured = [];
    for (let i = 200; i + 20 <= t; i++) if (sc[i] != null) matured.push(sample(i));
    const h = hitRate(matured, s);
    if (!h) continue;
    const want = s <= -15 ? -1 : 1;
    const z = want === 1 ? h.zUp : -h.zUp;
    const winRate = want === 1 ? h.upRate : 100 - h.upRate, base = want === 1 ? h.baseUpRate : 100 - h.baseUpRate;
    const edge = winRate - base;
    const kind = z >= 1.64 ? 'edge' : z >= 1.0 && edge > 0 ? 'weak' : z <= -1.64 ? 'against' : 'chance';
    out.push({ kind, side: want, up5: b[t + 5].close > b[t].close, r5: (b[t + 5].close / b[t].close - 1) * want, r20: (b[t + 20].close / b[t].close - 1) * want, baseUp5: base });
  }
}
console.log('test calls:', out.length);
const mean = (a) => a.reduce((x, y) => x + y, 0) / (a.length || 1);
// "aligned return" = return in the direction of the call (a Sell that falls is positive)
console.log('\nrating   | calls | hit rate (went the called way after 5d) | avg aligned 5d | avg aligned 20d | hit rate an average day would give');
for (const k of ['edge', 'weak', 'chance', 'against']) {
  const s = out.filter((o) => o.kind === k);
  if (!s.length) { console.log(k.padEnd(8), '| none'); continue; }
  const hit = s.filter((o) => (o.side === 1 ? o.up5 : !o.up5)).length / s.length;
  console.log(k.padEnd(8), '|', String(s.length).padStart(5), '|', (hit * 100).toFixed(1).padStart(6) + '%', '                        |', (mean(s.map((o) => o.r5)) * 100).toFixed(2).padStart(6) + '%', ' |', (mean(s.map((o) => o.r20)) * 100).toFixed(2).padStart(6) + '%', '|', mean(s.map((o) => o.baseUp5)).toFixed(1) + '%');
}
const buys = out.filter((o) => o.side === 1), sells = out.filter((o) => o.side === -1);
console.log(`\nall Buy calls: ${buys.length}, hit ${(buys.filter((o) => o.up5).length / buys.length * 100).toFixed(1)}%, avg 5d ${(mean(buys.map((o) => o.r5)) * 100).toFixed(2)}%`);
console.log(`all Sell calls: ${sells.length}, hit ${(sells.filter((o) => !o.up5).length / sells.length * 100).toFixed(1)}%, avg aligned 5d ${(mean(sells.map((o) => o.r5)) * 100).toFixed(2)}%`);
