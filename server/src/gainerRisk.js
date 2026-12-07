// Risk labels for the top-gainers list. These do NOT predict the next move: a 10-year test of 3,865
// big-gainer days (scripts/eval-gainers.mjs) found no trait that picked the winners, and big gainers
// rose less often than an ordinary day. The labels describe the trap instead:
//   - trend: is the stock above or below its 200-day average (the one trait that made a small
//     difference over 20 days)
//   - heavy: volume of 4x normal or more (about 1 in 3 fell a further 10% within 20 days)
//   - the list-wide note: about 1 in 5 big gainers fell another 10% or more within a week.

import { getHistory } from './yahoo.js';

export const RISK_NOTE =
  'After a big one-day gain on heavy volume, about 1 in 5 stocks fell another 10% or more within a week (10 years, 72 stocks, 3,865 cases). These labels describe risk. They do not predict the next move.';

/** Pure: label a gainer from its volume multiple and its daily closes (oldest first). */
export function riskLabels({ rvol, closes }) {
  const out = { heavyVolume: Number.isFinite(rvol) && rvol >= 4, trend: null, sma200: null, vs200Pct: null };
  if (Array.isArray(closes) && closes.length >= 201) {
    // The 200-day average of the 200 days BEFORE today, so today's jump does not lift its own yardstick.
    const prior = closes.slice(-201, -1);
    const sma = prior.reduce((s, v) => s + v, 0) / prior.length;
    const last = closes[closes.length - 1];
    if (sma > 0 && last > 0) {
      out.sma200 = sma;
      out.vs200Pct = ((last - sma) / sma) * 100;
      out.trend = last > sma ? 'above' : 'below';
    }
  }
  return out;
}

/** Add the labels to one mover. Never throws: if history is unavailable the label is just left off. */
export async function withRisk(mover) {
  try {
    const h = await getHistory(mover.symbol);
    const closes = h.bars.map((b) => b.close).filter((v) => v != null);
    // Use the live price as today's close, since the daily bar is still forming.
    if (closes.length && mover.price > 0) closes[closes.length - 1] = mover.price;
    return { ...mover, risk: riskLabels({ rvol: mover.rvol, closes }) };
  } catch {
    return { ...mover, risk: riskLabels({ rvol: mover.rvol, closes: null }) };
  }
}
