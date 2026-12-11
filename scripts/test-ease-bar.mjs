// node scripts/test-ease-bar.mjs
import { easeBar } from '../client/src/liveCandle.js';
let failed = 0;
const eq = (n, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) failed++; console.log(ok ? 'ok  ' : 'FAIL', n, ok ? '' : `got ${JSON.stringify(got)} want ${JSON.stringify(want)}`); };
const B = (o) => ({ time: 100, open: 10, high: 10, low: 10, close: 10, volume: 5, ...o });

const real = B({ close: 12, high: 12 });
let r = easeBar(null, real);
eq('first paint is the real candle', [r.bar.close, r.settled], [12, true]);

let shown = easeBar(null, B()).bar; // painted at 10
const real2 = B({ close: 12, high: 12 }); // a NEW object, like the next tick
shown._src = real2; // pretend it is already tracking this bar
r = easeBar(shown, real2, { k: 0.5 });
eq('moves part of the way, not all', r.bar.close > 10 && r.bar.close < 12, true);
eq('and is not settled yet', r.settled, false);

let cur = r.bar, frames = 0;
while (!r.settled && frames < 200) { r = easeBar(cur, real2, { k: 0.5 }); cur = r.bar; frames++; }
eq('settles exactly on the real close', [r.bar.close, r.bar.high, r.bar.low, r.settled], [12, 12, 10, true]);
eq('settles within a few dozen frames', frames < 60, true);

// candle always valid while moving
{
  const real3 = B({ close: 8, low: 8 });
  let s = easeBar(null, B()).bar; s._src = real3;
  let ok = true;
  for (let i = 0; i < 40; i++) { const x = easeBar(s, real3, { k: 0.3 }); s = x.bar; if (!(s.high >= Math.max(s.open, s.close) && s.low <= Math.min(s.open, s.close))) ok = false; }
  eq('high/low always contain open and close', ok, true);
}
eq('open never moves', easeBar({ ...B({ close: 10 }), _src: real }, real, { k: 0.5 }).bar.open, 10);

// a different bar object / new candle / symbol switch: snap, never swoop
const a = easeBar(null, B({ close: 10 })).bar;
const next = B({ time: 160, open: 11, high: 11, low: 11, close: 11 });
eq('new candle snaps', easeBar(a, next).bar.close, 11);
eq('explicit snap (symbol switch) jumps to the new price', easeBar({ ...a, _src: real }, B({ close: 500, high: 500, low: 10 }), { snap: true }).bar.close, 500);
eq('no real candle: nothing to paint', easeBar(a, null).bar, null);
eq('reduced motion = snap', easeBar({ ...a, _src: real }, real, { snap: true }).bar.close, 12);
console.log(failed ? `\n${failed} FAILED` : '\nall passed');
process.exit(failed ? 1 : 0);
