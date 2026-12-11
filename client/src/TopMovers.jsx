import { useEffect, useState } from 'react';
import { useCollapse, CollapseButton } from './collapse.jsx';
import { fmtPrice, fmtPct, fmtVolume, currencySign, displaySymbol } from './format.js';

// The server re-prices the leaders every 2 s in pre-market / after hours (when moves are fast
// and thin), and every 30 s in the regular session. Poll to match.
const REFRESH_MS = { regular: 30_000, pre: 2_000, post: 2_000, crypto: 10_000 };

// Panel wording per session. The server picks the session from the US market clock.
const MODE = {
  crypto: {
    title: 'Top crypto gainers',
    tag: '24h',
    sub: 'Since 00:00 UTC · live, 24/7',
    vs: 'since 00:00 UTC',
  },
  regular: {
    title: 'Top gainers · high volume',
    tag: 'Today',
    sub: 'Regular session · refreshed every 30 s',
    vs: 'vs previous close',
  },
  post: {
    title: 'After-hours gainers',
    tag: 'After hours',
    sub: '4:00–8:00 PM ET · live',
    vs: 'vs 4:00 PM close',
  },
  pre: {
    title: 'Pre-market gainers',
    tag: 'Pre-market',
    sub: '4:00–9:30 AM ET · live',
    vs: 'vs previous close',
  },
};

/** Right rail: top 3 gainers on high volume for whichever session is on now. */
export default function TopMovers({ current, onSelect, market = 'stocks', currency = 'USD', watchlist }) {
  const [state, setState] = useState({ data: null, error: null });
  const crypto = market === 'crypto';
  const [collapsed, toggle] = useCollapse('movers');

  useEffect(() => {
    setState({ data: null, error: null }); // a market switch must not show the other market's list
    let alive = true;
    let timer;
    let mode = crypto ? 'crypto' : 'regular';
    let loaded = false;
    const load = async () => {
      try {
        // Always load once; after that, skip polling while the tab is hidden.
        if (!loaded || document.visibilityState === 'visible') {
          const res = await fetch(`/api/movers${crypto ? `?market=crypto${currency === 'CAD' ? '&currency=CAD' : ''}` : ''}`);
          const json = await res.json();
          if (!res.ok) throw new Error(json.error || 'Failed to load movers');
          mode = json.mode || 'regular';
          loaded = true;
          if (alive) setState({ data: json, error: null });
        }
      } catch (e) {
        if (alive) setState((s) => ({ data: s.data, error: e.message }));
      }
      // Hidden tabs re-check slowly (browsers throttle timers anyway).
      const wait = document.visibilityState === 'visible' ? REFRESH_MS[mode] ?? 30_000 : 30_000;
      if (alive) timer = setTimeout(load, wait);
    };
    // Coming back to the tab: refresh straight away instead of waiting for the next tick.
    const onVisible = () => {
      if (document.visibilityState === 'visible' && alive) {
        clearTimeout(timer);
        load();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    load();
    return () => {
      alive = false;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [crypto, currency]);

  const { data, error } = state;
  const movers = data?.movers || [];
  // Ignore a stale list from the other market that arrives right after a tab switch.
  const stale = data && ((data.mode === 'crypto') !== crypto || (crypto && (data.currency === 'CAD') !== (currency === 'CAD')));
  const mode = crypto ? 'crypto' : MODE[data?.mode] && data.mode !== 'crypto' ? data.mode : 'regular';
  const m = MODE[mode];
  const extended = mode === 'pre' || mode === 'post';
  // Overnight/weekend the server returns the last after-hours session, marked not live.
  const sub = data && !data.live && extended ? 'Last after-hours session · market closed' : m.sub;

  return (
    <aside className={`card movers${collapsed ? ' is-collapsed' : ''}`} aria-label={m.title}>
      <CollapseButton collapsed={collapsed} onToggle={toggle} label="top gainers" />
      <div className="movers-head">
        <h2>
          {m.title}
          <span className={`session-tag session-${mode}`}>{m.tag}</span>
        </h2>
        <div className="movers-sub">
          {sub}
          {extended && data?.live && data.updatedAt && (
            <span className="movers-age" title="Prices of the leaders are refreshed every 2 s; the whole market is re-scanned every 20 s.">
              {' '}· updated {new Date(data.updatedAt).toLocaleTimeString()}
            </span>
          )}
        </div>
      </div>

      {(!data || stale) && !error && <p className="movers-empty">Loading…</p>}
      {error && !data && <p className="movers-empty">{error}</p>}
      {data?.note && <p className="movers-empty">{data.note}</p>}
      {data && !stale && movers.length === 0 && (
        <p className="movers-empty">
          {crypto
            ? 'No coin is up on unusually high volume right now.'
            : extended
            ? `No liquid stocks are up on meaningful ${mode === 'pre' ? 'pre-market' : 'after-hours'} volume yet.`
            : 'No liquid gainers with above-normal volume right now.'}
        </p>
      )}

      <ol className="movers-list">
        {(stale ? [] : movers).map((x, i) => (
          <li key={x.symbol} className="mover-item">
            <button
              className={`mover${x.symbol === current ? ' is-on' : ''}`}
              onClick={() => onSelect(x.symbol)}
              title={`Open ${x.symbol}`}
            >
              <span className="mover-rank">{i + 1}</span>
              <span className="mover-id">
                <span className="mover-sym">
                  {crypto ? displaySymbol(x.symbol) : x.symbol}
                  {x.smallCap && (
                    <span className="tag-risk" title={`Market cap ${fmtVolume(x.marketCap)}: small caps are more volatile and easier to move`}>
                      Small cap
                    </span>
                  )}
                </span>
                <span className="mover-name">{x.name}</span>
                {x.catalyst && (
                  <span
                    className={`mover-cat ${x.catalyst.tone > 0 ? 'tone-up' : x.catalyst.tone < 0 ? 'tone-down' : 'tone-flat'}`}
                    title={x.catalyst.latest ? x.catalyst.latest.headline : 'No company news in the last 24 hours. A big move without news is more likely to reverse.'}
                  >
                    {x.catalyst.key === 'none' ? 'No news' : x.catalyst.label}
                  </span>
                )}
                {x.risk && (x.risk.trend || x.risk.heavyVolume) && (
                  <span className="mover-risk">
                    {x.risk.trend && (
                      <span
                        className={`rk rk-${x.risk.trend}`}
                        title={`${x.risk.trend === 'above' ? 'Above' : 'Below'} its 200-day average by ${Math.abs(x.risk.vs200Pct).toFixed(1)}%. In a 10-year test, gainers above it were up 52.6% of the time after 20 days, against 46.9% below it. That is about the same as an ordinary day, so it is a risk marker, not a prediction.`}
                      >
                        {x.risk.trend === 'above' ? '▲ above 200-day' : '▼ below 200-day'}
                      </span>
                    )}
                    {x.risk.heavyVolume && (
                      <span className="rk rk-heavy" title="Volume is 4 times normal or more. In a 10-year test, about 1 in 3 such gainers fell a further 10% within 20 days.">
                        very heavy volume
                      </span>
                    )}
                  </span>
                )}
              </span>
              <span className="mover-px">
                <span className="mover-chg" title={m.vs}>
                  <span aria-hidden="true">▲</span> {fmtPct(x.changePct)}
                </span>
                <span className="mover-price">{fmtPrice(x.price)}</span>
              </span>
              {extended ? <ExtVolume x={x} mode={mode} /> : <RegVolume x={x} crypto={crypto} currency={currency} />}
            </button>
            {watchlist && (
              // A separate button beside the row (a button can't sit inside another button).
              <button
                className={`mover-add${watchlist.has(x.symbol) ? ' is-on' : ''}`}
                onClick={() => (watchlist.has(x.symbol) ? watchlist.remove(x.symbol) : watchlist.add(x.symbol))}
                aria-pressed={watchlist.has(x.symbol)}
                aria-label={watchlist.has(x.symbol) ? `Remove ${displaySymbol(x.symbol)} from watchlist` : `Add ${displaySymbol(x.symbol)} to watchlist`}
                title={watchlist.has(x.symbol) ? 'In your watchlist (click to remove)' : 'Add to your watchlist'}
              >
                {watchlist.has(x.symbol) ? '✓' : '+'}
              </button>
            )}
          </li>
        ))}
      </ol>

      {!crypto && data?.riskNote && !stale && movers.length > 0 && (
        <p className="movers-risknote" role="note">
          <strong>Risk:</strong> after a big one-day gain, about 1 in 5 stocks fell another 10% or more within a week.{' '}
          <span title={data.riskNote}>These labels describe risk; they don't predict the next move.</span>
        </p>
      )}

      <p className="movers-note">
        {crypto ? (
          <>
            Biggest coin gainers since 00:00 UTC (Yahoo's crypto day), among the top 250 coins, kept only when trading at
            least 1.5× their 3-month average volume. Excludes stablecoins and wrapped or staked copies, coins under a $10M
            market cap, and coins with under $1M traded.
            {data?.candidates != null && ` ${data.candidates} coins qualify right now.`}
          </>
        ) : extended ? (
          <>
            Biggest {mode === 'pre' ? 'pre-market' : 'after-hours'} % gainers {m.vs} (same basis as TradingView's
            {mode === 'pre' ? ' pre-market' : ' post-market'} change), scanning
            {data?.scanned ? ` ${data.scanned.toLocaleString()}` : ' all'} US stocks on Nasdaq, NYSE and NYSE American every
            20 s, with the leaders re-priced every 2 s. Kept only at $1 or more with at least 50k shares and $1M traded in
            this session, so a few tiny trades can't top the list.
            {data?.candidates != null && ` ${data.candidates} stocks qualify right now.`}
          </>
        ) : (
          <>
            Biggest % gainers on Nasdaq, NYSE and NYSE American (same order as Yahoo's Gainers page), kept only if trading
            at least 1.5× their 3-month average volume. Also excludes stocks under $1, under 500k shares traded or under $50M
            market cap.
            {data?.candidates != null && ` ${data.candidates} stocks qualify right now.`}
          </>
        )}
      </p>
    </aside>
  );
}

/** Regular session: today's volume vs the 3-month average. */
function RegVolume({ x, crypto = false, currency = 'USD' }) {
  return (
    <span className="mover-vol">
      <span title={crypto ? 'Traded value over the last 24 hours' : undefined}>
        Vol <strong>{crypto ? currencySign(currency) : ''}{fmtVolume(x.volume)}</strong>
      </span>
      <span className="rvol" title={crypto ? "Last 24 hours' volume vs. the 3-month daily average" : "Today's volume vs. the 3-month average"}>
        <strong>{x.rvol.toFixed(1)}×</strong> avg
      </span>
      <span className="rvol-bar" aria-hidden="true">
        <span style={{ width: `${Math.min(100, (Math.log2(x.rvol) / Math.log2(20)) * 100)}%` }} />
      </span>
    </span>
  );
}

/** Extended hours: shares traded this session, as a share of a normal full day. */
function ExtVolume({ x, mode }) {
  const pct = x.volPctOfDay;
  const dollars = x.dollarVolume ?? x.volume * x.price;
  return (
    <span className="mover-vol">
      <span title={`Shares traded in this ${mode === 'pre' ? 'pre-market' : 'after-hours'} session (Nasdaq)`}>
        {mode === 'pre' ? 'Pre' : 'AH'} vol <strong>{fmtVolume(x.volume)}</strong>
      </span>
      <span className="rvol" title="Dollar value traded in this session">
        <strong>${fmtVolume(dollars)}</strong>
      </span>
      {pct != null && (
        <span
          className="rvol"
          title={`This session's volume vs ${mode === 'pre' ? "the last session's" : "today's"} regular-session volume. Extended hours usually trade 2–5%; far more means news.`}
        >
          <strong>{pct >= 100 ? `${(pct / 100).toFixed(1)}×` : `${pct.toFixed(0)}%`}</strong> of {mode === 'pre' ? 'last day' : 'today'}
        </span>
      )}
    </span>
  );
}
