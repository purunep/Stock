import { useEffect, useRef, useState } from 'react';
import SearchBox from './SearchBox.jsx';
import StockChart from './StockChart.jsx';
import Recommendation from './Recommendation.jsx';
import SignalBadge from './SignalBadge.jsx';
import TopMovers from './TopMovers.jsx';
import AlignmentBar from './AlignmentBar.jsx';
import NewsPanel, { CatalystLine, useNews } from './NewsPanel.jsx';
import LiveNews from './LiveNews.jsx';
import PriceStrip from './PriceStrip.jsx';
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
const MARKETS = {
  stocks: { label: 'Stocks', brand: 'Live Stock Chart', defaultSymbol: 'AAPL', picks: WATCHLIST, seed: WATCHLIST.slice(0, 8) },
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
  if (s) return isCrypto(s) ? 'crypto' : 'stocks';
  return localStorage.getItem('market.v1') === 'crypto' ? 'crypto' : 'stocks';
};
const initialSymbol = (market) => new URLSearchParams(location.search).get('symbol')?.toUpperCase() || readLast()[market] || MARKETS[market].defaultSymbol;

export default function App() {
  const [market, setMarket] = useState(initialMarket);
  const [symbol, setSymbol] = useState(() => initialSymbol(initialMarket()));
  const M = MARKETS[market];
  const crypto = market === 'crypto';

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
    const m = isCrypto(s) ? 'crypto' : 'stocks';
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
  const news = useNews(symbol);
  const recoRef = useRef(null);
  const newsRef = useRef(null);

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
        <button className="ghost" onClick={toggleTheme} aria-label="Toggle theme">
          {dark ? 'Light' : 'Dark'}
        </button>
      </header>

      <PriceStrip symbol={symbol} quote={quote} loading={loading} bus={bus} />

      <nav className="watchlist" aria-label="Quick picks">
        {M.picks.map((s) => (
          <button key={s} className={`chip${s === symbol ? ' is-on' : ''}`} onClick={() => setSymbol(s)}>
            {crypto ? displaySymbol(s) : s}
          </button>
        ))}
      </nav>

      <div className="layout">
      <div className="layout-left">
        <WatchlistPanel watchlist={watchlist} current={symbol} onSelect={setSymbol} market={market} currency={currency} />
      </div>
      <div className="layout-main">
      <main className="card">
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

          <SignalBadge
            analysis={analysis}
            livePrice={!loading ? quote?.extPrice ?? quote?.price : null}
            onDetails={() => recoRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
          />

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

        <CatalystLine news={news} onMore={() => newsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })} />

        {analysis.data?.symbol === symbol && <AlignmentBar analysis={analysis.data} />}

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
          extended={analysis.data?.symbol === symbol ? analysis.data.live?.intraday?.extended : null}
        />

        {quote && !loading && (
          <dl className="stats">
            <Stat label="52-wk range" value={`${fmtPrice(quote.fiftyTwoWeekLow)} – ${fmtPrice(quote.fiftyTwoWeekHigh)}`} />
            <Stat label={crypto ? '24h volume' : 'Volume'} value={`${crypto ? currencySign(currency) : ''}${fmtVolume(quote.volume)}`} />
            <Stat label="Last trade" value={fmtTime(quote.marketTime, quote.timezone)} />
          </dl>
        )}
      </main>

      <NewsPanel symbol={symbol} news={news} panelRef={newsRef} />

      <Recommendation symbol={symbol} analysis={analysis} ref={recoRef} />
      </div>

      <div className="layout-side">
        <TopMovers current={symbol} onSelect={setSymbol} market={market} currency={currency} watchlist={watchlist} />
        <LiveNews
          symbols={[symbol, ...watchlist.list, ...M.picks].filter((s, i, a) => a.indexOf(s) === i).slice(0, 15)}
          current={symbol}
          onSelect={pick}
          market={market}
        />
      </div>
      </div>

      <footer className="foot">
        {crypto
          ? 'Data: Yahoo Finance and Finnhub; crypto trades 24/7 and prices can differ slightly between exchanges. Not investment advice.'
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
