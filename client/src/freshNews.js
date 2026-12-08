// Which headline, if any, belongs in the "Just in" line at the top of the page.
//
// It must be about the symbol on screen, and recent. Rules:
//   - the headline itself names the company or coin (item.inHeadline). A story that only mentions
//     it in passing in the summary is not "about" it.
//   - it was published less than MAX_AGE_SEC ago (30 minutes)
//   - a timestamp in the future is a bad clock or a bad feed: ignored, not shown as "0 min ago"
//   - the data must belong to the symbol on screen (right after a switch, the old symbol's news
//     can still be in memory for a moment)

export const MAX_AGE_SEC = 30 * 60;
const FUTURE_SLACK_SEC = 120; // allow a couple of minutes of clock difference

/**
 * @param news    the /api/news/:symbol response: { available, symbol, items: [{ time, headline, inHeadline, ... }] }
 * @param symbol  the symbol on screen
 * @param nowMs   current time in ms (a parameter so tests can fix it)
 * @returns the newest qualifying item with its age in whole minutes, or null
 */
export function freshHeadline(news, symbol, nowMs = Date.now(), maxAgeSec = MAX_AGE_SEC) {
  if (!news?.available || !Array.isArray(news.items) || !symbol) return null;
  if (String(news.symbol || '').toUpperCase() !== String(symbol).toUpperCase()) return null;
  const now = nowMs / 1000;
  let best = null;
  for (const n of news.items) {
    if (!n || !n.inHeadline || !n.headline || !Number.isFinite(n.time)) continue;
    const age = now - n.time;
    if (age < -FUTURE_SLACK_SEC || age >= maxAgeSec) continue;
    if (!best || n.time > best.time) best = n;
  }
  if (!best) return null;
  const ageSec = Math.max(0, now - best.time);
  return { ...best, ageMin: Math.floor(ageSec / 60), expiresInSec: Math.max(0, Math.ceil(maxAgeSec - ageSec)) };
}

/** "just now" under a minute, otherwise "12 min ago". */
export const ageLabel = (ageMin) => (ageMin < 1 ? 'just now' : `${ageMin} min ago`);
