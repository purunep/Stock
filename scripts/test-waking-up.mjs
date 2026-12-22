// Tests for the "volume waking up" rules (server/src/wakingUp.js).   node scripts/test-waking-up.mjs
import { expectedShare, volumePace, sessionWindow, pickWakingUp, isFundName, RULES, CURVE } from '../server/src/wakingUp.js';

let failed = 0;
const eq = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(ok ? 'ok  ' : 'FAIL', name, ok ? '' : `got ${JSON.stringify(got)} want ${JSON.stringify(want)}`);
};
const near = (name, got, want, tol = 1e-6) => {
  const ok = got != null && Math.abs(got - want) <= tol;
  if (!ok) failed++;
  console.log(ok ? 'ok  ' : 'FAIL', name, ok ? '' : `got ${got} want ${want}`);
};

// --- the volume curve ---
near('open: nothing traded yet', expectedShare(0), 0);
near('at 30 min: 15.2% of the day', expectedShare(30), 0.152);
near('at 60 min: 24.3%', expectedShare(60), 0.243);
near('close: all of it', expectedShare(390), 1);
near('after the close: still all of it', expectedShare(500), 1);
near('halfway between 30 and 45 min', expectedShare(37.5), (0.152 + 0.201) / 2, 1e-9);
eq('negative or bad minutes give zero', [expectedShare(-5), expectedShare(NaN), expectedShare(undefined)], [0, 0, 0]);
{
  let up = true;
  for (let m = 1; m <= 390; m++) if (expectedShare(m) < expectedShare(m - 1)) up = false;
  eq('the curve never goes down', up, true);
  eq('curve starts at 0 and ends at 1', [CURVE[0][1], CURVE.at(-1)[1]], [0, 1]);
}

// --- pace ---
// A stock that normally trades 1,000,000 a day has, by 10:00 (30 min, 15.2%), normally done 152,000.
near('exactly normal pace is 1', volumePace(152_000, 1_000_000, 30), 1, 1e-9);
near('three times the pace', volumePace(456_000, 1_000_000, 30), 3, 1e-9);
near('same volume later in the day is a LOWER pace', volumePace(456_000, 1_000_000, 60), 456_000 / 243_000, 1e-9);
eq('no volume gives no pace', volumePace(0, 1_000_000, 30), null);
eq('no average gives no pace', [volumePace(1000, 0, 30), volumePace(1000, undefined, 30), volumePace(1000, NaN, 30)], [null, null, null]);
eq('at the open there is no expected volume yet', volumePace(1000, 1_000_000, 0), null);

// --- session window ---
const START = 1_800_000_000, FULL = 390 * 60;
const S = { start: START, end: START + FULL };
eq('before the open', sessionWindow(S, START - 60).ok, false);
eq('first 15 minutes are off', sessionWindow(S, START + 14 * 60).ok, false);
eq('minute 15 is on', sessionWindow(S, START + 15 * 60), { ok: true, minutes: 15 });
eq('mid-morning is on', sessionWindow(S, START + 90 * 60).minutes, 90);
eq('minute 360 (15:30) is still on', sessionWindow(S, START + 360 * 60).ok, true);
eq('after 15:30 is off', sessionWindow(S, START + 361 * 60).ok, false);
eq('after the close', sessionWindow(S, START + FULL + 5).ok, false);
eq('a half day (shorter session) is off', sessionWindow({ start: START, end: START + 210 * 60 }, START + 60 * 60).ok, false);
eq('missing session data', [sessionWindow(null, START).ok, sessionWindow({}, START).ok], [false, false]);
eq('every refusal explains itself', [sessionWindow(S, START - 60), sessionWindow(S, START + 60), sessionWindow(S, START + FULL + 5)].every((r) => typeof r.reason === 'string' && r.reason.length > 10), true);

// --- picking ---
const q = (symbol, over = {}) => ({ symbol, name: symbol + ' Inc', price: 20, changePct: 12, volume: 600_000, avgVolume: 1_000_000, marketCap: 2e9, ...over });
// at 30 minutes a 1M-volume stock normally has 152,000 by now: 600,000 is a pace of about 3.9
eq('a stock up 12% and ahead of pace: picked', pickWakingUp([q('AAA')], 30).map((r) => r.symbol), ['AAA']);
near('pace is attached', pickWakingUp([q('AAA')], 30)[0].pace, 600_000 / 152_000, 1e-9);
eq('up 10% exactly is NOT more than 10%: left out', pickWakingUp([q('AAA', { changePct: 10 })], 30), []);
eq('up 10.01% is more than 10%: picked', pickWakingUp([q('AAA', { changePct: 10.01 })], 30).length, 1);
eq('up under 10% (3%, 8%, 9.9%): left out', pickWakingUp([q('AAA', { changePct: 3 }), q('BBB', { changePct: 8 }), q('CCC', { changePct: 9.9 })], 30), []);
eq('no upper limit: a stock up 180% is picked', pickWakingUp([q('AAA', { changePct: 180 })], 30).length, 1);
eq('barely moved (0.2%): left out', pickWakingUp([q('AAA', { changePct: 0.2 })], 30), []);
eq('falling: left out', pickWakingUp([q('AAA', { changePct: -1.5 })], 30), []);
eq('normal volume pace: left out', pickWakingUp([q('AAA', { volume: 170_000 })], 30), []);
eq('under the pace line (pace 1.9): left out', pickWakingUp([q('AAA', { volume: 280_000 })], 30), []);
eq('tiny volume: left out', pickWakingUp([q('AAA', { volume: 150_000, avgVolume: 20_000 })], 30), []);
// the CCLO case: an ETF that normally trades 133k shares a day showed a 42x "pace"
eq('thin stock (normal volume under 300k): left out', pickWakingUp([q('AAA', { volume: 2_100_000, avgVolume: 133_000 })], 115), []);
eq('just above the normal-volume floor: allowed', pickWakingUp([q('AAA', { volume: 1_000_000, avgVolume: 310_000 })], 30).length, 1);
eq('funds are left out by name', pickWakingUp([q('CCLO', { name: 'Carbon Collective Long Horizon Core Equity ETF', volume: 2_100_000, avgVolume: 500_000 })], 30), []);
eq('fund names recognised', ['Some Growth ETF', 'Grayscale Bitcoin Trust', 'ProShares UltraPro 3X Fund', 'Direxion Daily Bull 3X', 'iShares Core Index'].map(isFundName), [true, true, true, true, true]);
eq('company names are not mistaken for funds', ['Palantir Technologies Inc.', 'Trustmark Corp', 'Fundamental Foods', 'Bearings Inc', 'Apple Inc.', 'Bullfrog AI Holdings'].map(isFundName), [false, false, false, false, false, false]);
eq('a missing name is not a fund', isFundName(undefined), false);
eq('under $1: left out', pickWakingUp([q('AAA', { price: 0.8 })], 30), []);
eq('tiny company: left out', pickWakingUp([q('AAA', { marketCap: 20e6 })], 30), []);
eq('unknown market cap is allowed', pickWakingUp([q('AAA', { marketCap: null })], 30).length, 1);
eq('odd symbols (warrants, long names): left out', pickWakingUp([q('ABCDEFG'), q('A-B'), q('abc')], 30), []);
eq('a dotted class share is allowed', pickWakingUp([q('BRK.B')], 30).length, 1);
eq('missing numbers never crash or pass', pickWakingUp([{ symbol: 'ZZZ' }, null, undefined, q('YYY', { volume: undefined })], 30), []);
{
  const list = [q('LOW', { volume: 500_000 }), q('HIGH', { volume: 900_000 }), q('MID', { volume: 700_000 }), q('NEXT', { volume: 800_000 })];
  eq('most ahead of pace first', pickWakingUp(list, 30).map((r) => r.symbol), ['HIGH', 'NEXT', 'MID']);
  eq('limit is respected', pickWakingUp(list, 30, 2).length, 2);
  eq('limit 3 of 4 qualifying', pickWakingUp(list, 30, 3).length, 3);
}
// the same volume means a different pace at different times: raw volume must not be what ranks
{
  const early = pickWakingUp([q('AAA', { volume: 400_000 })], 30)[0].pace;
  const later = pickWakingUp([q('AAA', { volume: 400_000 })], 120)[0]?.pace ?? 0;
  eq('400k shares is more unusual at 10:00 than at 11:30', early > later, true);
  eq('...and at 11:30 it falls under the 2x line (pace ~1.03)', pickWakingUp([q('AAA', { volume: 400_000 })], 120), []);
}
// the stocks Top gainers shows are skipped, so the two lists show different stocks
{
  const list = [q('AAA', { volume: 900_000 }), q('BBB', { volume: 800_000 }), q('CCC', { volume: 700_000 }), q('DDD', { volume: 600_000 }), q('EEE', { volume: 500_000 })];
  eq('without an exclusion list: the top three', pickWakingUp(list, 30).map((r) => r.symbol), ['AAA', 'BBB', 'CCC']);
  eq('the stocks Top gainers shows are skipped, the next ones fill in', pickWakingUp(list, 30, 3, ['AAA', 'BBB']).map((r) => r.symbol), ['CCC', 'DDD', 'EEE']);
  eq('skipping is case-insensitive', pickWakingUp(list, 30, 3, ['aaa']).map((r) => r.symbol), ['BBB', 'CCC', 'DDD']);
  eq('skipping all of them leaves the list empty', pickWakingUp(list, 30, 3, ['AAA', 'BBB', 'CCC', 'DDD', 'EEE']), []);
  eq('an excluded symbol that is not in the list changes nothing', pickWakingUp(list, 30, 3, ['ZZZ']).map((r) => r.symbol), ['AAA', 'BBB', 'CCC']);
  eq('the two lists never share a stock', (() => { const top = ['AAA', 'BBB', 'CCC']; return pickWakingUp(list, 30, 3, top).filter((r) => top.includes(r.symbol)).length; })(), 0);
}
eq('rules are exposed for the screen to show', [RULES.minPace, RULES.minChangePct, RULES.maxChangePct], [2, 10, undefined]);

console.log(failed ? `\n${failed} FAILED` : '\nall passed');
process.exit(failed ? 1 : 0);
