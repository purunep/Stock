// How much of a normal day's volume has traded by each time of day? Measured from 60 days of
// 5-minute bars for about 90 stocks. A stock that has traded 20% of its normal day's volume by
// 10:00 is on a normal pace if the typical curve says 20% is done by then; the list ranks stocks by
// how far ahead of that pace they are, not by raw volume.   node scripts/eval-volume-curve.mjs
const BASKET = ['AAPL','MSFT','NVDA','AMZN','GOOGL','META','TSLA','AMD','INTC','IBM','JPM','BAC','XOM','CVX','JNJ','PFE','KO','PEP','WMT','COST','DIS','NFLX','BA','CAT','GE','F','T','VZ','PLTR','UBER','SHOP','CRM','ORCL','ADBE','QCOM','MU','SBUX','NKE','MRK',
  'RIOT','MARA','PLUG','SOFI','RIVN','LCID','NIO','DKNG','ROKU','SNAP','PINS','AFRM','UPST','CVNA','HOOD','COIN','MSTR','AI','SOUN','IONQ','RKLB','CELH','ENPH','RUN','CHPT','BBAI','GME','AMC','SAVA','NVAX','MRNA','OPEN','LMND','AVGO','SMCI','ARM','DELL','ANET','PANW','CRWD','SNOW','DDOG','NET','ZS','TTD','APP','U','PATH','RBLX','LYFT','ABNB','DASH','SQ','PYPL','V','MA'];
const H = { 'User-Agent': 'Mozilla/5.0' };
const NY = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
const ny = (t) => { const p = Object.fromEntries(NY.formatToParts(new Date(t * 1000)).map((x) => [x.type, x.value])); return { day: +p.year * 10000 + +p.month * 100 + +p.day, min: +p.hour * 60 + +p.minute }; };

const STEPS = [5, 15, 30, 45, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330, 360, 390]; // minutes after 9:30
const acc = new Map(STEPS.map((s) => [s, []]));
let used = 0, dayCount = 0;
for (const sym of BASKET) {
  let j; try {
    const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${sym}?range=60d&interval=5m&includePrePost=false`, { headers: H });
    if (!r.ok) continue;
    j = (await r.json()).chart.result[0];
  } catch { continue; }
  const q = j.indicators.quote[0];
  const days = new Map();
  j.timestamp.forEach((t, i) => {
    const v = q.volume[i];
    if (v == null) return;
    const { day, min } = ny(t);
    if (min < 570 || min >= 960) return; // regular session only
    if (!days.has(day)) days.set(day, []);
    days.get(day).push({ m: min - 570, v });
  });
  let any = false;
  for (const bars of days.values()) {
    const total = bars.reduce((a, b) => a + b.v, 0);
    if (bars.length < 70 || total <= 0) continue; // skip half days and gaps
    any = true; dayCount++;
    for (const s of STEPS) acc.get(s).push(bars.filter((b) => b.m < s).reduce((a, b) => a + b.v, 0) / total);
  }
  if (any) used++;
}
const med = (a) => { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; };
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
console.log(`stocks ${used}, full trading days ${dayCount}\n`);
console.log('minutes after 9:30 | clock (ET) | share of the day\'s volume traded so far: median / mean');
const out = [];
for (const s of STEPS) {
  const a = acc.get(s);
  const hh = 9 + Math.floor((30 + s) / 60), mm = (30 + s) % 60;
  console.log(String(s).padStart(18), '|', `${hh}:${String(mm).padStart(2, '0')}`.padStart(10), '|', (med(a) * 100).toFixed(1).padStart(5) + '% /', (mean(a) * 100).toFixed(1).padStart(5) + '%');
  out.push([s, Math.round(med(a) * 1000) / 1000]);
}
console.log('\nCURVE =', JSON.stringify([[0, 0], ...out]));
