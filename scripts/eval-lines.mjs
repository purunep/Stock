// Which automatic chart lines help a buy/sell decision? 10 years of daily bars, 39 stocks.
// For each line, the "state" each day is bullish (price above / trend up) or bearish. We report:
//   - next-20-day return when bullish vs bearish (does the state predict anything?)
//   - holding only while bullish vs buy-and-hold: average return per year and worst drawdown
//     (does the line help manage risk, even if it doesn't predict?)
// No look-ahead: today's state uses data up to today's close, the position is taken next day.
//   node scripts/eval-lines.mjs
import { sma, ema, atr } from '../server/src/indicators.js';

const BASKET = ['AAPL','MSFT','NVDA','AMZN','GOOGL','META','TSLA','AMD','INTC','IBM','JPM','BAC','XOM','CVX','JNJ','PFE','KO','PEP','WMT','COST','DIS','NFLX','BA','CAT','GE','F','T','VZ','PLTR','UBER','SHOP','CRM','ORCL','ADBE','QCOM','MU','SBUX','NKE','MRK'];
const get = async (sym) => {
  const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${sym}?range=10y&interval=1d`, { headers: { 'User-Agent': 'Mozilla/5.0' } });
  if (!r.ok) throw new Error(sym);
  const j = (await r.json()).chart.result[0];
  const q = j.indicators.quote[0];
  return j.timestamp.map((t, i) => ({ time: t, open: q.open[i], high: q.high[i], low: q.low[i], close: q.close[i] })).filter((b) => b.close != null && b.high != null && b.low != null);
};

// ATR trailing stop ("chandelier"): long while close stays above highest close - k*ATR.
function chandelier(b, n = 22, k = 3) {
  const out = new Array(b.length).fill(null);
  const tr = b.map((x, i) => (i ? Math.max(x.high - x.low, Math.abs(x.high - b[i - 1].close), Math.abs(x.low - b[i - 1].close)) : x.high - x.low));
  let a = null, long = true, stop = null;
  for (let i = 0; i < b.length; i++) {
    a = i < 14 ? null : a == null ? tr.slice(1, 15).reduce((s, v) => s + v, 0) / 14 : (a * 13 + tr[i]) / 14;
    if (a == null || i < n) continue;
    const hh = Math.max(...b.slice(i - n + 1, i + 1).map((x) => x.close));
    const ll = Math.min(...b.slice(i - n + 1, i + 1).map((x) => x.close));
    if (long) {
      stop = Math.max(stop ?? -Infinity, hh - k * a);
      if (b[i].close < stop) { long = false; stop = ll + k * a; }
    } else {
      stop = Math.min(stop ?? Infinity, ll + k * a);
      if (b[i].close > stop) { long = true; stop = hh - k * a; }
    }
    out[i] = long;
  }
  return out;
}

const LINES = {
  'Price vs 200-day SMA': (b, c) => { const s = sma(c, 200); return c.map((v, i) => (s[i] == null ? null : v > s[i])); },
  'Price vs 50-day SMA': (b, c) => { const s = sma(c, 50); return c.map((v, i) => (s[i] == null ? null : v > s[i])); },
  '50 above 200 (cross)': (b, c) => { const a = sma(c, 50), z = sma(c, 200); return c.map((_, i) => (a[i] == null || z[i] == null ? null : a[i] > z[i])); },
  'EMA 20 above EMA 50': (b, c) => { const a = ema(c, 20), z = ema(c, 50); return c.map((_, i) => (a[i] == null || z[i] == null ? null : a[i] > z[i])); },
  'ATR trailing stop (22, 3)': (b) => chandelier(b),
  '20-day high/low channel': (b) => {
    const out = new Array(b.length).fill(null); let st = null;
    for (let i = 20; i < b.length; i++) {
      const hh = Math.max(...b.slice(i - 20, i).map((x) => x.high)), ll = Math.min(...b.slice(i - 20, i).map((x) => x.low));
      if (b[i].close > hh) st = true; else if (b[i].close < ll) st = false;
      out[i] = st;
    }
    return out;
  },
};

const res = Object.fromEntries(Object.keys(LINES).map((k) => [k, { bull: [], bear: [], inRet: [], ddIn: [], ddHold: [], cagrIn: [], cagrHold: [], timeIn: [] }]));
let used = 0;
for (const sym of BASKET) {
  let b; try { b = await get(sym); } catch { continue; }
  if (b.length < 600) continue;
  used++;
  const c = b.map((x) => x.close);
  for (const [name, fn] of Object.entries(LINES)) {
    const st = fn(b, c);
    const r = res[name];
    // prediction view
    for (let i = 250; i + 20 < b.length; i++) if (st[i] != null) (st[i] ? r.bull : r.bear).push(c[i + 20] / c[i] - 1);
    // strategy view from day 250: in the stock the day after a bullish close, out after a bearish one
    let eqIn = 1, eqHold = 1, peakIn = 1, peakHold = 1, ddIn = 0, ddHold = 0, days = 0, inDays = 0;
    for (let i = 251; i < b.length; i++) {
      const d = c[i] / c[i - 1] - 1;
      eqHold *= 1 + d;
      if (st[i - 1]) { eqIn *= 1 + d; inDays++; }
      days++;
      peakIn = Math.max(peakIn, eqIn); peakHold = Math.max(peakHold, eqHold);
      ddIn = Math.min(ddIn, eqIn / peakIn - 1); ddHold = Math.min(ddHold, eqHold / peakHold - 1);
    }
    const yrs = days / 252;
    r.cagrIn.push(eqIn ** (1 / yrs) - 1); r.cagrHold.push(eqHold ** (1 / yrs) - 1);
    r.ddIn.push(ddIn); r.ddHold.push(ddHold); r.timeIn.push(inDays / days);
  }
}
const mean = (a) => a.reduce((x, y) => x + y, 0) / (a.length || 1);
const median = (a) => { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; };
const p = (v) => (v * 100).toFixed(1) + '%';
console.log(`stocks ${used}. 20-day return after a bullish vs bearish state, then "hold only while bullish" vs buy-and-hold (medians across stocks).\n`);
console.log('line'.padEnd(28), '| bull 20d avg | bear 20d avg | gap  | time in | yearly ret: line / hold | worst drop: line / hold');
for (const [k, r] of Object.entries(res)) {
  console.log(
    k.padEnd(28), '|', p(mean(r.bull)).padStart(10), '  |', p(mean(r.bear)).padStart(10), '  |', ((mean(r.bull) - mean(r.bear)) * 100).toFixed(2).padStart(5),
    '|', p(median(r.timeIn)).padStart(6), ' |', p(median(r.cagrIn)).padStart(7), '/', p(median(r.cagrHold)).padStart(6), '        |', p(median(r.ddIn)).padStart(7), '/', p(median(r.ddHold)).padStart(7),
  );
}
