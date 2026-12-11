// node scripts/test-context.mjs
import { regimeOf, relative, adviceFor, vixLevel } from '../server/src/context.js';
let failed = 0;
const eq = (n, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) failed++; console.log(ok ? 'ok  ' : 'FAIL', n, ok ? '' : `got ${JSON.stringify(got)} want ${JSON.stringify(want)}`); };
const I = (above50, changePct) => ({ above50, changePct });

eq('both indexes up and above 50d, calm VIX -> Supportive', regimeOf([I(true, 0.5), I(true, 0.4)], 14).key, 'up');
eq('both below 50d -> Risky', regimeOf([I(false, -0.2), I(false, 0.1)], 20).key, 'down');
eq('split indexes -> Mixed', regimeOf([I(true, 0.1), I(false, 0.1)], 20).key, 'flat');
eq('high VIX drags a good market to Mixed', regimeOf([I(true, 0.5), I(true, 0.3)], 32).key, 'flat');
eq('big down day + high VIX -> Risky', regimeOf([I(true, -1.5), I(true, -1.2)], 31).key, 'down');
eq('missing data does not crash', regimeOf([I(null, null)], null).key, 'flat');
eq('VIX levels', [14, 20, 27, 35, null].map(vixLevel), ['Calm', 'Normal', 'Elevated', 'High fear', null]);
eq('relative: ahead', relative(2, 0.5).word, 'ahead of');
eq('relative: behind', relative(-1, 0.5).word, 'behind');
eq('relative: in line', relative(0.6, 0.4).word, 'in line with');
eq('relative: unknown', relative(null, 1), null);
eq('weak market warns', /headwind/.test(adviceFor({ key: 'down' }, 20, 1, 0)), true);
eq('high VIX warns', /Volatility/.test(adviceFor({ key: 'flat' }, 27, 1, 0)), true);
eq('lagging stock in a rising market', /lagging/.test(adviceFor({ key: 'up' }, 14, -2, 1)), true);
eq('quiet mixed market: no advice', adviceFor({ key: 'flat' }, 20, 1, 1), null);
console.log(failed ? `\n${failed} FAILED` : '\nall passed');
process.exit(failed ? 1 : 0);
