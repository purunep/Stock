// node scripts/test-premarket.mjs
import { leanFor, trendScore, buildBriefing } from '../server/src/premarket.js';
let failed = 0;
const eq = (n, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) failed++; console.log(ok ? 'ok  ' : 'FAIL', n, ok ? '' : `got ${JSON.stringify(got)} want ${JSON.stringify(want)}`); };

eq('good news + gap up: warns about chasing', /[Cc]hasing/.test(leanFor(1, 4).note), true);
eq('good news, price falling: mixed', leanFor(1, -3).key, 'mixed');
eq('good news, flat: up, wait for open', leanFor(1, 0.2).key, 'up');
eq('bad news + gap down: down', leanFor(-1, -5).key, 'down');
eq('bad news but rising: mixed', leanFor(-1, 3).key, 'mixed');
eq('no tone, big move: says read it', /Read|read/.test(leanFor(0, 6).note), true);
eq('no tone, no move: flat', leanFor(0, 0.1).key, 'flat');
eq('no price yet: still answers', leanFor(1, null).key, 'up');
eq('more stories rank higher', trendScore({ count: 4, gapPct: 0, newestAgeSec: 9999, hasTone: false }) > trendScore({ count: 1, gapPct: 0, newestAgeSec: 9999, hasTone: false }), true);
eq('bigger gap ranks higher, either way', trendScore({ count: 1, gapPct: -8, newestAgeSec: 9999, hasTone: false }) > trendScore({ count: 1, gapPct: 1, newestAgeSec: 9999, hasTone: false }), true);

const NOW = 1_800_000_000;
const it = (sym, ageMin, tone, extra = {}) => ({ symbols: [sym], time: NOW - ageMin * 60, tone, headTone: tone, headline: `${sym} ${ageMin}`, source: 'Y', url: null, tags: [], ...extra });
const Q = (s, ext) => [s, { ok: true, name: s, price: 10, extPrice: 10, changePct: 0, extChangePct: ext }];
const quotes = new Map([Q('AAA', 5), Q('BBB', 0), Q('CCC', null)]);
const out = buildBriefing([it('AAA', 10, 1), it('BBB', 10, 1), it('BBB', 20, 1), it('CCC', 10, 0), it('ZZZ', 5, 1), it('AAA', 60 * 30, 1)], quotes, NOW);
eq('stock with no quote is dropped', out.some((r) => r.symbol === 'ZZZ'), false);
eq('news older than 18 h is ignored', out.find((r) => r.symbol === 'AAA').count, 1);
eq('biggest mover + news ranks first', out[0].symbol, 'AAA');
eq('headline tone beats summary tone', buildBriefing([{ ...it('AAA', 5, -1), headTone: 0 }], quotes, NOW)[0].tone, 0);
{
  // 3 stories: newest is negative, but the net is positive -> label positive AND the shown headline is a positive one
  const r = buildBriefing([it('AAA', 5, -1), it('AAA', 10, 1), it('AAA', 15, 1)], quotes, NOW)[0];
  eq('label and shown headline agree', [r.tone, r.lead.headline], [1, 'AAA 10']);
}
console.log(failed ? `\n${failed} FAILED` : '\nall passed');
process.exit(failed ? 1 : 0);
