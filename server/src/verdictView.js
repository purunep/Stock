// The label shown to the user. The old Buy/Sell word came from a blend of price indicators that a
// 10-year backtest (scripts/eval-signal.mjs) showed does not predict the next days. So the word now
// says what is actually known:
//   - price part only      -> trend wording ("Uptrend", "Mixed", "Downtrend")
//   - price + analysts agree -> "Buy" / "Sell" (the one non-price confirmation we have)
//   - price and analysts disagree, or history shows the setup does worse than an average day
//                          -> "No clear signal"
// `key` keeps the old CSS / arrow keys (strong-buy ... strong-sell) so colours do not change.

const band = (s) => (s >= 45 ? 2 : s >= 15 ? 1 : s > -15 ? 0 : s > -45 ? -1 : -2);
const KEYS = { 2: 'strong-buy', 1: 'buy', 0: 'hold', '-1': 'sell', '-2': 'strong-sell' };
const TREND = { 2: 'Strong uptrend', 1: 'Uptrend', 0: 'Mixed', '-1': 'Downtrend', '-2': 'Strong downtrend' };
const CALL = { 2: 'Strong Buy', 1: 'Buy', 0: 'Hold', '-1': 'Sell', '-2': 'Strong Sell' };

/** Analyst consensus on Yahoo's 1 (strong buy) to 5 (strong sell) scale -> band, or null if none. */
export function analystBand(mean) {
  if (mean == null || !Number.isFinite(mean)) return null;
  return mean <= 1.5 ? 2 : mean <= 2.5 ? 1 : mean < 3.5 ? 0 : mean < 4.5 ? -1 : -2;
}

/**
 * @param trendScore  price-only score (daily technicals, nudged by intraday), -100..100
 * @param analyst     { recommendationMean, analystCount } or null
 * @param evidence    probability.evidence.verdict: 'edge' | 'weak' | 'chance' | 'against' | 'none' | undefined
 */
export function verdictView(trendScore, analyst, evidence) {
  const tb = band(trendScore ?? 0);
  const ab = analystBand(analyst?.recommendationMean);
  const base = {
    trend: { label: TREND[tb], band: tb, score: trendScore },
    analysts: ab == null ? null : { label: CALL[ab], band: ab, mean: analyst.recommendationMean, count: analyst.analystCount ?? null },
    evidence: evidence ?? null,
  };
  const none = (reason) => ({ ...base, label: 'No clear signal', key: 'hold', basis: 'mixed', reason });

  const dirT = Math.sign(tb), dirA = ab == null ? 0 : Math.sign(ab);
  if (dirT !== 0 && dirA !== 0 && dirT !== dirA) {
    return none(`Price trend is ${TREND[tb].toLowerCase()} but analysts say ${CALL[ab]}. They disagree, so there is no clear call.`);
  }
  if (dirT !== 0 && evidence === 'against') {
    return none('History says this kind of setup has done worse than an average day, so the price trend alone is not a reason to act.');
  }
  if (dirT !== 0 && dirA === dirT) {
    const strong = Math.abs(tb) === 2 && Math.abs(ab) === 2;
    const b = strong ? 2 * dirT : dirT;
    return { ...base, label: CALL[b], key: KEYS[b], basis: 'agree', reason: 'Price trend and analyst consensus point the same way.' };
  }
  // Price-only (no analyst coverage, or analysts neutral).
  return {
    ...base,
    label: TREND[tb],
    key: KEYS[tb],
    basis: 'price',
    reason: ab == null ? 'Based on price action only (no analyst ratings for this one). It describes the trend, not a forecast.' : 'Analysts are neutral, so this is the price trend only. It describes the trend, not a forecast.',
  };
}
