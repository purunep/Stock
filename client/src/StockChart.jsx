import { useEffect, useMemo, useRef, useState } from 'react';
import {
  createChart,
  AreaSeries,
  CandlestickSeries,
  HistogramSeries,
  LineSeries,
  LineStyle,
  CrosshairMode,
} from 'lightweight-charts';
import { fmtPrice, fmtVolume, fmtTime, priceDigits } from './format.js';
import { emaLine, smaLine, vwapLine, obvLine, volumeSpikes, OVERLAYS } from './overlays.js';
import { TradeZones, VolumeProfile, SessionShade, SupportResistance, LineTag, buildProfile } from './primitives.js';
import { LiveCandle, BAR_SECONDS, easeBar } from './liveCandle.js';

// Optional chart layers (toggled from the legend, remembered across visits).
const LAYER_PREF_KEY = 'layers.v1';
const LAYER_DEFAULTS = { levels: true, profile: true, obv: true, sr: true };
const loadLayers = () => {
  try {
    return { ...LAYER_DEFAULTS, ...JSON.parse(localStorage.getItem(LAYER_PREF_KEY) || '{}') };
  } catch {
    return { ...LAYER_DEFAULTS };
  }
};
const SPIKE_X = 2; // a bar is a "volume spike" at >= 2x the normal volume for that time

// Each overlay has its own colour AND dash style, so they can be told apart without colour.
const OVERLAY_STYLE = {
  vwap: { color: '--ov-vwap', lineStyle: LineStyle.Solid, lineWidth: 2 },
  ema90: { color: '--ov-ema90', lineStyle: LineStyle.Dashed, lineWidth: 2 },
  ema150: { color: '--ov-ema150', lineStyle: LineStyle.SparseDotted, lineWidth: 2 },
  sma200: { color: '--ov-sma200', lineStyle: LineStyle.Solid, lineWidth: 1 },
};
const OVERLAY_PREF_KEY = 'overlays.v1';
const loadPrefs = () => {
  try {
    return { vwap: true, ema90: true, ema150: true, sma200: false, ...JSON.parse(localStorage.getItem(OVERLAY_PREF_KEY) || '{}') };
  } catch {
    return { vwap: true, ema90: true, ema150: true, sma200: false };
  }
};

const cssVar = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

function themeOptions() {
  return {
    layout: {
      background: { color: cssVar('--surface-1') },
      textColor: cssVar('--text-muted'),
      fontFamily: 'system-ui, -apple-system, "Segoe UI", sans-serif',
      attributionLogo: false,
    },
    grid: {
      vertLines: { visible: false },
      horzLines: { color: cssVar('--grid') },
    },
    rightPriceScale: { borderColor: cssVar('--axis') },
    // An empty strip to the right of the newest candle: the line names, zone chips and distance
    // labels are drawn there, so they never cover the candles.
    timeScale: { borderColor: cssVar('--axis'), rightOffsetPixels: 150 },
    crosshair: {
      mode: CrosshairMode.Magnet,
      vertLine: { color: cssVar('--text-muted'), width: 1, style: LineStyle.Solid, labelBackgroundColor: cssVar('--text-secondary') },
      horzLine: { color: cssVar('--text-muted'), width: 1, style: LineStyle.Dashed, labelBackgroundColor: cssVar('--text-secondary') },
    },
  };
}

function seriesColors() {
  const s1 = cssVar('--series-1');
  return {
    line: s1,
    up: cssVar('--up'),
    down: cssVar('--down'),
    volUp: cssVar('--vol-up'),
    volDown: cssVar('--vol-down'),
    // Spikes: same hue as the candle, at full strength, so heavy-volume bars stand out.
    spikeUp: cssVar('--up'),
    spikeDown: cssVar('--down'),
  };
}

// lightweight-charts renders timestamps as UTC; shift by the exchange offset so the
// axis reads in the exchange's local time (e.g. 09:30 for a NYSE open).
const toChartBars = (bars, offset) => bars.map((b) => ({ ...b, time: b.time + offset }));

export default function StockChart({ bars, warmup = [], resetSeq, quote, chartType, range, dark, dimmed, plan, extended, bus, zones, alertLevels = [] }) {
  const containerRef = useRef(null);
  const chartRef = useRef(null);
  const priceRef = useRef(null);
  const volRef = useRef(null);
  const prevCloseLineRef = useRef(null);
  const seededRef = useRef({ seq: -1, len: 0, type: null });
  const chartTypeRef = useRef(chartType);
  chartTypeRef.current = chartType;
  const dimmedRef = useRef(dimmed);
  dimmedRef.current = dimmed;
  const [hover, setHover] = useState(null);
  const overlayRefs = useRef({}); // key -> line series
  const [show, setShow] = useState(loadPrefs);
  const [layers, setLayers] = useState(loadLayers);
  const zonesRef = useRef(null);
  const profileRef = useRef(null);
  const srRef = useRef(null);
  const tagsRef = useRef({}); // overlay key -> LineTag
  const shadeRef = useRef(null);
  const planLinesRef = useRef([]);
  const alertLinesRef = useRef([]);
  const obvRef = useRef(null);
  const toggleLayer = (key) =>
    setLayers((s) => {
      const next = { ...s, [key]: !s[key] };
      localStorage.setItem(LAYER_PREF_KEY, JSON.stringify(next));
      return next;
    });

  const offset = quote?.gmtOffset ?? 0;
  const intraday = range === '1d' || range === '5d' || range === '1mo';
  const available = OVERLAYS.filter((o) => (!o.intradayOnly || intraday) && (!o.dailyOnly || range === '6mo' || range === '1y' || range === '5y'));

  const toggle = (key) =>
    setShow((s) => {
      const next = { ...s, [key]: !s[key] };
      localStorage.setItem(OVERLAY_PREF_KEY, JSON.stringify(next));
      return next;
    });

  // Overlay values, keyed by (shifted) time. EMAs run over warmup + visible bars so they are
  // accurate from the first visible bar; only the visible part is drawn.
  const lines = useMemo(() => {
    if (!bars.length) return {};
    const firstVisible = bars[0].time + offset;
    const all = toChartBars([...warmup.filter((b) => b.time < bars[0].time), ...bars], offset);
    const visible = (arr) => arr.filter((p) => p.time >= firstVisible);
    const out = {};
    for (const o of OVERLAYS) {
      if (o.period && o.simple) out[o.key] = visible(smaLine(all, o.period));
      else if (o.period) out[o.key] = visible(emaLine(all, o.period));
    }
    if (intraday) {
      // 1D: start VWAP at the regular-session open, skipping the pre-market.
      const sessionStart = range === '1d' && quote?.session ? quote.session.start + offset : null;
      out.vwap = vwapLine(toChartBars(bars, offset), { sessionStart });
    }
    // On-balance volume: running total of volume, + on up bars and - on down bars.
    out.obv = obvLine(toChartBars(bars, offset));
    return out;
  }, [bars, warmup, offset, intraday, range, quote?.session?.start]);

  // Volume spikes: bars trading >= SPIKE_X times normal. Intraday, "normal" is the average for
  // the same minute-of-day in earlier sessions (warmup), so the opening rush isn't flagged.
  const spikes = useMemo(
    () => volumeSpikes(bars, warmup, { intraday, offset, threshold: SPIKE_X }),
    [bars, warmup, intraday, offset],
  );
  const spikesRef = useRef(spikes);
  spikesRef.current = spikes;

  // Volume profile over today's regular session (1D) or the visible bars (other ranges).
  const profile = useMemo(() => {
    if (!bars.length) return null;
    const s = range === '1d' && quote?.session ? quote.session : null;
    const src = s ? bars.filter((b) => b.time >= s.start && b.time < s.end) : bars;
    return buildProfile(src.length >= 10 ? src : bars);
  }, [bars, range, quote?.session?.start]);
  // Create chart once.
  useEffect(() => {
    const chart = createChart(containerRef.current, {
      ...themeOptions(),
      autoSize: true,
      handleScale: { axisPressedMouseMove: true },
    });
    chartRef.current = chart;

    // The empty label strip scales with the chart: about 18% of its width, between 56 and 150 px,
    // so on a phone it doesn't squeeze the candles.
    const sizeStrip = () => {
      const w = containerRef.current?.clientWidth || 0;
      if (w) chart.timeScale().applyOptions({ rightOffsetPixels: Math.round(Math.min(150, Math.max(56, w * 0.18))) });
    };
    sizeStrip();
    const ro = typeof ResizeObserver !== 'undefined' && containerRef.current ? new ResizeObserver(sizeStrip) : null;
    ro?.observe(containerRef.current);

    const vol = chart.addSeries(HistogramSeries, {
      priceScaleId: 'vol',
      priceFormat: { type: 'custom', formatter: (v) => fmtVolume(v), minMove: 1 },
      // Axis tag with the newest bar's volume (e.g. "32K"); follows the live candle.
      lastValueVisible: true,
      priceLineVisible: false,
    });
    chart.priceScale('vol').applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
    volRef.current = vol;

    // OBV lives in its own pane under the price chart (pane index 1).
    const obv = chart.addSeries(
      LineSeries,
      { lineWidth: 2, priceLineVisible: false, lastValueVisible: true, title: 'OBV', priceFormat: { type: 'custom', formatter: (v) => fmtVolume(v), minMove: 1 } },
      1,
    );
    obvRef.current = obv;
    const pane = chart.panes()[1];
    pane?.setStretchFactor(0.22);
    chart.panes()[0]?.setStretchFactor(1);

    return () => {
      ro?.disconnect();
      chart.remove();
      chartRef.current = null;
    };
  }, []);

  // Theme changes.
  useEffect(() => {
    chartRef.current?.applyOptions(themeOptions());
    seededRef.current.seq = -1; // force re-seed so series colours update
  }, [dark]);

  // Swap price series when the chart type changes.
  useEffect(() => {
    const chart = chartRef.current;
    const c = seriesColors();
    priceRef.current =
      chartType === 'candle'
        ? chart.addSeries(CandlestickSeries, {
            upColor: c.up,
            downColor: c.down,
            borderVisible: false,
            wickUpColor: c.up,
            wickDownColor: c.down,
          })
        : chart.addSeries(AreaSeries, {
            lineColor: c.line,
            lineWidth: 2,
            topColor: c.line + '38',
            bottomColor: c.line + '00',
            crosshairMarkerRadius: 4,
          });
    priceRef.current.priceScale().applyOptions({ scaleMargins: { top: 0.08, bottom: 0.22 } });
    seededRef.current.seq = -1;
    const series = priceRef.current;

    // Custom drawings ride on the price series.
    const shade = new SessionShade();
    const zones = new TradeZones();
    const prof = new VolumeProfile();
    const sr = new SupportResistance();
    series.attachPrimitive(shade);
    series.attachPrimitive(prof);
    series.attachPrimitive(sr);
    series.attachPrimitive(zones);
    shadeRef.current = shade;
    zonesRef.current = zones;
    profileRef.current = prof;
    srRef.current = sr;

    return () => {
      // The chart may already be removed (unmount / StrictMode remount) — that's fine.
      try {
        series.detachPrimitive(shade);
        series.detachPrimitive(zones);
        series.detachPrimitive(prof);
        chart.removeSeries(series);
      } catch {}
      priceRef.current = null;
      prevCloseLineRef.current = null;
      planLinesRef.current = [];
      zonesRef.current = null;
      profileRef.current = null;
      srRef.current = null;
      shadeRef.current = null;
    };
  }, [chartType, dark]);

  // Extended-hours shading (1D only: that's the only range that includes pre/post bars).
  const extRanges = useMemo(() => {
    const s = quote?.session;
    if (range !== '1d' || !s || !bars.length) return [];
    const pre = bars.filter((b) => b.time < s.start);
    const post = bars.filter((b) => b.time >= s.end);
    const out = [];
    if (pre.length) out.push({ from: pre[0].time + offset, to: pre.at(-1).time + offset, kind: 'pre', n: pre.length });
    if (post.length) out.push({ from: post[0].time + offset, to: post.at(-1).time + offset, kind: 'post', n: post.length });
    return out;
  }, [bars, range, offset, quote?.session?.start]);

  useEffect(() => {
    shadeRef.current?.setRanges(extRanges, cssVar('--ext-shade'));
  }, [extRanges, chartType, dark]);

  // The polled copy of the forming minute reports volume 0 (Yahoo fills it in late), so a full
  // setData from the polled bars would wipe out the volume the live trades have already added.
  // For the forming candle, keep whichever is larger.
  const volumeWithLive = (b, off) => {
    const lc = liveRef.current?.bar;
    return lc && lc.time + off === b.time && lc.volume > (b.volume || 0) ? lc.volume : b.volume;
  };

  // Push data: full setData on a new snapshot / series swap, incremental update() on ticks.
  useEffect(() => {
    const price = priceRef.current;
    const vol = volRef.current;
    // While a new feed loads, `bars` still belong to the old one: keep the old frame as-is.
    if (!price || !bars.length || dimmed) return;
    const c = seriesColors();
    const shifted = toChartBars(bars, offset);
    const toPrice = (b) => (chartType === 'candle' ? b : { time: b.time, value: b.close });
    const toVol = (b) => {
      const up = b.close >= b.open;
      const spike = spikesRef.current.has(b.time - offset);
      return { time: b.time, value: volumeWithLive(b, offset), color: spike ? (up ? c.spikeUp : c.spikeDown) : up ? c.volUp : c.volDown };
    };

    const seeded = seededRef.current;
    const lastTime = shifted[shifted.length - 1].time;
    if (seeded.seq !== resetSeq || seeded.type !== chartType) {
      price.setData(shifted.map(toPrice));
      vol.setData(shifted.map(toVol));
      const ts = chartRef.current.timeScale();
      ts.fitContent();
      requestAnimationFrame(() => chartRef.current && ts.fitContent());
      seededRef.current = { seq: resetSeq, lastTime, type: chartType };
    } else {
      // On a tick only the forming bar changes (and maybe new bars appear).
      // update() may only touch the latest bar or append: the chart library THROWS on an older bar
      // ("Cannot update oldest data"), and a throw here blanks the whole page. The newest bar on
      // the chart can be one the live trade stream drew AFTER this poll was taken, so the poll's
      // own last bar is not a safe "newest". Only bars at or after the chart's newest are written.
      const drawn = seeded.lastTime ?? -Infinity;
      let i = shifted.length - 1;
      while (i > 0 && shifted[i - 1].time >= drawn) i--;
      // While live trades are flowing, the forming candle belongs to the live stream: Yahoo's
      // copy of it has a drifting "open" and a close that lags by seconds, so writing it
      // here would make the candle flicker between the two.
      const lc = liveRef.current;
      const streaming = lc?.bar && Date.now() - lc.lastTradeAt < 15_000 ? lc.bar.time + offset : null;
      for (; i < shifted.length; i++) {
        const t = shifted[i].time;
        if (t < drawn) continue; // older than what is on the chart: skip, never throw
        if (t === streaming) continue;
        try {
          price.update(toPrice(shifted[i]));
          vol.update(toVol(shifted[i]));
        } catch {
          // the series was replaced or reset mid-update; the next snapshot re-seeds it
        }
      }
      // Never move the newest drawn time backwards (the live candle may be ahead of this poll).
      seeded.lastTime = Math.max(drawn, lastTime);
    }
  }, [bars, resetSeq, chartType, offset, dark, dimmed]);

  // ---- Real-time candle -------------------------------------------------------------------
  // Trades arrive on the tick bus (up to ~10 batches a second) and are drawn straight onto the
  // forming candle with series.update(), bypassing React. The polled bars (every 5 s on 1D)
  // stay authoritative for the open and volume, and re-sync the candle when they arrive.
  const liveRef = useRef(null);
  if (!liveRef.current) liveRef.current = new LiveCandle(BAR_SECONDS[range] ?? 60);
  liveRef.current.interval = BAR_SECONDS[range] ?? 60;
  const rangeRef = useRef({ range, quote, offset });
  rangeRef.current = { range, quote, offset };
  // Dev builds only: lets tests read the live candle and count chart updates.
  if (import.meta.env.DEV) window.__live = { candle: liveRef.current, series: () => priceRef.current };

  // Keep the live candle in step with the polled data. A new snapshot (new symbol / range)
  // replaces it outright; a routine poll only merges, so the streamed close isn't dragged back.
  const liveSeqRef = useRef(-1);
  const snapRef = useRef(false); // set when the live candle is re-seeded: paint it as-is, no easing
  const drawLiveRef = useRef(null);
  useEffect(() => {
    if (!bars.length || dimmed) return;
    const last = bars[bars.length - 1];
    if (liveSeqRef.current !== resetSeq) {
      liveSeqRef.current = resetSeq;
      liveRef.current.reset(last);
      snapRef.current = true;
    } else {
      liveRef.current.syncPoll(last);
      // The poll just redrew the forming candle with its (slightly stale) close: put the
      // streamed one straight back instead of waiting for the next trade.
      drawLiveRef.current?.();
    }
  }, [bars, resetSeq, dimmed]);

  useEffect(() => {
    if (!bus) return undefined;
    let raf = 0;
    let dirty = false;
    let isNew = false;
    const reduceMotion = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    let shown = null; // the candle as painted (eases toward the real one)
    const draw = () => {
      raf = 0;
      if (!dirty) return;
      dirty = false;
      const price = priceRef.current;
      const vol = volRef.current;
      const real = liveRef.current.bar;
      if (!price || !vol || !real || seededRef.current.seq < 0) return;
      const { offset: off } = rangeRef.current;
      const step = easeBar(shown, real, { snap: snapRef.current || reduceMotion });
      snapRef.current = false;
      shown = step.bar;
      const b = shown;
      const t = b.time + off;
      try {
        price.update(chartTypeRef.current === 'candle' ? { time: t, open: b.open, high: b.high, low: b.low, close: b.close } : { time: t, value: b.close });
        const c = seriesColors();
        vol.update({ time: t, value: real.volume, color: b.close >= b.open ? c.volUp : c.volDown });
        seededRef.current.lastTime = Math.max(seededRef.current.lastTime ?? 0, t);
      } catch {
        /* the series was replaced mid-frame; the next poll re-seeds it */
        shown = null;
      }
      if (isNew) {
        isNew = false;
        // Keep the newest candle in view when the user is looking at the live edge.
        const ts = chartRef.current?.timeScale();
        if (ts && ts.scrollPosition() > -2) ts.scrollToRealTime();
      }
      // Still moving toward the real candle: paint the next frame.
      if (!step.settled && !raf) {
        dirty = true;
        raf = requestAnimationFrame(draw);
      }
    };
    const onTick = (msg) => {
      if (!msg || dimmedRef.current) return;
      const { range: r, quote: q } = rangeRef.current;
      const outcome = liveRef.current.apply(msg, {
        interval: BAR_SECONDS[r] ?? 60,
        session: q?.session ?? null,
        anyTime: r === '1d',
      });
      if (outcome === 'none') return;
      dirty = true;
      if (outcome === 'new') isNew = true;
      // One redraw per animation frame, however many batches arrived.
      if (!raf) raf = requestAnimationFrame(draw);
    };
    // Redraw the live candle now (only if trades have been flowing recently).
    drawLiveRef.current = () => {
      if (Date.now() - liveRef.current.lastTradeAt > 15_000) return;
      dirty = true;
      draw();
    };
    const off = bus.subscribe(onTick);
    return () => {
      off();
      drawLiveRef.current = null;
      if (raf) cancelAnimationFrame(raf);
    };
  }, [bus]);

  // Re-colour volume when the spike set changes (e.g. warmup arrives after the snapshot).
  useEffect(() => {
    const vol = volRef.current;
    if (!vol || !bars.length || dimmed) return;
    const c = seriesColors();
    vol.setData(
      toChartBars(bars, offset).map((b) => {
        const up = b.close >= b.open;
        const spike = spikes.has(b.time - offset);
        return { time: b.time, value: volumeWithLive(b, offset), color: spike ? (up ? c.spikeUp : c.spikeDown) : up ? c.volUp : c.volDown };
      }),
    );
    // Only when the spike set itself changes; per-tick updates are handled above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spikes, dark, chartType]);

  // OBV pane.
  useEffect(() => {
    const s = obvRef.current;
    if (!s || dimmed) return;
    s.applyOptions({ visible: layers.obv, color: cssVar('--text-secondary') });
    s.setData(layers.obv ? lines.obv || [] : []);
    const pane = chartRef.current?.panes()[1];
    pane?.setStretchFactor(layers.obv ? 0.22 : 0.0001);
  }, [lines, layers.obv, dimmed, dark]);

  // Entry / target / stop: price lines with axis labels + shaded reward/risk zones.
  useEffect(() => {
    const price = priceRef.current;
    if (!price) return;
    for (const l of planLinesRef.current) {
      try {
        price.removePriceLine(l);
      } catch {}
    }
    planLinesRef.current = [];
    const on = layers.levels && plan && plan.entry && plan.target && plan.stop;
    const dataRange = bars.length
      ? { lo: Math.min(...bars.map((b) => b.low)), hi: Math.max(...bars.map((b) => b.high)) }
      : null;
    zonesRef.current?.setPlan(on ? plan : null, { reward: cssVar('--zone-reward'), risk: cssVar('--zone-risk') }, dataRange);
    if (!on) return;
    const short = plan.bias === 'short';
    // Distance from where the price is now, in %, so a trader sees how far the stop and target are.
    const ref = quote?.extPrice ?? quote?.price ?? plan.reference;
    const away = (p) => {
      if (!ref) return '';
      const d = ((p - ref) / ref) * 100;
      return ' ' + (d >= 0 ? '+' : '') + d.toFixed(1) + '%';
    };
    const mk = (p, title, color, style) =>
      price.createPriceLine({ price: p, color, lineWidth: 1, lineStyle: style, axisLabelVisible: true, title });
    planLinesRef.current = [
      mk(plan.entry, plan.bias === 'neutral' ? 'Buy below' : short ? 'Sell near' : 'Entry', cssVar('--text-primary'), LineStyle.Solid),
      mk(plan.target, 'Target' + away(plan.target), cssVar(short ? '--down' : '--up'), LineStyle.Dashed),
      mk(plan.stop, 'Stop' + away(plan.stop), cssVar(short ? '--up' : '--down'), LineStyle.Dashed),
    ];
    // Range only needs refreshing when the visible data changes meaningfully (new snapshot).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plan?.entry, plan?.target, plan?.stop, plan?.bias, layers.levels, chartType, dark, resetSeq, bars.length > 0, Math.round((quote?.extPrice ?? quote?.price ?? 0) * 100)]);

  // The user's price alerts: a thin dotted line with a bell label at each level.
  useEffect(() => {
    const price = priceRef.current;
    if (!price) return;
    for (const l of alertLinesRef.current) {
      try {
        price.removePriceLine(l);
      } catch {}
    }
    alertLinesRef.current = alertLevels.map((a) =>
      price.createPriceLine({ price: a.price, color: cssVar('--text-secondary'), lineWidth: 1, lineStyle: LineStyle.SparseDotted, axisLabelVisible: true, title: '🔔' }),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [alertLevels.map((a) => a.price).join(','), chartType, dark, resetSeq]);

  // Support / resistance zones (from the daily chart, so they read the same on every range).
  // Only the nearest few are drawn, and any too far from the visible prices are left off.
  useEffect(() => {
    const list = layers.sr && zones?.zones ? zones.zones : [];
    srRef.current?.setZones(list, { support: cssVar('--up'), resistance: cssVar('--down'), text: cssVar('--text-muted') });
  }, [zones, layers.sr, chartType, dark, resetSeq]);

  // Volume profile drawing.
  useEffect(() => {
    profileRef.current?.setProfile(layers.profile ? profile : null, {
      bar: cssVar('--vp-bar'),
      va: cssVar('--vp-va'),
      poc: cssVar('--vp-poc'),
    });
  }, [profile, layers.profile, chartType, dark]);

  // Create one line series per overlay (re-created on theme change for fresh colours).
  useEffect(() => {
    const chart = chartRef.current;
    const made = {};
    for (const o of OVERLAYS) {
      const st = OVERLAY_STYLE[o.key];
      made[o.key] = chart.addSeries(LineSeries, {
        color: cssVar(st.color),
        lineWidth: st.lineWidth,
        lineStyle: st.lineStyle,
        title: '', // the name is drawn on the line itself (LineTag), not stacked on the price axis
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerVisible: false,
        lineType: 0,
      });
    }
    overlayRefs.current = made;
    // One coloured tag per line, so each line can be identified on the chart itself.
    const tags = {};
    for (const o of OVERLAYS) {
      const tag = new LineTag(o.label, cssVar(OVERLAY_STYLE[o.key].color));
      made[o.key].attachPrimitive(tag);
      tags[o.key] = tag;
    }
    tagsRef.current = tags;
    return () => {
      for (const s of Object.values(made)) {
        try {
          chart.removeSeries(s);
        } catch {}
      }
      overlayRefs.current = {};
      tagsRef.current = {};
    };
    // Re-created after the price series (declared above) so the lines draw on top of the candles.
  }, [dark, chartType]);

  // Axis / readout precision follows the price: coins can trade at a fraction of a cent, and
  // a fixed 2 decimals would draw SHIB's $0.00000352 as "0.00".
  const digits = priceDigits(quote?.price ?? 1);
  useEffect(() => {
    // Same formatter the old chart-wide one used, but scoped to the price series and overlays so
    // the volume and OBV tags can show compact numbers (32K) instead of prices.
    const fmt = { priceFormat: { type: 'custom', formatter: (p) => fmtPrice(p), minMove: 10 ** -digits } };
    priceRef.current?.applyOptions(fmt);
    for (const s of Object.values(overlayRefs.current)) s?.applyOptions(fmt);
  }, [digits, chartType, dark]);

  // Push overlay data and visibility.
  useEffect(() => {
    if (dimmed) return; // keep the previous frame while a new feed loads
    for (const o of OVERLAYS) {
      const s = overlayRefs.current[o.key];
      if (!s) continue;
      const on = show[o.key] && available.some((a) => a.key === o.key);
      s.applyOptions({ visible: on });
      s.setData(on ? lines[o.key] || [] : []);
      const arr = on ? lines[o.key] : null;
      tagsRef.current[o.key]?.setValue(arr?.length ? arr[arr.length - 1].value : null);
    }
    // Lines whose latest values are close (within 0.35% of the price) would draw their names on top
    // of each other: give each its own column, right to left, in a fixed order.
    const live = OVERLAYS.map((o) => ({ key: o.key, v: tagsRef.current[o.key]?._value })).filter((x) => x.v != null).sort((a, b) => b.v - a.v);
    let col = 0;
    live.forEach((x, i) => {
      const prev = live[i - 1];
      col = prev && Math.abs(prev.v - x.v) / x.v < 0.0035 ? col + 1 : 0;
      tagsRef.current[x.key]?.setSlot(col);
    });
  }, [lines, show, dimmed, dark, intraday, chartType]);

  // Previous-close reference line on the intraday view.
  useEffect(() => {
    const price = priceRef.current;
    if (!price) return;
    if (prevCloseLineRef.current) {
      price.removePriceLine(prevCloseLineRef.current);
      prevCloseLineRef.current = null;
    }
    if (range === '1d' && quote?.prevClose != null) {
      prevCloseLineRef.current = price.createPriceLine({
        price: quote.prevClose,
        color: cssVar('--text-muted'),
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: true,
        title: 'Prev close',
      });
    }
  }, [range, quote?.prevClose, chartType, dark]);

  // Crosshair readout: look up the full OHLCV bar at the hovered time.
  const barsRef = useRef(bars);
  barsRef.current = bars;
  useEffect(() => {
    const chart = chartRef.current;
    const handler = (param) => {
      if (!param.time || !param.point || param.point.x < 0) return setHover(null);
      const t = param.time - offset;
      const arr = barsRef.current;
      let lo = 0, hi = arr.length - 1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (arr[mid].time === t) return setHover(arr[mid]);
        if (arr[mid].time < t) lo = mid + 1;
        else hi = mid - 1;
      }
      setHover(null);
    };
    chart.subscribeCrosshairMove(handler);
    return () => chart.unsubscribeCrosshairMove(handler);
  }, [offset]);

  // Time axis labels follow the range granularity.
  useEffect(() => {
    chartRef.current?.applyOptions({
      timeScale: { timeVisible: intraday, secondsVisible: false },
    });
  }, [intraday]);

  const last = bars.at(-1);
  const readout = hover || last;

  // Overlay values at the hovered (or latest) bar, and where the close sits against each.
  const valueAt = (key, time) => {
    const arr = lines[key];
    if (!arr?.length || time == null) return null;
    const t = time + offset;
    let lo = 0, hi = arr.length - 1, best = null;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (arr[mid].time <= t) {
        best = arr[mid];
        lo = mid + 1;
      } else hi = mid - 1;
    }
    return best?.value ?? null;
  };
  const legend = available.map((o) => {
    const v = readout ? valueAt(o.key, readout.time) : null;
    const diff = v != null && readout ? ((readout.close - v) / v) * 100 : null;
    return { ...o, value: v, diff };
  });
  const bias = trendRead(legend.filter((l) => show[l.key]), readout?.close);

  // Where the price sits against the nearest support and resistance. Describes the state only:
  // a 10-year test found breakouts and breakdowns at these zones did no better than random levels.
  const srRead = (() => {
    if (!layers.sr || !zones?.zones?.length || quote?.price == null) return null;
    const p = quote.price;
    const R = zones.resistance, S = zones.support;
    const note =
      'Tested over 10 years on 39 stocks: after price closed above a detected resistance, it kept rising no more often than at random levels, and breakdowns below support were the same. So this marks where the level was crossed, not an order to buy or sell.';
    if (R && p > R.hi) return { kind: 'up', label: `Above resistance ${fmtPrice(R.mid)} · breakout, not confirmed`, detail: note };
    if (S && p < S.lo) return { kind: 'down', label: `Below support ${fmtPrice(S.mid)} · breakdown, not confirmed`, detail: note };
    if (S && R) return { kind: 'mixed', label: `Between support ${fmtPrice(S.mid)} and resistance ${fmtPrice(R.mid)}`, detail: 'Price is inside the range between the nearest zones, so neither a breakout nor a breakdown has happened yet.' };
    return null;
  })();

  // Layer readouts.
  const isSpike = readout ? spikes.has(readout.time) : false;
  const spikeCount = spikes.size;
  const obvTrend = (() => {
    // OBV needs volume, so on 1D read it over the bars that have volume (the regular session);
    // extended-hours bars carry no volume in this feed and would make it look flat.
    const s = quote?.session;
    const keepIdx = bars.map((b, i) => (range === '1d' && s && (b.time < s.start || b.time >= s.end) ? -1 : i)).filter((i) => i >= 0);
    const o = keepIdx.map((i) => lines.obv?.[i]).filter(Boolean);
    const px = keepIdx.map((i) => bars[i]);
    if (o.length < 30) return null;
    // Compare OBV slope with price slope over the last ~20% of bars (min 20).
    const n = Math.max(20, Math.floor(o.length * 0.2));
    const dObv = o.at(-1).value - o.at(-n).value;
    const p1 = px.at(-n)?.close, p2 = px.at(-1)?.close;
    if (p1 == null || p2 == null) return null;
    const dPx = p2 - p1;
    const up = dObv > 0, pxUp = dPx > 0;
    if (up && pxUp) return { kind: 'up', text: 'OBV rising with price: buyers confirm' };
    if (!up && !pxUp) return { kind: 'down', text: 'OBV falling with price: sellers confirm' };
    if (up && !pxUp) return { kind: 'up', text: 'Bullish divergence: OBV rising while price falls' };
    return { kind: 'down', text: 'Bearish divergence: OBV falling while price rises' };
  })();
  const pocDiff = profile && readout ? ((readout.close - profile.poc) / profile.poc) * 100 : null;

  return (
    <div className={`chart-wrap${dimmed ? ' is-dimmed' : ''}`}>
      {readout && (
        <div className="readout">
          <span className="readout-time">{fmtTime(readout.time, quote?.timezone, intraday)}</span>
          <Field label="O" value={fmtPrice(readout.open)} />
          <Field label="H" value={fmtPrice(readout.high)} />
          <Field label="L" value={fmtPrice(readout.low)} />
          <Field label="C" value={fmtPrice(readout.close)} />
          <Field label="Vol" value={fmtVolume(readout.volume)} />
        </div>
      )}

      {/* One compact row: line toggles, layer toggles, then the plain-language trend read. The
          numbers that used to sit in each chip (distance from the line, OBV wording...) are in
          the tooltips. */}
      <div className="ov-legend chart-tools" role="group" aria-label="Chart overlays and layers">
        {legend.map((l) => (
          <button
            key={l.key}
            className={'ov-item' + (show[l.key] ? '' : ' is-off')}
            onClick={() => toggle(l.key)}
            aria-pressed={show[l.key]}
            title={
              (show[l.key] ? 'Hide ' : 'Show ') + l.label +
              (l.diff != null ? '. Price is ' + (l.diff >= 0 ? 'above' : 'below') + ' it by ' + Math.abs(l.diff).toFixed(2) + '%' : '') +
              (l.key === 'sma200' ? '. Long-term trend guide: price above it = long-term uptrend, below = downtrend. Not a buy/sell signal: over 10 years on 39 stocks, price rose after 20 days 56% of the time above it and 56% below it.' : '')
            }
          >
            <svg className="ov-key" width="22" height="8" aria-hidden="true">
              <line
                x1="1" y1="4" x2="21" y2="4"
                stroke={'var(' + OVERLAY_STYLE[l.key].color + ')'}
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeDasharray={l.key === 'ema90' ? '5 3' : l.key === 'ema150' ? '1 4' : undefined}
              />
            </svg>
            <span className="ov-label">{l.label}</span>
            <strong className="ov-val">{l.value != null ? fmtPrice(l.value) : '—'}</strong>
            {l.diff != null && show[l.key] && (
              <span className={'ov-arrow ' + (l.diff >= 0 ? 'stance-bullish' : 'stance-bearish')} aria-hidden="true">
                {l.diff >= 0 ? '▲' : '▼'}
              </span>
            )}
          </button>
        ))}
        {!intraday && (
          <span className="ov-note" title="VWAP resets every day, so it only means something on intraday charts">VWAP: 1D, 5D, 1M only</span>
        )}

        <span className="ov-sep" aria-hidden="true" />

        <button
          className={'ov-item' + (layers.levels ? '' : ' is-off')}
          onClick={() => toggleLayer('levels')}
          aria-pressed={layers.levels}
          title="Entry, target and stop from the Buy/Sell signal, with reward (green) and risk (red) zones"
        >
          <span className="layer-swatch zone" aria-hidden="true" />
          <span className="ov-label">Trade levels</span>
          {plan?.riskReward != null && layers.levels && <span className="ov-pos">1:{plan.riskReward}</span>}
        </button>
        <button
          className={'ov-item' + (layers.sr ? '' : ' is-off')}
          onClick={() => toggleLayer('sr')}
          aria-pressed={layers.sr}
          title={
            'Support and resistance zones: prices where the stock has turned several times on the daily chart (S = support below the price, R = resistance above, the number is how many times price turned there, ⇄ = it has acted as both). ' +
            'Past turning points, not a promise: in a 10-year test of 39 stocks, price held at these zones no more often than at random levels.'
          }
        >
          <span className="layer-swatch sr" aria-hidden="true" />
          <span className="ov-label">Support / resistance</span>
          {layers.sr && zones?.support && <span className="ov-sub">S {fmtPrice(zones.support.mid)}</span>}
          {layers.sr && zones?.resistance && <span className="ov-sub">R {fmtPrice(zones.resistance.mid)}</span>}
        </button>
        <button
          className={'ov-item' + (layers.profile ? '' : ' is-off')}
          onClick={() => toggleLayer('profile')}
          aria-pressed={layers.profile}
          title={
            'Volume traded at each price. POC = the price with the most volume; it often acts as support or resistance.' +
            (pocDiff != null ? ' Price is ' + (pocDiff >= 0 ? 'above' : 'below') + ' the POC by ' + Math.abs(pocDiff).toFixed(2) + '%.' : '')
          }
        >
          <span className="layer-swatch vp" aria-hidden="true" />
          <span className="ov-label">Volume profile</span>
          {profile && layers.profile && (
            <>
              <span className="ov-sub">POC</span>
              <strong className="ov-val">{fmtPrice(profile.poc)}</strong>
            </>
          )}
        </button>
        <button
          className={'ov-item' + (layers.obv ? '' : ' is-off')}
          onClick={() => toggleLayer('obv')}
          aria-pressed={layers.obv}
          title={
            'On-balance volume: adds volume on up bars and subtracts it on down bars. If it disagrees with price, the move is weakening.' +
            (obvTrend ? ' Now: ' + obvTrend.text + '.' : '')
          }
        >
          <span className="layer-swatch obv" aria-hidden="true" />
          <span className="ov-label">OBV</span>
          {obvTrend && layers.obv && (
            <span className={'ov-arrow ' + (obvTrend.kind === 'up' ? 'stance-bullish' : 'stance-bearish')} aria-hidden="true">
              {obvTrend.kind === 'up' ? '▲' : '▼'}
            </span>
          )}
        </button>
        <span
          className={'spike-read' + (isSpike ? ' is-spike' : '')}
          title={'Bright volume bars traded at least ' + SPIKE_X + '× the normal volume for that time of day.'}
        >
          <span className="layer-swatch spike" aria-hidden="true" />
          {isSpike ? 'Spike bar' : spikeCount + ' spike' + (spikeCount === 1 ? '' : 's')}
        </span>

        {/* One chip for both reads (the lines, then the zones): both answer "where is price against my levels?" */}
        {(bias || srRead) && (
          <span
            className={'ov-bias ov-bias-' + (bias ? bias.kind : srRead.kind)}
            title={[bias && bias.detail, srRead && srRead.detail].filter(Boolean).join(' | ')}
          >
            {bias && <span>{bias.label}</span>}
            {bias && srRead && <span className="ov-bias-sep" aria-hidden="true"> · </span>}
            {srRead && <span>{srRead.label}</span>}
          </span>
        )}
      </div>

      {extRanges.length > 0 && (
        <div
          className="ext-legend"
          title={
            'Shaded = ' + extRanges.map((r) => (r.kind === 'pre' ? 'pre-market (4:00–9:30 AM)' : 'after hours (4:00–8:00 PM)')).join(' and ') +
            ' ET. Prices are live; the free data feed has no per-minute volume for these sessions, so those volume bars are empty' +
            (extended?.volume != null
              ? '. Session total from Nasdaq: ' + fmtVolume(extended.volume) + ' shares' +
                (extended.volPctOfDay != null ? ' (' + extended.volPctOfDay.toFixed(1) + '% of a normal day)' : '') + '.'
              : '.')
          }
        >
          <span className="layer-swatch ext" aria-hidden="true" />
          <span>
            Shaded = {extRanges.map((r) => (r.kind === 'pre' ? 'pre-market' : 'after hours')).join(' + ')}
            {extended?.volume != null
              ? ' · session volume ' + fmtVolume(extended.volume) + (extended.volPctOfDay != null ? ' (' + extended.volPctOfDay.toFixed(1) + '% of a day)' : '')
              : ' · no per-minute volume'}
          </span>
        </div>
      )}

      <div ref={containerRef} className="chart" />
    </div>
  );
}

/**
 * Plain-language read of price vs the overlays, the usual way traders use them:
 * above all three with EMA 90 over EMA 150 = uptrend (buy dips toward VWAP / EMA 90);
 * below all three with EMA 90 under EMA 150 = downtrend (sell rallies); anything else = mixed.
 */
function trendRead(items, close) {
  const by = Object.fromEntries(items.map((i) => [i.key, i.value]));
  const vals = items.filter((i) => i.value != null);
  if (close == null || vals.length < 2) return null;
  const above = vals.filter((i) => close > i.value).length;
  const emaUp = by.ema90 != null && by.ema150 != null ? by.ema90 > by.ema150 : null;
  const names = vals.map((i) => i.label).join(', ');
  if (above === vals.length && emaUp !== false)
    return {
      kind: 'up',
      label: 'Bullish stack: price above all lines',
      detail: `Price is above ${names}${emaUp ? ', and EMA 90 is above EMA 150' : ''}. Buyers are in control; dips toward VWAP or EMA 90 are where buyers usually step in.`,
    };
  if (above === 0 && emaUp !== true)
    return {
      kind: 'down',
      label: 'Bearish stack: price below all lines',
      detail: `Price is below ${names}${emaUp === false ? ', and EMA 90 is below EMA 150' : ''}. Sellers are in control; rallies into these lines often fail.`,
    };
  if (above === 0)
    return {
      kind: 'mixed',
      label: 'Pullback: below all lines, EMAs still rising',
      detail: `Price has dipped below ${names}, but EMA 90 is still above EMA 150, so the bigger trend is up. A reclaim of VWAP / EMA 90 would resume the uptrend; failing to reclaim them is a warning.`,
    };
  if (above === vals.length)
    return {
      kind: 'mixed',
      label: 'Bounce: above all lines, EMAs still falling',
      detail: `Price has bounced above ${names}, but EMA 90 is still below EMA 150, so the bigger trend is down. Holding above the lines would confirm a reversal; slipping back under them resumes the downtrend.`,
    };
  return {
    kind: 'mixed',
    label: `Mixed: above ${above} of ${vals.length} lines`,
    detail: 'Price is between the lines, so there is no clean trend. Wait for price to clear all of them, or use the lines as support/resistance.',
  };
}

function Field({ label, value }) {
  return (
    <span className="readout-field">
      <span className="readout-label">{label}</span>
      <strong>{value}</strong>
    </span>
  );
}
