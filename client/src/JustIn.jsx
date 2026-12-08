import { useEffect, useState } from 'react';
import { freshHeadline, ageLabel } from './freshNews.js';

const TONE_ICON = { 1: '▲', '-1': '▼', 0: '●' };

/**
 * One line under the top price strip: the newest headline about this symbol, only while it is
 * under 30 minutes old. It takes the news the page already loads (no extra request), re-checks
 * every 15 s so it appears when a story lands and disappears when it turns 30 minutes old, and
 * renders nothing when there is nothing fresh, so it never takes up space for old news.
 */
export default function JustIn({ symbol, news, onMore }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(t);
  }, []);

  const h = freshHeadline(news?.data, symbol, now);
  if (!h) return null;

  const tone = h.tone > 0 ? 'up' : h.tone < 0 ? 'down' : 'flat';
  const Wrapper = h.url ? 'a' : 'div';
  return (
    <div className={`justin justin-${tone}`} role="status" aria-live="polite">
      <span className="justin-tag">Just in</span>
      <Wrapper className="justin-head" {...(h.url ? { href: h.url, target: '_blank', rel: 'noopener noreferrer' } : {})} title={h.headline}>
        <span aria-hidden="true" className="justin-icon">{TONE_ICON[h.tone] ?? '●'}</span> {h.headline}
      </Wrapper>
      <span className="justin-meta">
        {h.source ? `${h.source} · ` : ''}
        {ageLabel(h.ageMin)}
      </span>
      {onMore && (
        <button className="justin-more" onClick={onMore}>
          All news
        </button>
      )}
    </div>
  );
}
