// Crypto-specific data: the coin directory, top gainers, search, and symbol helpers.
//
// Everything here comes from Yahoo's public endpoints (no key, no session): the predefined
// `all_cryptocurrencies_us` screener (about 8,000 coins; the first 250 by market cap are
// returned) with 24 h change, volume and average volume, and Yahoo's search.

import { loadFx, currentRate } from './fx.js';

const BASE = 'https://query2.finance.yahoo.com';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36';

const cache = new Map();
async function cached(key, ttlMs, fn) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.value;
  const value = await fn();
  cache.set(key, { at: Date.now(), value });
  return value;
}

/** A coin pair on Yahoo looks like BTC-USD, PEPE24478-USD, 1INCH-USD. */
export const isCryptoSymbol = (s) => /^[A-Z0-9]{1,20}-USD$/.test(String(s || '').toUpperCase());

// Not "investable movers": pegged stablecoins and 1:1 wrapped / staked / tokenized copies
// move with something else, so a +3% on them says nothing about the coin market.
const STABLE_BASE = /^(USDT|USDC|USDCE|DAI|USDE|FDUSD|TUSD|PYUSD|USDS|USDD|USDP|GUSD|USD1|BUSD|EURC|USDG|USDY|USDF|USDH|USDX|FRAX|LUSD|CRVUSD|USDB|USDM)\d*$/;
const WRAPPED_NAME = /\b(wrapped|tokenized|bridged|staked|restaked|liquid staking|stablecoin|usd coin|tether|bsc-usd)\b/i;
const PLAIN_BASE = (symbol) => symbol.replace(/-USD$/, '');

export const MOVER_RULES = {
  minVolumeUsd: 1_000_000, // 24 h traded value, in dollars
  minMarketCap: 10_000_000,
  minRvol: 1.5, // 24 h volume vs the 3-month daily average
  smallCap: 300_000_000,
};

async function directory() {
  return cached('crypto:directory', 8_000, async () => {
    const r = await fetch(`${BASE}/v1/finance/screener/predefined/saved?scrIds=all_cryptocurrencies_us&count=250&_=${Date.now()}`, {
      headers: { 'User-Agent': UA, 'Cache-Control': 'no-cache' },
      signal: AbortSignal.timeout(15_000),
    });
    if (!r.ok) throw Object.assign(new Error(`Crypto list unavailable (${r.status})`), { status: 502 });
    return (await r.json())?.finance?.result?.[0]?.quotes || [];
  });
}

const looksJunk = (q) => {
  const base = PLAIN_BASE(q.symbol);
  return STABLE_BASE.test(base) || WRAPPED_NAME.test(q.shortName || '') || /^MICRO\d/.test(base) || !q.marketCap || q.marketCap > 5e12;
};

/**
 * Top crypto gainers: the biggest 24 h gains among real coins trading on unusually high volume.
 * "24 h" follows Yahoo's own convention: change since 00:00 UTC, the crypto day boundary.
 */
export async function getCryptoMovers(limit = 3, { currency = 'USD' } = {}) {
  if (currency === 'CAD') {
    // Rank on the USD data (the filters and the % change are currency-independent, apart from
    // the small FX move over the day), then show prices and volumes in CAD.
    const base = await getCryptoMovers(limit);
    await loadFx();
    const r = currentRate();
    if (!r) return base;
    return {
      ...base,
      currency: 'CAD',
      fxRate: r,
      movers: base.movers.map((m) => ({
        ...m,
        price: m.price * r,
        change: m.change != null ? m.change * r : m.change,
        volume: m.volume * r,
        avgVolume: m.avgVolume * r,
        marketCap: m.marketCap * r,
      })),
    };
  }
  return cached(`crypto:movers:${limit}`, 8_000, async () => {
    const rows = (await directory())
      .filter((q) => /-USD$/.test(q.symbol) && !looksJunk(q))
      .map((q) => ({
        symbol: q.symbol,
        name: String(q.shortName || q.symbol).replace(/\s+USD$/, ''),
        price: q.regularMarketPrice,
        change: q.regularMarketChange,
        changePct: q.regularMarketChangePercent,
        volume: q.regularMarketVolume, // 24 h, in dollars for crypto
        avgVolume: q.averageDailyVolume3Month,
        marketCap: q.marketCap,
      }))
      .filter(
        (q) =>
          q.changePct > 0 &&
          q.volume >= MOVER_RULES.minVolumeUsd &&
          q.marketCap >= MOVER_RULES.minMarketCap &&
          q.avgVolume > 0 &&
          q.volume / q.avgVolume >= MOVER_RULES.minRvol,
      )
      .map((q) => ({ ...q, rvol: q.volume / q.avgVolume, smallCap: q.marketCap < MOVER_RULES.smallCap }))
      .sort((a, b) => b.changePct - a.changePct);
    return {
      mode: 'crypto',
      live: true,
      movers: rows.slice(0, limit),
      candidates: rows.length,
      scanned: 250,
      source: 'yahoo-crypto-screener',
      rules: MOVER_RULES,
      updatedAt: Date.now(),
    };
  });
}

/** Cheap name lookup for news matching: "BTC-USD" -> "Bitcoin". Falls back to the ticker. */
export async function coinNames() {
  try {
    const q = await directory();
    return new Map(q.map((x) => [x.symbol, String(x.shortName || '').replace(/\s+USD$/, '')]));
  } catch {
    return new Map();
  }
}

/**
 * Crypto-only symbol search: "sol" -> SOL-USD, "pepe" -> PEPE24478-USD. Yahoo's search mixes
 * coins with futures and stocks, so keep only USD coin pairs, and put exact ticker matches first.
 */
export async function searchCrypto(query) {
  const q = String(query || '').trim();
  if (!q) return [];
  return cached(`crypto:search:${q.toLowerCase()}`, 60_000, async () => {
    const tries = [q, /-usd$/i.test(q) ? null : `${q} usd`].filter(Boolean);
    const rows = new Map();
    for (const term of tries) {
      try {
        const r = await fetch(`${BASE}/v1/finance/search?q=${encodeURIComponent(term)}&quotesCount=15&newsCount=0&listsCount=0&enableFuzzyQuery=true`, {
          headers: { 'User-Agent': UA },
          signal: AbortSignal.timeout(8000),
        });
        if (!r.ok) continue;
        for (const x of (await r.json())?.quotes || []) {
          if (x.quoteType !== 'CRYPTOCURRENCY' || !/-USD$/.test(x.symbol) || rows.has(x.symbol)) continue;
          rows.set(x.symbol, { symbol: x.symbol, name: String(x.longname || x.shortname || x.symbol).replace(/\s+USD$/, ''), exchange: 'Crypto', type: 'Coin' });
        }
      } catch {
        /* try the next phrasing */
      }
      if (rows.size >= 6) break;
    }
    const up = q.toUpperCase().replace(/-USD$/, '');
    const list = [...rows.values()];
    // Exact ticker first (SOL before SOL-staked variants), then plain tickers (no digit-suffixed dupes).
    list.sort((a, b) => {
      const rank = (x) => (PLAIN_BASE(x.symbol) === up ? 0 : /\d/.test(PLAIN_BASE(x.symbol)) ? 2 : 1);
      return rank(a) - rank(b);
    });
    return list.slice(0, 8);
  });
}

/** Starter coins for the crypto watchlist and quick picks. */
export const CRYPTO_DEFAULTS = ['BTC-USD', 'ETH-USD', 'SOL-USD', 'XRP-USD', 'DOGE-USD', 'ADA-USD', 'AVAX-USD', 'LINK-USD'];
