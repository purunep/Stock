import { useEffect, useState } from 'react';
import { fmtPct } from './format.js';

const REFRESH_MS = 60_000;
const dirOf = (v) => (v > 0 ? 'up' : v < 0 ? 'down' : 'flat');
const arrow = (v) => (v > 0 ? '▲' : v < 0 ? '▼' : '■');

/**
 * One line under the stock's price strip: how the market behind it is doing (indexes, volatility,
 * the stock's sector) and whether the stock is keeping up. A Buy against a falling market is a
 * weaker call, and this puts that next to the price instead of on another page.
 */
export default function MarketContext({ symbol }) {
  const [state, setState] = useState({ data: null, error: null });

  useEffect(() => {
    setState({ data: null, error: null }); // never show the previous stock's backdrop
    let alive = true;
    let timer;
    const load = async () => {
      try {
        if (document.visibilityState === 'visible') {
          const r = await fetch(`/api/context/${encodeURIComponent(symbol)}`);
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
  }, [symbol]);

  const d = state.data;
  if (!d || d.symbol !== symbol.toUpperCase()) {
    return state.error ? null : <div className="mctx mctx-load" aria-hidden="true">Market context…</div>;
  }
  const rel = d.stock?.vsMarket;
  const sec = d.sector;
  return (
    <section className={`mctx mctx-${d.regime.key}`} aria-label="Market context">
      <span className="mctx-tag" title="Is the market behind this stock rising or falling? Based on each index's trend (vs its 50-day average), today's move and the VIX.">
        Market: {d.regime.label}
      </span>
      {d.indexes.filter((i) => i.ok).map((i) => (
        <span key={i.symbol} className="mctx-item" title={`${i.label} is ${i.above50 == null ? '' : i.above50 ? 'above' : 'below'} its 50-day average`}>
          {i.label}
          <strong className={`delta-${dirOf(i.changePct)}`}>
            {arrow(i.changePct)} {fmtPct(i.changePct)}
          </strong>
          {i.above50 != null && <span className="mctx-trend">{i.above50 ? 'uptrend' : 'downtrend'}</span>}
        </span>
      ))}
      {d.vix && (
        <span className="mctx-item" title="VIX: how much the market expects prices to swing. Under 16 calm, 16–25 normal, 25+ elevated, 30+ high fear.">
          VIX <strong>{d.vix.value.toFixed(1)}</strong>
          <span className="mctx-trend">{d.vix.level}</span>
        </span>
      )}
      {sec?.etf && sec.changePct != null && (
        <span className="mctx-item" title={`${sec.name} sector, measured by ${sec.etf}`}>
          {sec.name}
          <strong className={`delta-${dirOf(sec.changePct)}`}>
            {arrow(sec.changePct)} {fmtPct(sec.changePct)}
          </strong>
        </span>
      )}
      {rel && (
        <span className="mctx-item mctx-rel" title={`${symbol} today vs ${d.stock.benchmark}`}>
          {symbol.replace(/-USD$/, '')} is <strong>{rel.word}</strong> {d.stock.benchmark}
        </span>
      )}
      {d.advice && <span className="mctx-advice">{d.advice}</span>}
    </section>
  );
}
