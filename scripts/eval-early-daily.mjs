// "Catch it before it peaks" on a multi-day view: 10 years of daily bars for about 90 stocks.
// A stock-day is "early" if volume is waking up (a multiple of its own 50-day average) while the
// price has only started to move (up a little, not yet a top gainer). We then follow it for 1, 5 and
// 20 trading days, and report the return MINUS the average of all the stocks on the same days, so a
// market-wide move cannot flatter the rule.   node scripts/eval-early-daily.mjs
import { sma } from '../server/src/indicators.js';

const BASKET = ['AAPL','MSFT','NVDA','AMZN','GOOGL','META','TSLA','AMD','INTC','IBM','JPM','BAC','XOM','CVX','JNJ','PFE','KO','PEP','WMT','COST','DIS','NFLX','BA','CAT','GE','F','T','VZ','PLTR','UBER','SHOP','CRM','ORCL','ADBE','QCOM','MU','SBUX','NKE','MRK',
  'RIOT','MARA','PLUG','SOFI','RIVN','LCID','NIO','DKNG','ROKU','SNAP','PINS','AFRM','UPST','CVNA','HOOD','COIN','MSTR','AI','SOUN','IONQ','RKLB','CELH','ENPH','RUN','CHPT','BBAI','GME','AMC','SAVA','NVAX','MRNA','OPEN','LMND','AVGO','SMCI','ARM','DELL','ANET','PANW','CRWD','SNOW','DDOG','NET','ZS','TTD','APP','U','PATH','RBLX','LYFT','ABNB','DASH','SQ','PYPL','V','MA'];
const H = { 'User-Agent': 'Mozilla/5.0' };
const get = async (sym) => {
  const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${sym}?range=10y&interval=1d`, { headers: H });
  if (!r.ok) throw new Error(sym);
  const j = (await r.json()).chart.result[0];
  const q = j.indicators.quote[0];
  return j.timestamp.map((t, i) => ({ t, o: q.open[i], h: q.high[i], l: q.low[i], c: q.close[i], v: q.volume[i] })).filter((b) => b.c != null && b.v != null && b.h != null && b.l != null);
};

const HZ = [1, 5, 20];
const rows = [];
let used = 0;
for (const sym of BASKET) {
  let b; try { b = await get(sym); } catch { continue; }
  if (b.length < 400) continue;
  used++;
  const c = b.map((x) => x.c);
  const v50 = sma(b.map((x) => x.v), 50);
  const s50 = sma(c, 50);
  for (let i = 60; i + 20 < b.length; i++) {
    const avgV = v50[i - 1];
    if (!avgV) continue;
    const range = b[i].h - b[i].l;
    const row = {
      sym, day: Math.floor(b[i].t / 86400),
      up: (c[i] / c[i - 1] - 1) * 100,
      rvol: b[i].v / avgV,
      closePos: range > 0 ? (c[i] - b[i].l) / range : 0.5,
      above50: s50[i] != null && c[i] > s50[i],
      quiet: Math.abs(c[i - 1] / c[i - 6] - 1) < 0.03, // the five days BEFORE were quiet: it is waking up, not already running
    };
    for (const h of HZ) row['r' + h] = (c[i + h] / c[i] - 1) * 100;
    rows.push(row);
  }
}
// excess over the same-day average of every stock
for (const h of HZ) {
  const byDay = new Map();
  for (const r of rows) { if (!byDay.has(r.day)) byDay.set(r.day, []); byDay.get(r.day).push(r['r' + h]); }
  const avg = new Map([...byDay].map(([d, a]) => [d, a.reduce((x, y) => x + y, 0) / a.length]));
  for (const r of rows) r['x' + h] = r['r' + h] - avg.get(r.day);
}
console.log(`stocks ${used}, stock-days ${rows.length}. Returns are EXCESS over the same-day average of all stocks.\n`);
const mean = (a) => a.reduce((x, y) => x + y, 0) / (a.length || 1);
const med = (a) => { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1] ?? 0; };
const sd = (a) => { const m = mean(a); return Math.sqrt(mean(a.map((x) => (x - m) ** 2))); };
const show = (label, list) => {
  if (list.length < 40) return console.log(label.padEnd(46), `n=${String(list.length).padStart(5)} (too few)`);
  const cells = HZ.map((h) => {
    const x = list.map((r) => r['x' + h]);
    const m = mean(x), se = (1.96 * sd(x)) / Math.sqrt(x.length);
    return `${h}d ${m >= 0 ? '+' : ''}${m.toFixed(2)}% (+/-${se.toFixed(2)}) med ${med(x).toFixed(2)}`;
  });
  console.log(label.padEnd(46), `n=${String(list.length).padStart(5)} | ${cells.join(' | ')}`);
};
show('ALL stock-days (baseline, near 0)', rows);
console.log('\n== Late: the day it is already a big gainer ==');
show('up >= 5% on RVOL >= 2', rows.filter((r) => r.up >= 5 && r.rvol >= 2));
console.log('\n== Early: volume wakes up, price only just starting ==');
show('RVOL >= 2, up 1-3%', rows.filter((r) => r.rvol >= 2 && r.up >= 1 && r.up < 3));
show('RVOL >= 2, up 1-3%, previous 5 days quiet', rows.filter((r) => r.rvol >= 2 && r.up >= 1 && r.up < 3 && r.quiet));
show('RVOL >= 3, up 1-4%, closed in top 30% of day', rows.filter((r) => r.rvol >= 3 && r.up >= 1 && r.up < 4 && r.closePos >= 0.7));
show('RVOL >= 3, up 1-4%, top 30%, above 50-day, quiet', rows.filter((r) => r.rvol >= 3 && r.up >= 1 && r.up < 4 && r.closePos >= 0.7 && r.above50 && r.quiet));
console.log('\n== Parts on their own ==');
show('RVOL >= 2 only', rows.filter((r) => r.rvol >= 2));
show('RVOL >= 3 only', rows.filter((r) => r.rvol >= 3));
show('up 1-3% only', rows.filter((r) => r.up >= 1 && r.up < 3));
console.log('\n== Mirror (same early signal, price DOWN) ==');
show('RVOL >= 2, down 1-3%', rows.filter((r) => r.rvol >= 2 && r.up <= -1 && r.up > -3));
console.log('\n(+/- is a 95% margin that assumes independent cases; stocks move together, so the true margin is wider.)');
