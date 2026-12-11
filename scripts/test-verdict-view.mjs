// node scripts/test-verdict-view.mjs
import { verdictView, analystBand } from '../server/src/verdictView.js';
let failed = 0;
const eq = (n, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) failed++; console.log(ok ? 'ok  ' : 'FAIL', n, ok ? '' : `got ${JSON.stringify(got)} want ${JSON.stringify(want)}`); };
const A = (m) => ({ recommendationMean: m, analystCount: 20 });
const L = (t, a, e) => { const v = verdictView(t, a, e); return [v.label, v.key, v.basis]; };

eq('analyst bands', [1.2, 2, 3, 4, 4.8, null].map(analystBand), [2, 1, 0, -1, -2, null]);
eq('trend up + analysts buy -> Buy', L(30, A(2)), ['Buy', 'buy', 'agree']);
eq('both strong -> Strong Buy', L(60, A(1.3)), ['Strong Buy', 'strong-buy', 'agree']);
eq('strong trend, plain buy analysts -> Buy', L(60, A(2)), ['Buy', 'buy', 'agree']);
eq('trend down + analysts sell -> Sell', L(-30, A(4)), ['Sell', 'sell', 'agree']);
eq('trend up, analysts sell -> No clear signal', L(40, A(4.2)), ['No clear signal', 'hold', 'mixed']);
eq('trend down, analysts buy -> No clear signal', L(-40, A(1.5)), ['No clear signal', 'hold', 'mixed']);
eq('no analysts: uptrend, not Buy', L(30, null), ['Uptrend', 'buy', 'price']);
eq('no analysts: downtrend, not Sell', L(-50, null), ['Strong downtrend', 'strong-sell', 'price']);
eq('analysts neutral: trend only', L(30, A(3)), ['Uptrend', 'buy', 'price']);
eq('flat trend: Mixed', L(5, A(2)), ['Mixed', 'hold', 'price']);
eq('history against: no clear signal', L(30, A(2), 'against'), ['No clear signal', 'hold', 'mixed']);
eq('history against, flat trend: unchanged', L(0, null, 'against'), ['Mixed', 'hold', 'price']);
eq('score null treated as flat', L(null, null), ['Mixed', 'hold', 'price']);
console.log(failed ? `\n${failed} FAILED` : '\nall passed');
process.exit(failed ? 1 : 0);
