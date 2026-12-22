import { useEffect, useState } from 'react';
import { fmtPrice, fmtPct, fmtVolume, displaySymbol } from './format.js';

const REFRESH_MS = 30_000;

/**
 * "Volume waking up": up to three stocks up more than 10% that are also trading well ahead of their
 * normal volume for this time of day. Facts only: the pace multiple, the change,
 * the volume so far against the normal day, and the catalyst. The note says plainly that it is not
 * a prediction, because the tests found no early rule that picks the winners.
 */
export default function WakingUp({ current, onSelect }) {
  const [state, setState] = useState({ data: null, error: null });

  useEffect(() => {
    let alive = true;
    let timer;
    const load = async () => {
      try {
        if (document.visibilityState === 'visible') {
          const r = await fetch('/api/waking-up');
          const j = await r.json();
          if (!r.ok) throw new Error(j.error || 'Could not load');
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
  }, []);

  const { data, error } = state;
  return (
    <aside className="card wakingup" aria-label="Volume waking up">
      <div className="movers-head">
        <h2>
          Volume waking up
          <span className="session-tag session-regular">Up 10%+</span>
        </h2>
        <div className="movers-sub">
          {data?.available
            ? `${data.minutesIntoSession} min into the session · normally ~${Math.round(data.expectedSharePct)}% of a day's volume is in by now`
            : 'Regular session, 9:45 AM to 3:30 PM ET'}
        </div>
      </div>

      {!data && !error && <p className="movers-empty">Loading…</p>}
      {error && !data && <p className="movers-empty">{error}</p>}
      {data && !data.available && <p className="movers-empty">{data.reason}</p>}
      {data?.available && data.movers.length === 0 && (
        <p className="movers-empty">
          No other stock is up more than 10% and trading well ahead of its normal volume right now{data.leftOut?.length ? ` (the stocks in Top gainers are not repeated here)` : ''}. The list is empty on purpose: it only shows real cases.
        </p>
      )}

      <ol className="movers-list">
        {(data?.available ? data.movers : []).map((x, i) => (
          <li key={x.symbol}>
            <button className={`mover${x.symbol === current ? ' is-on' : ''}`} onClick={() => onSelect(x.symbol)} title={`Open ${x.symbol}`}>
              <span className="mover-rank">{i + 1}</span>
              <span className="mover-id">
                <span className="mover-sym">
                  {displaySymbol(x.symbol)}
                  {x.smallCap && <span className="tag-risk" title="Market value under $300M: small companies move more">Small cap</span>}
                </span>
                <span className="mover-name">{x.name}</span>
                {x.catalyst && (
                  <span className={`mover-cat ${x.catalyst.tone > 0 ? 'tone-up' : x.catalyst.tone < 0 ? 'tone-down' : 'tone-flat'}`} title={x.catalyst.latest ? x.catalyst.latest.headline : 'No company news in the last 24 hours.'}>
                    {x.catalyst.key === 'none' ? 'No news' : x.catalyst.label}
                  </span>
                )}
              </span>
              <span className="mover-px">
                <span className="mover-chg" title="Change since yesterday's close">
                  <span aria-hidden="true">{x.changePct >= 0 ? '▲' : '▼'}</span> {fmtPct(x.changePct)}
                </span>
                <span className="mover-price">{fmtPrice(x.price)}</span>
              </span>
              <span className="mover-vol">
                <span title="Volume so far against what this stock normally trades by this time of day">
                  Vol <strong>{fmtVolume(x.volume)}</strong>
                </span>
                <span className="rvol" title="Volume so far as a multiple of the normal pace for this time of day">
                  <strong>{x.pace.toFixed(1)}×</strong> normal pace
                </span>
              </span>
            </button>
          </li>
        ))}
      </ol>

      {data?.available && <p className="movers-risknote" role="note">{data.note}</p>}
      <p className="movers-note">
        Only stocks up more than 10% since yesterday's close, and never the same ones as Top gainers. Early in the session, normal volume is small, so a stock can show a big multiple from a small trade. Funds are left out, and stocks under $1 or under 300k shares a normal day are too.
      </p>
    </aside>
  );
}
