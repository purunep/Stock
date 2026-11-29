import { useEffect, useRef, useState } from 'react';
import { createTickBus } from './liveCandle.js';

const WS_URL = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
// A CAD view of a coin is a different feed from its USD view (different prices), so the key says so.
const feedKey = (symbol, range, currency = 'USD') => `${symbol.toUpperCase()}:${range}${currency === 'CAD' ? ':CAD' : ''}`;

/** Merge incoming bars into an existing time-sorted array (replace same time, append newer). */
function mergeBars(prev, incoming) {
  if (!prev.length) return incoming;
  const out = prev.slice();
  for (const bar of incoming) {
    if (bar.time > out[out.length - 1].time) {
      out.push(bar);
      continue;
    }
    for (let i = out.length - 1; i >= 0 && out[i].time >= bar.time; i--) {
      if (out[i].time === bar.time) {
        out[i] = bar;
        break;
      }
    }
  }
  return out;
}

/**
 * Subscribes to the backend WebSocket feed for (symbol, range).
 * - `loadedKey` is the feed the current bars belong to; `loading` is true until the
 *   snapshot for the requested feed arrives (the chart keeps the old frame meanwhile).
 * - `resetSeq` increments on every snapshot so the chart re-seeds with setData().
 */
export function useLiveFeed(symbol, range, currency = 'USD') {
  // Real-time trades bypass React state (they arrive up to ~10x/s); the chart and the price
  // header subscribe to this bus directly. One bus per page.
  const [bus] = useState(createTickBus);
  const [state, setState] = useState({
    quote: null,
    bars: [],
    warmup: [], // earlier bars, same interval, so EMAs are warmed up from the first visible bar
    loadedKey: null,
    resetSeq: 0,
    status: 'connecting',
    error: null,
  });
  const wsRef = useRef(null);
  const wantKeyRef = useRef(feedKey(symbol, range, currency));
  const subRef = useRef({ symbol, range, currency });
  subRef.current = { symbol, range, currency };
  wantKeyRef.current = feedKey(symbol, range, currency);

  // One socket for the lifetime of the component, with auto-reconnect.
  useEffect(() => {
    let closed = false;
    let retry = 0;
    let timer;

    const connect = () => {
      const ws = new WebSocket(WS_URL);
      wsRef.current = ws;

      ws.onopen = () => {
        retry = 0;
        setState((s) => ({ ...s, status: 'live' }));
        const { symbol: sym, range: rng, currency: cur } = subRef.current;
        if (sym) ws.send(JSON.stringify({ type: 'subscribe', symbol: sym, range: rng, currency: cur }));
      };

      ws.onmessage = (ev) => {
        const msg = JSON.parse(ev.data);
        if (msg.type === 'px') {
          // Live trades for the symbol on screen; drop stragglers from the previous one.
          // ...and only in the currency being shown (the server tags CAD trades).
          const wantCad = subRef.current.currency === 'CAD' && /-USD$/i.test(subRef.current.symbol);
          if (msg.symbol === subRef.current.symbol.toUpperCase() && (msg.currency === 'CAD') === wantCad) bus.emit(msg);
          return;
        }
        if (msg.key && msg.key !== wantKeyRef.current) return; // late message from a previous feed
        if (msg.type === 'snapshot') {
          setState((s) => ({
            ...s,
            quote: msg.quote,
            bars: msg.bars,
            warmup: msg.warmup || [],
            loadedKey: msg.key,
            resetSeq: s.resetSeq + 1,
            error: null,
          }));
        } else if (msg.type === 'tick') {
          setState((s) =>
            s.loadedKey === msg.key
              ? { ...s, quote: msg.quote, bars: mergeBars(s.bars, msg.bars), error: null }
              : s,
          );
        } else if (msg.type === 'error') {
          setState((s) => ({ ...s, error: msg.error }));
        }
      };

      ws.onclose = () => {
        if (closed) return;
        setState((s) => ({ ...s, status: 'reconnecting' }));
        timer = setTimeout(connect, Math.min(1000 * 2 ** retry++, 15000));
      };
    };

    connect();
    return () => {
      closed = true;
      clearTimeout(timer);
      wsRef.current?.close();
    };
  }, []);

  // (Re)subscribe whenever symbol, range or currency changes.
  useEffect(() => {
    // The tick bus is keyed by symbol AND currency: a currency switch must drop the old
    // currency's trades, or CAD candles would receive USD prices for a moment.
    const busKey = `${symbol.toUpperCase()}${currency === 'CAD' ? ':CAD' : ''}`;
    if (bus.symbol !== busKey) bus.reset(busKey);
    setState((s) => ({ ...s, error: null }));
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN && symbol) {
      ws.send(JSON.stringify({ type: 'subscribe', symbol, range, currency }));
    }
  }, [symbol, range, currency]);

  return { ...state, bus, loading: state.loadedKey !== feedKey(symbol, range, currency) };
}
