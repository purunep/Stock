// "Volume waking up": stocks up more than 10% today that are also trading well ahead of their
// NORMAL volume pace for this time of day.
//
// What this is NOT: a prediction. Three backtests (scripts/eval-early-*.mjs, ~90 stocks) found no
// early volume rule that picked stocks that then beat the others, and the same surge with the price
// FALLING did as well as with it rising. A volume surge means a bigger move is more likely, in
// either direction. So the list shows facts, ranked by how far ahead of pace the volume is.

// Share of a normal day's volume traded by N minutes after the 9:30 open: the median over 5,367
// full trading days (scripts/eval-volume-curve.mjs). Volume is heavy at the open and thins out.
export const CURVE = [[0, 0], [5, 0.059], [15, 0.1], [30, 0.152], [45, 0.201], [60, 0.243], [90, 0.319], [120, 0.39], [150, 0.451], [180, 0.508], [210, 0.56], [240, 0.611], [270, 0.66], [300, 0.712], [330, 0.767], [360, 0.831], [390, 1]];

// Funds slip into Yahoo's equity lists, and a thinly traded fund shows huge multiples on small
// creation or redemption flows. This list is about company stocks, so funds are left out by name.
const FUND_NAME = /\b(ETF|ETN|ETP|Fund|Trust|Index|Shares Trust|Bitcoin|Ether|Leveraged|Inverse|2X|3X|-1X|Bull|Bear)\b/i;
export const isFundName = (name) => FUND_NAME.test(String(name || ''));

export const RULES = {
  minPace: 2, // volume so far at least this many times its normal pace
  minChangePct: 10, // up MORE than this since yesterday's close (no upper limit)
  minVolume: 200_000, // shares so far
  minAvgVolume: 300_000, // normal daily volume: below this a small burst reads as a huge multiple
  minPrice: 1,
  minMarketCap: 50e6,
  earliestMin: 15, // before this the opening burst makes any pace figure noise
  latestMin: 360, // after 15:30 the "early" idea no longer applies
  fullSessionSec: 390 * 60, // a half day has a different volume curve: the list stays off
};

/** Fraction of a normal day's volume expected by `min` minutes after the open (linear between points). */
export function expectedShare(min, curve = CURVE) {
  if (!Number.isFinite(min) || min <= 0) return 0;
  if (min >= curve[curve.length - 1][0]) return 1;
  for (let i = 1; i < curve.length; i++) {
    const [m1, v1] = curve[i];
    if (min <= m1) {
      const [m0, v0] = curve[i - 1];
      return v0 + ((v1 - v0) * (min - m0)) / (m1 - m0);
    }
  }
  return 1;
}

/**
 * Volume so far as a multiple of the normal pace for this time of day:
 * 1 = normal, 3 = three times what a typical day has traded by now.
 */
export function volumePace(volume, avgVolume, min) {
  const share = expectedShare(min);
  if (!(volume > 0) || !(avgVolume > 0) || share <= 0) return null;
  return volume / (avgVolume * share);
}

/**
 * Is the regular session on, normal length, and far enough in (and not too far) for the list?
 * @returns { ok, minutes } or { ok: false, reason }
 */
export function sessionWindow(session, nowSec) {
  if (!session || !(session.start > 0) || !(session.end > session.start)) return { ok: false, reason: 'No trading-session data.' };
  if (nowSec < session.start) return { ok: false, reason: 'The regular session has not opened yet. This list runs from 15 minutes after the open (9:45 AM ET) until 3:30 PM.' };
  if (nowSec >= session.end) return { ok: false, reason: 'The regular session is closed. This list runs from 9:45 AM to 3:30 PM ET.' };
  if (session.end - session.start !== RULES.fullSessionSec) return { ok: false, reason: 'Today is a shortened session, which has a different volume pattern, so this list is off.' };
  const minutes = (nowSec - session.start) / 60;
  if (minutes < RULES.earliestMin) return { ok: false, reason: `Too early: volume in the first ${RULES.earliestMin} minutes is mostly the opening burst. This list starts at 9:45 AM ET.`, minutes };
  if (minutes > RULES.latestMin) return { ok: false, reason: 'Late in the day: the "waking up" idea no longer applies. The list returns tomorrow at 9:45 AM ET.', minutes };
  return { ok: true, minutes };
}

/**
 * Pick the stocks that are up more than minChangePct and whose volume is ahead of pace.
 * @param quotes   [{ symbol, name, exchange, price, changePct, volume, avgVolume, marketCap }]
 * @param minutes  minutes since the open
 * @param exclude  symbols to leave out: the ones Top gainers already shows, so the two lists differ
 * @returns up to `limit` rows, most ahead of pace first, each with `pace`
 */
export function pickWakingUp(quotes, minutes, limit = 3, exclude = []) {
  const skip = new Set(exclude.map((s) => String(s).toUpperCase()));
  const out = [];
  for (const q of quotes) {
    if (!q?.symbol || !/^[A-Z.]{1,6}$/.test(q.symbol)) continue;
    if (skip.has(q.symbol.toUpperCase())) continue;
    if (!(q.price >= RULES.minPrice)) continue;
    if (!(q.changePct > RULES.minChangePct)) continue;
    if (!(q.volume >= RULES.minVolume)) continue;
    if (!(q.avgVolume >= RULES.minAvgVolume)) continue;
    if (isFundName(q.name)) continue;
    if (q.marketCap != null && q.marketCap > 0 && q.marketCap < RULES.minMarketCap) continue;
    const pace = volumePace(q.volume, q.avgVolume, minutes);
    if (pace == null || pace < RULES.minPace) continue;
    out.push({ ...q, pace, rvol: q.volume / q.avgVolume });
  }
  out.sort((a, b) => b.pace - a.pace || b.volume - a.volume);
  return out.slice(0, limit);
}

export const WAKING_NOTE =
  'These stocks have already risen more than 10%. In a 10-year test of 3,865 big-gainer days, about 1 in 5 fell another 10% or more within a week, and heavy volume did not pick the winners. The same volume surge with the price falling did as well as with it rising. Use this list to look closer, not to buy.';
