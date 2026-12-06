import { useCallback, useEffect, useRef, useState } from 'react';
import { addAlert, checkAlerts } from './tradeMath.js';
import { chime } from './alerts.js';
import { fmtPrice, displaySymbol } from './format.js';

// Price alerts, saved in this browser. Each one fires once: the first trade at or beyond its level.
const KEY = 'priceAlerts.v1';
const load = () => {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || '[]');
    return Array.isArray(v) ? v.filter((a) => a && a.symbol && a.price > 0 && (a.dir === 'above' || a.dir === 'below')) : [];
  } catch {
    return [];
  }
};
const save = (list) => {
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    /* private mode */
  }
};

function notify(title, body) {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted' || !document.hidden) return;
  try {
    new Notification(title, { body, tag: title });
  } catch {
    /* blocked */
  }
}

/**
 * Watches the live trades on the tick bus for the symbol on screen and fires its alerts. Alerts
 * for other symbols wait until that symbol is on screen (only it has a live trade stream here).
 * `busKey` is the bus's symbol key (it includes ":CAD" for the Canadian view), so a CAD price
 * never trips a USD alert or the other way round.
 */
export function usePriceAlerts({ symbol, busKey, bus }) {
  const [alerts, setAlerts] = useState(load);
  const [hit, setHit] = useState(null); // latest fired alert, for the banner
  const ref = useRef(alerts);
  ref.current = alerts;

  // Another tab changed the list: pick it up.
  useEffect(() => {
    const on = (e) => e.key === KEY && setAlerts(load());
    window.addEventListener('storage', on);
    return () => window.removeEventListener('storage', on);
  }, []);

  useEffect(() => {
    if (!bus) return undefined;
    return bus.subscribe((m) => {
      if (!m || !(m.p > 0)) return;
      if (bus.symbol !== busKey) return; // a trade from the previous symbol
      const { fired, remaining } = checkAlerts(ref.current, busKey, m.p);
      if (!fired.length) return;
      ref.current = remaining;
      setAlerts(remaining);
      save(remaining);
      const a = fired[0];
      const name = displaySymbol(symbol);
      const text = `${name} ${a.dir === 'above' ? 'rose to' : 'fell to'} ${fmtPrice(m.p)} (your level ${fmtPrice(a.price)})`;
      setHit({ id: Date.now(), dir: a.dir, text, count: fired.length });
      chime(a.dir === 'above' ? 'buy' : 'sell');
      notify(`${name}: price alert`, text);
    });
  }, [bus, busKey, symbol]);

  useEffect(() => {
    if (!hit) return undefined;
    const t = setTimeout(() => setHit(null), 25_000);
    return () => clearTimeout(t);
  }, [hit]);

  const add = useCallback(
    (price, currentPrice) => {
      const r = addAlert(ref.current, { symbol: busKey, price, currentPrice });
      if (r.ok) {
        setAlerts(r.alerts);
        save(r.alerts);
      }
      return r;
    },
    [busKey],
  );
  const remove = useCallback((id) => {
    const next = ref.current.filter((a) => a.id !== id);
    setAlerts(next);
    save(next);
  }, []);

  return { all: alerts, mine: alerts.filter((a) => a.symbol === busKey), add, remove, hit, dismiss: () => setHit(null) };
}
