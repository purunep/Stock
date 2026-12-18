// Second, stronger test of "catch a mover early": 2 YEARS of hourly bars (about 500 trading days,
// several market moods), not 60 days. The clock is frozen at the end of the first trading hour
// (10:30 ET; Yahoo labels that first hourly bar 9:30). Known by then: the first hour's volume against the same stock's first hours over the
// previous 10 days (RVOL), how far the price has moved since yesterday's close and since the open,
// and where it closed inside the first hour's range. We then look at 10:30 -> close.
//
// Every return is shown as EXCESS: minus the average return of all the stocks that same day, so a
// market-wide rally or sell-off cannot make a rule look good or bad. That is the part that counts:
// does the rule pick stocks that do better than the others on the same day?
//   node scripts/eval-early-movers-2y.mjs
const BASKET = ['AAPL','MSFT','NVDA','AMZN','GOOGL','META','TSLA','AMD','INTC','IBM','JPM','BAC','XOM','CVX','JNJ','PFE','KO','PEP','WMT','COST','DIS','NFLX','BA','CAT','GE','F','T','VZ','PLTR','UBER','SHOP','CRM','ORCL','ADBE','QCOM','MU','SBUX','NKE','MRK',
  'RIOT','MARA','PLUG','SOFI','RIVN','LCID','NIO','DKNG','ROKU','SNAP','PINS','AFRM','UPST','CVNA','HOOD','COIN','MSTR','AI','SOUN','IONQ','RKLB','CELH','ENPH','RUN','CHPT','BBAI','GME','AMC','SAVA','NVAX','MRNA','OPEN','LMND','AVGO','SMCI','ARM','DELL','ANET','PANW','CRWD','SNOW','DDOG','NET','ZS','TTD','APP','U','PATH','RBLX','LYFT','ABNB','DASH','SQ','PYPL','V','MA'];
const H = { 'User-Agent': 'Mozilla/5.0' };

// New York wall-clock parts for a UTC timestamp. Yahoo's meta.gmtoffset is TODAY's offset (-5 h in
// winter) and is wrong for the other half of a two-year range, so the real zone is applied per bar.
const NY = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
function nyParts(t) {
  const p = Object.fromEntries(NY.formatToParts(new Date(t * 1000)).map((x) => [x.type, x.value]));
  return { day: Number(p.year) * 10000 + Number(p.month) * 100 + Number(p.day), min: Number(p.hour) * 60 + Number(p.minute) };
}

async function hourly(sym) {
  const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${sym}?range=2y&interval=1h&includePrePost=false`, { headers: H });
  if (!r.ok) throw new Error(sym + ' ' + r.status);
  const j = (await r.json()).chart.result[0];
  const q = j.indicators.quote[0];
  const days = new Map();
  j.timestamp.forEach((t, i) => {
    if (q.close[i] == null || q.open[i] == null || q.high[i] == null || q.low[i] == null) return;
    const { day: d, min } = nyParts(t);
    if (!days.has(d)) days.set(d, []);
    days.get(d).push({ min, o: q.open[i], h: q.high[i], l: q.low[i], c: q.close[i], v: q.volume[i] || 0 });
  });
  return [...days.entries()].sort((a, b) => a[0] - b[0]).map(([d, bars]) => ({ d, bars: bars.sort((a, b) => a.min - b.min) })).filter((x) => x.bars.length >= 5 && x.bars[0].min === 570);
}

const rows = [];
let used = 0;
for (const sym of BASKET) {
  let s; try { s = await hourly(sym); } catch { continue; }
  if (s.length < 200) continue;
  used++;
  for (let k = 11; k < s.length; k++) {
    const day = s[k], prev = s[k - 1];
    const b0 = day.bars[0];
    const hist = s.slice(k - 10, k).map((x) => x.bars[0].v).filter((v) => v > 0);
    if (hist.length < 6 || !b0.v) continue;
    const price = b0.c;
    const prevClose = prev.bars.at(-1).c;
    const range = b0.h - b0.l;
    rows.push({
      sym, d: day.d,
      rvol: b0.v / (hist.reduce((a, v) => a + v, 0) / hist.length),
      sinceClose: (price / prevClose - 1) * 100,
      sinceOpen: (price / b0.o - 1) * 100,
      closePos: range > 0 ? (price - b0.l) / range : 0.5,
      ret: (day.bars.at(-1).c / price - 1) * 100,
    });
  }
}
// excess return vs the same-day average across stocks
const byDay = new Map();
for (const r of rows) { if (!byDay.has(r.d)) byDay.set(r.d, []); byDay.get(r.d).push(r.ret); }
const dayAvg = new Map([...byDay].map(([d, a]) => [d, a.reduce((x, y) => x + y, 0) / a.length]));
for (const r of rows) r.ex = r.ret - dayAvg.get(r.d);
const days = new Set(rows.map((r) => r.d)).size;
console.log(`stocks ${used}, trading days ${days}, stock-days ${rows.length}. Check time: end of the first hour. Returns: 10:30 -> close, EXCESS over the same-day average.\n`);

const mean = (a) => a.reduce((x, y) => x + y, 0) / (a.length || 1);
const med = (a) => { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1] ?? 0; };
const sd = (a) => { const m = mean(a); return Math.sqrt(mean(a.map((x) => (x - m) ** 2))); };
const line = (label, list) => {
  if (list.length < 30) return console.log(label.padEnd(50), `n=${String(list.length).padStart(5)} (too few to judge)`);
  const ex = list.map((x) => x.ex);
  const se = sd(ex) / Math.sqrt(list.length);
  const beat = list.filter((x) => x.ex > 0).length / list.length;
  const big = list.filter((x) => x.ret < -3).length / list.length;
  console.log(label.padEnd(50), `n=${String(list.length).padStart(5)} | beat the day ${(beat * 100).toFixed(1).padStart(5)}% | excess avg ${mean(ex).toFixed(2).padStart(6)}% (+/-${(1.96 * se).toFixed(2)}) | median ${med(ex).toFixed(2).padStart(6)}% | lose>3% ${(big * 100).toFixed(1).padStart(5)}%`);
};
line('ALL stock-days (baseline: should be near 0)', rows);
console.log('\n== Late: already a top gainer at 10:30 ==');
line('up >= 5% since yesterday', rows.filter((x) => x.sinceClose >= 5));
line('up >= 5% and RVOL >= 3', rows.filter((x) => x.sinceClose >= 5 && x.rvol >= 3));
console.log('\n== Early: volume is waking up, price has only just started ==');
line('RVOL >= 3, up 0.5-3%', rows.filter((x) => x.rvol >= 3 && x.sinceClose >= 0.5 && x.sinceClose < 3));
line('RVOL >= 2, up 0.5-3%, above the open', rows.filter((x) => x.rvol >= 2 && x.sinceClose >= 0.5 && x.sinceClose < 3 && x.sinceOpen > 0));
line('RVOL >= 2, up 0.5-3%, closing in top 30% of hour', rows.filter((x) => x.rvol >= 2 && x.sinceClose >= 0.5 && x.sinceClose < 3 && x.closePos >= 0.7));
line('RVOL >= 3, up 1-4%, above open, top 30% of hour', rows.filter((x) => x.rvol >= 3 && x.sinceClose >= 1 && x.sinceClose < 4 && x.sinceOpen > 0 && x.closePos >= 0.7));
console.log('\n== Parts on their own ==');
line('RVOL >= 3 only', rows.filter((x) => x.rvol >= 3));
line('RVOL >= 2 only', rows.filter((x) => x.rvol >= 2));
line('up 1-3% since yesterday only', rows.filter((x) => x.sinceClose >= 1 && x.sinceClose < 3));
line('closing in top 30% of the first hour only', rows.filter((x) => x.closePos >= 0.7));
console.log('\n== Mirror: the same early signal pointing DOWN (does the idea work at all?) ==');
line('RVOL >= 2, down 0.5-3%, below the open', rows.filter((x) => x.rvol >= 2 && x.sinceClose <= -0.5 && x.sinceClose > -3 && x.sinceOpen < 0));
console.log('\n(+/- is a 95% margin that assumes independent cases; stocks move together, so the true margin is wider.)');
