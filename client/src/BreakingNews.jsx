import { useEffect, useState } from 'react';
import { displaySymbol } from './format.js';

const MAX_AGE_SEC = 120; // only news under 2 minutes old
const FUTURE_SLACK_SEC = 120;
const REFRESH_MS = 5_000;

/** The newest headline in a /api/news-feed response that is under MAX_AGE_SEC old, or null. */
export function newestBreaking(items, nowMs = Date.now()) {
  const now = nowMs / 1000;
  let best = null;
  for (const n of items || []) {
    if (!n?.headline || !Number.isFinite(n.time)) continue;
    const age = now - n.time;
    if (age < -FUTURE_SLACK_SEC || age >= MAX_AGE_SEC) continue;
    if (!best || n.time > best.time) best = n;
  }
  return best;
}

/**
 * Very top of the page: the single newest headline across the whole news feed (watchlist, top
 * gainers, big caps), shown only while it is under 2 minutes old. Draws nothing otherwise.
 */
export default function BreakingNews({ symbols, market = 'stocks', onSelect }) {
  const [items, setItems] = useState([]);
  const [now, setNow] = useState(() => Date.now());
  const key = symbols.join(',');

  useEffect(() => {
    setItems([]);
    let alive = true;
    let timer;
    const load = async () => {
      try {
        if (document.visibilityState === 'visible') {
          const r = await fetch(`/api/news-feed?symbols=${encodeURIComponent(key)}${market === 'crypto' ? '&market=crypto' : ''}`);
          const j = await r.json();
          if (alive && r.ok && j.available !== false) setItems(j.items || []);
        }
      } catch {
        /* keep what we have */
      }
      if (alive) timer = setTimeout(load, REFRESH_MS);
    };
    load();
    const clock = setInterval(() => setNow(Date.now()), 5_000);
    return () => {
      alive = false;
      clearTimeout(timer);
      clearInterval(clock);
    };
  }, [key, market]);

  const n = newestBreaking(items, now);
  if (!n) return null;
  const ageSec = Math.max(0, Math.floor(now / 1000 - n.time));
  const age = ageSec < 60 ? 'just now' : `${Math.floor(ageSec / 60)} min ago`;
  const Head = n.url ? 'a' : 'span';
  return (
    <div className="breaking" role="status" aria-live="polite">
      <span className="breaking-tag">Breaking</span>
      {(n.symbols || []).slice(0, 2).map((s) => (
        <button key={s} className="breaking-sym" onClick={() => onSelect?.(s)} title={`Open ${s}`}>
          {displaySymbol(s)}
        </button>
      ))}
      <Head className="breaking-head" {...(n.url ? { href: n.url, target: '_blank', rel: 'noopener noreferrer' } : {})} title={n.headline}>
        {n.headline}
      </Head>
      <span className="breaking-meta">
        {n.source ? `${n.source} · ` : ''}
        {age}
      </span>
    </div>
  );
}
