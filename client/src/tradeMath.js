// Position sizing and price-alert rules. Pure functions, no browser, so they can be tested.
//
// Position size: risk a fixed amount of the account on the trade. If the stop is hit you lose
// (entry - stop) per unit, so units = risk / (entry - stop). Fees and slippage are not included.

/** Round a quantity down. Crypto can be bought in fractions; shares are whole numbers. */
export function roundQty(qty, { fractional }) {
  if (!Number.isFinite(qty) || qty <= 0) return 0;
  if (!fractional) return Math.floor(qty);
  // keep 3 significant digits for tiny quantities, 6 decimals otherwise, always rounded down
  const d = qty >= 1 ? 6 : Math.min(12, Math.max(6, 3 - Math.floor(Math.log10(qty))));
  const f = 10 ** d;
  return Math.floor(qty * f) / f;
}

/**
 * @param account      account size, in the same currency as the prices
 * @param riskPct      percent of the account to risk on this trade (e.g. 1)
 * @param entry, stop  prices; entry above stop = long, entry below stop = short
 * @param target       optional take-profit price
 * @param fractional   true for coins (any quantity), false for shares (whole numbers)
 * @returns an object with `ok: false` and a `reason`, or the full sizing
 */
export function sizePosition({ account, riskPct, entry, stop, target = null, fractional = false }) {
  const bad = (reason) => ({ ok: false, reason });
  if (![account, riskPct, entry, stop].every((v) => Number.isFinite(v))) return bad('Enter your account size and risk.');
  if (account <= 0) return bad('Account size must be more than zero.');
  if (riskPct <= 0) return bad('Risk must be more than zero.');
  if (riskPct > 100) return bad('Risk cannot be more than 100% of the account.');
  if (entry <= 0 || stop <= 0) return bad('Prices must be more than zero.');
  if (entry === stop) return bad('Entry and stop are the same price, so the risk per unit is zero.');

  const long = entry > stop;
  const perUnit = Math.abs(entry - stop); // what one unit loses if the stop is hit
  const riskAmount = account * (riskPct / 100);
  const rawQty = riskAmount / perUnit;
  const qty = roundQty(rawQty, { fractional });
  if (qty <= 0) return bad(`One share loses more than your risk of ${riskAmount.toFixed(2)}. Raise the risk, or pick a wider account or a closer stop.`);

  const cost = qty * entry; // money needed to open it
  const lossAtStop = qty * perUnit;
  const out = {
    ok: true,
    long,
    qty,
    cost,
    riskAmount,
    lossAtStop,
    riskPctActual: (lossAtStop / account) * 100,
    stopDistancePct: (perUnit / entry) * 100,
    pctOfAccount: (cost / account) * 100,
    // buying power: a plain cash account cannot hold more than it has
    overBudget: cost > account,
    maxAffordable: roundQty(account / entry, { fractional }),
    target: null,
  };
  if (target != null && Number.isFinite(target) && target > 0) {
    const goodSide = long ? target > entry : target < entry;
    if (goodSide) {
      const gain = qty * Math.abs(target - entry);
      out.target = { gain, rr: Math.abs(target - entry) / perUnit, gainPct: (gain / account) * 100 };
    } else {
      out.targetWarning = 'The target is on the wrong side of the entry for this trade.';
    }
  }
  return out;
}

// ---- price alerts ---------------------------------------------------------------------------
// An alert is { id, symbol, price, dir: 'above' | 'below', at }. It is created against the price
// at the time (so "above 0.14" set while price is 0.13 means "tell me when it rises to 0.14") and
// fires once, the first time a trade is at or beyond the level in that direction.

export function directionFor(level, currentPrice) {
  if (!(level > 0) || !(currentPrice > 0)) return null;
  if (level > currentPrice) return 'above';
  if (level < currentPrice) return 'below';
  return null; // equal to the price: nothing to wait for
}

export function crossed(alert, price) {
  if (!(price > 0)) return false;
  return alert.dir === 'above' ? price >= alert.price : price <= alert.price;
}

/**
 * Pure reducer used by the hook: returns { fired, remaining } for a new trade price.
 * An alert fires at most once and is then removed from `remaining`.
 */
export function checkAlerts(alerts, symbol, price) {
  const fired = [];
  const remaining = [];
  for (const a of alerts) {
    if (a.symbol === symbol && crossed(a, price)) fired.push(a);
    else remaining.push(a);
  }
  return { fired, remaining };
}

const MAX_ALERTS = 20; // per browser: keeps the stored list small
export function addAlert(alerts, { symbol, price, currentPrice, now = Date.now() }) {
  const p = Number(price);
  const dir = directionFor(p, currentPrice);
  if (!dir) return { ok: false, reason: p === currentPrice ? 'That is the current price.' : 'Enter a price above zero.', alerts };
  if (alerts.some((a) => a.symbol === symbol && a.price === p && a.dir === dir)) return { ok: false, reason: 'You already have an alert at that price.', alerts };
  if (alerts.length >= MAX_ALERTS) return { ok: false, reason: `You can keep up to ${MAX_ALERTS} alerts. Remove one first.`, alerts };
  const alert = { id: `${now}-${Math.random().toString(36).slice(2, 7)}`, symbol, price: p, dir, at: now };
  return { ok: true, alert, alerts: [...alerts, alert] };
}
