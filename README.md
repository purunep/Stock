# Live Stock Chart

React + Node app for live price charts of any stock, ETF, index or crypto, with a buy/sell signal for each one.

- **Real-time chart.** The forming candle moves with every trade, the way a trading terminal's does: the price in the header and the key-prices strip ticks and flashes green or red, the candle's close, high, low and volume update live, and a new candle opens the moment a new minute begins. A badge next to the price shows how fresh it is ("Live", or "Last trade 12s ago"). Details under "Real-time trades" below.
- **Live chart.** Prices are also polled to keep history exact: every 5 s on the 1D view, every 15 s on 5D, every 60 s on the longer ranges.
- **Ranges and views.** Opens on 1D with 1-minute candlesticks, including pre/post-market. Other ranges: 5D, 1M, 6M, 1Y, 5Y. Candlestick or line chart, with volume and an OHLC readout under the crosshair.
- **Trade bar.** One strip under the price for the decision: the verdict, whether its history beats chance, the buy/stop/target levels and R:R, and a one-line check of trend, market and probability checks. **Details** opens the trend strip and the reason; the full signal breakdown and the news sit in tabs under the chart.
- **Chart overlays.** VWAP (solid blue), EMA 90 (dashed yellow) and EMA 150 (dotted pink) on the chart, each labelled on the price axis. One row above the chart holds the line toggles (with an arrow for above or below), the trade-level, volume-profile and OBV toggles, and a one-line trend read. Click an item to hide or show it; the choice is remembered.
- **Uncluttered labels.** The chart keeps an empty strip to the right of the newest candle (about 18% of its width, 56–150 px). Line names (VWAP, EMA, SMA) and the support/resistance chips are drawn there, so they never cover the candles, and names that would land on top of each other take separate columns. The price axis keeps only the live price and the entry, stop and target; the stop and target show how far they are from the price in %. The line read and the zone read share one chip.
- **Trade levels on the chart.** The signal's entry, target and stop are drawn as labelled lines, with the reward zone shaded green and the risk zone shaded red.
- **Size and price alerts (trade bar).** Two buttons open tools next to the signal. **Size** works out how much to buy: enter your account and the risk you accept (1% by default), and it fills in the signal's entry, stop and target. It shows the shares or coins to buy, what it costs, the loss if the stop is hit and the gain at the target. It warns when a position costs more than the account. Shares are whole numbers; coins can be fractional. **Price alerts** rings when a live trade reaches a level you choose, once, with a chime and a banner. You can type a level or click the signal's stop, target or entry. Levels show on the chart as bell lines. Alerts are saved in this browser, and they only run while the page is open. The rules are in `client/src/tradeMath.js` and tested by `scripts/test-trade.mjs`. Sizing ignores fees and slippage, and a fast move can fill past the stop.
- **Signal alerts (bell on the trade bar).** Turn on **Alert** and the app plays a short chime when the signal for the stock on screen switches to **Buy** (rising tones) or **Sell** (falling tones), and shows a banner. Tick **Hold too** to also hear a switch back to Hold. To avoid ringing on every wobble, the score needs to cross +15 or −15, and then show that stance in two readings in a row; going back into Hold needs the score to fall inside ±10. A system notification also appears when the tab is in the background (you allow it when you first turn the bell on). The rules and their tests are in `client/src/alertLogic.js` and `scripts/test-alerts.mjs`. Alerts only run while the page is open in a browser tab.
- **200-day line (trend guide, daily ranges only).** An optional purple line showing the 200-day average, switched on from the chart row on 6M, 1Y and 5Y. Price above it means a long-term uptrend, below it a downtrend. It is not a buy or sell signal: over 10 years on 39 stocks, price rose after 20 days 56.4% of the time above the line and 55.8% below it (`node scripts/eval-200d.mjs`).
- **Support and resistance (automatic).** The chart draws up to two zones above and two below the price: bands where the stock has turned several times on the daily chart. `server/src/levels.js` finds the swing highs and lows, merges turns that cluster within half a typical daily range, weights recent turns more, and shows the band's middle half. Each band has a chip at the right edge: **S** (support) or **R** (resistance), how many times price turned there (**⇄** when it has acted as both), and how far it is from the price, for example `R 8× ⇄ +0.8%`. Beside the line read in the chart row, a short note says where the price sits against the nearest zones: above resistance (breakout, not confirmed), below support (breakdown, not confirmed), or between them. The toggle sits in the chart row. **These are past turning points, not predictions.** In a 10-year walk-forward test of 39 stocks (`node scripts/eval-levels.mjs`), price held at a detected zone about as often as at a random level (53.6% vs 57.5% for support; 47.5% vs 50.5% for resistance). So the zones show where the stock has reacted before, not where it will.
- **Volume tools.** Volume bars at 2× or more the normal volume for that time of day are shown in full colour. A volume profile on the right edge shows how much traded at each price, with the busiest price (POC) marked. An OBV (on-balance volume) panel sits under the chart, with a read of whether it confirms or diverges from price.
- **Trend alignment.** Opened from the trade bar's **Details**: the trend on the 1-minute, 5-minute, daily and weekly timeframes, the S&P 500's direction, how the stock is doing against the market today, and which probability checks passed.
- **"Just in" headline (top of the page).** One line right under the top price strip shows the newest headline about the symbol on screen, so you don't have to scroll to the news. It appears only if the headline is **under 30 minutes old** and names the company or coin in its title (a story that only mentions it in passing is skipped). When nothing qualifies, the line is not drawn at all, so old news never takes up space. It reads the news the page already loads, so it adds no extra request, re-checks every 15 seconds so it appears when a story lands and disappears (within about 15 seconds) once it turns 30 minutes old. Click the headline to open the article, or **All news** to jump to the News tab. The rule is in `client/src/freshNews.js`, tested by `scripts/test-fresh-news.mjs`.
- **News and catalysts.** Company news for the last 7 days from Finnhub, under the chart. Each headline is tagged by type (earnings, share offering, FDA, M&A, analyst rating, legal…) and tone. A one-line "why it's moving" summary sits under the price, each top gainer shows its catalyst or "No news", and the probability rating checks the news. Needs a free Finnhub API key (see below).
- **My watchlist (left column).** Add any stock, ETF or crypto with the search field (type a ticker or a company name), click a row to load it, or use the ☆ star next to the symbol to add or remove the stock you're viewing. Each row shows the live price and day change, refreshed every 10 seconds, plus the extended-hours change outside regular hours. **Edit** reorders or removes symbols. The list is saved in this browser and syncs across open tabs. A **Sort** menu under the search field shows the list as **My order**, **Name A–Z** (by company name) or **Symbol A–Z**. Sorting only changes what you see: your saved order is never touched, so My order is always one click away, and the Edit arrows work only in My order. Each tab (stocks, coins) remembers its own choice. Names that have not loaded yet, or symbols with no data, go to the bottom.
- **Search.** Look up symbols by ticker or company name, for example `AAPL`, `tesla` or `BTC-USD`.
- **Buy / Sell signal.** Seven daily technical indicators, five intraday indicators at the live price, and the Wall Street analyst consensus, combined into one live score from −100 to +100.
- **Probability.** A back-test over two years of the stock's own history shows how often similar setups actually worked, rated High, Moderate or Low.
- **Top gainers on high volume.** The right-hand rail lists the 3 liquid US stocks with the biggest gain today that are trading well above their normal volume. Click a row to open it, or the **+** beside it to add it to your watchlist. Each stock gainer also has risk labels: **above / below 200-day** (its trend) and **very heavy volume** (4× normal or more). A note under the list says that after a big one-day gain, about 1 in 5 stocks fell another 10% within a week. The list is still ranked by % gain: a 10-year test of 3,865 big-gainer days (`node scripts/eval-gainers.mjs`) found that big gainers rose less often than an ordinary day afterwards, and no trait reliably picked the winners, so the labels describe risk instead of predicting the next move. Coins get no labels, since that test covered stocks only.
- Light and dark themes. The chosen symbol is kept in the URL (`?symbol=NVDA`).

**Usage counter.** The page loads [GoatCounter](https://www.goatcounter.com) (site `stock`), a privacy-friendly counter that sets no cookies and needs no consent banner. It records page views, the page address, the referring site, the browser type and the country. It does not record which stocks you look at, and it skips visits from `localhost`. The statistics are viewed at `https://stock.goatcounter.com`.

Data comes from Yahoo Finance's public endpoints, so no API key is needed. Some exchanges' quotes may be delayed.

## Deploy it

Two ways to host it, both from this repo: `render.yaml` for Render (push to GitHub, then New > Blueprint), and `azuredeploy.ps1` for Azure App Service (see `azureREADME.md`).

## Volume waking up (stocks tab)

Under Top gainers, a second list shows up to 3 stocks that are trading **well ahead of their normal volume for this time of day** and are **up more than 10%** since yesterday's close. It runs in the regular session only, from 9:45 AM to 3:30 PM ET (the opening burst makes the first 15 minutes noise, and shortened days have a different volume pattern). It is ranked by how far ahead of pace the volume is, not by raw volume, using the typical share of a day's volume traded by each minute (measured from 5,367 trading days: about 15% by 10:00, 24% by 10:30, 51% by 12:30). Funds, stocks under $1, and stocks that normally trade under 300k shares a day are left out, because a small trade there looks like a huge multiple. It never repeats the stocks Top gainers is showing, so the two lists show different stocks: the next ones down are used instead. The list is empty when nothing else qualifies, on purpose.

**It is not a prediction.** Three backtests (`node scripts/eval-early-movers.mjs`, `eval-early-movers-2y.mjs`, `eval-early-daily.mjs`; about 90 stocks, from 60 days of 5-minute bars to 10 years of daily bars, returns measured against the same-day average of all stocks) found no early volume rule that picked stocks that then did better than the others. The same volume surge with the price falling did as well as with it rising. Heavy early volume means a bigger move is more likely, in either direction. The list says so on screen. Rules: `server/src/wakingUp.js`, tests: `scripts/test-waking-up.mjs`.

## If a part of the page breaks

Each main part (chart, trade bar, watchlist, top gainers, the "Just in" line) has its own error guard. If one of them hits an error, it shows a short notice with a **Retry** button and the rest of the page keeps working, instead of the whole page going white. Switching symbol also brings it back.

A blank page used to happen when the live trade stream had drawn a newer candle than the latest poll: the poll then tried to write an older bar, and the chart library throws "Cannot update oldest data" on that. The chart now never writes a bar older than its newest one, and never moves its newest time backwards.

## Run it

Requires Node 20 or later.

```bash
npm install
```

```bash
npm run install:all
```

```bash
npm run dev
```

**News (optional):** get a free API key at [finnhub.io](https://finnhub.io/register), copy `.env.example` to `.env` in the project root, and set `FINNHUB_API_KEY=` in it. `.env` is git-ignored, and the key is only used by the server, never sent to the browser. Without a key, everything else works and the news panel says news is off.

Then open http://localhost:5173. `npm run dev` starts both processes:

| Process | Port | What it does |
|---|---|---|
| `server/` (Express + ws) | 4000 (`API_PORT` env var; in production it uses `PORT`) | Fetches from Yahoo, caches, shares one poller per symbol between clients, runs the analysis |
| `client/` (Vite + React) | 5173 | UI. Proxies `/api` and `/ws` to the server |

## Deploy for free on Render

In production one Node service does everything: it serves the built React app, the API and the WebSocket from a single URL, so there are no CORS or cross-domain settings. [render.yaml](render.yaml) describes the service.

1. **Put the project on GitHub.** In this folder:
   ```bash
   git init
   git add .
   git commit -m "Initial commit"
   ```
   Then create an empty repository on github.com and follow its "push an existing repository" instructions. The `.gitignore` already excludes `node_modules`, the build output and `.env` files.
2. **Create the service.** In the [Render dashboard](https://dashboard.render.com), choose **New → Blueprint**, connect your GitHub account, and pick the repository. Render reads `render.yaml`, shows a free web service called `stock-live`, and you click **Apply**.
3. **Add the news key (optional):** in the service's **Environment** tab, add `FINNHUB_API_KEY` with your key, and save. Render restarts the service with it. `render.yaml` declares the variable but never stores its value.
4. **Wait for the first build** (a few minutes). Your app is then live at `https://stock-live-<suffix>.onrender.com`.

To try the production setup locally first:

```bash
npm run build
```

```bash
NODE_ENV=production PORT=8080 npm start
```

Then open http://localhost:8080.

**Free-tier behaviour on Render:**
- The service **sleeps after 15 minutes with no traffic** and takes about a minute to wake on the next visit. Open WebSocket connections count as traffic, so while someone has the page open it stays awake.
- Free instances have **750 hours a month**, which covers one always-on service for the whole month.
- Restarts happen occasionally. The browser reconnects by itself, and the app keeps no data on disk, so nothing is lost.

**Built-in protections for a public site:** `/api` is limited to 120 requests per minute per IP address (HTTP 429 after that), and the server accepts at most 200 simultaneous live connections. Both limits are constants at the top of `server/src/index.js`.

**Before sharing the link widely, know that** the data comes from Yahoo Finance's unofficial public endpoints. They are fine for personal use, but cloud servers can be rate-limited or blocked by Yahoo, and Yahoo's terms don't allow redistributing its data. For a real public product, replace `server/src/yahoo.js` with a licensed data provider.

## API

| Endpoint | Description |
|---|---|
| `GET /api/search?q=tesla` | Symbol search |
| `GET /api/chart/:symbol?range=1d` | Quote + OHLCV bars. Ranges: `1d 5d 1mo 6mo 1y 5y` |
| `GET /api/analysis/:symbol` | Buy/sell recommendation with per-signal breakdown, intraday signals and probability |
| `GET /api/movers` | Top 3 US gainers on high relative volume |
| `GET /api/quotes?symbols=AAPL,PLTR` | Compact live quotes (price, day change, extended-hours price) for up to 50 symbols |
| `GET /api/news/:symbol` | Last 7 days of company news, tagged, with a 24-hour catalyst summary |
| `GET /api/news-feed?symbols=AAPL,TSLA` | Newest symbol-tagged headlines across those symbols, the top gainers and big caps |
| `GET /api/diagnostics` | Which upstream data sources this server can reach, and whether news is enabled |
| `WS /ws` | Send `{"type":"subscribe","symbol":"AAPL","range":"1d"}` to get a `snapshot`, then a `tick` on each poll |

## How the recommendation works

`server/src/analysis.js` scores each signal from −1 (bearish) to +1 (bullish). The weighted average × 100 is the overall score.

| Group | Signal | Weight | Logic |
|---|---|---|---|
| Technical | Price trend | 2 | Distance of price above or below the 50- and 200-day SMAs |
| Technical | 50/200-day cross | 1 | Golden or death cross in the last 30 days, else which SMA is on top |
| Technical | RSI (14) | 1.5 | >70 overbought (bearish), <30 oversold (bullish), else momentum |
| Technical | MACD (12,26,9) | 1.5 | Histogram size and direction, recent crossovers |
| Technical | Bollinger %B | 0.75 | Above the upper band = extended, below the lower band = oversold |
| Technical | Momentum | 1.25 | 1-month and 3-month rate of change |
| Technical | Volume | 0.5 | Whether 5-day volume against the 20-day average confirms the move |
| Analysts | Consensus | 2.5 | Yahoo's mean rating (1 strong buy … 5 strong sell) |
| Analysts | Price target | 2 | Upside or downside to the mean 12-month target |

### Crypto tab

The **Crypto** tab (next to **Stocks** in the top bar) shows the same chart, live price, signal, watchlist, gainers and news for coins. Each tab remembers its own last symbol and its own watchlist. A symbol in the URL picks its tab (`?symbol=BTC-USD` opens Crypto).

**What differs from stocks**
- **Symbols** are Yahoo pairs: `BTC-USD`, `SOL-USD`, `PEPE24478-USD`. Typing `sol` on the crypto tab means `SOL-USD`. Search returns coins only, so futures and stock tickers don't clutter it.
- **Gainers** are 24-hour gains among the top 250 coins by market cap, on at least `$1M` traded and `1.5×` their 3-month volume. Stablecoins, wrapped and staked copies (WBTC, stETH…) and coins under `$10M` cap are left out. Yahoo measures crypto's day from **00:00 UTC**, so "24h" means since then.
- **Signal**: Bitcoin is the benchmark instead of the S&P 500, the opening-range breakout is skipped (a coin has no daily open), and there are no analyst ratings. Prices show as many decimals as a coin needs, so SHIB reads `0.000003520`, not `0.00`.
- **News** comes from the coin publishers' own feeds (CoinDesk, Cointelegraph, Decrypt), Yahoo and Finnhub's crypto category. None of them names the coin in a structured way, so a story is matched to a coin by its name or capitalised ticker: "Bitcoin", "BTC", or "$BTC". Short tickers that are also ordinary words only count in capitals, so "sol in the soil" isn't tagged as Solana. Coin catalysts are things like hacks, ETF decisions, exchange listings, token unlocks, network upgrades and regulation. A hack or unlock counts against a Buy the same way a share offering does for a stock.
- **Live trades** come from Finnhub's exchange feed (Coinbase and Binance pairs) when the key is set, and from Yahoo otherwise. Finnhub's coverage of small coins is patchy, and rate limits drop connections, so a coin may update every few seconds instead of on every trade.

**CAD view.** On the Crypto tab, a **USD | CAD** switch (next to the tabs) shows everything in Canadian dollars: the chart, live price and ticks, key-prices strip, watchlist, top gainers, the signal's price levels and volumes (`C$`). The choice is remembered. Coins keep their `-USD` symbols behind the scenes, so signals, news and live trades work exactly as before; prices are converted at the **live USD/CAD rate** (`server/src/fx.js`, from Yahoo's `CAD=X`):
- **Each bar uses the rate of its own time** (a per-minute rate for today and the last 5 days, a 5-minute rate for the last month, a daily rate beyond that), so a 5-year chart isn't distorted by today's rate.
- **The day's change is measured CAD to CAD**, from the 00:00 UTC close converted at that moment's rate. If the Canadian dollar falls 1% while a coin is flat in USD, the CAD view shows the coin up 1%, which is what holding it in CAD would feel like.
- **Accuracy check:** against Yahoo's own `BTC-CAD` price, the converted price was within 0.1% on 90% of one-minute bars (median 0.02%). A few small differences remain because Yahoo's CAD pair is priced on different exchanges. Coins with no `-CAD` pair on Yahoo (PEPE, EVAA) can only be shown by conversion.
- **Forex closes at weekends but coins trade**, so the rate is held flat from Friday's close until it reopens.
- If no rate can be loaded, live ticks are held back rather than showing USD prices in a CAD chart.
- Stocks ignore the option.

**What doesn't change:** the probability rating, the trade levels, the volume tools, the chart overlays, the watchlist and the live news box all run the same way for coins.

### Pre-market and after-hours

US stocks trade in three sessions: **pre-market 4:00–9:30 AM**, **regular 9:30 AM–4:00 PM** and **after hours 4:00–8:00 PM** (Eastern Time). The app runs in all three:

- **Live price:** the 1D chart keeps streaming every 5 seconds outside regular hours, and the header shows the extended-hours price with its change. After hours it's compared with the 4:00 PM close; pre-market with the previous close.
- **Signal at the extended-hours price:** outside regular hours the intraday signals (VWAP, opening range, short-term trend) and the entry/target/stop levels use the current pre-market or after-hours price, not the 4:00 PM close. The badge says "After-hours signal at …" or "Pre-market signal at …". An extra **Pre-market / After-hours move** signal weighs the size of the move by its volume: a big move on heavy volume counts; a move on thin volume barely counts, because it often reverses at the open.
- **Volume:** Yahoo's free feed has extended-hours *prices* but reports their volume as 0, so on 1D those volume bars are empty, and VWAP, the volume profile, spikes and OBV cover the regular session only. The session's total extended-hours volume comes from Nasdaq.com instead (US stocks and ETFs only) and is shown under the chart and in the signal.
- **Shading:** on 1D, pre-market and after-hours bars have a light grey background, so the regular session stands out.
- The daily technical indicators and back-test always use official closing prices, because daily bars run from close to close.

Crypto (for example `BTC-USD`) trades around the clock, so it is always treated as the regular session.

### Chart overlays

`client/src/overlays.js` computes the lines on the bars of whichever range is shown:

- **VWAP** = Σ(typical price × volume) / Σ volume, where typical price = (high + low + close) / 3. It resets each trading day, and on 1D it starts at the 9:30 open, not in pre-market. VWAP is a per-session indicator, so it is shown only on 1D, 5D and 1M.
- **EMA 90 / EMA 150** are exponential moving averages of closes at the chart's bar size: 90 one-minute bars on 1D, 90 days on 1Y. The server sends up to 450 earlier bars with each snapshot (`warmup`), so the EMAs are already accurate on the first visible bar instead of starting from zero.

The trend read above the chart uses the usual interpretation:

| Read | Condition |
|---|---|
| **Bullish stack** | Price above every line, and EMA 90 above EMA 150 |
| **Bearish stack** | Price below every line, and EMA 90 below EMA 150 |
| **Pullback** | Price below every line, but EMA 90 still above EMA 150 (dip in an uptrend) |
| **Bounce** | Price above every line, but EMA 90 still below EMA 150 (rally in a downtrend) |
| **Mixed** | Price between the lines |

The colours were checked for colour-blind separation and against the green/red candles. Each line also has its own dash style and axis label, so they can be told apart without colour.

### Real-time trades

How trading platforms keep a chart live: history is loaded once, then a stream of individual trades is merged into the **last candle**: a trade inside the current time bucket changes that candle's close, high and low (never its open), and the first trade of a new bucket starts a new candle. The app does the same.

**Sources** (`server/src/ticks.js`). One hub feeds the browsers that are watching a symbol, over the app's existing WebSocket:
- **Finnhub trades** (needs `FINNHUB_API_KEY`): every trade, with price, size and millisecond time. US stocks and major crypto pairs (BTC-USD, ETH-USD…). About 40 symbols at once.
- **Yahoo's public price stream** (no key): a price update every few seconds per symbol, for everything including TSX and other non-US tickers, and extended hours. Used for symbols Finnhub doesn't cover, and as the fallback if Finnhub is off or quiet.

When Finnhub is delivering a symbol, Yahoo's slower updates for it are dropped, so the two never fight. **Every trade is real**, but note that **free US stock data is not guaranteed to be the full consolidated tape**: it can differ slightly from a broker's feed, and TradeZero or Robinhood users pay for the exchange data licences (Nasdaq TotalView, NYSE and others) that this app doesn't have.

**Batching.** A burst of trades is collapsed into at most **10 messages a second** per symbol. Each message carries the batch's first, last, highest and lowest price and total volume, so a spike inside a burst still reaches the candle.

**On the page** (`client/src/liveCandle.js`, `LivePrice.jsx`, `StockChart.jsx`):
- Trades go straight onto the chart with `series.update()`, at most once per animation frame, and never through React state, so the page isn't re-rendered 10 times a second.
- The 5-second poll stays the source of truth for volume and history. It never changes a candle's open (Yahoo's open for an unfinished bar drifts) and doesn't overwrite the streamed close while trades are flowing.
- Bar times are snapped to their bucket (12:00:00, not 12:00:17), on the server and the page, so no stray extra candle appears.
- Late trades for an older candle are ignored, since the chart can't redraw old candles. The next poll corrects them.
- Longer ranges update the forming daily or weekly candle with regular-session trades only. The 1D chart also shows pre-market and after-hours trades.
- **Reconnects:** if the connection drops, the page reconnects with a growing delay and re-subscribes, and the next snapshot restores the exact candle.

**Check it:** `/api/diagnostics` has a `realtime` section with each upstream's connection state, message count and seconds since its last message.

**Limits.** The US stock market is closed on weekends and outside 4:00 AM to 8:00 PM ET, so real-time stock ticks only flow then (crypto is 24/7). With no Finnhub key, stocks tick every few seconds instead of on every trade. Render's free plan sleeps after 15 minutes without visitors; open streams count as activity.

### My watchlist

`client/src/useWatchlist.js` keeps the list in the browser's **localStorage** (key `watchlist.v1`), up to 50 symbols. localStorage suits a short list of ticker strings: it's synchronous, so the list is there on first paint, and it's far below the ~5 MB limit. IndexedDB is built for large or structured data and async queries, which this doesn't need. The list stays on this device and browser: it isn't sent to the server and won't follow you to another computer. Syncing it across devices would need user accounts and a database on the server. Other open tabs pick up changes through the browser's `storage` event. On first visit the list starts from the first 8 quick-pick symbols.

Prices come from `GET /api/quotes?symbols=…`, which batches up to 50 symbols into Yahoo spark calls of 20. No Yahoo session is needed, so it works on Render, and results are cached for 5 seconds.

Layout: three columns on wide screens (watchlist | chart | gainers and news). Below 1300 px the right column moves under the chart. Below 900 px everything stacks: watchlist, then gainers and news, then the chart.

### News and catalysts

`server/src/news.js` builds the per-stock News tab from two sources and merges them: the last 7 days of company news from Finnhub (cached per stock for 3 minutes; a local limiter keeps it under 45 calls a minute, below the free plan's 60) and Yahoo Finance headlines for that stock (cached 15 seconds, no key needed). Finnhub often lists a Yahoo story late, so Yahoo is what makes a new headline show up within seconds. The page re-checks every 15 seconds while the tab is visible. The same story from both sources is shown once. Each article is:

- **Matched to the company:** it counts as being about the stock only if the ticker or company name is in the headline. Articles that just mention it in the summary are listed after the rest, marked "mentions this stock".
- **Tagged from its headline** by keyword rules: Bankruptcy / delisting, Share offering, Reverse split, FDA / clinical, Earnings, Guidance, M&A, Analyst rating, Contract / partnership, Legal / regulatory.
- **Given a tone** (positive, negative, neutral) from bullish and bearish words such as "soars", "beat", "plunges" or "miss". Offerings, reverse splits, bankruptcy and legal news always count as negative.

The **catalyst** is the most common tag among the last 24 hours' headlines that name the company; a negative structural tag (offering, reverse split, bankruptcy) always wins. Its tone gives newer items more weight, halving every 6 hours. The panel adds a line of guidance for each catalyst type, for example "The company is selling new shares. That adds supply and often pulls the price back down."

**Effect on the probability rating.** News can only lower the rating, never raise it, because headline wording is too noisy to trust a setup more:
- a share offering, reverse split or bankruptcy against a Buy: at most **Low**
- news whose tone points against the call: at most **Moderate**
- a move of 8% or more today, or in extended hours, with no company news: at most **Moderate**, since unexplained moves reverse more often

The tags and tone come from keyword rules, so they can be wrong. Read the article before acting on it.

**Latest stock news (right rail, under the top gainers).** The 3 newest headlines from the last 24 hours that name a stock, each with a clickable symbol chip. It covers:
- the stock you're viewing and the watchlist
- the current top gainers (marked "Top gainer")
- the biggest US companies (AAPL, MSFT, NVDA, AMZN, GOOGL, META, TSLA, AVGO, AMD, NFLX, JPM, SPY)

**Sources and speed.** Finnhub's free company-news feed lags by an hour or two (its newest items were about 2 hours old when tested), so the feed's main source is Yahoo Finance, which needs no key. While someone has the page open, a server loop runs **every 5 seconds**:
- Yahoo's RSS headline feed for all tracked symbols, in one or two calls
- Yahoo's news search for the next 2 symbols in rotation
- Finnhub company news for the stalest symbols, when the per-minute budget allows (only if `FINNHUB_API_KEY` is set)

Results are merged into one pool. The page polls every 5 seconds and just reads the pool, and headlines that arrived since the last check are marked **New** for a minute. New stories typically show within seconds of Yahoo publishing them; tested, the newest headline was 5–15 minutes old, against about 2 hours with Finnhub alone. The loop stops a minute after nobody is watching, and the page pauses polling while its tab is hidden.

**Which stock a headline is about.** A headline is tagged with a symbol only if it names the company: the ticker, or the company name as a whole word (so "Intel" doesn't match "Intelligence"). Yahoo's own "related tickers" lists are too broad to use; a press release for a China tech fair lists NVDA, TSLA, AMZN and more. The same story under several symbols is merged into one item with all their chips.

### Trade levels, volume tools and trend alignment

Each of these can be switched on or off from the second legend row above the chart, and the choice is remembered.

- **Trade levels** (`client/src/primitives.js`, `TradeZones`): the entry, target and stop from the Buy/Sell signal's plan, drawn as price lines with axis labels. The reward zone (entry to target) is shaded green and the risk zone (entry to stop) red, across the right 35% of the chart. The chart stretches its scale to include levels near the price, but not levels far away, so the candles don't get squashed.
- **Volume spikes** (`overlays.js`, `volumeSpikes`): a bar counts as a spike when its volume is at least 2× normal. On intraday ranges, "normal" is the median volume for the same 15 minutes of the day over the previous 3 sessions, so the naturally busy open and close aren't all flagged. On daily ranges, it's the median of the previous 20 bars.
- **Volume profile** (`primitives.js`, `buildProfile` / `VolumeProfile`): today's regular-session volume (or all visible bars on longer ranges) split into 32 price rows. Each bar's volume is spread evenly across the rows its high-low range covers. The darkest row is the **POC** (point of control, the price with the most volume). The middle shade is the **value area**, the rows holding 70% of the volume around the POC. Prices tend to react at the POC and at the value-area edges.
- **OBV** (on-balance volume, `obvLine`): adds a bar's volume when it closes higher than the previous bar and subtracts it when it closes lower. Shown in its own panel under the chart. The legend compares OBV's direction with the price's over the last 20% of bars: if both move the same way, the move is confirmed; if OBV moves the other way, that's a divergence, an early sign the move is weakening.
- **Trend alignment** (`server/src/alignment.js`): one rule on four timeframes, 1-minute (today), 5-minute (5 days), daily (2 years) and weekly (5 years). A timeframe is **up** when price > EMA 20 > EMA 50, **down** when price < EMA 20 < EMA 50, and **flat** otherwise. The **market** check applies the same rule to SPY (S&P 500) on 5-minute and daily bars: up when neither is down, down when both are, or when SPY trends down intraday, is below VWAP and is off more than 0.5% on the day. **vs market** is the stock's % change today minus SPY's.

These feed into the probability rating. **High** now also needs at least 3 of 4 timeframes trending the call's way, and the S&P 500 not trending against it. If 3 or more timeframes point the other way, the rating drops to **Low**. The **Checks** list shows which conditions passed (✓), failed (✗) or were neutral (–). Hover over it for the full reasoning.

### Intraday signals (at the live price)

`server/src/intraday.js` uses today's regular-session 1-minute bars:

| Signal | Weight | Logic |
|---|---|---|
| VWAP | 2 | Above VWAP = buyers in control. More than 2σ away = stretched, so the score is reduced |
| Relative volume | 1.5 | Today's volume so far vs the average of past sessions at the same minute of the day |
| Opening range | 1.5 | Breakout above or below the first 15 minutes' high/low |
| Short-term trend | 1 | EMA 9 vs EMA 21 on 1-minute closes |
| Intraday RSI (5m) | 0.75 | Overbought above 75, oversold below 25 |

The **live score** is 65% daily score (technical + analysts) and 35% intraday score. The verdict badge, price levels and probability all use it. Outside market hours only the daily score is used.

### Probability

`server/src/backtest.js` replays up to **ten years** of the stock's daily bars (two if the long history can't be fetched). For each past day it recomputes the technical score using only data available that day, then records what happened next. For past days whose score was close to today's, it reports:

- how often price was higher (or lower, for a sell) **5 days later**, and **20 days later**, compared with an average day;
- how often price moved **1.5 ATR in the signal's direction before 1.5 ATR against it**, within 10 days.

**Evidence: does the call beat chance?** On average a stock is up after 5 days about 54% of the time, so "55% of similar days went up" says nothing on its own. The app compares the hit rate with the average day and asks whether the gap is bigger than luck alone could produce. Neighbouring days overlap, so N similar days count as only about N ÷ 5 independent cases. The badge beside Buy/Sell shows the gap and one of:

- **✓ beats chance** — the gap is outside what luck produces (one-sided 95%);
- **≈ unproven** — a positive gap, but not yet enough to rule out luck;
- **≈ no proven edge** — the gap is within the range of luck;
- **✕ history disagrees** — the setup has done clearly worse than an average day.

The panel spells out the numbers: the gap in points, how large a gap luck could produce, and the same view 20 days out.

The rating is **High** only when the edge beats chance, the hit rate is at least 58% and 5 points better than an average day, the intraday signals confirm, at least 3 of 4 timeframes agree, and the S&P 500 isn't trending against the call. It is **Moderate** with a positive, near-significant edge (z ≥ 1). Otherwise it is **Low**, and in the Hold zone it is **No edge**.

**Why the change.** Replaying the daily score over 10 years on 39 large US stocks (`node scripts/eval-signal.mjs`) showed that Buy, Hold and Sell days all went up after 5 days 53–55% of the time, about the same as any day. Under the old rule (60% and 5 points over average = High) that was often enough to look like an edge. A walk-forward check (`node scripts/eval-honesty.mjs`) uses only outcomes already known on each test day. It found that "no proven edge" calls did no better than an average day, which is the point of the label. Very few calls ever qualify as "beats chance": 13 out of 13,159, and those did not hold up. So read **✓** as rare and still unproven, not as a promise. The rating is capped at Moderate when there are fewer than 25 comparable days or earnings are due within 7 days. It drops to Low when the intraday or daily view points the other way. Analyst ratings have no history, so they aren't part of the back-test.

### Top movers

The movers list uses Yahoo's full equity screener, the same data as the Gainers page on finance.yahoo.com, sorted by % gain. It is limited to Nasdaq, NYSE, NYSE American, Cboe BZX and NYSE Arca, so OTC penny stocks are excluded. It then keeps stocks priced at least $1, with at least 500k shares traded, a market cap of at least $50M, and at least **1.5× their 3-month average volume**. Stocks under $300M market cap get a "Small cap" tag, since they move more and are riskier. The list refreshes every 30 seconds.

(Yahoo's predefined `day_gainers` list only includes companies of about $2B and up, so it misses the small caps that usually top the real gainers board.)

**Pre-market and after-hours gainers.** The panel follows the US market clock: from 4:00 to 9:30 AM ET it shows **Pre-market gainers**, from 9:30 AM to 4:00 PM the regular-session list above, and from 4:00 to 8:00 PM **After-hours gainers**. Overnight and at weekends it shows the last after-hours session, marked as closed. Neither Yahoo nor Nasdaq has a free extended-hours gainers list, so the server builds one:
1. It scans every plain US stock symbol in Nasdaq's directory (about 5,600 with any recent trading).
2. Yahoo's batch price endpoint (20 symbols per call, no session needed) gives each one's latest extended-hours trade, today's close and today's volume.
3. Change is measured the way TradingView does: after hours vs today's 4:00 PM close; pre-market vs the previous close. Only stocks whose last trade falls inside the current session count.
4. The top 40 by % gain are checked on Nasdaq for real volume in this session. A stock is kept if it's on a main exchange, priced at least $1, and has traded at least **50k shares and $1M** in this extended session. Liquidity is judged on the extended session itself, not the regular day, because news-driven movers often trade little during the day and then take off after the bell. For example, TANH traded 183k shares all day, then $15M in its first hour after hours. Market cap is estimated live (shares outstanding × current price).

**Kept live by a background scanner.** While someone has the panel open, the server re-scans every stock every **20 seconds**, to catch new movers anywhere in the market, and re-prices the current top 40 every **2 seconds**, to keep the leaders' prices and order current. The page polls every 2 seconds in extended hours (every 30 seconds in the regular session) and just reads the latest result, so responses are instant. The scanner stops itself after a minute with nobody watching, and the page pauses polling while its tab is hidden. Yahoo's batch price responses are cacheable for up to 5 minutes, so each request carries a cache-buster; without it, a leader's price could be minutes old.

To check a session outside its hours, add `?session=post` or `?session=regular` to `/api/movers`.

**Fallback when Yahoo's session is blocked.** Yahoo's full screener and analyst data need a session cookie and "crumb" token. Yahoo often refuses to give these to cloud servers, including Render's. When that happens, the movers list is built without a session instead:
1. Candidates are taken from Nasdaq.com's "most advanced" list plus Yahoo's predefined `day_gainers` and `small_cap_gainers` lists.
2. The top 40 are each checked through Yahoo's chart endpoint (no session needed) for exchange, today's volume and 3-month average volume.
3. Market cap comes from Nasdaq's quote summary.

The same rules apply. The API response's `source` field says which path was used (`yahoo-screener` or `nasdaq+yahoo-chart`). Symbol search likewise falls back to Nasdaq's lookup when Yahoo search returns nothing.

On a host where the session is blocked, **analyst ratings and earnings dates are unavailable**: the signal falls back to technical and intraday data only, and the panel shows "No coverage".

**Diagnostics:** open `/api/diagnostics` on your deployed site to see which data sources the server can reach.

**Price levels.** The badge next to the symbol shows an entry, target and stop for the current price. These are sized by ATR(14), the average daily range: the stop is 1.5 ATR away, and the target is the nearest analyst target or 20-day high/low at least 1.5 ATR away, otherwise 3 ATR. The analysis refreshes every minute, so the levels follow the live price.

Verdict bands: **Strong Buy** ≥ 45, **Buy** ≥ 15, **Hold** −15 to 15, **Sell** ≤ −15, **Strong Sell** ≤ −45. Confidence is the share of signal weight that agrees with the verdict's direction. ETFs and crypto have no analyst coverage, so their score is technical only.

> This is a transparent rule-based heuristic for information only. It is **not financial advice**.
