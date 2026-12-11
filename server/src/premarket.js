// "Before the open": which stocks have fresh news AND are already moving in pre-market, so a
// trader can see what to look at before the bell. Built from the news feed the app already polls
// plus each stock's extended-hours price. It ranks and explains; it does not predict.

import { getQuotes, getChart, getTopMovers } from './yahoo.js';
import { getNewsFeed, CORE_SYMBOLS } from './news.js';

const WINDOW_SEC = 18 * 3600; // news since roughly the previous close
const FRESH_SEC = 2 * 3600;

/** Plain-words reading of news tone + the pre-market gap. Exported for tests. */
export function leanFor(tone, gapPct) {
  const g = gapPct == null ? null : gapPct;
  const big = g != null && Math.abs(g) >= 1;
  if (tone > 0) {
    if (g != null && g >= 1) return { key: 'up', label: 'Positive wording, already moving up', note: 'The gap-up may already include the news. Chasing it costs more than catching it early.' };
    if (g != null && g <= -1) return { key: 'mixed', label: 'Positive wording, but falling', note: 'The market is not buying the news. Wait for the price to agree before acting.' };
    return { key: 'up', label: 'Positive wording, price not moved yet', note: 'Watch the open for a move in the news direction.' };
  }
  if (tone < 0) {
    if (g != null && g <= -1) return { key: 'down', label: 'Negative wording, already falling', note: 'If you hold it, decide on a stop or exit before the open. Falling stocks can keep falling.' };
    if (g != null && g >= 1) return { key: 'mixed', label: 'Negative wording, but rising', note: 'The price is ignoring the news. That can reverse fast.' };
    return { key: 'down', label: 'Negative wording, price not moved yet', note: 'Weakness may show at the open.' };
  }
  if (big) return { key: g > 0 ? 'up' : 'down', label: g > 0 ? 'Moving up, news unclear' : 'Moving down, news unclear', note: 'The price is moving but the headline is not clearly good or bad. Read it first.' };
  return { key: 'flat', label: 'News, no clear direction', note: 'Read the headline before deciding anything.' };
}

/** How strongly a stock is "trending" before the open. Exported for tests. */
export function trendScore({ count, gapPct, newestAgeSec, hasTone }) {
  return Math.min(count, 4) + Math.min(Math.abs(gapPct ?? 0) / 2, 5) + (newestAgeSec != null && newestAgeSec < FRESH_SEC ? 1 : 0) + (hasTone ? 1 : 0);
}

/** Group news items by symbol and rank. Pure: `quotes` is a Map(symbol -> quote). Exported for tests. */
export function buildBriefing(items, quotes, nowSec = Date.now() / 1000, max = 8) {
  const by = new Map();
  for (const it of items) {
    if (nowSec - it.time > WINDOW_SEC) continue;
    for (const s of it.symbols.slice(0, 2)) {
      if (!by.has(s)) by.set(s, []);
      by.get(s).push(it);
    }
  }
  const rows = [];
  for (const [symbol, list] of by) {
    const q = quotes.get(symbol);
    if (!q?.ok) continue;
    list.sort((a, b) => b.time - a.time);
    // Tone from the headlines alone: the article summaries add stray keywords that flip it.
    const ht = (i) => i.headTone ?? i.tone;
    const net = Math.sign(list.reduce((s, i) => s + ht(i), 0));
    // The headline shown must agree with the label above it: newest story that points the same way.
    const lead = (net !== 0 && list.find((i) => ht(i) === net)) || list.find((i) => ht(i) !== 0) || list[0];
    const tone = net || ht(lead);
    const gapPct = q.extChangePct ?? null;
    const age = nowSec - list[0].time;
    rows.push({
      symbol,
      name: q.name,
      price: q.extPrice ?? q.price,
      gapPct,
      closeChangePct: q.changePct,
      count: list.length,
      tone,
      tags: [...new Map(list.flatMap((i) => i.tags).map((t) => [t.key, t])).values()].slice(0, 3),
      lead: { headline: lead.headline, source: lead.source, url: lead.url, time: lead.time },
      lean: leanFor(tone, gapPct),
      score: trendScore({ count: list.length, gapPct, newestAgeSec: age, hasTone: tone !== 0 }),
    });
  }
  rows.sort((a, b) => b.score - a.score || b.lead.time - a.lead.time);
  return rows.slice(0, max);
}

const cache = new Map();
export async function getPremarket(watch = []) {
  const key = [...new Set(watch)].sort().join(',');
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 30_000) return hit.value;

  const spy = (await getChart('SPY', '1d').catch(() => null))?.quote;
  const state = spy?.marketState || 'UNKNOWN';
  const movers = await getTopMovers(3).then((d) => d.movers || []).catch(() => []);
  const symbols = [...new Set([...movers.map((m) => m.symbol), ...watch, ...CORE_SYMBOLS])].filter((s) => /^[A-Z.]{1,6}$/.test(s)).slice(0, 30);
  const quotes = new Map((await getQuotes(symbols)).map((q) => [q.symbol, q]));
  const entries = symbols.map((s) => ({ symbol: s, name: quotes.get(s)?.name || '', reason: movers.some((m) => m.symbol === s) ? 'mover' : watch.includes(s) ? 'watch' : 'core' }));
  const feed = await getNewsFeed(entries, { limit: 120, kind: 'stock' });

  const value = {
    session: state, // PRE | REGULAR | POST | CLOSED
    stocks: buildBriefing(feed.items, quotes),
    symbolsChecked: symbols.length,
    updatedAt: Date.now(),
  };
  cache.set(key, { at: Date.now(), value });
  return value;
}
