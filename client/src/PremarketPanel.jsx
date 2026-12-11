import { useEffect, useState } from 'react';
import { useCollapse, CollapseButton } from './collapse.jsx';
import { fmtPrice, fmtPct } from './format.js';

const REFRESH_MS = 60_000;
const dirOf = (v) => (v > 0 ? 'up' : v < 0 ? 'down' : 'flat');
const ago = (sec) => {
  const m = Math.max(0, Math.round((Date.now() / 1000 - sec) / 60));
  return m < 1 ? 'just now' : m < 60 ? `${m}m ago` : `${Math.round(m / 60)}h ago`;
};
const TITLE = {
  PRE: { title: 'Pre-market news movers', sub: 'Fresh news plus the pre-market move, before the 9:30 ET open' },
  POST: { title: 'Before the next open', sub: 'News since the close plus the after-hours move' },
  CLOSED: { title: 'Before the next open', sub: 'News since the close plus the last extended-hours move' },
  REGULAR: { title: 'News movers', sub: 'Fresh news plus how each stock is trading now' },
};

/** Right rail: stocks with fresh news that are already moving outside regular hours, to plan the open. */
export default function PremarketPanel({ symbols, current, onSelect }) {
  const [state, setState] = useState({ data: null, error: null });
  const key = symbols.join(',');
  const [collapsed, toggle] = useCollapse('premarket');

  useEffect(() => {
    let alive = true;
    let timer;
    const load = async () => {
      try {
        if (document.visibilityState === 'visible') {
          const r = await fetch(`/api/premarket?symbols=${encodeURIComponent(key)}`);
          const j = await r.json();
          if (!r.ok) throw new Error(j.error || 'Unavailable');
          if (alive) setState({ data: j, error: null });
        }
      } catch (e) {
        if (alive) setState((s) => ({ data: s.data, error: e.message }));
      }
      if (alive) timer = setTimeout(load, REFRESH_MS);
    };
    load();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [key]);

  const { data, error } = state;
  const t = TITLE[data?.session] || TITLE.CLOSED;
  const gapWord = data?.session === 'PRE' ? 'pre-mkt' : data?.session === 'REGULAR' ? 'today' : 'after-hrs';

  return (
    <aside className={`card movers premkt${collapsed ? ' is-collapsed' : ''}`} aria-label={t.title}>
      <CollapseButton collapsed={collapsed} onToggle={toggle} label="pre-market news" />
      <div className="movers-head">
        <h2>{t.title}</h2>
        <div className="movers-sub">{t.sub}</div>
      </div>
      {!data && !error && <p className="movers-empty">Loading…</p>}
      {error && !data && <p className="movers-empty">{error}</p>}
      {data && data.stocks.length === 0 && <p className="movers-empty">No fresh news on the stocks being tracked right now.</p>}
      <ol className="movers-list">
        {(data?.stocks || []).map((x, i) => (
          <li key={x.symbol} className="mover-item">
            <div className={`mover premkt-row${x.symbol === current ? ' is-on' : ''}`}>
              <span className="mover-rank">{i + 1}</span>
              <button className="premkt-id" onClick={() => onSelect(x.symbol)} title={`Open ${x.symbol}`}>
                <span className="mover-sym">{x.symbol}</span>
                <span className="mover-name">{x.name}</span>
              </button>
              <span className="mover-px">
                <span className="mover-price">{fmtPrice(x.price)}</span>
                <span className={`mover-chg delta-${dirOf(x.gapPct)}`} title={`Move ${gapWord}`}>
                  {x.gapPct == null ? '—' : `${dirOf(x.gapPct) === 'up' ? '▲' : dirOf(x.gapPct) === 'down' ? '▼' : ''} ${fmtPct(x.gapPct)}`}
                  <span className="premkt-when"> {gapWord}</span>
                </span>
              </span>
              <div className="premkt-body">
                <span className={`premkt-lean lean-${x.lean.key}`} title={x.lean.note}>{x.lean.label}</span>
                {x.lead.url ? (
                  <a className="ln-head" href={x.lead.url} target="_blank" rel="noopener noreferrer">{x.lead.headline}</a>
                ) : (
                  <span className="ln-head">{x.lead.headline}</span>
                )}
                <span className="ln-meta">
                  {x.lead.source} · {ago(x.lead.time)}
                  {x.count > 1 ? ` · ${x.count} stories` : ''}
                  {x.tags.slice(0, 2).map((g) => ` · ${g.label}`)}
                </span>
                <span className="premkt-note">{x.lean.note}</span>
              </div>
            </div>
          </li>
        ))}
      </ol>
      <p className="movers-note">
        Ranked by how many stories, how big the move is and how fresh the news is. "Wording" is a keyword reading of the headline, not a forecast. Read the story before acting.
      </p>
    </aside>
  );
}
