/**
 * Decimal places for a price: 2 for normal prices, more for sub-dollar ones so a coin at
 * $0.00000352 doesn't show as 0.0000. Always keeps at least 3 significant digits.
 */
export function priceDigits(v) {
  const a = Math.abs(v);
  if (!a) return 2;
  if (a >= 1) return 2;
  if (a >= 0.1) return 4;
  return Math.min(12, Math.max(4, 3 - Math.floor(Math.log10(a))));
}

export function fmtPrice(v, currency) {
  if (v == null || Number.isNaN(v)) return '—';
  const digits = priceDigits(v);
  return new Intl.NumberFormat(undefined, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
    ...(currency ? { style: 'currency', currency } : {}),
  }).format(v);
}

export function fmtChange(v) {
  if (v == null) return '—';
  return (v > 0 ? '+' : v < 0 ? '−' : '') + fmtPrice(Math.abs(v));
}

export function fmtPct(v) {
  if (v == null) return '—';
  return (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(2) + '%';
}

export function fmtVolume(v) {
  if (v == null) return '—';
  return new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 2 }).format(v);
}

export function fmtTime(sec, timeZone, withTime = true) {
  if (!sec) return '';
  return new Intl.DateTimeFormat(undefined, {
    timeZone: timeZone || undefined,
    month: 'short',
    day: 'numeric',
    ...(withTime ? { hour: '2-digit', minute: '2-digit' } : { year: 'numeric' }),
  }).format(new Date(sec * 1000));
}

/** Short market label for a symbol: crypto pairs end in -USD. */
export const isCrypto = (symbol) => /-USD$/i.test(String(symbol || ''));

/** What to show for a symbol: coins read "BTC" (their internal USD pair name is an implementation detail). */
export const displaySymbol = (symbol) => (isCrypto(symbol) ? String(symbol).replace(/-USD$/i, '').replace(/\d{4,}$/, '') : symbol);

/** "C$" for Canadian dollars, "$" for US dollars, nothing for other currencies. */
export const currencySign = (cur) => (cur === 'CAD' ? 'C$' : cur === 'USD' ? '$' : '');
