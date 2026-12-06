// When does a Buy / Hold / Sell signal count as having "switched"?
//
// The live score moves every minute. Near a threshold it can step 14, 16, 14, 16, so an alert on
// every crossing would ring all day. Two guards stop that:
//   1. Hysteresis: it takes a score of +/-15 to ENTER Buy or Sell (the same line the badge uses),
//      but a score has to fall back inside +/-10 to LEAVE it for Hold.
//   2. Confirmation: the new stance has to show up on CONFIRM readings in a row (readings are
//      about a minute apart), and a reading back in the old stance cancels it.
// The first reading for a symbol only sets the starting point and never alerts.

export const ENTER = 15;
export const EXIT = 10;
export const CONFIRM = 2;

export const STANCE_LABEL = { buy: 'Buy', hold: 'Hold', sell: 'Sell' };

/** Group the five verdicts into three stances. */
export const stanceOf = (verdictKey) =>
  verdictKey === 'strong-buy' || verdictKey === 'buy' ? 'buy' : verdictKey === 'strong-sell' || verdictKey === 'sell' ? 'sell' : 'hold';

/** The stance one reading points to, given the stance we are currently in. */
export function classify(score, prev = 'hold') {
  if (prev === 'buy') {
    if (score <= -ENTER) return 'sell';
    return score < EXIT ? 'hold' : 'buy';
  }
  if (prev === 'sell') {
    if (score >= ENTER) return 'buy';
    return score > -EXIT ? 'hold' : 'sell';
  }
  return score >= ENTER ? 'buy' : score <= -ENTER ? 'sell' : 'hold';
}

export function createTracker({ confirm = CONFIRM } = {}) {
  const state = new Map(); // symbol -> { stance, pending, count, at, score }
  return {
    /**
     * @param at  timestamp of the reading; the same reading seen twice is ignored
     * @returns   { symbol, from, to, score, prevScore } when the stance switches, else null
     */
    observe(symbol, { score, at }) {
      if (score == null || !Number.isFinite(score)) return null;
      const cur = state.get(symbol);
      if (!cur) {
        state.set(symbol, { stance: classify(score, 'hold'), pending: null, count: 0, at, score });
        return null;
      }
      if (at != null && cur.at === at) return null;
      const prevScore = cur.score;
      cur.at = at;
      cur.score = score;
      const raw = classify(score, cur.stance);
      if (raw === cur.stance) {
        cur.pending = null;
        cur.count = 0;
        return null;
      }
      if (raw === cur.pending) cur.count += 1;
      else {
        cur.pending = raw;
        cur.count = 1;
      }
      if (cur.count < confirm) return null;
      const from = cur.stance;
      cur.stance = raw;
      cur.pending = null;
      cur.count = 0;
      return { symbol, from, to: raw, score, prevScore };
    },
    stance: (symbol) => state.get(symbol)?.stance ?? null,
    /** Start over for a symbol (its next reading becomes the new starting point). */
    forget: (symbol) => state.delete(symbol),
  };
}

/** Switching to Buy or Sell always alerts; dropping to Hold only when the user asked for it. */
export const shouldAlert = (ev, { hold = false } = {}) => Boolean(ev) && (ev.to !== 'hold' || hold);
