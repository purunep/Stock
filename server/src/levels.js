// Automatic support / resistance zones from daily bars.
//
// A level is a price where the stock turned around more than once. Method:
//   1. Find swing highs and lows (a bar whose high/low beats the WING bars on each side).
//   2. Merge pivots that sit close together (within about half a typical daily range) into
//      one zone; the more times price turned there, the stronger the zone.
//   3. Recent turns count more (half-life HALF_LIFE days).
//   4. Keep the nearest few zones above the price (resistance) and below it (support).
//
// This describes where price turned before. It does not promise it will turn there again:
// scripts/eval-levels.mjs measures how often a touch of a zone held vs a random level.

const WING = 4; // bars on each side that a swing high/low must beat
const HALF_LIFE = 150; // trading days: a turn this old counts half as much
const MIN_TOUCHES = 2;
const MAX_PER_SIDE = 2; // nearest two each way: more turns the chart into stripes
const MAX_WIDTH_ATR = 1.6; // a zone is at most this many typical daily ranges wide

/** Swing highs and lows: { i, price, kind: 'high' | 'low' }. */
export function pivots(bars, wing = WING) {
  const out = [];
  for (let i = wing; i < bars.length - wing; i++) {
    let hi = true;
    let lo = true;
    for (let k = 1; k <= wing; k++) {
      if (!(bars[i].high > bars[i - k].high && bars[i].high >= bars[i + k].high)) hi = false;
      if (!(bars[i].low < bars[i - k].low && bars[i].low <= bars[i + k].low)) lo = false;
      if (!hi && !lo) break;
    }
    if (hi) out.push({ i, price: bars[i].high, kind: 'high' });
    if (lo) out.push({ i, price: bars[i].low, kind: 'low' });
  }
  return out;
}

/**
 * @param bars   daily OHLC bars, oldest first
 * @param price  current price
 * @param a      ATR (typical daily range) in price units
 * @returns { zones, support, resistance } or null when there isn't enough history
 */
export function supportResistance(bars, price, a, { maxPerSide = MAX_PER_SIDE, minTouches = MIN_TOUCHES } = {}) {
  if (!bars || bars.length < 60 || !a || !price) return null;
  const n = bars.length;
  const pts = pivots(bars)
    .map((p) => ({ ...p, w: 0.5 ** ((n - 1 - p.i) / HALF_LIFE) }))
    .sort((x, y) => x.price - y.price);
  if (pts.length < minTouches) return { zones: [], support: null, resistance: null };

  // Merge pivots whose price is within `tol` of the running cluster centre.
  const tol = Math.max(0.5 * a, price * 0.004);
  const clusters = [];
  for (const p of pts) {
    const c = clusters[clusters.length - 1];
    // also cap a zone's width, so a run of nearby turns doesn't merge into one huge band
    if (c && p.price - c.centre <= tol && p.price - c.pts[0].price <= MAX_WIDTH_ATR * a) {
      c.pts.push(p);
      c.centre = c.pts.reduce((s, q) => s + q.price * q.w, 0) / c.pts.reduce((s, q) => s + q.w, 0);
    } else {
      clusters.push({ pts: [p], centre: p.price });
    }
  }

  const zones = [];
  for (const c of clusters) {
    if (c.pts.length < minTouches) continue;
    // Band = the middle half of the turns' prices, so one stray pivot doesn't widen it, and at
    // most 0.6 ATR wide so it reads as a level, not a block.
    const ps = c.pts.map((p) => p.price).sort((x, y) => x - y);
    const q = (f) => ps[Math.min(ps.length - 1, Math.max(0, Math.round(f * (ps.length - 1))))];
    const half = Math.min(0.3 * a, Math.max(0.12 * a, (q(0.75) - q(0.25)) / 2));
    const mid = c.centre;
    const touches = c.pts.length;
    const last = Math.max(...c.pts.map((p) => p.i));
    const highs = c.pts.filter((p) => p.kind === 'high').length;
    zones.push({
      lo: mid - half,
      hi: mid + half,
      mid,
      touches,
      score: c.pts.reduce((s, p) => s + p.w, 0),
      // a level that has been both a ceiling and a floor ("flipped") is usually the stronger kind
      flipped: highs > 0 && highs < touches,
      daysSinceTouch: n - 1 - last,
    });
  }

  const reach = Math.max(10 * a, price * 0.1);
  const enriched = zones
    .filter((z) => Math.abs(z.mid - price) <= reach)
    .map((z) => {
      const role = price > z.hi ? 'support' : price < z.lo ? 'resistance' : 'at';
      const edge = role === 'support' ? z.hi : role === 'resistance' ? z.lo : price;
      return { ...z, role, distancePct: ((edge - price) / price) * 100 };
    });

  const below = enriched.filter((z) => z.role === 'support').sort((x, y) => y.mid - x.mid).slice(0, maxPerSide);
  const above = enriched.filter((z) => z.role === 'resistance').sort((x, y) => x.mid - y.mid).slice(0, maxPerSide);
  const at = enriched.filter((z) => z.role === 'at');
  const keep = [...below, ...at, ...above].sort((x, y) => y.mid - x.mid);
  const r = (v) => Math.round(v * 1e8) / 1e8;
  const out = keep.map((z) => ({ ...z, lo: r(z.lo), hi: r(z.hi), mid: r(z.mid), score: Math.round(z.score * 100) / 100, distancePct: Math.round(z.distancePct * 100) / 100 }));
  return {
    zones: out,
    support: out.find((z) => z.role === 'support') ?? null,
    resistance: [...out].reverse().find((z) => z.role === 'resistance') ?? null,
  };
}
