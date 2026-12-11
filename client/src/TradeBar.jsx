import { useState } from 'react';
import { fmtPrice, fmtPct } from './format.js';
import AlignmentBar from './AlignmentBar.jsx';
import { askNotifications, chime } from './alerts.js';
import SizeCalc from './SizeCalc.jsx';
import PriceAlertPanel from './PriceAlertPanel.jsx';

const SESSION_LABEL = { regular: 'Live', pre: 'Pre-market', post: 'After-hours', closed: 'Closing' };
const ARROW = { 'strong-buy': '▲▲', buy: '▲', hold: '■', sell: '▼', 'strong-sell': '▼▼' };
const TREND_ARROW = { up: '▲', down: '▼', mixed: '▬', flat: '▬', unknown: '?' };

/**
 * The one strip a trader reads to decide: the call, whether its history beats chance, the
 * levels to trade it, and a one-line check of whether the trend and market agree. The full
 * trend/market/checks strip opens under it on demand, and the long breakdown lives in the tabs
 * below the chart.
 */
export default function TradeBar({ analysis, livePrice, onDetails, alertOn, onToggleAlert, alertHold, onToggleHold, alert, onDismissAlert, priceAlerts, fractional, unit, currencyLabel }) {
  const [open, setOpen] = useState(false);
  const [tool, setTool] = useState(null); // 'size' | 'alerts' | null
  const { data, loading, error } = analysis;
  if (error && !data) return <div className="tbar tbar-empty">Signal unavailable</div>;
  if (!data) return <div className="tbar tbar-empty">{loading ? 'Analysing…' : ' '}</div>;

  const { plan, live, probability: p, alignment: a, view } = data;
  const vKey = view?.key ?? live.verdictKey;
  const vLabel = view?.label ?? live.verdict;
  // How far the live price has drifted from the price the signal was computed at.
  const drift = livePrice != null && plan?.reference ? ((livePrice - plan.reference) / plan.reference) * 100 : 0;
  const stale = Math.abs(drift) > 1;

  const checks = p?.checks && p.direction ? Object.values(p.checks).filter(Boolean) : [];
  const pass = checks.filter((c) => c === 'pass').length;
  const fail = checks.filter((c) => c === 'fail').length;
  const m = a?.market;

  return (
    <section className={`tbar tbar-${vKey}`} aria-label="Trade signal">
      {alert && (
        <div className={`tbar-banner tbar-banner-${alert.to}`} role="status" aria-live="polite">
          <strong>{alert.word} signal</strong>
          <span>{alert.text}</span>
          <span className="tbar-banner-note">Not a trade instruction. Check the trend and the risk first.</span>
          <button className="tbar-banner-x" onClick={onDismissAlert} aria-label="Dismiss alert">×</button>
        </div>
      )}
      {priceAlerts?.hit && (
        <div className={`tbar-banner tbar-banner-${priceAlerts.hit.dir === 'above' ? 'buy' : 'sell'}`} role="status" aria-live="polite">
          <strong>Price alert</strong>
          <span>{priceAlerts.hit.text}</span>
          <button className="tbar-banner-x" onClick={priceAlerts.dismiss} aria-label="Dismiss price alert">×</button>
        </div>
      )}
      <div className="tbar-main">
        <button className={`sig-verdict verdict-${vKey}`} onClick={onDetails} title={view?.reason ? `${view.reason} Click for the full breakdown.` : 'See the full signal breakdown'}>
          <span aria-hidden="true" className="sig-arrow">{ARROW[vKey]}</span>
          {vLabel}
          {view?.analysts && <span className="sig-sub">Analysts: {view.analysts.label}</span>}
        </button>
        <EvidenceTag evidence={p.evidence} reason={p.reason} level={p.level} winRate={p.winRate} />
        <span className="tbar-alert">
          <button
            className={`tbar-bell${alertOn ? ' is-on' : ''}`}
            aria-pressed={alertOn}
            title={alertOn ? 'Signal alerts are on: a sound when this stock switches to Buy or Sell. Click to turn off.' : 'Turn on a sound when this stock switches to Buy or Sell'}
            onClick={() => {
              if (!alertOn) {
                askNotifications();
                chime('buy'); // a short sound confirms the switch works (needs this click)
              }
              onToggleAlert();
            }}
          >
            <span aria-hidden="true">{alertOn ? '🔔' : '🔕'}</span> Alert
          </button>
          {alertOn && (
            <label className="tbar-hold" title="Also alert when the signal drops back to Hold">
              <input type="checkbox" checked={alertHold} onChange={onToggleHold} /> Hold too
            </label>
          )}
        </span>

        {plan && (
          <div className="tbar-levels">
            <Lvl label={plan.bias === 'neutral' ? 'Buy below' : plan.bias === 'short' ? 'Sell near' : 'Buy near'} value={plan.entry} />
            <Lvl label="Stop" value={plan.stop} kind={plan.bias === 'short' ? 'up' : 'down'} />
            <Lvl label="Target" value={plan.target} kind={plan.bias === 'short' ? 'down' : 'up'} />
            {plan.riskReward != null && <Lvl label="R:R" text={`1 : ${plan.riskReward}`} />}
          </div>
        )}
      </div>

      <div className="tbar-sub">
        {a && (
          <span
            className={`tbar-chip align-${a.consensus}`}
            title={`Trend on 1-minute, 5-minute, daily and weekly charts: ${a.up} up, ${a.down} down.`}
          >
            Trend {a.consensus === 'mixed' ? `${a.up}▲ ${a.down}▼` : `${Math.max(a.up, a.down)}/${a.total} ${TREND_ARROW[a.consensus]}`}
          </span>
        )}
        {m && (
          <span className={`tbar-chip tf-${m.stance}`} title={`${m.name} today: ${fmtPct(m.changePct)}`}>
            {m.symbol === 'BTC-USD' ? 'Bitcoin' : 'Market'} {TREND_ARROW[m.stance]} {fmtPct(m.changePct)}
          </span>
        )}
        {checks.length > 0 && (
          <span
            className={`tbar-chip ${fail ? 'tf-down' : pass === checks.length ? 'tf-up' : 'tf-flat'}`}
            title={`${pass} of ${checks.length} checks agree with this call. ${p.reason}`}
          >
            Checks {pass}/{checks.length} ✓
          </span>
        )}
        <span className="sig-meta">
          {SESSION_LABEL[data.session] || (live.intraday.available ? 'Live' : 'Daily')} signal at {fmtPrice(plan?.reference ?? data.price)}
          {data.earnings?.soon && <span className="sig-warn"> · earnings in {Math.max(0, data.earnings.daysAway)}d</span>}
          {stale && <span className="sig-stale"> · price moved {drift > 0 ? '+' : ''}{drift.toFixed(1)}%, refreshing</span>}
        </span>
        <span className="tbar-tools">
          <button className={`tbar-tool${tool === 'size' ? ' is-on' : ''}`} onClick={() => setTool((t) => (t === 'size' ? null : 'size'))} aria-expanded={tool === 'size'}>
            Size
          </button>
          <button className={`tbar-tool${tool === 'alerts' ? ' is-on' : ''}`} onClick={() => setTool((t) => (t === 'alerts' ? null : 'alerts'))} aria-expanded={tool === 'alerts'}>
            Price alerts{priceAlerts?.mine?.length ? ` (${priceAlerts.mine.length})` : ''}
          </button>
        </span>
        <button className="tbar-more" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
          {open ? 'Hide details ▴' : 'Details ▾'}
        </button>
      </div>

      {tool === 'size' && (
        <div className="tbar-open">
          <SizeCalc plan={plan} fractional={fractional} unit={unit} currencyLabel={currencyLabel} />
        </div>
      )}
      {tool === 'alerts' && priceAlerts && (
        <div className="tbar-open">
          <PriceAlertPanel mine={priceAlerts.mine} onAdd={priceAlerts.add} onRemove={priceAlerts.remove} price={livePrice} plan={plan} />
        </div>
      )}

      {open && (
        <div className="tbar-open">
          <AlignmentBar analysis={data} />
          <p className="tbar-reason">
            <strong>{p.level === 'No edge' ? 'No edge' : `${p.level} probability`}</strong>
            {p.winRate != null && p.level !== 'No edge' && ` · ${p.winRate}% of similar past days worked`} · {p.reason}
          </p>
          <button className="tbar-more" onClick={onDetails}>Full signal breakdown →</button>
        </div>
      )}
    </section>
  );
}

const EVIDENCE = {
  edge: { cls: 'ev-edge', text: 'beats chance', icon: '✓' },
  weak: { cls: 'ev-weak', text: 'unproven', icon: '≈' },
  chance: { cls: 'ev-chance', text: 'no proven edge', icon: '≈' },
  against: { cls: 'ev-against', text: 'history disagrees', icon: '✕' },
};

/** Says whether the Buy/Sell call has beaten chance in history, so a label alone isn't trusted. */
export function EvidenceTag({ evidence, reason }) {
  const e = evidence && EVIDENCE[evidence.verdict];
  if (!e) return null;
  const sign = evidence.edgePts >= 0 ? '+' : '';
  return (
    <span className={`ev-tag ${e.cls}`} title={reason}>
      <span aria-hidden="true">{e.icon}</span> {sign}{evidence.edgePts} pts vs avg day · {e.text}
    </span>
  );
}

function Lvl({ label, value, text, kind }) {
  return (
    <span className="sig-lvl">
      <span className="sig-lvl-label">{label}</span>
      <strong className={kind ? `lvl-${kind}` : ''}>{text ?? fmtPrice(value)}</strong>
    </span>
  );
}
