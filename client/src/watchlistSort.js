// How the watchlist is shown. Sorting is only a VIEW: the saved order (the one set with Edit and
// the arrows) is never changed, so "My order" is always one click away.

export const SORT_MODES = [
  { key: 'custom', label: 'My order' },
  { key: 'name', label: 'Name A–Z' },
  { key: 'symbol', label: 'Symbol A–Z' },
];

const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });

// Coin names arrive as "Bitcoin USD" / "Ethereum Classic USD"; the " USD" suffix would put
// "Ethereum USD" after "Ethereum Classic USD", so it is dropped for ordering.
const cleanName = (n) => String(n || '').replace(/\s+USD$/i, '').trim();

/**
 * @param list    saved symbols, in the user's own order
 * @param quotes  { SYMBOL: { name } } loaded so far (may be empty or partial)
 * @param mode    'custom' | 'name' | 'symbol'
 * @returns a new array; `list` is never modified
 */
export function sortWatchlist(list, quotes = {}, mode = 'custom') {
  const out = list.slice();
  if (mode === 'symbol') return out.sort((a, b) => collator.compare(a, b));
  if (mode === 'name') {
    const nameOf = (s) => cleanName(quotes[s]?.name);
    return out.sort((a, b) => {
      const na = nameOf(a), nb = nameOf(b);
      // a symbol whose name has not loaded (or has no data) goes last, in symbol order
      if (!na && !nb) return collator.compare(a, b);
      if (!na) return 1;
      if (!nb) return -1;
      return collator.compare(na, nb) || collator.compare(a, b);
    });
  }
  return out;
}
