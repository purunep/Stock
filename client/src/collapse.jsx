import { useSyncExternalStore } from 'react';

// Which sections are minimized, remembered in this browser. One shared store, so the
// section buttons stay in step.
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

export function useCollapse(id) {
  const all = useSyncExternalStore(subscribe, snapshot);
  return [Boolean(all[id]), () => set({ ...all, [id]: !all[id] })];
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
