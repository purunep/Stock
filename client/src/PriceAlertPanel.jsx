import { useState } from 'react';
import { fmtPrice } from './format.js';
import { askNotifications, chime } from './alerts.js';

/**
 * Set a price to be alerted at. Quick-fill buttons use the signal's levels (stop, target) so a
 * trader can arm the two alerts that matter in one click each.
 */
export default function PriceAlertPanel({ mine, onAdd, onRemove, price, plan }) {
  const [value, setValue] = useState('');
  const [msg, setMsg] = useState('');

  const submit = (v) => {
    if (!(price > 0)) return setMsg('Waiting for the live price.');
    const r = onAdd(parseFloat(v), price);
    if (r.ok) {
      askNotifications();
      chime(r.alert.dir === 'above' ? 'buy' : 'sell'); // confirms sound works (this is a click)
      setValue('');
      setMsg(`Alert set: tell me when the price ${r.alert.dir === 'above' ? 'rises to' : 'falls to'} ${fmtPrice(r.alert.price)}.`);
    } else setMsg(r.reason);
  };

  const quick = plan
    ? [
        { label: 'Stop', v: plan.stop },
        { label: 'Target', v: plan.target },
        { label: 'Entry', v: plan.entry },
      ].filter((q) => q.v > 0 && q.v !== price)
    : [];

  return (
    <div className="pa" aria-label="Price alerts">
      <form
        className="pa-form"
        onSubmit={(e) => {
          e.preventDefault();
          submit(value);
        }}
      >
        <label>
          <span>Alert me at</span>
          <input inputMode="decimal" placeholder={price > 0 ? fmtPrice(price) : 'price'} value={value} onChange={(e) => setValue(e.target.value.replace(/[^\d.]/g, ''))} />
        </label>
        <button type="submit" className="pa-add" disabled={!value}>
          Add alert
        </button>
        {quick.map((q) => (
          <button key={q.label} type="button" className="pa-quick" onClick={() => submit(q.v)} title={`Alert at the signal's ${q.label.toLowerCase()} level`}>
            + {q.label} {fmtPrice(q.v)}
          </button>
        ))}
      </form>
      {msg && (
        <p className="pa-msg" role="status">
          {msg}
        </p>
      )}
      {mine.length > 0 ? (
        <ul className="pa-list">
          {mine
            .slice()
            .sort((a, b) => b.price - a.price)
            .map((a) => (
              <li key={a.id}>
                <span className={`pa-dir pa-${a.dir}`}>{a.dir === 'above' ? '▲ rises to' : '▼ falls to'}</span>
                <strong>{fmtPrice(a.price)}</strong>
                {price > 0 && <span className="pa-away">{(((a.price - price) / price) * 100).toFixed(1)}% away</span>}
                <button className="pa-x" onClick={() => onRemove(a.id)} aria-label={`Remove alert at ${fmtPrice(a.price)}`}>
                  ×
                </button>
              </li>
            ))}
        </ul>
      ) : (
        <p className="pa-empty">No price alerts for this symbol yet.</p>
      )}
      <p className="sz-note">Each alert rings once, when a trade reaches it, while this page is open. Saved in this browser.</p>
    </div>
  );
}
