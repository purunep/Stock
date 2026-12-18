// Can a stock that is STARTING to move be spotted early, before it is a top gainer?
//
// For every stock and every one of the last ~60 trading days we freeze the clock at CHECK_MIN
// minutes after the open (default 30, so 10:00 ET) and look only at what was known by then:
//   - how far the price has moved since the open, and since yesterday's close
//   - volume so far against the same stock's volume over the same minutes on earlier days (RVOL)
//   - whether it is breaking above the high of the first 15 minutes
//   - whether the move is steady (price held above its volume-weighted average) or spiky
// Then we look at what happened AFTER that moment: the rest of the day and the close.
//
// "Early" means the stock is still cheap to catch: not yet up much. We report, for each rule, how many
// cases, how often the price was higher at the close, the average and typical (median) return from the
// check time, and the share that lost more than 3%. Everything is compared with all other stock-days.
//   node scripts/eval-early-movers.mjs
const CHECK_MIN = Number(process.env.CHECK_MIN || 30);
const BASKET = ['AAPL','MSFT','NVDA','AMZN','GOOGL','META','TSLA','AMD','INTC','IBM','JPM','BAC','XOM','CVX','JNJ','PFE','KO','PEP','WMT','COST','DIS','NFLX','BA','CAT','GE','F','T','VZ','PLTR','UBER','SHOP','CRM','ORCL','ADBE','QCOM','MU','SBUX','NKE','MRK',
  'RIOT','MARA','PLUG','SOFI','RIVN','LCID','NIO','DKNG','ROKU','SNAP','PINS','AFRM','UPST','CVNA','HOOD','COIN','MSTR','AI','SOUN','IONQ','RKLB','CELH','ENPH','RUN','CHPT','BBAI','GME','AMC','SAVA','NVAX','MRNA','OPEN','LMND','AVGO','SMCI','ARM','DELL','ANET','PANW','CRWD','SNOW','DDOG','NET','ZS','TTD','APP','U','PATH','RBLX','LYFT','ABNB','DASH','SQ','PYPL','V','MA'];

const H = { 'User-Agent': 'Mozilla/5.0' };
async function bars(sym) {
  const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${sym}?range=60d&interval=5m&includePrePost=false`, { headers: H });
  if (!r.ok) throw new Error(sym + ' ' + r.status);
  const j = (await r.json()).chart.result[0];
  const q = j.indicators.quote[0];
  const off = j.meta.gmtoffset || 0;
  const out = [];
  j.timestamp.forEach((t, i) => {
    if (q.close[i] == null || q.high[i] == null || q.low[i] == null || q.open[i] == null) return;
    const local = t + off;
    out.push({ t, day: Math.floor(local / 86400), min: Math.floor((local % 86400) / 60), o: q.open[i], h: q.high[i], l: q.low[i], c: q.close[i], v: q.volume[i] || 0 });
  });
  return out;
}

const cases = []; // one per stock-day
let used = 0;
for (const sym of BASKET) {
  let b; try { b = await bars(sym); } catch { continue; }
  const byDay = new Map();
  for (const x of b) { if (!byDay.has(x.day)) byDay.set(x.day, []); byDay.get(x.day).push(x); }
  const days = [...byDay.keys()].sort((a, c) => a - c);
  if (days.length < 25) continue;
  used++;
  const open570 = (d) => byDay.get(d).filter((x) => x.min >= 570); // regular session from 9:30 local
  const sessions = days.map((d) => ({ d, bars: open570(d) })).filter((s) => s.bars.length >= 60);
  for (let k = 12; k < sessions.length; k++) {
    const s = sessions[k], prev = sessions[k - 1];
    const upTo = s.bars.filter((x) => x.min < 570 + CHECK_MIN);
    const after = s.bars.filter((x) => x.min >= 570 + CHECK_MIN);
    if (upTo.length < CHECK_MIN / 5 - 1 || after.length < 20) continue;
    const open = s.bars[0].o;
    const price = upTo.at(-1).c;
    const prevClose = prev.bars.at(-1).c;
    const volSoFar = upTo.reduce((a, x) => a + x.v, 0);
    // same-minutes volume on the previous 10 sessions
    const hist = sessions.slice(Math.max(0, k - 10), k).map((q) => q.bars.filter((x) => x.min < 570 + CHECK_MIN).reduce((a, x) => a + x.v, 0)).filter((v) => v > 0);
    if (hist.length < 5 || !volSoFar) continue;
    const rvol = volSoFar / (hist.reduce((a, v) => a + v, 0) / hist.length);
    const first15 = s.bars.filter((x) => x.min < 585);
    const hi15 = Math.max(...first15.map((x) => x.h));
    let pv = 0, vv = 0;
    for (const x of upTo) { const tp = (x.h + x.l + x.c) / 3; pv += tp * x.v; vv += x.v; }
    const vwap = vv ? pv / vv : price;
    const lastClose = after.at(-1).c;
    const hiAfter = Math.max(...after.map((x) => x.h)), loAfter = Math.min(...after.map((x) => x.l));
    cases.push({
      sym,
      sinceOpen: (price / open - 1) * 100,
      sinceClose: (price / prevClose - 1) * 100,
      rvol,
      breakout: price > hi15,
      aboveVwap: price > vwap,
      ret: (lastClose / price - 1) * 100,           // from the check time to the close
      maxUp: (hiAfter / price - 1) * 100,            // best price available afterwards
      maxDown: (loAfter / price - 1) * 100,          // worst price afterwards
    });
  }
}
console.log(`stocks ${used}, stock-days ${cases.length}, check time ${CHECK_MIN} min after the open\n`);

const mean = (a) => a.reduce((x, y) => x + y, 0) / (a.length || 1);
const med = (a) => { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1] ?? 0; };
const line = (label, list) => {
  if (list.length < 20) return console.log(label.padEnd(54), `n=${String(list.length).padStart(5)} (too few)`);
  const up = list.filter((x) => x.ret > 0).length / list.length;
  const big = list.filter((x) => x.ret < -3).length / list.length;
  const hit = list.filter((x) => x.maxUp >= 2).length / list.length;
  console.log(label.padEnd(54), `n=${String(list.length).padStart(5)} | up at close ${(up * 100).toFixed(1).padStart(5)}% | avg ${mean(list.map((x) => x.ret)).toFixed(2).padStart(6)}% | median ${med(list.map((x) => x.ret)).toFixed(2).padStart(6)}% | lose >3% ${(big * 100).toFixed(1).padStart(5)}% | touch +2% ${(hit * 100).toFixed(1).padStart(5)}%`);
};

line('ALL stock-days (the baseline)', cases);
console.log('\n== Already a top gainer by this time (late: this is what the current list shows) ==');
line('up >= 5% since yesterday', cases.filter((x) => x.sinceClose >= 5));
line('up >= 8% since yesterday', cases.filter((x) => x.sinceClose >= 8));
console.log('\n== EARLY: volume wakes up while the price has barely moved ==');
line('RVOL >= 3, up < 2% since yesterday', cases.filter((x) => x.rvol >= 3 && x.sinceClose < 2 && x.sinceClose > -1));
line('RVOL >= 3, up 1-3% since yesterday', cases.filter((x) => x.rvol >= 3 && x.sinceClose >= 1 && x.sinceClose < 3));
line('RVOL >= 2, up 1-3%, above VWAP', cases.filter((x) => x.rvol >= 2 && x.sinceClose >= 1 && x.sinceClose < 3 && x.aboveVwap));
line('RVOL >= 2, up 1-3%, above VWAP, breaking first-15-min high', cases.filter((x) => x.rvol >= 2 && x.sinceClose >= 1 && x.sinceClose < 3 && x.aboveVwap && x.breakout));
line('RVOL >= 3, up 1-4%, above VWAP, breakout', cases.filter((x) => x.rvol >= 3 && x.sinceClose >= 1 && x.sinceClose < 4 && x.aboveVwap && x.breakout));
console.log('\n== Parts of the signal on their own ==');
line('RVOL >= 3 only', cases.filter((x) => x.rvol >= 3));
line('breaking first-15-min high only', cases.filter((x) => x.breakout));
line('above VWAP only', cases.filter((x) => x.aboveVwap));
line('up 1-3% since yesterday only', cases.filter((x) => x.sinceClose >= 1 && x.sinceClose < 3));
console.log('\n== Opposite side, for comparison: same setup but falling ==');
line('RVOL >= 3, down 1-3%, below VWAP', cases.filter((x) => x.rvol >= 3 && x.sinceClose <= -1 && x.sinceClose > -3 && !x.aboveVwap));
