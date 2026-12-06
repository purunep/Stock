// Which simple features actually predict forward returns? Tests the app's score and several
// candidates over 10 years on a basket of stocks, at 5 and 20 trading days, both as raw return
// and as EXCESS return vs the basket's average that day (separates stock-picking from the
// market simply going up).   node scripts/eval-features.mjs
import { technicalSignals } from '../server/src/analysis.js';
import { aggregate } from '../server/src/scoring.js';
import { rsi, sma, atr } from '../server/src/indicators.js';

const BASKET = ['AAPL','MSFT','NVDA','AMZN','GOOGL','META','TSLA','AMD','INTC','IBM','JPM','BAC','XOM','CVX','JNJ','PFE','KO','PEP','WMT','COST','DIS','NFLX','BA','CAT','GE','F','T','VZ','PLTR','UBER','SHOP','CRM','ORCL','ADBE','QCOM','MU','SBUX','NKE','MRK'];
const get = async (sym) => {
  const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${sym}?range=10y&interval=1d`, { headers: { 'User-Agent': 'Mozilla/5.0' } });
  if (!r.ok) throw new Error(sym + ' ' + r.status);
  const j = (await r.json()).chart.result[0];
  const q = j.indicators.quote[0];
  const out = [];
  j.timestamp.forEach((t, i) => { if (q.close[i] != null && q.high[i] != null && q.low[i] != null && q.open[i] != null) out.push({ time: t, day: Math.floor(t / 86400), open: q.open[i], high: q.high[i], low: q.low[i], close: q.close[i], volume: q.volume[i] || 0 }); });
  return out;
};

const spy = await get('SPY');
const spyClose = new Map(spy.map((b) => [b.day, b.close]));
const spyS200 = new Map();
{ const s = sma(spy.map((b) => b.close), 200); spy.forEach((b, i) => spyS200.set(b.day, s[i])); }

const rows = [];
for (const sym of BASKET) {
  let b;
  try { b = await get(sym); } catch { continue; }
  const c = b.map((x) => x.close);
  const r14 = rsi(c, 14);
  for (let i = 260; i + 20 < b.length; i++) {
    const hist = b.slice(0, i + 1);
    const score = aggregate(technicalSignals(hist.slice(-260)).signals);
    const a = atr(hist, 14);
    const hi252 = Math.max(...c.slice(i - 251, i + 1));
    const ret = (n) => c[i] / c[i - n] - 1;
    const rets = []; for (let k = i - 19; k <= i; k++) rets.push(c[k] / c[k - 1] - 1);
    const vol20 = Math.sqrt(rets.reduce((s, x) => s + x * x, 0) / 20);
    const f = {
      app_score: score,
      rev_5d: -ret(5),                    // short-term reversal: recent losers bounce
      rev_1d: -ret(1),
      mom_12_1: c[i - 21] / c[i - 252] - 1, // classic 12-1 month momentum
      near_52w_high: c[i] / hi252 - 1,     // closer to the high = higher
      low_vol: -vol20,                     // calmer stocks
      rsi14_low: -r14[i],                  // low RSI = oversold bounce
    };
    const spyNow = spyClose.get(b[i].day), spy200 = spyS200.get(b[i].day);
    rows.push({
      sym, day: b[i].day, f, mktUp: spyNow != null && spy200 != null ? spyNow > spy200 : null,
      r5: c[i + 5] / c[i] - 1, r20: c[i + 20] / c[i] - 1,
    });
  }
}
console.log('samples', rows.length);

// excess return vs the day's basket average
for (const h of ['r5', 'r20']) {
  const byDay = new Map();
  for (const r of rows) { (byDay.get(r.day) || byDay.set(r.day, []).get(r.day)).push(r[h]); }
  const avg = new Map([...byDay].map(([d, a]) => [d, a.reduce((x, y) => x + y, 0) / a.length]));
  for (const r of rows) r['x' + h] = r[h] - avg.get(r.day);
}

const mean = (a) => a.reduce((x, y) => x + y, 0) / (a.length || 1);
const corr = (x, y) => { const mx = mean(x), my = mean(y); let n = 0, dx = 0, dy = 0; for (let i = 0; i < x.length; i++) { n += (x[i] - mx) * (y[i] - my); dx += (x[i] - mx) ** 2; dy += (y[i] - my) ** 2; } return n / Math.sqrt(dx * dy || 1); };

console.log('\nFeature            | corr w/ 5d ret | 5d EXCESS | 20d ret | 20d EXCESS  | top-quintile minus bottom-quintile 20d excess (pp)');
for (const k of Object.keys(rows[0].f)) {
  const sub = rows.filter((r) => r.f[k] != null && Number.isFinite(r.f[k]));
  const x = sub.map((r) => r.f[k]);
  const c = (h) => (corr(x, sub.map((r) => r[h])) * 100).toFixed(2).padStart(7);
  const sorted = sub.slice().sort((a, b) => a.f[k] - b.f[k]);
  const q = Math.floor(sorted.length / 5);
  const spread = (mean(sorted.slice(-q).map((r) => r.xr20)) - mean(sorted.slice(0, q).map((r) => r.xr20))) * 100;
  console.log(k.padEnd(18), '|', c('r5'), '       |', c('xr5'), '  |', c('r20'), ' |', c('xr20'), '   |', spread.toFixed(2));
}

console.log('\n== Does a market filter (SPY above its 200-day) help the app\'s Buy? ==');
const buys = rows.filter((r) => r.f.app_score >= 15 && r.mktUp != null);
for (const [label, s] of [['Buy, market uptrend', buys.filter((r) => r.mktUp)], ['Buy, market downtrend', buys.filter((r) => !r.mktUp)]])
  console.log(label.padEnd(24), `n=${s.length}`, `up5 ${(s.filter((r) => r.r5 > 0).length / s.length * 100).toFixed(1)}%`, `avg5 ${(mean(s.map((r) => r.r5)) * 100).toFixed(2)}%`, `avg20 ${(mean(s.map((r) => r.r20)) * 100).toFixed(2)}%`);
const all = rows.filter((r) => r.mktUp != null);
for (const [label, s] of [['ALL days, market uptrend', all.filter((r) => r.mktUp)], ['ALL days, market downtrend', all.filter((r) => !r.mktUp)]])
  console.log(label.padEnd(26), `n=${s.length}`, `up5 ${(s.filter((r) => r.r5 > 0).length / s.length * 100).toFixed(1)}%`, `avg5 ${(mean(s.map((r) => r.r5)) * 100).toFixed(2)}%`, `avg20 ${(mean(s.map((r) => r.r20)) * 100).toFixed(2)}%`);

console.log('\n== Oversold-in-uptrend: RSI14<35 while price above its 200-day average vs all days (5d / 20d avg ret, up%) ==');
// needs the 200d state: approximate from app trend signal is not stored, so use near_52w_high > -0.15 as "healthy uptrend"
const dip = rows.filter((r) => r.f.rsi14_low > -35 && r.f.near_52w_high > -0.2);
console.log('RSI<35 & within 20% of 52w high', `n=${dip.length}`, `up5 ${(dip.filter((r) => r.r5 > 0).length / dip.length * 100).toFixed(1)}%`, `avg5 ${(mean(dip.map((r) => r.r5)) * 100).toFixed(2)}%`, `avg20 ${(mean(dip.map((r) => r.r20)) * 100).toFixed(2)}%`, `| all days: up5 ${(rows.filter((r) => r.r5 > 0).length / rows.length * 100).toFixed(1)}% avg5 ${(mean(rows.map((r) => r.r5)) * 100).toFixed(2)}% avg20 ${(mean(rows.map((r) => r.r20)) * 100).toFixed(2)}%`);
