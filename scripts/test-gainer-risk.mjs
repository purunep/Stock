// Tests for the gainer risk labels (server/src/gainerRisk.js).   node scripts/test-gainer-risk.mjs
import { riskLabels } from '../server/src/gainerRisk.js';

let failed = 0;
const eq = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(ok ? 'ok  ' : 'FAIL', name, ok ? '' : `got ${JSON.stringify(got)} want ${JSON.stringify(want)}`);
};
const flat = (n, v) => Array.from({ length: n }, () => v);

// 200 days at 100, then today at 130 (a jump): above the average
{
  const r = riskLabels({ rvol: 2, closes: [...flat(250, 100), 130] });
  eq('above its 200-day average', r.trend, 'above');
  eq('average is the 200 days before today, so it is 100', Math.round(r.sma200), 100);
  eq('30% above', Math.round(r.vs200Pct), 30);
  eq('2x volume is not heavy', r.heavyVolume, false);
}
// below: a stock that fell for a year and bounced today
{
  const r = riskLabels({ rvol: 5, closes: [...flat(250, 100), 90] });
  eq('below its 200-day average', r.trend, 'below');
  eq('negative distance', r.vs200Pct < 0, true);
  eq('5x volume is heavy', r.heavyVolume, true);
}
// today's jump must not raise its own yardstick: 200 prior closes at 10, today 40
{
  const r = riskLabels({ rvol: 1.6, closes: [...flat(200, 10), 40] });
  eq('yardstick excludes today', Math.round(r.sma200), 10);
}
// the 4x line
eq('exactly 4x counts as heavy', riskLabels({ rvol: 4, closes: null }).heavyVolume, true);
eq('3.99x does not', riskLabels({ rvol: 3.99, closes: null }).heavyVolume, false);
// not enough history: no trend label, and no crash
{
  const r = riskLabels({ rvol: 2, closes: flat(120, 10) });
  eq('short history gives no trend', [r.trend, r.sma200, r.vs200Pct], [null, null, null]);
  eq('missing history gives no trend', riskLabels({ rvol: 2, closes: null }).trend, null);
  eq('bad volume is not heavy', [riskLabels({ rvol: NaN, closes: null }).heavyVolume, riskLabels({ rvol: undefined, closes: null }).heavyVolume], [false, false]);
}
// exactly at the average is not "above"
eq('equal to the average is below, not above', riskLabels({ rvol: 1, closes: [...flat(250, 50), 50] }).trend, 'below');

console.log(failed ? `\n${failed} FAILED` : '\nall passed');
process.exit(failed ? 1 : 0);
