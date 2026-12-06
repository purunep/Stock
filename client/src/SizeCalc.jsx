import { useEffect, useState } from 'react';
import { fmtPrice } from './format.js';
import { sizePosition } from './tradeMath.js';

const KEY = 'sizing.v1';
const load = () => {
  try {
    return { account: '', riskPct: '1', ...JSON.parse(localStorage.getItem(KEY) || '{}') };
  } catch {
    return { account: '', riskPct: '1' };
  }
};
const money = (v) => (v == null || !Number.isFinite(v) ? '—' : new Intl.NumberFormat(undefined, { maximumFractionDigits: 2, minimumFractionDigits: 2 }).format(v));
const qtyText = (q, fractional) => (fractional ? new Intl.NumberFormat(undefined, { maximumFractionDigits: q >= 1 ? 4 : 10 }).format(q) : new Intl.NumberFormat().format(q));

/**
 * Position-size calculator. Uses the signal's entry and stop by default (both editable), and the
 * account size and risk % the user saved in this browser. The numbers stay on this device.
 */
export default function SizeCalc({ plan, fractional, unit, currencyLabel = '$' }) {
  const [saved, setSaved] = useState(load);
  const [entry, setEntry] = useState('');
  const [stop, setStop] = useState('');
  const [target, setTarget] = useState('');

  // New symbol or a new signal: start from its levels again.
  useEffect(() => {
    setEntry(plan?.entry != null ? String(plan.entry) : '');
    setStop(plan?.stop != null ? String(plan.stop) : '');
    setTarget(plan?.target != null ? String(plan.target) : '');
  }, [plan?.entry, plan?.stop, plan?.target]);

  const update = (patch) =>
    setSaved((s) => {
      const next = { ...s, ...patch };
      try {
        localStorage.setItem(KEY, JSON.stringify(next));
      } catch {
        /* private mode: keep for this visit */
      }
      return next;
    });

  const r = sizePosition({
    account: parseFloat(saved.account),
    riskPct: parseFloat(saved.riskPct),
    entry: parseFloat(entry),
    stop: parseFloat(stop),
    target: target === '' ? null : parseFloat(target),
    fractional,
  });

  return (
    <div className="sz" aria-label="Position size calculator">
      <div className="sz-inputs">
        <label>
          <span>Account ({currencyLabel})</span>
          <input inputMode="decimal" placeholder="e.g. 5000" value={saved.account} onChange={(e) => update({ account: e.target.value.replace(/[^\d.]/g, '') })} />
        </label>
        <label>
          <span>Risk per trade</span>
          <span className="sz-suffix">
            <input inputMode="decimal" value={saved.riskPct} onChange={(e) => update({ riskPct: e.target.value.replace(/[^\d.]/g, '') })} />%
          </span>
        </label>
        <label>
          <span>Entry</span>
          <input inputMode="decimal" value={entry} onChange={(e) => setEntry(e.target.value.replace(/[^\d.]/g, ''))} />
        </label>
        <label>
          <span>Stop</span>
          <input inputMode="decimal" value={stop} onChange={(e) => setStop(e.target.value.replace(/[^\d.]/g, ''))} />
        </label>
        <label>
          <span>Target</span>
          <input inputMode="decimal" placeholder="optional" value={target} onChange={(e) => setTarget(e.target.value.replace(/[^\d.]/g, ''))} />
        </label>
        {plan && (
          <button
            className="sz-reset"
            onClick={() => {
              setEntry(String(plan.entry));
              setStop(String(plan.stop));
              setTarget(String(plan.target));
            }}
            title="Put the signal's entry, stop and target back"
          >
            Use signal levels
          </button>
        )}
      </div>

      {!r.ok ? (
        <p className="sz-msg">{saved.account ? r.reason : 'Enter your account size to see how much to buy.'}</p>
      ) : (
        <div className="sz-out">
          <div className="sz-big">
            <span className="sz-label">{r.long ? 'Buy' : 'Sell short'}</span>
            <strong>
              {qtyText(r.qty, fractional)} {unit}
            </strong>
            <span className="sz-sub">
              at {fmtPrice(parseFloat(entry))} = {currencyLabel}
              {money(r.cost)} ({r.pctOfAccount.toFixed(0)}% of the account)
            </span>
          </div>
          <div className="sz-stat sz-loss">
            <span className="sz-label">If the stop is hit</span>
            <strong>−{currencyLabel}{money(r.lossAtStop)}</strong>
            <span className="sz-sub">{r.riskPctActual.toFixed(2)}% of the account · stop {r.stopDistancePct.toFixed(1)}% away</span>
          </div>
          {r.target && (
            <div className="sz-stat sz-gain">
              <span className="sz-label">If the target is hit</span>
              <strong>+{currencyLabel}{money(r.target.gain)}</strong>
              <span className="sz-sub">reward : risk = {r.target.rr.toFixed(1)} : 1</span>
            </div>
          )}
          {r.overBudget && (
            <p className="sz-warn" role="note">
              That costs more than the account. A cash account can buy at most {qtyText(r.maxAffordable, fractional)} {unit}; a bigger position needs margin, which adds its own risk.
            </p>
          )}
          {r.targetWarning && <p className="sz-warn" role="note">{r.targetWarning}</p>}
        </div>
      )}
      <p className="sz-note">Saved in this browser only. Fees, spread and slippage are not included, and a fast market can fill past your stop.</p>
    </div>
  );
}
