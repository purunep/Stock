// Custom drawings attached to the price series (lightweight-charts "series primitives").
// They draw straight onto the chart canvas and stay in sync with zoom/scroll for free.

/* --------------------------------------------------------------------------------------
 * Extended-hours shading: a light background band behind pre-market (before 9:30) and
 * after-hours (after 16:00) bars, so the regular session stands out.
 * `ranges` = [{ from, to }] in chart (shifted) time; drawn from bar centre to bar centre.
 * ------------------------------------------------------------------------------------ */
export class SessionShade {
  constructor() {
    this._ranges = [];
    this._color = 'rgba(0,0,0,0.035)';
    this._chart = null;
    const renderer = { draw: (target) => this._draw(target) };
    this._views = [{ zOrder: () => 'bottom', renderer: () => renderer }];
  }
  attached({ chart, requestUpdate }) {
    this._chart = chart;
    this._requestUpdate = requestUpdate;
  }
  detached() {
    this._chart = null;
  }
  paneViews() {
    return this._views;
  }
  setRanges(ranges, color) {
    this._ranges = ranges || [];
    if (color) this._color = color;
    this._requestUpdate?.();
  }
  _draw(target) {
    const ts = this._chart?.timeScale();
    if (!ts || !this._ranges.length) return;
    target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
      ctx.fillStyle = this._color;
      const half = Math.max(1, ts.options().barSpacing / 2);
      for (const r of this._ranges) {
        const x1 = ts.timeToCoordinate(r.from);
        const x2 = ts.timeToCoordinate(r.to);
        if (x1 == null && x2 == null) continue;
        const a = (x1 ?? 0) - half;
        const b = (x2 ?? mediaSize.width) + half;
        ctx.fillRect(Math.max(0, a), 0, Math.min(mediaSize.width, b) - Math.max(0, a), mediaSize.height);
      }
    });
  }
}

/* --------------------------------------------------------------------------------------
 * Trade zones: shaded reward zone (entry -> target) and risk zone (entry -> stop),
 * spanning the right part of the chart so they read as "from now on" levels.
 * The entry/target/stop lines and their axis labels are separate price lines.
 * ------------------------------------------------------------------------------------ */
export class TradeZones {
  constructor() {
    this._plan = null;
    this._colors = { reward: 'rgba(12,163,12,0.10)', risk: 'rgba(208,59,59,0.10)' };
    this._series = null;
    this._requestUpdate = null;
    // 'bottom' views are drawn (via draw(), not drawBackground()) underneath the grid and series.
    const renderer = { draw: (target) => this._draw(target) };
    this._views = [{ zOrder: () => 'bottom', renderer: () => renderer }];
  }
  attached({ series, requestUpdate }) {
    this._series = series;
    this._requestUpdate = requestUpdate;
  }
  detached() {
    this._series = null;
  }
  paneViews() {
    return this._views;
  }
  /**
   * Stretch the autoscale to include levels that are reasonably close to the price data
   * (within 60% of its range beyond either edge). Far-away levels would squash the candles
   * into a thin band, so they are left off-screen (their axis labels still show at the edge).
   */
  autoscaleInfo() {
    const p = this._plan, r = this._dataRange;
    if (!p || !r) return null;
    const pad = (r.hi - r.lo) * 0.6;
    const near = [p.entry, p.target, p.stop].filter((v) => v != null && v >= r.lo - pad && v <= r.hi + pad);
    if (!near.length) return null;
    return { priceRange: { minValue: Math.min(r.lo, ...near), maxValue: Math.max(r.hi, ...near) } };
  }
  setPlan(plan, colors, dataRange) {
    this._plan = plan;
    this._dataRange = dataRange || null;
    if (colors) this._colors = colors;
    this._requestUpdate?.();
  }
  _draw(target) {
    const p = this._plan, s = this._series;
    if (!p || !s) return;
    const yE = s.priceToCoordinate(p.entry);
    const yT = s.priceToCoordinate(p.target);
    const yS = s.priceToCoordinate(p.stop);
    if (yE == null || yT == null || yS == null) return;
    target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
      // Zones cover the right 35% of the plot: the "trade from here" area.
      const x0 = mediaSize.width * 0.65, w = mediaSize.width - x0;
      ctx.fillStyle = this._colors.reward;
      ctx.fillRect(x0, Math.min(yE, yT), w, Math.abs(yT - yE));
      ctx.fillStyle = this._colors.risk;
      ctx.fillRect(x0, Math.min(yE, yS), w, Math.abs(yS - yE));
    });
  }
}

/* --------------------------------------------------------------------------------------
 * Volume profile: horizontal histogram of volume traded at each price over the visible
 * session, drawn against the right edge. Highlights the point of control (POC, the price
 * with the most volume) and the value area (the ~70% of volume around it).
 * ------------------------------------------------------------------------------------ */
export function buildProfile(bars, rows = 32) {
  const valid = bars.filter((b) => b.volume > 0);
  if (valid.length < 10) return null;
  const lo = Math.min(...valid.map((b) => b.low));
  const hi = Math.max(...valid.map((b) => b.high));
  if (!(hi > lo)) return null;
  const step = (hi - lo) / rows;
  const vol = new Array(rows).fill(0);
  for (const b of valid) {
    // Spread each bar's volume evenly across the price rows its high-low range touches.
    const a = Math.max(0, Math.min(rows - 1, Math.floor((b.low - lo) / step)));
    const z = Math.max(0, Math.min(rows - 1, Math.floor((b.high - lo) / step)));
    const share = b.volume / (z - a + 1);
    for (let i = a; i <= z; i++) vol[i] += share;
  }
  const total = vol.reduce((x, y) => x + y, 0);
  const poc = vol.indexOf(Math.max(...vol));
  // Value area: grow outward from the POC until 70% of volume is covered.
  let vaLo = poc, vaHi = poc, acc = vol[poc];
  while (acc < total * 0.7 && (vaLo > 0 || vaHi < rows - 1)) {
    const below = vaLo > 0 ? vol[vaLo - 1] : -1;
    const above = vaHi < rows - 1 ? vol[vaHi + 1] : -1;
    if (above >= below) acc += vol[++vaHi];
    else acc += vol[--vaLo];
  }
  const price = (i) => lo + (i + 0.5) * step;
  return {
    lo, hi, step, vol, max: Math.max(...vol),
    poc: price(poc), pocIndex: poc,
    vah: lo + (vaHi + 1) * step, val: lo + vaLo * step,
    vaLo, vaHi,
  };
}

export class VolumeProfile {
  constructor() {
    this._p = null;
    this._colors = { bar: 'rgba(120,120,120,0.12)', va: 'rgba(120,120,120,0.26)', poc: 'rgba(11,11,11,0.62)' };
    this._series = null;
    this._requestUpdate = null;
    const renderer = { draw: (target) => this._draw(target) };
    this._views = [{ zOrder: () => 'bottom', renderer: () => renderer }];
  }
  attached({ series, requestUpdate }) {
    this._series = series;
    this._requestUpdate = requestUpdate;
  }
  detached() {
    this._series = null;
  }
  paneViews() {
    return this._views;
  }
  setProfile(profile, colors) {
    this._p = profile;
    if (colors) this._colors = colors;
    this._requestUpdate?.();
  }
  _draw(target) {
    const p = this._p, s = this._series;
    if (!p || !s) return;
    target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
      const maxW = Math.min(160, mediaSize.width * 0.2);
      const right = mediaSize.width; // plot area's right edge (price axis is outside)
      for (let i = 0; i < p.vol.length; i++) {
        const yTop = s.priceToCoordinate(p.lo + (i + 1) * p.step);
        const yBot = s.priceToCoordinate(p.lo + i * p.step);
        if (yTop == null || yBot == null) continue;
        const h = Math.max(1, yBot - yTop - 1); // 1px gap between rows
        const w = (p.vol[i] / p.max) * maxW;
        ctx.fillStyle = i === p.pocIndex ? this._colors.poc : i >= p.vaLo && i <= p.vaHi ? this._colors.va : this._colors.bar;
        ctx.fillRect(right - w, yTop, w, h);
      }
    });
  }
}

/* --------------------------------------------------------------------------------------
 * Support / resistance zones: thin horizontal bands across the whole chart at the prices
 * where the stock has turned before (detected on the server from daily bars, see levels.js).
 * Each band is labelled at the left with S or R and how many times price turned there.
 * ------------------------------------------------------------------------------------ */
export class SupportResistance {
  constructor() {
    this._zones = [];
    this._colors = { support: '#0ca30c', resistance: '#d03b3b', text: '#666' };
    this._series = null;
    this._requestUpdate = null;
    const renderer = { draw: (target) => this._draw(target) };
    this._views = [{ zOrder: () => 'bottom', renderer: () => renderer }];
  }
  attached({ series, requestUpdate }) {
    this._series = series;
    this._requestUpdate = requestUpdate;
  }
  detached() {
    this._series = null;
  }
  paneViews() {
    return this._views;
  }
  setZones(zones, colors) {
    this._zones = zones || [];
    if (colors) this._colors = colors;
    this._requestUpdate?.();
  }
  _draw(target) {
    const s = this._series;
    if (!s || !this._zones.length) return;
    target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
      ctx.font = '600 11px system-ui, -apple-system, "Segoe UI", sans-serif';
      ctx.textBaseline = 'middle';
      for (const z of this._zones) {
        const y1 = s.priceToCoordinate(z.hi);
        const y2 = s.priceToCoordinate(z.lo);
        if (y1 == null || y2 == null) continue;
        const top = Math.min(y1, y2);
        const h = Math.max(2, Math.abs(y2 - y1));
        if (top + h < 0 || top > mediaSize.height) continue; // off-screen
        const color = z.role === 'resistance' ? this._colors.resistance : z.role === 'support' ? this._colors.support : this._colors.text;
        ctx.save();
        ctx.globalAlpha = 0.09 + Math.min(0.09, z.touches * 0.015); // more turns = a little stronger
        ctx.fillStyle = color;
        ctx.fillRect(0, top, mediaSize.width, h);
        ctx.restore();
        ctx.save();
        ctx.strokeStyle = color;
        ctx.globalAlpha = 0.55;
        ctx.lineWidth = 1;
        ctx.setLineDash([2, 4]);
        for (const y of [top, top + h]) {
          ctx.beginPath();
          ctx.moveTo(0, y);
          ctx.lineTo(mediaSize.width, y);
          ctx.stroke();
        }
        ctx.restore();
        const yMid = top + h / 2;
        const letter = z.role === 'resistance' ? 'R' : z.role === 'support' ? 'S' : '';
        // Labels live in the empty strip to the right of the last candle (the chart reserves it),
        // so they never sit on top of the candles. Right-aligned, just left of the volume profile.
        const right = mediaSize.width - 6;
        ctx.save();
        ctx.font = '600 11px system-ui, -apple-system, "Segoe UI", sans-serif';
        ctx.textBaseline = 'middle';
        const dist = z.distancePct != null && z.role !== 'at' ? (z.distancePct > 0 ? '+' : '') + z.distancePct.toFixed(1) + '%' : '';
        // Narrow charts (phones) have a thin strip: keep only the letter and the distance there.
        const compact = mediaSize.width < 500;
        const cap = compact
          ? (letter || 'Z') + (dist ? ' ' + dist : '')
          : (letter || 'Zone') + ' ' + z.touches + '×' + (z.flipped ? ' ⇄' : '') + (dist ? ' ' + dist : '');
        const cw = ctx.measureText(cap).width + 10;
        ctx.fillStyle = color;
        ctx.globalAlpha = 0.9;
        ctx.fillRect(right - cw, yMid - 8, cw, 16);
        ctx.restore();
        ctx.fillStyle = '#fff';
        ctx.font = '600 11px system-ui, -apple-system, "Segoe UI", sans-serif';
        ctx.textBaseline = 'middle';
        ctx.fillText(cap, right - cw + 5, yMid + 0.5);
      }
    });
  }
}

/* --------------------------------------------------------------------------------------
 * Line tag: a small coloured label ("EMA 90", "SMA 200", ...) placed at the right-hand end of
 * an indicator line, so each line can be told apart without reading the legend. Drawn on the
 * canvas, so it follows zoom and scroll.
 * ------------------------------------------------------------------------------------ */
export class LineTag {
  constructor(label, color) {
    this._label = label;
    this._color = color;
    this._value = null; // latest value of the line (price units)
    this._series = null;
    this._requestUpdate = null;
    const renderer = { draw: (target) => this._draw(target) };
    this._views = [{ zOrder: () => 'top', renderer: () => renderer }];
  }
  attached({ series, requestUpdate }) {
    this._series = series;
    this._requestUpdate = requestUpdate;
  }
  detached() {
    this._series = null;
  }
  paneViews() {
    return this._views;
  }
  setValue(value, color) {
    this._value = value;
    if (color) this._color = color;
    this._requestUpdate?.();
  }
  /** Which column to draw in, 0 = rightmost. Tags that would overlap vertically take separate columns. */
  setSlot(n) {
    if (this._slot !== n) {
      this._slot = n;
      this._requestUpdate?.();
    }
  }
  _draw(target) {
    const s = this._series;
    if (!s || this._value == null) return;
    const y = s.priceToCoordinate(this._value);
    if (y == null) return;
    target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
      if (y < 0 || y > mediaSize.height) return; // off-screen
      ctx.save();
      ctx.font = '600 11px system-ui, -apple-system, "Segoe UI", sans-serif';
      ctx.textBaseline = 'middle';
      const w = ctx.measureText(this._label).width + 10;
      const x = mediaSize.width - w - 6 - (this._slot || 0) * (w + 4); // right-aligned; slot shifts it left of its neighbour
      ctx.globalAlpha = 0.92;
      ctx.fillStyle = this._color;
      ctx.fillRect(x, y - 8, w, 16);
      ctx.globalAlpha = 1;
      ctx.fillStyle = '#fff';
      ctx.fillText(this._label, x + 5, y + 0.5);
      ctx.restore();
    });
  }
}
