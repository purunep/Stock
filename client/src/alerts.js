import { useEffect, useRef, useState } from 'react';
import { createTracker, shouldAlert, STANCE_LABEL } from './alertLogic.js';

// Alert settings, remembered in this browser.
const KEY = 'alerts.v1';
export function loadAlertPrefs() {
  try {
    return { on: false, hold: false, ...JSON.parse(localStorage.getItem(KEY) || '{}') };
  } catch {
    return { on: false, hold: false };
  }
}
export function saveAlertPrefs(p) {
  try {
    localStorage.setItem(KEY, JSON.stringify(p));
  } catch {
    /* private mode: keep the setting for this visit only */
  }
}

// A short two-tone chime, made in the browser (no sound file). Buy rises, Sell falls, Hold is one note.
let audio = null;
export function chime(kind = 'buy') {
  try {
    audio = audio || new (window.AudioContext || window.webkitAudioContext)();
    if (audio.state === 'suspended') audio.resume();
    const notes = kind === 'sell' ? [660, 440] : kind === 'buy' ? [440, 660] : [520];
    notes.forEach((f, i) => {
      const t0 = audio.currentTime + i * 0.22;
      const osc = audio.createOscillator();
      const gain = audio.createGain();
      osc.type = 'sine';
      osc.frequency.value = f;
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.exponentialRampToValueAtTime(0.25, t0 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.2);
      osc.connect(gain).connect(audio.destination);
      osc.start(t0);
      osc.stop(t0 + 0.21);
    });
  } catch {
    /* no audio support: the on-screen alert still shows */
  }
}

/** System notification, only when the tab is hidden (otherwise the on-screen banner is enough). */
function systemNotify(title, body) {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted' || !document.hidden) return;
  try {
    new Notification(title, { body, tag: title });
  } catch {
    /* blocked by the browser */
  }
}

/** Ask for notification permission. Must run from a click (browsers require a user gesture). */
export function askNotifications() {
  if (typeof Notification !== 'undefined' && Notification.permission === 'default') Notification.requestPermission().catch(() => {});
}

/**
 * Watches the signal on screen and returns the latest switch (Buy <-> Hold <-> Sell) as an alert.
 * Uses the same reading the trade bar shows, once a minute, and needs two readings in a row
 * (see alertLogic.js), so a flicker doesn't ring. Only the symbol on screen is watched.
 */
export function useSignalAlert(symbol, data, { on, hold }) {
  const [alert, setAlert] = useState(null);
  const trackerRef = useRef(null);
  if (!trackerRef.current) trackerRef.current = createTracker();

  // Turning alerts on or off starts a fresh read, so a stale stance can't ring when switched back on.
  useEffect(() => {
    trackerRef.current = createTracker();
  }, [on]);

  // Leaving a symbol forgets its stance: when you come back, the first reading is a new start.
  useEffect(() => () => trackerRef.current?.forget(symbol), [symbol]);

  useEffect(() => {
    if (!on || !data || data.symbol !== symbol) return;
    // Only a real Buy/Sell call (price trend AND analysts agree) can ring; a trend-only or mixed label counts as Hold.
    const callScore = data.view ? (data.view.basis === 'agree' ? data.live?.score : 0) : data.live?.score;
    const ev = trackerRef.current.observe(symbol, { score: callScore, at: data.generatedAt });
    if (!shouldAlert(ev, { hold })) return;
    const word = ev.to === 'buy' ? 'Buy' : ev.to === 'sell' ? 'Sell' : 'Hold';
    const text = `${symbol}: ${STANCE_LABEL[ev.from]} → ${STANCE_LABEL[ev.to]} (score ${ev.score > 0 ? '+' : ''}${ev.score})`;
    setAlert({ id: Date.now(), to: ev.to, word, text });
    chime(ev.to);
    systemNotify(`${symbol}: signal changed to ${word}`, `${STANCE_LABEL[ev.from]} → ${STANCE_LABEL[ev.to]}. Not a trade instruction.`);
  }, [data, symbol, on, hold]);

  // The banner clears itself after a while, and can be dismissed.
  useEffect(() => {
    if (!alert) return undefined;
    const t = setTimeout(() => setAlert(null), 20_000);
    return () => clearTimeout(t);
  }, [alert]);

  return { alert, dismiss: () => setAlert(null) };
}
