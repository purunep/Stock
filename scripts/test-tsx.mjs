// node scripts/test-tsx.mjs
import { shapeTsx, rankTrending, qualifies } from '../server/src/tsx.js';
let failed = 0;
const eq = (n, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) failed++; console.log(ok ? 'ok  ' : 'FAIL', n, ok ? '' : `got ${JSON.stringify(got)} want ${JSON.stringify(want)}`); };
const q = (o) => ({ symbol: 'AAA.TO', regularMarketPrice: 20, regularMarketVolume: 1_000_000, averageDailyVolume3Month: 250_000, regularMarketChangePercent: 2, ...o });

eq('keeps a normal Toronto stock', shapeTsx([q()]).map((r) => [r.symbol, r.rvol]), [['AAA.TO', 4]]);
eq('drops TSX Venture (.V)', shapeTsx([q({ symbol: 'OAM.V' })]), []);
eq('drops CSE (.CN)', shapeTsx([q({ symbol: 'WDGY.CN' })]), []);
eq('drops under $1', shapeTsx([q({ regularMarketPrice: 0.5 })]), []);
eq('drops thin volume', shapeTsx([q({ regularMarketVolume: 20_000 })]), []);
eq('drops duplicates', shapeTsx([q(), q()]).length, 1);
eq('no average volume: kept, rvol null', shapeTsx([q({ averageDailyVolume3Month: 0 })])[0].rvol, null);
eq('unusual volume ranks first', rankTrending([{ rvol: 1.5, changePct: 0 }, { rvol: 5, changePct: 0 }]).map((r) => r.rvol), [5, 1.5]);
eq('normal volume is not trending', rankTrending([{ rvol: 1.0, changePct: 9 }]), []);
eq('unknown volume ratio is not trending', rankTrending([{ rvol: null, changePct: 9 }]), []);

const A = (basis, label, ev) => ({ view: { basis, label }, probability: { evidence: { verdict: ev } } });
eq('price + analysts Buy qualifies', qualifies(A('agree', 'Buy', 'edge')), true);
eq('Strong Buy qualifies', qualifies(A('agree', 'Strong Buy', 'chance')), true);
eq('trend only does not', qualifies(A('price', 'Uptrend')), false);
eq('mixed does not', qualifies(A('mixed', 'No clear signal')), false);
eq('agreeing Sell does not', qualifies(A('agree', 'Sell')), false);
eq('history against does not', qualifies(A('agree', 'Buy', 'against')), false);
eq('failed analysis does not', qualifies(null), false);
console.log(failed ? `\n${failed} FAILED` : '\nall passed');
process.exit(failed ? 1 : 0);
