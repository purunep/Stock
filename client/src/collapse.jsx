import { useSyncExternalStore } from 'react';

// Which sections are minimized, remembered in this browser. One shared store, so the
// "Collapse all" button and every section's own button stay in step.
const KEY = 'collapsed.v1';
const read = () => {
  try {
    return JSON.parse(localStorage.getItem(KEY)) || {};
  } catch {
    return {};
  }
};
let state = read();
const subs = new Set();
const set = (next) => {
  state = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    /* private mode: lasts for this visit only */
  }
  subs.forEach((f) => f());
};
const subscribe = (f) => {
  subs.add(f);
  return () => subs.delete(f);
};
const snapshot = () => state;

/** Section ids that can be minimized; "Collapse all" works on exactly these. */
export const SECTION_IDS = ['chart', 'details', 'watchlist', 'premarket', 'movers', 'livenews', 'tsx-picks', 'tsx-trending'];

export function useCollapse(id) {
  const all = useSyncExternalStore(subscribe, snapshot);
  return [Boolean(all[id]), () => set({ ...all, [id]: !all[id] })];
}

/** For the top-bar button: are they all minimized, and a function to flip them all. */
export function useCollapseAll() {
  const all = useSyncExternalStore(subscribe, snapshot);
  const every = SECTION_IDS.every((id) => all[id]);
  return [every, () => set(Object.fromEntries(SECTION_IDS.map((id) => [id, !every])))];
}

/** The little minimize / expand button in a section's top-right corner. */
export function CollapseButton({ collapsed, onToggle, label }) {
  return (
    <button
      type="button"
      className="collapse-btn"
      onClick={onToggle}
      aria-expanded={!collapsed}
      aria-label={`${collapsed ? 'Expand' : 'Minimize'} ${label}`}
      title={collapsed ? `Expand ${label}` : `Minimize ${label}`}
    >
      <span aria-hidden="true">{collapsed ? '+' : '–'}</span>
    </button>
  );
}
