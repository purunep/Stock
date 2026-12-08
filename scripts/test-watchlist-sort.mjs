// Tests for the watchlist sort (client/src/watchlistSort.js).   node scripts/test-watchlist-sort.mjs
import { sortWatchlist } from '../client/src/watchlistSort.js';

let failed = 0;
const eq = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(ok ? 'ok  ' : 'FAIL', name, ok ? '' : `got ${JSON.stringify(got)} want ${JSON.stringify(want)}`);
};

const list = ['TSLA', 'AMD', 'IBM', 'ANT', 'CBRS'];
const quotes = {
  TSLA: { name: 'Tesla, Inc.' },
  AMD: { name: 'Advanced Micro Devices, Inc.' },
  IBM: { name: 'International Business Machines' },
  ANT: { name: 'Anthropic, PBC' },
  CBRS: { name: 'Cerebras Systems Inc.' },
};

eq('my order is unchanged', sortWatchlist(list, quotes, 'custom'), list);
eq('by name: company names A-Z', sortWatchlist(list, quotes, 'name'), ['AMD', 'ANT', 'CBRS', 'IBM', 'TSLA']);
eq('by symbol A-Z', sortWatchlist(list, quotes, 'symbol'), ['AMD', 'ANT', 'CBRS', 'IBM', 'TSLA']);
// the two modes differ when the name and the ticker disagree
eq('name differs from symbol order', sortWatchlist(['MSFT', 'AAPL', 'GOOGL'], { MSFT: { name: 'Microsoft' }, AAPL: { name: 'Apple Inc.' }, GOOGL: { name: 'Alphabet Inc.' } }, 'name'), ['GOOGL', 'AAPL', 'MSFT']);
eq('...and symbol order for the same list', sortWatchlist(['MSFT', 'AAPL', 'GOOGL'], {}, 'symbol'), ['AAPL', 'GOOGL', 'MSFT']);

// the saved list is never changed by sorting
{
  const saved = ['B', 'A', 'C'];
  const copy = saved.slice();
  sortWatchlist(saved, { A: { name: 'z' } }, 'name');
  sortWatchlist(saved, {}, 'symbol');
  eq('sorting does not modify the saved list', saved, copy);
  eq('it returns a new array', sortWatchlist(saved, {}, 'custom') !== saved, true);
}

// names that have not loaded yet, or have no data, go last, in symbol order
eq('names still loading go last', sortWatchlist(['ZZZ', 'AAA', 'MID'], { MID: { name: 'Middle Co' } }, 'name'), ['MID', 'AAA', 'ZZZ']);
eq('all names missing: falls back to symbol', sortWatchlist(['C', 'A', 'B'], {}, 'name'), ['A', 'B', 'C']);
eq('a quote with no data (ok:false) has no name, so it goes last', sortWatchlist(['X', 'Y'], { X: { ok: false }, Y: { name: 'Why Inc' } }, 'name'), ['Y', 'X']);

// case and accents do not split the order; numbers sort as numbers
eq('case does not matter', sortWatchlist(['b', 'A'], { b: { name: 'banana' }, A: { name: 'Apple' } }, 'name'), ['A', 'b']);
eq('numbers sort by value', sortWatchlist(['X10', 'X2', 'X1'], {}, 'symbol'), ['X1', 'X2', 'X10']);
eq('equal names fall back to symbol', sortWatchlist(['B', 'A'], { A: { name: 'Same' }, B: { name: 'Same' } }, 'name'), ['A', 'B']);

// coins: the " USD" suffix must not change the order
eq(
  'coin names ignore the USD suffix',
  sortWatchlist(['ETH-USD', 'ETC-USD', 'BTC-USD'], { 'ETH-USD': { name: 'Ethereum USD' }, 'ETC-USD': { name: 'Ethereum Classic USD' }, 'BTC-USD': { name: 'Bitcoin USD' } }, 'name'),
  ['BTC-USD', 'ETH-USD', 'ETC-USD'],
);

// edge cases
eq('empty list', sortWatchlist([], {}, 'name'), []);
eq('one item', sortWatchlist(['A'], {}, 'name'), ['A']);
eq('unknown mode keeps the saved order', sortWatchlist(list, quotes, 'whatever'), list);

console.log(failed ? `\n${failed} FAILED` : '\nall passed');
process.exit(failed ? 1 : 0);
