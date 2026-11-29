import { useEffect, useRef, useState } from 'react';
import { fmtPrice, fmtPct, fmtChange } from './format.js';

/**
 * The big price, updated on every trade straight from the tick bus (no React re-render per
 * trade) and flashed green/red for an up/down tick, like a trading terminal.
 *
 *  - `base`    the polled price: shown until the first live trade, and the fallback if the
 *              stream goes quiet for a while
 *  - `prevClose` reference for the day change (so change/percent follow the live price)
 */
export function LivePrice({ bus, base, prevClose, className = '', showChange = false, sign = 'ps-chg' }) {
  const priceRef = useRef(null);
  const chgRef = useRef(null);
  const lastRef = useRef(null);
  const timer = useRef(0);

  // Show the polled price whenever it changes and no newer live trade has been seen.
  useEffect(() => {
    if (!priceRef.current || base == null) return;
    const live = bus?.last;
    if (live && Date.now() - live.at < 20_000) return; // a fresher live price is showing
    priceRef.current.textContent = fmtPrice(base);
    lastRef.current = base;
  }, [base, bus]);

  useEffect(() => {
    if (!bus) return undefined;
    return bus.subscribe((m) => {
      const el = priceRef.current;
      if (!el) return;
      if (!m) {
        lastRef.current = null; // symbol changed
        return;
      }
      const p = m.p;
      const prev = lastRef.current;
      lastRef.current = p;
      el.textContent = fmtPrice(p);
      if (prev != null && p !== prev) {
        // Restart the flash animation: remove the class, force a reflow, add it back.
        el.classList.remove('flash-up', 'flash-down');
        void el.offsetWidth;
        el.classList.add(p > prev ? 'flash-up' : 'flash-down');
      }
      if (showChange && chgRef.current && prevClose) {
        const ch = p - prevClose;
        const pc = (ch / prevClose) * 100;
        const dir = ch > 0 ? 'up' : ch < 0 ? 'down' : 'flat';
        chgRef.current.className = `${sign} delta-${dir}`;
        chgRef.current.textContent = `${dir === 'up' ? '▲' : dir === 'down' ? '▼' : '■'} ${fmtChange(ch)} (${fmtPct(pc)})`;
      }
    });
  }, [bus, prevClose, showChange, sign]);

  useEffect(() => () => clearTimeout(timer.current), []);

  return (
    <>
      <span ref={priceRef} className={className}>
        {base != null ? fmtPrice(base) : '—'}
      </span>
      {showChange && <span ref={chgRef} className={`${sign}`} />}
    </>
  );
}

/**
 * "LIVE" badge showing how current the price is: pulses on every trade, and says how long
 * ago the last trade was once it goes quiet. Also reports the source (Finnhub = every trade,
 * Yahoo = a price every few seconds).
 */
export function StreamBadge({ bus, marketState }) {
  const [info, setInfo] = useState({ ago: null, src: null });
  const dotRef = useRef(null);

  useEffect(() => {
    if (!bus) return undefined;
    const off = bus.subscribe((m) => {
      if (!m) return setInfo({ ago: null, src: null });
      const d = dotRef.current;
      if (d) {
        d.classList.remove('beat');
        void d.offsetWidth;
        d.classList.add('beat');
      }
    });
    const t = setInterval(() => {
      const l = bus.last;
      setInfo((s) => {
        const next = { ago: l ? Math.max(0, Math.round((Date.now() - l.at) / 1000)) : null, src: l?.src ?? null };
        return next.ago === s.ago && next.src === s.src ? s : next;
      });
    }, 1000);
    return () => {
      off();
      clearInterval(t);
    };
  }, [bus]);

  const quiet = info.ago == null || info.ago > 8;
  const label =
    info.ago == null
      ? 'Waiting for trades'
      : info.ago <= 2
      ? 'Live'
      : `Last trade ${info.ago}s ago`;
  const why =
    info.src === 'finnhub'
      ? 'Every trade, via Finnhub'
      : info.src === 'yahoo'
      ? 'A price update every few seconds, via Yahoo'
      : 'No trades received yet';

  return (
    <span className={`streambadge${quiet ? ' is-quiet' : ''}`} title={`${why}${marketState === 'CLOSED' ? ' (market closed)' : ''}`}>
      <span ref={dotRef} className="sb-dot" aria-hidden="true" />
      {label}
      {info.src && <span className="sb-src">{info.src === 'finnhub' ? 'tick' : '~3s'}</span>}
    </span>
  );
}
