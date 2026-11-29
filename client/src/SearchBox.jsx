import { useEffect, useRef, useState } from 'react';

/**
 * Symbol search combobox backed by /api/search. Enter on raw text uses it as a ticker.
 * Reused by the watchlist's "add" field (compact, its own placeholder and id).
 */
export default function SearchBox({
  onSelect,
  placeholder = 'Search symbol or company (e.g. AAPL, Tesla, BTC-USD)',
  compact = false,
  id = 'search-results',
  label,
  market = 'stocks',
}) {
  const [q, setQ] = useState('');
  const [results, setResults] = useState([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const boxRef = useRef(null);

  useEffect(() => {
    const term = q.trim();
    if (!term) {
      setResults([]);
      return;
    }
    const ctrl = new AbortController();
    const t = setTimeout(async () => {
      try {
        const res = await fetch(`/api/search?q=${encodeURIComponent(term)}${market === 'crypto' ? '&market=crypto' : ''}`, { signal: ctrl.signal });
        const data = await res.json();
        setResults(Array.isArray(data) ? data : []);
        setActive(0);
        setOpen(true);
      } catch {
        /* aborted or offline */
      }
    }, 200);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [q, market]);

  useEffect(() => {
    const close = (e) => !boxRef.current?.contains(e.target) && setOpen(false);
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, []);

  const choose = (symbol) => {
    if (!symbol) return;
    let s = symbol.trim().toUpperCase();
    // On the crypto tab a bare ticker means the USD pair ("sol" -> SOL-USD).
    if (market === 'crypto' && !/-USD$/.test(s) && /^[A-Z0-9]{1,15}$/.test(s)) s = `${s}-USD`;
    onSelect(s);
    setQ('');
    setResults([]);
    setOpen(false);
  };

  const onKeyDown = (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((a) => Math.min(a + 1, results.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => Math.max(a - 1, 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      choose(open && results[active] ? results[active].symbol : q.trim());
    } else if (e.key === 'Escape') {
      setOpen(false);
    }
  };

  return (
    <div className={`search${compact ? ' search-compact' : ''}`} ref={boxRef}>
      <input
        type="search"
        placeholder={placeholder}
        aria-label={label || placeholder}
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onFocus={() => results.length && setOpen(true)}
        onKeyDown={onKeyDown}
        role="combobox"
        aria-expanded={open}
        aria-controls={id}
        aria-autocomplete="list"
      />
      {open && results.length > 0 && (
        <ul className="search-results" id={id} role="listbox">
          {results.map((r, i) => (
            <li
              key={r.symbol}
              role="option"
              aria-selected={i === active}
              className={i === active ? 'is-active' : ''}
              onPointerEnter={() => setActive(i)}
              onPointerDown={(e) => {
                e.preventDefault();
                choose(r.symbol);
              }}
            >
              <span className="sr-symbol">{r.symbol}</span>
              <span className="sr-name">{r.name}</span>
              <span className="sr-meta">
                {r.type} · {r.exchange}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
