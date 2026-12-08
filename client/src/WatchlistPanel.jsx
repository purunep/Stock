import { useEffect, useState } from 'react';
import SearchBox from './SearchBox.jsx';
import { fmtPrice, fmtPct, displaySymbol } from './format.js';
import { SORT_MODES, sortWatchlist } from './watchlistSort.js';

// The chosen sort is remembered per market (stocks and coins keep their own).
const SORT_KEY = 'watchlist.sort.v1';
const loadSort = (market) => {
  try {
    const v = JSON.parse(localStorage.getItem(SORT_KEY) || '{}')[market];
    return SORT_MODES.some((m) => m.key === v) ? v : 'custom';
  } catch {
    return 'custom';
  }
};
const saveSort = (market, mode) => {
  try {
    const all = JSON.parse(localStorage.getItem(SORT_KEY) || '{}');
    localStorage.setItem(SORT_KEY, JSON.stringify({ ...all, [market]: mode }));
  } catch {
    /* private mode: the choice lasts for this visit only */
  }
};

const REFRESH_MS = 10_000;

/** Live quotes for the watchlist symbols (one batched request). */
function useQuotes(symbols, currency = 'USD') {
  const [quotes, setQuotes] = useState({});
  const key = symbols.join(',');
  useEffect(() => {
    if (!symbols.length) return setQuotes({});
    setQuotes({}); // a currency switch must not show the old currency's prices under the new label
    let alive = true;
    let timer;
    const load = async () => {
      try {
        if (document.visibilityState === 'visible' || !Object.keys(quotes).length) {
          const r = await fetch(`/api/quotes?symbols=${encodeURIComponent(key)}${currency === 'CAD' ? '&currency=CAD' : ''}`);
          const a = await r.json();
          if (alive && Array.isArray(a)) setQuotes(Object.fromEntries(a.map((q) => [q.symbol, q])));
        }
      } catch {
        /* keep last values */
      }
      if (alive) timer = setTimeout(load, REFRESH_MS);
    };
    load();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, currency]);
  return quotes;
}

/**
 * Left-hand watchlist: add symbols (with company-name search), click one to load it,
 * reorder or remove. Saved in the browser (see useWatchlist).
 */
export default function WatchlistPanel({ watchlist, current, onSelect, market = 'stocks', currency = 'USD' }) {
  const { list, add, remove, move, max } = watchlist;
  const quotes = useQuotes(list, currency);
  const [editing, setEditing] = useState(false);
  const [notice, setNotice] = useState('');
  const [sort, setSort] = useState(() => loadSort(market));
  // A market switch loads that market's own sort choice.
  useEffect(() => setSort(loadSort(market)), [market]);
  const chooseSort = (mode) => {
    setSort(mode);
    saveSort(market, mode);
  };
  // What is shown. The saved list (the order set with Edit) is never changed by sorting.
  const shown = sortWatchlist(list, quotes, sort);
  const sorted = sort !== 'custom';

  const onAdd = (symbol) => {
    const s = symbol.toUpperCase();
    if (list.includes(s)) {
      setNotice(`${s} is already in your watchlist.`);
    } else if (list.length >= max) {
      setNotice(`The watchlist holds up to ${max} symbols.`);
    } else {
      add(s);
      setNotice('');
      onSelect(s); // show what was just added
    }
  };

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(''), 4000);
    return () => clearTimeout(t);
  }, [notice]);

  return (
    <aside className="card wl" aria-label="My watchlist">
      <div className="wl-head">
        <h2>{market === 'crypto' ? 'My coins' : 'My watchlist'}</h2>
        {list.length > 0 && (
          <button className="wl-edit" onClick={() => setEditing((e) => !e)} aria-pressed={editing}>
            {editing ? 'Done' : 'Edit'}
          </button>
        )}
      </div>

      <SearchBox
        onSelect={onAdd}
        compact
        market={market}
        id="wl-search-results"
        placeholder={market === 'crypto' ? 'Add coin (e.g. SOL, Pepe)' : 'Add symbol (e.g. PLTR, Apple)'}
        label="Add a symbol to your watchlist"
      />
      {list.length > 1 && (
        <label className="wl-sort">
          <span>Sort</span>
          <select value={sort} onChange={(e) => chooseSort(e.target.value)} aria-label="Sort the watchlist">
            {SORT_MODES.map((m) => (
              <option key={m.key} value={m.key}>
                {m.label}
              </option>
            ))}
          </select>
        </label>
      )}
      {notice && (
        <p className="wl-notice" role="status">
          {notice}
        </p>
      )}

      {list.length === 0 ? (
        <p className="wl-empty">Your list is empty. Search above to add {market === 'crypto' ? 'a coin' : 'a stock or ETF'}.</p>
      ) : (
        <ul className="wl-list">
          {shown.map((s) => {
            const i = list.indexOf(s); // position in the saved order, which the arrows change
            const q = quotes[s];
            const chg = q?.changePct;
            const dir = chg == null ? 'flat' : chg > 0 ? 'up' : chg < 0 ? 'down' : 'flat';
            return (
              <li key={s} className={s === current ? 'is-on' : ''}>
                <button className="wl-row" onClick={() => onSelect(s)} title={q?.name ? `${s} · ${q.name}` : `Open ${s}`} aria-current={s === current ? 'true' : undefined}>
                  <span className="wl-id">
                    <span className="wl-sym">{market === 'crypto' ? displaySymbol(s) : s}</span>
                    <span className="wl-name">{q?.ok === false ? 'No data' : q?.name || ' '}</span>
                  </span>
                  <span className="wl-px">
                    <span className="wl-price">{q?.ok ? fmtPrice(q.extPrice ?? q.price) : '—'}</span>
                    <span className={`wl-chg delta-${dir}`}>
                      {chg == null ? '' : `${dir === 'up' ? '▲' : dir === 'down' ? '▼' : ''} ${fmtPct(chg)}`}
                    </span>
                    {q?.extPrice != null && q.extChangePct != null && (
                      <span className="wl-ext" title="Extended-hours price and change vs the last close">
                        ext {fmtPct(q.extChangePct)}
                      </span>
                    )}
                  </span>
                </button>
                {editing && (
                  <span className="wl-tools">
                    <button onClick={() => move(s, -1)} disabled={sorted || i === 0} aria-label={`Move ${s} up`} title={sorted ? 'Switch Sort to My order to move symbols' : 'Move up'}>
                      ↑
                    </button>
                    <button onClick={() => move(s, 1)} disabled={sorted || i === list.length - 1} aria-label={`Move ${s} down`} title={sorted ? 'Switch Sort to My order to move symbols' : 'Move down'}>
                      ↓
                    </button>
                    <button className="wl-del" onClick={() => remove(s)} aria-label={`Remove ${s}`} title="Remove">
                      ✕
                    </button>
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}

      <p className="wl-foot">
        {list.length}/{max} · saved in this browser · prices refresh every 10 s{sorted && editing ? ' · arrows work in My order' : ''}
      </p>
    </aside>
  );
}
