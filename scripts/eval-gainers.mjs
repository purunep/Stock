// Do big gainers on heavy volume keep rising? 10 years of daily bars for a broad basket.
// A "gainer day" = the stock closed up at least MIN_UP% on at least MIN_RVOL x its 50-day average
// volume (close to the app's own list rules). We then look at what happened next, from that
// day's close: 1, 5 and 20 trading days later, against all days for the same stocks.
// We also split gainers by things a ranking could use, to see if any of them pick the winners:
//   - size of the jump, volume multiple, a gap at the open, closing near the day's high,
//     price above its 200-day average.
//   node scripts/eval-gainers.mjs
import { sma } from '../server/src/indicators.js';

const MIN_UP = 5, MIN_RVOL = 1.5;
// Broad mix: large caps plus mid/small names that gain often.
const BASKET = ['AAPL','MSFT','NVDA','AMZN','GOOGL','META','TSLA','AMD','INTC','IBM','JPM','BAC','XOM','CVX','JNJ','PFE','KO','PEP','WMT','COST','DIS','NFLX','BA','CAT','GE','F','T','VZ','PLTR','UBER','SHOP','CRM','ORCL','ADBE','QCOM','MU','SBUX','NKE','MRK',
  'RIOT','MARA','PLUG','FCEL','SOFI','RIVN','LCID','NIO','DKNG','ROKU','SNAP','PINS','AFRM','UPST','CVNA','HOOD','COIN','MSTR','AI','SOUN','IONQ','RKLB','CELH','ENPH','RUN','CHPT','BBAI','GME','AMC','SAVA','NVAX','MRNA','BYND','OPEN','LMND'];

const get = async (sym) => {
  const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${sym}?range=10y&interval=1d`, { headers: { 'User-Agent': 'Mozilla/5.0' } });
  if (!r.ok) throw new Error(sym + ' ' + r.status);
  const j = (await r.json()).chart.result[0];
  const q = j.indicators.quote[0];
  return j.timestamp.map((t, i) => ({ t, o: q.open[i], h: q.high[i], l: q.low[i], c: q.close[i], v: q.volume[i] })).filter((b) => b.c != null && b.o != null && b.h != null && b.l != null && b.v != null);
};

const all = { r1: [], r5: [], r20: [] };
const g = []; // gainer events
let used = 0;
for (const sym of BASKET) {
  let b; try { b = await get(sym); } catch { continue; }
  if (b.length < 300) continue;
  used++;
  const c = b.map((x) => x.c);
  const v50 = sma(b.map((x) => x.v), 50);
  const s200 = sma(c, 200);
  for (let i = 201; i + 20 < b.length; i++) {
    const r1 = c[i + 1] / c[i] - 1, r5 = c[i + 5] / c[i] - 1, r20 = c[i + 20] / c[i] - 1;
    all.r1.push(r1); all.r5.push(r5); all.r20.push(r20);
    const up = (c[i] / c[i - 1] - 1) * 100;
    const avgV = v50[i - 1];
    if (!avgV) continue;
    const rvol = b[i].v / avgV;
    if (up >= MIN_UP && rvol >= MIN_RVOL) {
      const range = b[i].h - b[i].l;
      g.push({
        sym, up, rvol, r1, r5, r20,
        gap: (b[i].o / c[i - 1] - 1) * 100,              // how much of the move came at the open
        closePos: range > 0 ? (c[i] - b[i].l) / range : 0.5, // 1 = closed at the high
        above200: s200[i] != null && c[i] > s200[i],
      });
    }
  }
}
const mean = (a) => a.reduce((x, y) => x + y, 0) / (a.length || 1);
const up = (a) => a.filter((x) => x > 0).length / (a.length || 1);
const pct = (v) => (v * 100).toFixed(2) + '%';
const row = (label, list, key) => `${label.padEnd(36)} n=${String(list.length).padStart(5)} | up ${(up(list.map((x) => x[key])) * 100).toFixed(1).padStart(5)}% | avg ${pct(mean(list.map((x) => x[key]))).padStart(7)}`;

console.log(`stocks ${used}, gainer days (up >= ${MIN_UP}% on >= ${MIN_RVOL}x volume): ${g.length}\n`);
for (const [key, label] of [['r1', 'next day'], ['r5', 'next 5 days'], ['r20', 'next 20 days']]) {
  console.log(`== ${label} ==`);
  console.log(`${'all days, same stocks'.padEnd(36)} n=${String(all[key].length).padStart(5)} | up ${(up(all[key]) * 100).toFixed(1).padStart(5)}% | avg ${pct(mean(all[key])).padStart(7)}`);
  console.log(row('all gainer days', g, key));
  const split = (name, f) => { const a = g.filter(f), b2 = g.filter((x) => !f(x)); console.log(row('  ' + name, a, key)); console.log(row('  not ' + name, b2, key)); };
  split('big jump (>= 15%)', (x) => x.up >= 15);
  split('very heavy volume (>= 4x)', (x) => x.rvol >= 4);
  split('closed near the high (top 20%)', (x) => x.closePos >= 0.8);
  split('mostly a gap at the open (>= 70%)', (x) => x.gap >= 0.7 * x.up);
  split('above its 200-day average', (x) => x.above200);
  console.log('');
}

// The averages above can be pulled up by a few huge winners. The median and the share of big
// losses show what a typical buyer of the day's gainer actually got.
const median = (a) => { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; };
const bigLoss = (a, lim) => a.filter((x) => x <= lim).length / (a.length || 1);
console.log('== typical outcome (median) and the chance of a 10% loss, next 5 / 20 days ==');
for (const [label, list] of [['all days', null], ['all gainer days', g], ['  above 200-day', g.filter((x) => x.above200)], ['  below 200-day', g.filter((x) => !x.above200)], ['  very heavy volume (>= 4x)', g.filter((x) => x.rvol >= 4)]]) {
  const r5 = list ? list.map((x) => x.r5) : all.r5, r20 = list ? list.map((x) => x.r20) : all.r20;
  console.log(label.padEnd(30), '| median 5d', pct(median(r5)).padStart(7), '| median 20d', pct(median(r20)).padStart(7), '| 10%+ loss in 5d', (bigLoss(r5, -0.1) * 100).toFixed(1).padStart(5) + '%', '| in 20d', (bigLoss(r20, -0.1) * 100).toFixed(1).padStart(5) + '%');
}
