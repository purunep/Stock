import { useEffect, useState } from 'react';
import { useCollapse, CollapseButton } from './collapse.jsx';
import { fmtPrice, fmtPct, fmtVolume } from './format.js';

/** Fetch a JSON endpoint now and then; keeps the last good answer if a refresh fails. */
function usePoll(url, ms) {
  const [state, setState] = useState({ data: null, error: null });
  useEffect(() => {
    let alive = true;
    let timer;
    const load = async () => {
      try {
        if (document.visibilityState === 'visible' || !state.data) {
          const r = await fetch(url);
          const j = await r.json();
          if (!r.ok) throw new Error(j.error || 'Unavailable');
          if (alive) setState({ data: j, error: null });
        }
      } catch (e) {
        if (alive) setState((s) => ({ data: s.data, error: e.message }));
      }
      if (alive) timer = setTimeout(load, ms);
    };
    load();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, ms]);
  return state;
}

const dirOf = (v) => (v > 0 ? 'up' : v < 0 ? 'down' : 'flat');
const short = (s) => s.replace(/\.TO$/, '');

/** Right rail of the TSX tab: today's candidates, then what is trending on heavy volume. */
export default function TsxPanel({ current, onSelect }) {
  const picks = usePoll('/api/tsx/picks', 5 * 60_000);
  const trend = usePoll('/api/tsx/trending', 60_000);
  const [cPicks, tPicks] = useCollapse('tsx-picks');
  const [cTrend, tTrend] = useCollapse('tsx-trending');
  const pk = picks.data?.picks;
  const movers = trend.data?.movers;

  return (
    <>
      <aside className={`card movers tsx-picks${cPicks ? ' is-collapsed' : ''}`} aria-label="TSX candidates for today">
      <CollapseButton collapsed={cPicks} onToggle={tPicks} label="candidates" />
        <div className="movers-head">
          <h2>
            Candidates today <span className="session-tag session-regular">TSX</span>
          </h2>
          <div className="movers-sub">Price trend and analysts both say Buy</div>
        </div>
        {!picks.data && !picks.error && <p className="movers-empty">Scoring TSX stocks… (takes a few seconds)</p>}
        {picks.error && !picks.data && <p className="movers-empty">{picks.error}</p>}
        {pk && pk.length === 0 && (
          <p className="movers-empty">
            None of the {picks.data.scored} TSX stocks checked has both the price trend and analysts pointing to Buy right now. That is a normal answer, not an error.
          </p>
        )}
        <ol className="movers-list">
          {(pk || []).map((x, i) => (
            <li key={x.symbol} className="mover-item">
              <button className={`mover${x.symbol === current ? ' is-on' : ''}`} onClick={() => onSelect(x.symbol)} title={x.reason}>
                <span className="mover-rank">{i + 1}</span>
                <span className="mover-id">
                  <span className="mover-sym">
                    {short(x.symbol)} <span className="tsx-label">{x.label}</span>
                  </span>
                  <span className="mover-name">{x.name}</span>
                </span>
                <span className="mover-px">
                  <span className="mover-price">C${fmtPrice(x.price)}</span>
                  <span className={`mover-chg delta-${dirOf(x.changePct)}`}>{x.changePct != null ? fmtPct(x.changePct) : ''}</span>
                </span>

                <span className="mover-vol">
                <span>
                  {x.trend}
                  {x.analysts ? ` · analysts ${x.analysts.label}${x.analysts.count ? ` (${x.analysts.count})` : ''}` : ''}
                </span>
                {x.earningsSoon && <span className="tag-risk" title="Results can move the price far more than any signal">Earnings soon</span>}
              </span>
              </button>
            </li>
          ))}
        </ol>
        <p className="movers-note">
          Chosen from {picks.data?.checked ?? '…'} liquid TSX names plus today's volume leaders. These are stocks to look at, not instructions to buy. The signal is not a forecast.
        </p>
      </aside>

      <aside className={`card movers${cTrend ? ' is-collapsed' : ''}`} aria-label="TSX trending on volume">
      <CollapseButton collapsed={cTrend} onToggle={tTrend} label="trending on volume" />
        <div className="movers-head">
          <h2>
            Trending on volume <span className="session-tag session-regular">TSX</span>
          </h2>
          <div className="movers-sub">Biggest jump over its normal volume</div>
        </div>
        {!trend.data && !trend.error && <p className="movers-empty">Loading…</p>}
        {trend.error && !trend.data && <p className="movers-empty">{trend.error}</p>}
        {movers && movers.length === 0 && <p className="movers-empty">No Toronto stock is trading on unusually high volume right now.</p>}
        <ol className="movers-list">
          {(movers || []).map((x, i) => (
            <li key={x.symbol} className="mover-item">
              <button className={`mover${x.symbol === current ? ' is-on' : ''}`} onClick={() => onSelect(x.symbol)} title={`Open ${x.symbol}`}>
                <span className="mover-rank">{i + 1}</span>
                <span className="mover-id">
                  <span className="mover-sym">{short(x.symbol)}</span>
                  <span className="mover-name">{x.name}</span>
                </span>
                <span className="mover-px">
                  <span className="mover-price">C${fmtPrice(x.price)}</span>
                  <span className={`mover-chg delta-${dirOf(x.changePct)}`}>
                    {dirOf(x.changePct) === 'up' ? '▲' : dirOf(x.changePct) === 'down' ? '▼' : ''} {fmtPct(x.changePct)}
                  </span>
                </span>

                <span className="mover-vol">
                <span>
                  Vol <strong>{fmtVolume(x.volume)}</strong>
                </span>
                <span className="rvol" title="Today's volume vs. the 3-month average">
                  {x.rvol}× normal
                </span>
              </span>
              </button>
            </li>
          ))}
        </ol>
        <p className="movers-note">
          Toronto main-board stocks only (no TSX Venture or CSE penny stocks), over C$1, with at least {fmtVolume(trend.data?.rules?.minVolume ?? 150000)} shares traded.
        </p>
      </aside>
    </>
  );
}
