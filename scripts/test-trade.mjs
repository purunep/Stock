// Tests for position sizing and price-alert rules (client/src/tradeMath.js).
//   node scripts/test-trade.mjs
import { sizePosition, roundQty, directionFor, crossed, checkAlerts, addAlert } from '../client/src/tradeMath.js';

let failed = 0;
const eq = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(ok ? 'ok  ' : 'FAIL', name, ok ? '' : `got ${JSON.stringify(got)} want ${JSON.stringify(want)}`);
};
const near = (name, got, want, tol = 1e-6) => {
  const ok = Math.abs(got - want) <= tol;
  if (!ok) failed++;
  console.log(ok ? 'ok  ' : 'FAIL', name, ok ? '' : `got ${got} want ${want}`);
};

// --- sizing -------------------------------------------------------------------------------
{
  // $10,000 account, 1% risk = $100. Entry 50, stop 48: loses $2 a share, so 50 shares.
  const r = sizePosition({ account: 10000, riskPct: 1, entry: 50, stop: 48, target: 56 });
  eq('shares are whole', r.qty, 50);
  near('loss at stop is 100', r.lossAtStop, 100);
  near('cost is 2500', r.cost, 2500);
  near('stop distance 4%', r.stopDistancePct, 4);
  near('25% of the account', r.pctOfAccount, 25);
  near('R:R 3', r.target.rr, 3);
  near('gain at target 300', r.target.gain, 300);
  eq('not over budget', r.overBudget, false);
  eq('long', r.long, true);
}
{
  // fractions are rounded DOWN so the loss never exceeds the risk
  const r = sizePosition({ account: 1000, riskPct: 1, entry: 33, stop: 31 });
  eq('10 / 2 = 5 shares', r.qty, 5);
  const r2 = sizePosition({ account: 1000, riskPct: 1, entry: 10, stop: 9.7 });
  eq('10 / 0.3 = 33.33 -> 33 shares', r2.qty, 33);
  eq('loss does not exceed the risk', r2.lossAtStop <= r2.riskAmount + 1e-9, true);
}
{
  // short: stop above the entry
  const r = sizePosition({ account: 10000, riskPct: 1, entry: 50, stop: 52, target: 44 });
  eq('short detected', r.long, false);
  eq('short qty 50', r.qty, 50);
  near('short R:R 3', r.target.rr, 3);
}
{
  // a target on the wrong side is flagged, not used
  const r = sizePosition({ account: 10000, riskPct: 1, entry: 50, stop: 48, target: 45 });
  eq('wrong-side target flagged', !!r.targetWarning && r.target === null, true);
}
{
  // coins: fractional quantity. $5,000, 1% = $50, entry 0.13, stop 0.115 -> loss 0.015 each
  const r = sizePosition({ account: 5000, riskPct: 1, entry: 0.13, stop: 0.115, fractional: true });
  near('coin quantity ~3333.33', r.qty, 3333.333333, 1e-3);
  eq('coin loss within risk', r.lossAtStop <= 50 + 1e-9, true);
  // sub-cent coin
  const p = sizePosition({ account: 1000, riskPct: 1, entry: 0.0000035, stop: 0.0000028, fractional: true });
  eq('sub-cent coin gets a positive quantity', p.ok && p.qty > 0, true);
  eq('sub-cent coin loss within risk', p.lossAtStop <= 10 + 1e-6, true);
  eq('sub-cent cost is finite', Number.isFinite(p.cost), true);
}
{
  // a position bigger than the account is flagged
  const r = sizePosition({ account: 1000, riskPct: 5, entry: 100, stop: 99 });
  eq('50 shares cost 5000 on a 1000 account', r.qty, 50);
  eq('over budget flagged', r.overBudget, true);
  eq('max affordable shown', r.maxAffordable, 10);
}
{
  // bad input never produces a number
  eq('missing account', sizePosition({ account: NaN, riskPct: 1, entry: 5, stop: 4 }).ok, false);
  eq('zero account', sizePosition({ account: 0, riskPct: 1, entry: 5, stop: 4 }).ok, false);
  eq('zero risk', sizePosition({ account: 100, riskPct: 0, entry: 5, stop: 4 }).ok, false);
  eq('risk over 100', sizePosition({ account: 100, riskPct: 101, entry: 5, stop: 4 }).ok, false);
  eq('same entry and stop', sizePosition({ account: 100, riskPct: 1, entry: 5, stop: 5 }).ok, false);
  eq('negative price', sizePosition({ account: 100, riskPct: 1, entry: -5, stop: 4 }).ok, false);
  eq('one share loses more than the risk', sizePosition({ account: 1000, riskPct: 1, entry: 500, stop: 400 }).ok, false);
  eq('rounding helper', [roundQty(7.9, { fractional: false }), roundQty(-3, { fractional: false }), roundQty(NaN, { fractional: true })], [7, 0, 0]);
}

// --- alerts -------------------------------------------------------------------------------
eq('direction', [directionFor(0.14, 0.13), directionFor(0.12, 0.13), directionFor(0.13, 0.13), directionFor(0, 0.13)], ['above', 'below', null, null]);
{
  const up = { symbol: 'X', price: 10, dir: 'above' };
  const down = { symbol: 'X', price: 10, dir: 'below' };
  eq('above fires at the level and over', [crossed(up, 9.99), crossed(up, 10), crossed(up, 10.5)], [false, true, true]);
  eq('below fires at the level and under', [crossed(down, 10.01), crossed(down, 10), crossed(down, 9)], [false, true, true]);
  eq('a bad price never fires', [crossed(up, 0), crossed(up, NaN), crossed(down, -1)], [false, false, false]);
}
{
  const list = [
    { id: 1, symbol: 'A', price: 10, dir: 'above' },
    { id: 2, symbol: 'A', price: 8, dir: 'below' },
    { id: 3, symbol: 'B', price: 10, dir: 'above' },
  ];
  const r = checkAlerts(list, 'A', 10.2);
  eq('only the crossed alert of that symbol fires', r.fired.map((a) => a.id), [1]);
  eq('the others stay', r.remaining.map((a) => a.id), [2, 3]);
  eq('an alert fires once: a second tick finds nothing', checkAlerts(r.remaining, 'A', 10.4).fired, []);
  const r2 = checkAlerts(list, 'A', 7.5);
  eq('below alert fires on a fall', r2.fired.map((a) => a.id), [2]);
}
{
  let l = [];
  let r = addAlert(l, { symbol: 'X', price: '0.14', currentPrice: 0.13 });
  eq('adds an alert above the price', [r.ok, r.alert.dir, r.alerts.length], [true, 'above', 1]);
  l = r.alerts;
  eq('duplicate refused', addAlert(l, { symbol: 'X', price: 0.14, currentPrice: 0.13 }).ok, false);
  eq('equal to the price refused', addAlert(l, { symbol: 'X', price: 0.13, currentPrice: 0.13 }).ok, false);
  eq('text refused', addAlert(l, { symbol: 'X', price: 'abc', currentPrice: 0.13 }).ok, false);
  eq('negative refused', addAlert(l, { symbol: 'X', price: -1, currentPrice: 0.13 }).ok, false);
  let many = [];
  for (let i = 1; i <= 20; i++) many = addAlert(many, { symbol: 'X', price: 1 + i, currentPrice: 1, now: i }).alerts;
  eq('limit of 20', [many.length, addAlert(many, { symbol: 'X', price: 99, currentPrice: 1 }).ok], [20, false]);
}

console.log(failed ? `\n${failed} FAILED` : '\nall passed');
process.exit(failed ? 1 : 0);
