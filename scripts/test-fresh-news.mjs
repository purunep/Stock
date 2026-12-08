// Tests for the "Just in" headline rule (client/src/freshNews.js).   node scripts/test-fresh-news.mjs
import { freshHeadline, ageLabel, MAX_AGE_SEC } from '../client/src/freshNews.js';

let failed = 0;
const eq = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(ok ? 'ok  ' : 'FAIL', name, ok ? '' : `got ${JSON.stringify(got)} want ${JSON.stringify(want)}`);
};

const NOW = 1_800_000_000_000; // fixed clock, ms
const ago = (min) => NOW / 1000 - min * 60;
const item = (min, over = {}) => ({ id: String(min), time: ago(min), headline: `Headline ${min}`, inHeadline: true, relevant: true, source: 'Yahoo', url: 'https://x.test/a', ...over });
const news = (items, over = {}) => ({ available: true, symbol: 'PLTR', items, ...over });

// the 30-minute line
eq('a 5-minute-old headline shows', freshHeadline(news([item(5)]), 'PLTR', NOW)?.ageMin, 5);
eq('29 min 59 s still shows', freshHeadline(news([{ ...item(0), time: NOW / 1000 - 1799 }]), 'PLTR', NOW)?.ageMin, 29);
eq('exactly 30 minutes is too old', freshHeadline(news([item(30)]), 'PLTR', NOW), null);
eq('45 minutes is too old', freshHeadline(news([item(45)]), 'PLTR', NOW), null);
eq('2 hours is too old', freshHeadline(news([item(120)]), 'PLTR', NOW), null);
eq('the limit is 30 minutes', MAX_AGE_SEC, 1800);

// newest of several
eq('the newest qualifying headline wins', freshHeadline(news([item(20), item(3), item(11)]), 'PLTR', NOW)?.id, '3');
eq('an old newer-listed item does not beat a fresh one', freshHeadline(news([item(90), item(8)]), 'PLTR', NOW)?.id, '8');
eq('list order does not matter', freshHeadline(news([item(2), item(20)]), 'PLTR', NOW)?.id, '2');

// "about the symbol": the headline must name it
eq('mentioned only in the summary is not shown', freshHeadline(news([item(4, { inHeadline: false, relevant: true })]), 'PLTR', NOW), null);
eq('a fresh unrelated story does not hide an older related one that is still fresh', freshHeadline(news([item(2, { inHeadline: false }), item(14)]), 'PLTR', NOW)?.id, '14');

// the data must belong to the symbol on screen
eq('news for another symbol is ignored', freshHeadline(news([item(2)], { symbol: 'NVDA' }), 'PLTR', NOW), null);
eq('symbol match ignores case', freshHeadline(news([item(2)], { symbol: 'pltr' }), 'PLTR', NOW)?.id, '2');
eq('coins match too', freshHeadline(news([item(2)], { symbol: 'BTC-USD' }), 'BTC-USD', NOW)?.id, '2');

// bad data never produces a headline
eq('a timestamp in the future (bad clock) is ignored', freshHeadline(news([item(-60)]), 'PLTR', NOW), null);
eq('a few seconds ahead is clock noise: shown as just now', freshHeadline(news([{ ...item(0), time: NOW / 1000 + 30 }]), 'PLTR', NOW)?.ageMin, 0);
eq('empty headline is ignored', freshHeadline(news([item(3, { headline: '' })]), 'PLTR', NOW), null);
eq('missing time is ignored', freshHeadline(news([item(3, { time: undefined })]), 'PLTR', NOW), null);
eq('NaN time is ignored', freshHeadline(news([item(3, { time: NaN })]), 'PLTR', NOW), null);
eq('news unavailable', freshHeadline({ available: false, reason: 'off' }, 'PLTR', NOW), null);
eq('no news object yet', freshHeadline(null, 'PLTR', NOW), null);
eq('no items', freshHeadline(news([]), 'PLTR', NOW), null);
eq('items missing', freshHeadline({ available: true, symbol: 'PLTR' }, 'PLTR', NOW), null);
eq('no symbol', freshHeadline(news([item(2)]), '', NOW), null);

// it expires on its own: how long until it should disappear
{
  const r = freshHeadline(news([item(10)]), 'PLTR', NOW);
  eq('expires in about 20 minutes', Math.round(r.expiresInSec / 60), 20);
  eq('and is gone 20 minutes later', freshHeadline(news([item(10)]), 'PLTR', NOW + 20 * 60_000 + 1000), null);
  eq('but still there a minute before', freshHeadline(news([item(10)]), 'PLTR', NOW + 19 * 60_000)?.ageMin, 29);
}

// labels
eq('under a minute reads "just now"', ageLabel(0), 'just now');
eq('minutes', [ageLabel(1), ageLabel(12), ageLabel(29)], ['1 min ago', '12 min ago', '29 min ago']);

console.log(failed ? `\n${failed} FAILED` : '\nall passed');
process.exit(failed ? 1 : 0);
