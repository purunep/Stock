import { useEffect, useRef, useState } from 'react';
import SearchBox from './SearchBox.jsx';
import StockChart from './StockChart.jsx';
import Recommendation from './Recommendation.jsx';
import TradeBar from './TradeBar.jsx';
import { loadAlertPrefs, saveAlertPrefs, useSignalAlert } from './alerts.js';
import { usePriceAlerts } from './priceAlerts.js';
import TopMovers from './TopMovers.jsx';
import NewsPanel, { CatalystLine, useNews } from './NewsPanel.jsx';
import LiveNews from './LiveNews.jsx';
import TsxPanel from './TsxPanel.jsx';
import { useCollapse, CollapseButton } from './collapse.jsx';
import PremarketPanel from './PremarketPanel.jsx';
import PriceStrip from './PriceStrip.jsx';
import JustIn from './JustIn.jsx';
import MarketContext from './MarketContext.jsx';
import BreakingNews from './BreakingNews.jsx';
import ErrorBoundary from './ErrorBoundary.jsx';
import WakingUp from './WakingUp.jsx';
import { LivePrice, StreamBadge } from './LivePrice.jsx';
import WatchlistPanel from './WatchlistPanel.jsx';
import { useWatchlist } from './useWatchlist.js';
import { useAnalysis } from './useAnalysis.js';
import { useLiveFeed } from './useLiveFeed.js';
import { fmtPrice, fmtChange, fmtPct, fmtVolume, fmtTime, isCrypto, displaySymbol, currencySign } from './format.js';

const RANGES = [
  { key: '1d', label: '1D' },
  { key: '5d', label: '5D' },
  { key: '1mo', label: '1M' },
  { key: '6mo', label: '6M' },
  { key: '1y', label: '1Y' },
  { key: '5y', label: '5Y' },
];
const WATCHLIST = ['AMD','IBM', 'ANT', 'CBRS', 'INTC', 'OMH', 'CLRO', 'SPCX', 'MSFT', 'NVDA', 'TSLA', 'AMZN', 'GOOGL', 'FUSE', 'SKHY'  ,'FRVO' ,'BIYA' , 'MRAM', 'QNT', 'WCT', 'PLTR' , 'XNDU.TO', 'CNQ.TO' ,'VWAV'];
const CRYPTO_PICKS = ['BTC-USD', 'ETH-USD', 'SOL-USD', 'XRP-USD', 'DOGE-USD', 'ADA-USD', 'AVAX-USD', 'LINK-USD', 'BNB-USD', 'SHIB-USD', 'PEPE24478-USD', 'DOT-USD'];
const TSX_PICKS = ['RY.TO', 'TD.TO', 'SHOP.TO', 'ENB.TO', 'CNQ.TO', 'BNS.TO', 'CP.TO', 'AC.TO'];
const MARKETS = {
  stocks: { label: 'Stocks', brand: 'Live Stock Chart', defaultSymbol: 'AAPL', picks: WATCHLIST, seed: WATCHLIST.slice(0, 8) },
  tsx: { label: 'TSX', brand: 'Live TSX Chart', defaultSymbol: 'RY.TO', picks: TSX_PICKS, seed: TSX_PICKS },
  crypto: { label: 'Crypto', brand: 'Live Crypto Chart', defaultSymbol: 'BTC-USD', picks: CRYPTO_PICKS, seed: CRYPTO_PICKS.slice(0, 8) },
};
const LAST_KEY = 'lastSymbol.v1';
const readLast = () => {
  try {
    return JSON.parse(localStorage.getItem(LAST_KEY)) || {};
  } catch {
    return {};
  }
};
const STATE_LABEL = {
  REGULAR: 'Market open',
  PRE: 'Pre-market',
  POST: 'After hours',
  CLOSED: 'Market closed',
  UNKNOWN: '',
};

// The symbol in the URL decides the market (BTC-USD -> crypto); otherwise the last tab used.
const initialMarket = () => {
  const s = new URLSearchParams(location.search).get('symbol');
  if (s) return isCrypto(s) ? 'crypto' : /\.TO$/i.test(s) ? 'tsx' : 'stocks';
  const saved = localStorage.getItem('market.v1');
  return saved === 'crypto' || saved === 'tsx' ? saved : 'stocks';
};
const initialSymbol = (market) => new URLSearchParams(location.search).get('symbol')?.toUpperCase() || readLast()[market] || MARKETS[market].defaultSymbol;

export default function App() {
  const [market, setMarket] = useState(initialMarket);
  const [symbol, setSymbol] = useState(() => initialSymbol(initialMarket()));
  const M = MARKETS[market];
  const crypto = market === 'crypto';
  const tsx = market === 'tsx';

  // Switch tabs: remember where each market was, and open the other one where it was left.
  const switchMarket = (next) => {
    if (next === market) return;
    const last = readLast();
    last[market] = symbol;
    localStorage.setItem(LAST_KEY, JSON.stringify(last));
    localStorage.setItem('market.v1', next);
    setMarket(next);
    setSymbol(last[next] || MARKETS[next].defaultSymbol);
  };
  // Picking a coin from anywhere (a search hit, a news chip) belongs to the crypto tab, and a
  // stock to the stocks tab, so route by the symbol.
  const pick = (s) => {
    // A coin goes to Crypto. On the TSX tab only a non-Canadian ticker leaves it; elsewhere a .TO stays put.
    const m = isCrypto(s) ? 'crypto' : market === 'tsx' ? (/\.TO$/i.test(s) ? 'tsx' : 'stocks') : market === 'crypto' ? 'stocks' : market;
    if (m !== market) {
      const last = readLast();
      last[market] = symbol;
      last[m] = s;
      localStorage.setItem(LAST_KEY, JSON.stringify(last));
      localStorage.setItem('market.v1', m);
      setMarket(m);
    }
    setSymbol(s);
  };
  const [range, setRange] = useState('1d');
  const [chartType, setChartType] = useState('candle');
  const [dark, setDark] = useState(() => {
    const d = matchMedia('(prefers-color-scheme: dark)').matches;
    document.documentElement.dataset.theme = d ? 'dark' : 'light';
    return d;
  });
  // Currency view for the crypto tab (coins are quoted in USD; CAD converts at the live rate).
  const [cadOn, setCadOn] = useState(() => localStorage.getItem('crypto.currency.v1') === 'CAD');
  const currency = crypto && cadOn ? 'CAD' : 'USD';
  const setCurrency = (c) => {
    localStorage.setItem('crypto.currency.v1', c);
    setCadOn(c === 'CAD');
  };
  const { quote, bars, warmup, resetSeq, status, error, loading, bus } = useLiveFeed(symbol, range, currency);
  // User's own watchlist (left panel), saved in the browser. First run starts from the quick picks.
  const watchlist = useWatchlist(M.seed, market);
  const analysis = useAnalysis(symbol, currency);
  const [chartMin, toggleChart] = useCollapse('chart');
  const [detailsMin, toggleDetails] = useCollapse('details');
  const [alertPrefs, setAlertPrefs] = useState(loadAlertPrefs);
  const setAlertPref = (patch) =>
    setAlertPrefs((p) => {
      const next = { ...p, ...patch };
      saveAlertPrefs(next);
      return next;
    });
  const sigAlert = useSignalAlert(symbol, analysis.data, { on: alertPrefs.on, hold: alertPrefs.hold });
  // Price alerts are keyed like the tick bus (":CAD" for the Canadian view), so a CAD price never trips a USD level.
  const priceAlerts = usePriceAlerts({ symbol, busKey: `${symbol.toUpperCase()}${currency === 'CAD' ? ':CAD' : ''}`, bus });
  const news = useNews(symbol);
  const recoRef = useRef(null);
  const newsRef = useRef(null);
  const detailRef = useRef(null);
  // Signal breakdown and News share one tabbed card under the chart (was two long cards).
  const [tab, setTab] = useState('signal');
  const openTab = (t) => {
    setTab(t);
    if (detailsMin) toggleDetails(); // opening a tab from a link must show it
    // wait a frame so the chosen panel is visible before scrolling to the card
    requestAnimationFrame(() => detailRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  };

  // Set the theme attribute *before* re-render so the chart reads the new CSS variables.
  const toggleTheme = () => {
    const next = !dark;
    document.documentElement.dataset.theme = next ? 'dark' : 'light';
    setDark(next);
  };

  useEffect(() => {
    const url = new URL(location.href);
    url.searchParams.set('symbol', symbol);
    history.replaceState(null, '', url);
    document.title = quote?.price != null && !loading ? `${symbol} ${fmtPrice(quote.price)}` : `${symbol} · Live`;
  }, [symbol, quote?.price, loading]);

  useEffect(() => {
    localStorage.setItem('market.v1', market);
    document.title = `${symbol} · ${M.label}`;
  }, [market]); // eslint-disable-line react-hooks/exhaustive-deps

  const dir = quote?.change > 0 ? 'up' : quote?.change < 0 ? 'down' : 'flat';
  const live = status === 'live' && !error;

  return (
    <div className="app">
      {/* The newest headline overall, only while it is under 2 minutes old. */}
      <ErrorBoundary name="The breaking headline" resetKey={market}>
        <BreakingNews
          symbols={[symbol, ...watchlist.list, ...M.picks].filter((s, i, a) => a.indexOf(s) === i).slice(0, 15)}
          market={market}
          onSelect={pick}
        />
      </ErrorBoundary>
      <header className="topbar">
        <div className="brand">{M.brand}</div>
        <nav className="tabs" role="tablist" aria-label="Market">
          {Object.entries(MARKETS).map(([key, m]) => (
            <button key={key} role="tab" aria-selected={key === market} className={`tab${key === market ? ' is-on' : ''}`} onClick={() => switchMarket(key)}>
              {m.label}
            </button>
          ))}
        </nav>
        {crypto && (
          <div className="seg cur-switch" role="group" aria-label="Currency">
            <button className={currency === 'USD' ? 'is-on' : ''} onClick={() => setCurrency('USD')} title="US dollars, as quoted by the exchanges">
              USD
            </button>
            <button className={currency === 'CAD' ? 'is-on' : ''} onClick={() => setCurrency('CAD')} title="Canadian dollars, converted at the live USD/CAD rate">
              CAD
            </button>
          </div>
        )}
        <SearchBox
          onSelect={pick}
          market={market}
          placeholder={crypto ? 'Search coin (e.g. BTC, Solana, Pepe)' : undefined}
        />
        <button
          className="theme-btn"
          onClick={toggleTheme}
          aria-label={dark ? 'Switch to light theme' : 'Switch to dark theme'}
          title={dark ? 'Light theme' : 'Dark theme'}
        >
          {dark ? (
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <circle cx="12" cy="12" r="4" />
              <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41" />
            </svg>
          ) : (
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
            </svg>
          )}
        </button>
      </header>

      <PriceStrip symbol={symbol} quote={quote} loading={loading} bus={bus} />
      <ErrorBoundary name="Market context" resetKey={symbol}>
        <MarketContext symbol={symbol} />
      </ErrorBoundary>
      {/* The newest headline for this symbol, only while it is under 30 minutes old. */}
      <ErrorBoundary name="The headline" resetKey={symbol}>
        <JustIn symbol={symbol} news={news} onMore={() => openTab('news')} />
      </ErrorBoundary>

      <div className="layout">
      <div className="layout-left">
        <ErrorBoundary name="The watchlist" resetKey={market}>
          <WatchlistPanel watchlist={watchlist} current={symbol} onSelect={setSymbol} market={market} currency={currency} />
        </ErrorBoundary>
      </div>
      <div className="layout-main">
      <main className={`card${chartMin ? ' is-collapsed' : ''}`}>
        <CollapseButton collapsed={chartMin} onToggle={toggleChart} label="chart" />
        <section className="quote">
          <div className="quote-id">
            <h1>
              {displaySymbol(symbol)}
              <button
                className={`star${watchlist.has(symbol) ? ' is-on' : ''}`}
                onClick={() => (watchlist.has(symbol) ? watchlist.remove(symbol) : watchlist.add(symbol))}
                aria-pressed={watchlist.has(symbol)}
                aria-label={watchlist.has(symbol) ? `Remove ${symbol} from watchlist` : `Add ${symbol} to watchlist`}
                title={watchlist.has(symbol) ? 'In your watchlist (click to remove)' : 'Add to your watchlist'}
              >
                {watchlist.has(symbol) ? '★' : '☆'}
              </button>
            </h1>
            <div className="quote-name">
              {quote && !loading ? `${quote.name} · ${quote.exchange} · ${quote.currency}` : ' '}
            </div>
          </div>

          {quote && !loading && (
            <div className="quote-price">
              {/* While the market is open the price follows every trade; otherwise it's the close. */}
              <LivePrice
                bus={bus}
                base={quote.price}
                prevClose={quote.prevClose}
                className="price"
                showChange={quote.marketState === 'REGULAR'}
                sign="delta"
              />
              {quote.marketState !== 'REGULAR' && (
                <span className={`delta delta-${dir}`}>
                  <span aria-hidden="true">{dir === 'up' ? '▲' : dir === 'down' ? '▼' : '■'}</span>
                  {fmtChange(quote.change)} ({fmtPct(quote.changePct)})
                </span>
              )}
              <StreamBadge bus={bus} marketState={quote.marketState} />
              {quote.extPrice != null ? (
                <span className="ext" title={`Extended-hours trading: ${quote.marketState === 'POST' ? '4:00–8:00 PM' : '4:00–9:30 AM'} ET`}>
                  <span className="ext-tag">{STATE_LABEL[quote.marketState]}</span>
                  <strong>{fmtPrice(quote.extPrice)}</strong>
                  {quote.extChangePct != null && (
                    <span className={quote.extChangePct >= 0 ? 'stance-bullish' : 'stance-bearish'}>
                      {quote.extChangePct >= 0 ? '▲' : '▼'} {fmtPct(quote.extChangePct)}
                    </span>
                  )}
                  <span className="ext-note">{quote.marketState === 'POST' ? 'vs 4:00 PM close' : 'vs prev close'}</span>
                </span>
              ) : (
                quote.marketState === 'CLOSED' && <span className="ext ext-note">At close</span>
              )}
            </div>
          )}

          <div className={`status ${live ? 'is-live' : ''}`} title={error || status}>
            <span className="dot" aria-hidden="true" />
            {error
              ? error
              : status !== 'live'
              ? status === 'connecting' ? 'Connecting…' : 'Reconnecting…'
              : loading
              ? 'Loading…'
              : `Live · ${crypto ? 'trades 24/7' : STATE_LABEL[quote?.marketState] || ''}`}
            {quote && !loading && live && (
              <span className="updated">updated {new Date(quote.updatedAt).toLocaleTimeString()}</span>
            )}
          </div>
        </section>

        <ErrorBoundary name="The trade bar" resetKey={symbol}>
          <TradeBar
            analysis={analysis.data?.symbol === symbol ? analysis : { data: null, loading: true, error: null }}
            livePrice={!loading ? quote?.extPrice ?? quote?.price : null}
            onDetails={() => openTab('signal')}
            alertOn={alertPrefs.on}
            onToggleAlert={() => setAlertPref({ on: !alertPrefs.on })}
            alertHold={alertPrefs.hold}
            onToggleHold={() => setAlertPref({ hold: !alertPrefs.hold })}
            alert={sigAlert.alert}
            onDismissAlert={sigAlert.dismiss}
            priceAlerts={priceAlerts}
            fractional={crypto}
            unit={crypto ? displaySymbol(symbol) : 'shares'}
            currencyLabel={currencySign(crypto ? currency : tsx ? 'CAD' : 'USD') || '$'}
          />
        </ErrorBoundary>

        <CatalystLine news={news} onMore={() => openTab('news')} />

        <div className="controls">
          <div className="seg" role="group" aria-label="Range">
            {RANGES.map((r) => (
              <button key={r.key} className={r.key === range ? 'is-on' : ''} onClick={() => setRange(r.key)}>
                {r.label}
              </button>
            ))}
          </div>
          <div className="seg" role="group" aria-label="Chart type">
            <button className={chartType === 'area' ? 'is-on' : ''} onClick={() => setChartType('area')}>
              Line
            </button>
            <button className={chartType === 'candle' ? 'is-on' : ''} onClick={() => setChartType('candle')}>
              Candles
            </button>
          </div>
        </div>

        <ErrorBoundary name="The chart" resetKey={`${symbol}:${range}:${chartType}:${currency}`}>
          <StockChart
            bars={bars}
            warmup={warmup}
            resetSeq={resetSeq}
            quote={quote}
            chartType={chartType}
            range={range}
            dark={dark}
            dimmed={loading}
            bus={bus}
            plan={analysis.data?.symbol === symbol ? analysis.data.plan : null}
            zones={analysis.data?.symbol === symbol ? analysis.data.zones : null}
            alertLevels={priceAlerts.mine}
            extended={analysis.data?.symbol === symbol ? analysis.data.live?.intraday?.extended : null}
          />
        </ErrorBoundary>

        {quote && !loading && (
          <dl className="stats">
            <Stat label="52-wk range" value={`${fmtPrice(quote.fiftyTwoWeekLow)} – ${fmtPrice(quote.fiftyTwoWeekHigh)}`} />
            <Stat label={crypto ? '24h volume' : 'Volume'} value={`${crypto ? currencySign(currency) : ''}${fmtVolume(quote.volume)}`} />
            <Stat label="Last trade" value={fmtTime(quote.marketTime, quote.timezone)} />
          </dl>
        )}
      </main>

      <section className={`card detail${detailsMin ? ' is-collapsed' : ''}`} ref={detailRef} aria-label="Details">
        <CollapseButton collapsed={detailsMin} onToggle={toggleDetails} label="signal and news details" />
        <div className="detail-tabs" role="tablist" aria-label="Details">
          <button role="tab" id="tab-signal" aria-selected={tab === 'signal'} aria-controls="panel-signal" className={`dtab${tab === 'signal' ? ' is-on' : ''}`} onClick={() => setTab('signal')}>
            Signal breakdown
          </button>
          <button role="tab" id="tab-news" aria-selected={tab === 'news'} aria-controls="panel-news" className={`dtab${tab === 'news' ? ' is-on' : ''}`} onClick={() => setTab('news')}>
            News
            {news.data?.items?.length ? <span className="dtab-count">{news.data.items.length}</span> : null}
          </button>
        </div>
        <div role="tabpanel" id="panel-signal" aria-labelledby="tab-signal" hidden={tab !== 'signal'}>
          <Recommendation symbol={symbol} analysis={analysis} ref={recoRef} bare />
        </div>
        <div role="tabpanel" id="panel-news" aria-labelledby="tab-news" hidden={tab !== 'news'}>
          <NewsPanel symbol={symbol} news={news} panelRef={newsRef} bare />
        </div>
      </section>
      </div>

      <div className="layout-side">
        {!tsx && !crypto && (
          <ErrorBoundary name="The pre-market news panel" resetKey={market}>
            <PremarketPanel symbols={[symbol, ...watchlist.list].filter((s, i, a) => a.indexOf(s) === i).slice(0, 15)} current={symbol} onSelect={pick} />
          </ErrorBoundary>
        )}
        {tsx ? (
          <ErrorBoundary name="The TSX panel" resetKey={market}>
            <TsxPanel current={symbol} onSelect={pick} />
          </ErrorBoundary>
        ) : (
        <ErrorBoundary name="Top gainers" resetKey={market}>
          <TopMovers current={symbol} onSelect={setSymbol} market={market} currency={currency} watchlist={watchlist} />
        </ErrorBoundary>
        )}
        {!tsx && !crypto && (
          <ErrorBoundary name="Volume waking up" resetKey={market}>
            <WakingUp current={symbol} onSelect={setSymbol} />
          </ErrorBoundary>
        )}
        {!tsx && <LiveNews
          symbols={[symbol, ...watchlist.list, ...M.picks].filter((s, i, a) => a.indexOf(s) === i).slice(0, 15)}
          current={symbol}
          onSelect={pick}
          market={market}
        />}
      </div>
      </div>

      <footer className="foot">
        {crypto
          ? 'Data: Yahoo Finance and Finnhub; crypto trades 24/7 and prices can differ slightly between exchanges. Not investment advice.'
          : tsx
          ? 'Data: Yahoo Finance (TSX prices may be delayed about 15 minutes; shown in Canadian dollars). Not investment advice.'
          : 'Data: Yahoo Finance (may be delayed for some exchanges). Not investment advice.'}
      </footer>
    </div>
  );
}

function Stat({ label, value }) {
  return (
    <div className="stat">
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}
