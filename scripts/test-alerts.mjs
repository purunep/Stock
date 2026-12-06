// Tests for the alert switch rules (client/src/alertLogic.js).   node scripts/test-alerts.mjs
import { classify, createTracker, shouldAlert, stanceOf } from '../client/src/alertLogic.js';

let failed = 0;
const eq = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(ok ? 'ok  ' : 'FAIL', name, ok ? '' : `got ${JSON.stringify(got)} want ${JSON.stringify(want)}`);
};
// feed a list of scores, one reading per "minute"; returns the events
const run = (scores, opts) => {
  const t = createTracker(opts);
  const events = [];
  scores.forEach((score, i) => {
    const ev = t.observe('X', { score, at: i + 1 });
    if (ev) events.push(`${ev.from}>${ev.to}@${i}`);
  });
  return events;
};

eq('verdict grouping', ['strong-buy', 'buy', 'hold', 'sell', 'strong-sell'].map(stanceOf), ['buy', 'buy', 'hold', 'sell', 'sell']);
eq('classify from hold', [classify(14, 'hold'), classify(15, 'hold'), classify(-15, 'hold'), classify(0, 'hold')], ['hold', 'buy', 'sell', 'hold']);
eq('buy is kept above 10', [classify(12, 'buy'), classify(10, 'buy'), classify(9, 'buy')], ['buy', 'buy', 'hold']);
eq('buy to sell needs -15', [classify(-14, 'buy'), classify(-15, 'buy')], ['hold', 'sell']);
eq('sell to buy needs +15', [classify(14, 'sell'), classify(15, 'sell')], ['hold', 'buy']);

eq('first reading never alerts', run([40]), []);
eq('steady buy never alerts', run([20, 22, 25, 30, 21]), []);
eq('buy to sell is confirmed on the 2nd reading', run([20, 22, -20, -22]), ['buy>sell@3']);
eq('one reading in the new stance is not enough', run([20, 22, -20]), []);
eq('a reading back in the old stance cancels it', run([20, -20, 20, -20, 20]), []);
eq('flicker around +15 from hold never alerts', run([10, 16, 14, 16, 14, 16, 14]), []);
eq('hold to buy confirmed', run([5, 18, 19]), ['hold>buy@2']);
eq('buy stays buy through 12 (hysteresis)', run([20, 12, 11, 12, 13]), []);
eq('buy to hold only below 10, twice', run([20, 9, 8]), ['buy>hold@2']);
eq('buy to hold then to sell', run([20, 9, 8, -20, -21]), ['buy>hold@2', 'hold>sell@4']);
eq('sell to buy directly', run([-30, -25, 25, 30]), ['sell>buy@3']);
eq('confirm=1 alerts at once', run([20, -20], { confirm: 1 }), ['buy>sell@1']);
eq('confirm=3 needs three in a row', run([20, -20, -21], { confirm: 3 }), []);
eq('confirm=3 fires on the third', run([20, -20, -21, -22], { confirm: 3 }), ['buy>sell@3']);

// the same reading seen twice (a re-render) must not count twice
{
  const t = createTracker();
  t.observe('X', { score: 20, at: 1 });
  t.observe('X', { score: -20, at: 2 });
  const dup = t.observe('X', { score: -20, at: 2 });
  eq('a repeated reading is ignored', dup, null);
  eq('...then the real second reading confirms', t.observe('X', { score: -21, at: 3 })?.to, 'sell');
}
// symbols are independent, and forget() restarts one
{
  const t = createTracker();
  t.observe('A', { score: 20, at: 1 });
  t.observe('B', { score: -20, at: 1 });
  t.observe('A', { score: -20, at: 2 });
  eq('B is unaffected by A', t.observe('B', { score: -25, at: 2 }), null);
  t.forget('A');
  eq('after forget the next reading is a fresh start', t.observe('A', { score: -22, at: 3 }), null);
  eq('...and the stance follows it', t.stance('A'), 'sell');
}
eq('bad scores are ignored', [createTracker().observe('X', { score: null, at: 1 }), createTracker().observe('X', { score: NaN, at: 1 })], [null, null]);
eq('alert filter', [shouldAlert({ to: 'buy' }), shouldAlert({ to: 'sell' }), shouldAlert({ to: 'hold' }), shouldAlert({ to: 'hold' }, { hold: true }), shouldAlert(null)], [true, true, false, true, false]);

// How noisy is it? Replay a jittery series: a score that wobbles +/-3 around +15 for an hour.
{
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const wobble = Array.from({ length: 360 }, () => 15 + (rnd() - 0.5) * 8); // 6 hours of minute readings
  const crossings = wobble.reduce((n, v, i) => (i && (v >= 15) !== (wobble[i - 1] >= 15) ? n + 1 : n), 0);
  const naive = crossings;
  const smart = run(wobble).length;
  console.log(`info jittery score around the +15 line, 6 h: naive alerts ${naive}, with guards ${smart}`);
  eq('guards cut the jitter alerts by at least 90%', smart <= Math.floor(naive * 0.1), true);
}

console.log(failed ? `\n${failed} FAILED` : '\nall passed');
process.exit(failed ? 1 : 0);
