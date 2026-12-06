// Do the auto-detected support / resistance zones actually hold? Walk-forward on 10 years of
// daily bars for a basket of stocks: on each test day, detect zones from past bars only, take
// the nearest support below (or resistance above) the price, and watch what happens when price
// next touches it. A "hold" = price moves 1 ATR away from the zone before closing 0.5 ATR
// through it. Compared with CONTROL levels: the same zone shifted 0.7-1.5 ATR to a random
// price, tested the same way. If real zones beat control levels, they carry information.
//   node scripts/eval-levels.mjs
import { supportResistance } from '../server/src/levels.js';
import { atr } from '../server/src/indicators.js';

const BASKET = ['AAPL','MSFT','NVDA','AMZN','GOOGL','META','TSLA','AMD','INTC','IBM','JPM','BAC','XOM','CVX','JNJ','PFE','KO','PEP','WMT','COST','DIS','NFLX','BA','CAT','GE','F','T','VZ','PLTR','UBER','SHOP','CRM','ORCL','ADBE','QCOM','MU','SBUX','NKE','MRK'];
const get = async (sym) => {
  const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${sym}?range=10y&interval=1d`, { headers: { 'User-Agent': 'Mozilla/5.0' } });
  if (!r.ok) throw new Error(sym);
  const j = (await r.json()).chart.result[0];
  const q = j.indicators.quote[0];
  return j.timestamp.map((t, i) => ({ time: t, open: q.open[i], high: q.high[i], low: q.low[i], close: q.close[i], volume: q.volume[i] || 0 })).filter((b) => b.close != null && b.high != null && b.low != null && b.open != null);
};
let seed = 12345;
const rnd = () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

const WAIT = 15, FOLLOW = 5;
// side: 'support' (price above the zone, expect a bounce up) | 'resistance' (mirror)
function outcome(bars, i, z, a, side) {
  const sgn = side === 'support' ? 1 : -1;
  const touchEdge = side === 'support' ? z.hi : z.lo;
  for (let j = i + 1; j <= Math.min(i + WAIT, bars.length - 1); j++) {
    const touched = side === 'support' ? bars[j].low <= touchEdge : bars[j].high >= touchEdge;
    if (!touched) continue;
    // if it gapped straight through, that's a break, not a bounce
    for (let k = j; k <= Math.min(j + FOLLOW, bars.length - 1); k++) {
      const through = side === 'support' ? bars[k].close < z.lo - 0.5 * a : bars[k].close > z.hi + 0.5 * a;
      if (through) return 'break';
      const away = side === 'support' ? bars[k].high >= touchEdge + a : bars[k].low <= touchEdge - a;
      if (away) return 'hold';
    }
    return 'drift';
  }
  return 'none'; // never touched
}

const tally = () => ({ hold: 0, break: 0, drift: 0, none: 0 });
const real = { support: tally(), resistance: tally() };
const ctrl = { support: tally(), resistance: tally() };
const byStr = { weak: tally(), medium: tally(), strong: tally() };
let days = 0;
for (const sym of BASKET) {
  let b; try { b = await get(sym); } catch { continue; }
  for (let i = 300; i + WAIT + FOLLOW < b.length; i += 3) {
    const hist = b.slice(0, i + 1);
    const a = atr(hist, 14);
    const price = b[i].close;
    const sr = supportResistance(hist.slice(-500), price, a);
    if (!sr) continue;
    days++;
    for (const side of ['support', 'resistance']) {
      const z = side === 'support' ? sr.support : sr.resistance;
      if (!z) continue;
      const dist = Math.abs(z.mid - price) / a;
      if (dist < 0.4 || dist > 4) continue;
      const o = outcome(b, i, z, a, side);
      real[side][o]++;
      byStr[z.touches >= 4 ? 'strong' : z.touches === 3 ? 'medium' : 'weak'][o]++;
      // control: same width, centre moved 0.7-1.5 ATR toward or away from the price, same side of the price
      const shift = (0.7 + rnd() * 0.8) * a * (rnd() < 0.5 ? 1 : -1);
      let mid = z.mid + shift;
      const w = (z.hi - z.lo) / 2;
      const okSide = side === 'support' ? mid - w > 0 && mid + w < price : mid - w > price;
      if (!okSide) mid = z.mid - shift;
      const cz = { lo: mid - w, hi: mid + w, mid };
      if (side === 'support' ? cz.hi >= price : cz.lo <= price) continue;
      ctrl[side][outcome(b, i, cz, a, side)]++;
    }
  }
}
const pct = (x, t) => (t ? ((x / t) * 100).toFixed(1) + '%' : '-');
const show = (label, t) => {
  const touched = t.hold + t.break + t.drift;
  const decided = t.hold + t.break;
  console.log(label.padEnd(26), `touched ${String(touched).padStart(5)}`, `| hold ${pct(t.hold, touched).padStart(6)}`, `break ${pct(t.break, touched).padStart(6)}`, `drift ${pct(t.drift, touched).padStart(6)}`, `| hold of decided ${pct(t.hold, decided).padStart(6)}`, `| touch rate ${pct(touched, touched + t.none)}`);
};
console.log('test days', days);
console.log('\n== Real zones vs control levels (same test) ==');
show('support  (real)', real.support); show('support  (control)', ctrl.support);
show('resistance (real)', real.resistance); show('resistance (control)', ctrl.resistance);
console.log('\n== By number of touches: weak=2, medium=3, strong=4+ (real, both sides) ==');
for (const k of ['weak', 'medium', 'strong']) show(k, byStr[k]);
