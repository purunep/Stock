import { useCallback, useEffect, useState } from 'react';

// Saved in the browser's localStorage: a short list of ticker strings is exactly what it's
// for (synchronous, instant on load, ~5 MB limit). IndexedDB would only pay off for large or
// structured data. The list stays on this device/browser; it is not sent to the server.
// One saved list per market: the original stocks key is kept so existing lists survive.
const KEYS = { stocks: 'watchlist.v1', crypto: 'watchlist.crypto.v1', tsx: 'watchlist.tsx.v1' };
const MAX = 50;
const SYMBOL_RE = /^[A-Z0-9.\-^=]{1,20}$/;

const read = (key, fallback) => {
  try {
    const v = JSON.parse(localStorage.getItem(key));
    if (Array.isArray(v)) return v.filter((s) => typeof s === 'string' && SYMBOL_RE.test(s)).slice(0, MAX);
  } catch {
    /* corrupt or blocked storage: fall back */
  }
  return fallback;
};

/**
 * The user's watchlist, persisted in localStorage and synced across open tabs.
 * `defaults` seeds the list the first time (nothing saved yet).
 */
export function useWatchlist(defaults = [], market = 'stocks') {
  const KEY = KEYS[market] || KEYS.stocks;
  const [list, setList] = useState(() => read(KEY, defaults));
  // Which key `list` currently belongs to, so a market switch loads the other list
  // instead of saving the old one over it.
  const [loadedKey, setLoadedKey] = useState(KEY);
  if (loadedKey !== KEY) {
    setLoadedKey(KEY);
    setList(read(KEY, defaults));
  }

  // Save on every change (never while the list still belongs to the other market).
  useEffect(() => {
    if (loadedKey !== KEY) return;
    try {
      localStorage.setItem(KEY, JSON.stringify(list));
    } catch {
      /* private mode / quota: keep working in memory */
    }
  }, [list, KEY, loadedKey]);

  // Another tab changed it: pick that up.
  useEffect(() => {
    const onStorage = (e) => e.key === KEY && setList(read(KEY, []));
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [KEY]);

  const add = useCallback((symbol) => {
    const s = String(symbol || '').trim().toUpperCase();
    if (!SYMBOL_RE.test(s)) return false;
    let added = false;
    setList((l) => {
      if (l.includes(s) || l.length >= MAX) return l;
      added = true;
      return [s, ...l];
    });
    return added;
  }, []);

  const remove = useCallback((symbol) => setList((l) => l.filter((s) => s !== symbol)), []);

  const move = useCallback(
    (symbol, delta) =>
      setList((l) => {
        const i = l.indexOf(symbol);
        const j = i + delta;
        if (i < 0 || j < 0 || j >= l.length) return l;
        const next = l.slice();
        [next[i], next[j]] = [next[j], next[i]];
        return next;
      }),
    [],
  );

  return { list, add, remove, move, has: (s) => list.includes(s), max: MAX };
}
