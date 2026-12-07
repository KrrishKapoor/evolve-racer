// Why the racing line emerges: a population evolves headless on screen; compare any generation's best line with the first.
import { PRESETS } from '../sim/presets';
import { createSimulation, GRIP, TOP_SPEED } from '../sim/sim';
import type { GenerationStats, Track } from '../sim/types';
import { capture, createSurface, getTokens, onTheme, runWhileVisible, el, drawTrack, fitView, rgba, type View } from './canvas';

const MAX_GEN = 40;
const BUCKETS = 12;

interface Rec { gen: number; line: Float32Array; prog: Float32Array; lap: number; progress: number; limit?: Float32Array }

/** Maps each recorded (x, y, speed) sample to monotonic 0..1 progress along the shared circuit. */
function trackProgress(track: Track, line: Float32Array): Float32Array {
  const count = line.length / 3;
  const out = new Float32Array(count);
  const { n, cx, cy, cum, length: L } = track;
  let s = 0, lap = 0, best = 0;
  const dist2 = (x: number, y: number, seg: number): [number, number] => {
    const j = seg + 1 === n ? 0 : seg + 1;
    const ax = cx[seg], ay = cy[seg];
    const ex = cx[j] - ax, ey = cy[j] - ay;
    const l2 = ex * ex + ey * ey;
    let u = l2 > 0 ? ((x - ax) * ex + (y - ay) * ey) / l2 : 0;
    u = u < 0 ? 0 : u > 1 ? 1 : u;
    const dx = ax + ex * u - x, dy = ay + ey * u - y;
    return [dx * dx + dy * dy, u];
  };
  for (let i = 0; i < count; i++) {
    const x = line[i * 3], y = line[i * 3 + 1];
    let [d, u] = dist2(x, y, s);
    for (;;) {
      const nx = s + 1 === n ? 0 : s + 1;
      const [dn, un] = dist2(x, y, nx);
      if (dn < d) { d = dn; u = un; if (nx === 0) lap++; s = nx; continue; }
      const pv = s === 0 ? n - 1 : s - 1;
      const [dp, up] = dist2(x, y, pv);
      if (dp < d) { d = dp; u = up; if (s === 0) lap--; s = pv; continue; }
      break;
    }
    const frac = (lap * L + cum[s] + (cum[s + 1] - cum[s]) * u) / L;
    if (frac > best) best = frac;
    out[i] = Math.max(0, Math.min(1, best));
  }
  return out;
}

/** Interpolates (x, y) along `r.line` at shared-circuit progress fraction `frac` (0..1), or null if beyond reach. */
function pointAtProgress(r: Rec, frac: number): [number, number] | null {
  const p = r.prog;
  const n = p.length;
  if (n === 0 || frac > p[n - 1] + 1e-4) return null;
  if (frac <= p[0]) return [r.line[0], r.line[1]];
  let lo = 0, hi = n - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (p[mid] < frac) lo = mid;
    else hi = mid;
  }
  const span = p[hi] - p[lo];
  const f = span > 1e-6 ? Math.max(0, Math.min(1, (frac - p[lo]) / span)) : 0;
  const x = r.line[lo * 3] + (r.line[hi * 3] - r.line[lo * 3]) * f;
  const y = r.line[lo * 3 + 1] + (r.line[hi * 3 + 1] - r.line[lo * 3 + 1]) * f;
  return [x, y];
}

/** Fastest speed (0..1 of top speed) the grip allows at each point of a line: sqrt(GRIP * radius). */
function gripLimit(line: Float32Array): Float32Array {
  const n = line.length / 3;
  const out = new Float32Array(n).fill(1);
  const k = 5;
  for (let i = k; i < n - k; i++) {
    const ax = line[(i - k) * 3], ay = line[(i - k) * 3 + 1];
    const bx = line[i * 3], by = line[i * 3 + 1];
    const cx = line[(i + k) * 3], cy = line[(i + k) * 3 + 1];
    const cross = Math.abs((bx - ax) * (cy - ay) - (by - ay) * (cx - ax));
    const abc = Math.hypot(bx - ax, by - ay) * Math.hypot(cx - bx, cy - by) * Math.hypot(cx - ax, cy - ay);
    if (cross < 1e-6 || abc < 1e-6) continue;
    const radius = abc / (2 * cross);
    out[i] = Math.min(1, Math.sqrt(GRIP * radius) / TOP_SPEED);
  }
  // Light smoothing so sampling noise does not read as a corner.
  for (let pass = 0; pass < 4; pass++) for (let i = 1; i < n - 1; i++) out[i] = (out[i - 1] + 2 * out[i] + out[i + 1]) / 4;
  return out;
}

export function mountRacingLine(fig: HTMLElement): void {
  const track = PRESETS[0].track;
  let sim = createSimulation(track, { population: 150, seed: 5 });
  const recs: Rec[] = [];
  let pick = -1; // index into recs the reader chose; -1 follows the latest

  const canvas = el('canvas', 'xs-canvas xs-canvas--line');
  canvas.setAttribute('aria-label', 'The circuit with the first and a later generation’s best lines, coloured by speed');
  const trace = el('canvas', 'xs-canvas xs-canvas--trace');
  trace.tabIndex = 0;
  trace.setAttribute('role', 'slider');
  trace.setAttribute('aria-label', 'Lap position scrubber. Drag or use Left and Right arrow keys to compare both lines.');
  trace.setAttribute('aria-valuemin', '0');
  trace.setAttribute('aria-valuemax', '100');
  trace.setAttribute('aria-valuenow', '0');
  trace.setAttribute('aria-valuetext', 'Not scrubbing');
  const controls = el('div', 'xs-controls');
  const range = el('input', 'xs-range');
  range.type = 'range';
  range.min = '0';
  range.max = '0';
  range.value = '0';
  range.setAttribute('aria-label', 'Generation');
  range.setAttribute('aria-valuetext', 'Generation 1');
  const lapEl = el('span', 'xs-num');
  const firstEl = el('span', 'xs-num');
  const readout = el('div', 'xs-readout');
  const deltaEl = el('span', 'xs-num');
  const firstPair = pair('Generation 1', firstEl);
  const firstLabel = firstPair.firstChild as HTMLElement;
  const curPair = pair('Generation', lapEl);
  const curLabel = curPair.firstChild as HTMLElement;
  readout.append(firstPair, curPair, pair('Time saved', deltaEl));
  const restart = el('button', 'xs-btn', 'Start over');
  controls.append(range, restart);
  const legend = el('div', 'xs-legend');
  legend.innerHTML =
    '<span class="xs-key xs-key--first"></span><span class="xs-key-first">Generation 1</span>' +
    '<span class="xs-key xs-key--slow"></span><span>Slow</span>' +
    '<span class="xs-key xs-key--fast"></span><span>Fast</span>';
  const keyLabel = legend.querySelector('.xs-key-first') as HTMLElement;
  const hint = el('p', 'xs-hint', 'Drag along the speed trace to compare both lines point by point. The slider steps back through generations.');
  fig.append(canvas, legend, trace, readout, controls, hint);

  range.addEventListener('input', () => {
    const v = Number(range.value);
    pick = v >= recs.length - 1 ? -1 : v;
    dirty = true;
  });
  restart.addEventListener('click', () => {
    sim = createSimulation(track, { population: 150, seed: (Math.random() * 1e9) | 0 });
    recs.length = 0;
    pick = -1;
    scrub = -1;
    syncScrubAria();
    range.max = '0';
    dirty = true;
  });

  const s = createSurface(canvas, () => (dirty = true));
  const ts = createSurface(trace, () => (dirty = true));
  const tk = getTokens();
  const view: View = { scale: 1, ox: 0, oy: 0 };
  let dirty = true;
  let ramp: string[] = [];
  const buildRamp = () => {
    const a = rgba(tk.cool);
    const b = rgba(tk.ink3);
    const c = rgba(tk.accent);
    ramp = [];
    for (let i = 0; i < BUCKETS; i++) {
      const t = i / (BUCKETS - 1);
      const [p, q, u] = t < 0.5 ? [a, b, t * 2] : [b, c, t * 2 - 1];
      const m = (k: number) => Math.round(p[k] + (q[k] - p[k]) * u);
      ramp.push(`rgb(${m(0)},${m(1)},${m(2)})`);
    }
    dirty = true;
  };
  buildRamp();
  onTheme(buildRamp);

  // Scrubbing the trace marks the same point along the circuit on both lines.
  let scrub = -1;
  const syncScrubAria = () => {
    if (scrub < 0) {
      trace.setAttribute('aria-valuenow', '0');
      trace.setAttribute('aria-valuetext', 'Not scrubbing');
    } else {
      const pct = Math.round(scrub * 100);
      trace.setAttribute('aria-valuenow', String(pct));
      trace.setAttribute('aria-valuetext', `${pct}% around the lap`);
    }
  };
  const scrubAt = (e: PointerEvent) => {
    const r = trace.getBoundingClientRect();
    scrub = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
    syncScrubAria();
    dirty = true;
  };
  trace.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'touch') capture(trace, e.pointerId);
    scrubAt(e);
  });
  trace.addEventListener('pointermove', (e) => {
    if (e.buttons || e.pointerType === 'mouse' || e.pointerType === 'touch') scrubAt(e);
  });
  trace.addEventListener('pointerleave', (e) => {
    // On desktop clear the hover scrub when the mouse leaves; on touch keep the last tapped point visible.
    if (e.pointerType !== 'mouse') return;
    scrub = -1;
    syncScrubAria();
    dirty = true;
  });
  trace.addEventListener('keydown', (e) => {
    const step = e.shiftKey ? 0.01 : 0.05;
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
      e.preventDefault();
      scrub = scrub < 0 ? 0 : Math.min(1, scrub + step);
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
      e.preventDefault();
      scrub = scrub < 0 ? 0 : Math.max(0, scrub - step);
    } else if (e.key === 'Home') {
      e.preventDefault();
      scrub = 0;
    } else if (e.key === 'End') {
      e.preventDefault();
      scrub = 1;
    } else if (e.key === 'Escape') {
      if (scrub < 0) return;
      e.preventDefault();
      scrub = -1;
    } else {
      return;
    }
    syncScrubAria();
    dirty = true;
  });

  const onStats = (st: GenerationStats) => {
    // The sim replaces this array when the champion improves; it never mutates a recorded line.
    recs.push({ gen: st.generation, line: st.bestLine, prog: trackProgress(track, st.bestLine), lap: st.bestLapEver, progress: st.bestProgress });
    range.max = String(recs.length - 1);
    if (pick < 0) range.value = range.max;
    dirty = true;
  };

  runWhileVisible(fig, (dt) => {
    if (dt > 0 && recs.length < MAX_GEN) {
      const t0 = performance.now();
      while (performance.now() - t0 < 2.5) {
        const st = sim.step();
        if (st) {
          onStats(st);
          if (recs.length >= MAX_GEN) break;
        }
      }
    }
    if (dirty) draw();
  });

  function draw(): void {
    dirty = false;
    const { ctx, w, h } = s;
    if (!w) return;
    fitView(view, s, track.minX, track.minY, track.maxX, track.maxY, Math.min(28, w * 0.05));
    ctx.clearRect(0, 0, w, h);
    drawTrack(ctx, track, view, tk);
    // Baseline: the first generation that finished a lap, so both lines cover the whole circuit.
    const first = recs.find((r) => r.lap > 0) ?? recs[0];
    const cur = recs[pick < 0 ? recs.length - 1 : pick];
    if (first) strokeLine(first.line, false);
    if (cur && cur !== first) strokeLine(cur.line, true);
    else if (first) strokeLine(first.line, true);

    curLabel.textContent = cur ? `Generation ${cur.gen}` : 'Generation';
    range.setAttribute('aria-valuetext', cur ? `Generation ${cur.gen}` : 'Generation 1');
    firstEl.textContent = first ? describe(first) : '–';
    lapEl.textContent = cur ? describe(cur) : '–';
    firstLabel.textContent = first ? `Generation ${first.gen}` : 'Generation 1';
    keyLabel.textContent = firstLabel.textContent;
    deltaEl.textContent = first && cur && first.lap > 0 && cur.lap > 0 ? `${(first.lap - cur.lap).toFixed(2)} s` : '–';

    drawTrace(first, cur);
    if (scrub >= 0) {
      for (const r of [first, cur]) {
        if (!r) continue;
        const pt = pointAtProgress(r, scrub);
        if (!pt) continue;
        const x = view.ox + pt[0] * view.scale;
        const y = view.oy + pt[1] * view.scale;
        ctx.beginPath();
        ctx.arc(x, y, 5, 0, Math.PI * 2);
        ctx.strokeStyle = r === first ? tk.ink3 : tk.ink;
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
    }
  }

  function strokeLine(line: Float32Array, colored: boolean): void {
    const ctx = s.ctx;
    const n = line.length / 3;
    if (n < 2) return;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (!colored) {
      ctx.setLineDash([3, 4]);
      ctx.strokeStyle = tk.ink3;
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      for (let i = 0; i < n; i++) {
        const x = view.ox + line[i * 3] * view.scale;
        const y = view.oy + line[i * 3 + 1] * view.scale;
        if (i) ctx.lineTo(x, y);
        else ctx.moveTo(x, y);
      }
      ctx.stroke();
      ctx.setLineDash([]);
      return;
    }
    ctx.lineWidth = 2.5;
    // Colour by speed relative to this line's own range, so braking zones show even when the car is fast.
    let lo = 1;
    let hi = 0;
    for (let i = 0; i < n; i++) {
      lo = Math.min(lo, line[i * 3 + 2]);
      hi = Math.max(hi, line[i * 3 + 2]);
    }
    // Ignore the standing start when finding the slowest point.
    lo = Math.max(lo, hi * 0.5);
    const k = 1 / Math.max(0.05, hi - lo);
    // One path per speed bucket keeps this to a dozen strokes.
    for (let b = 0; b < BUCKETS; b++) {
      ctx.beginPath();
      for (let i = 1; i < n; i++) {
        const sp = (line[i * 3 + 2] + line[i * 3 - 1]) / 2;
        if (Math.max(0, Math.min(BUCKETS - 1, Math.floor((sp - lo) * k * BUCKETS))) !== b) continue;
        ctx.moveTo(view.ox + line[i * 3 - 3] * view.scale, view.oy + line[i * 3 - 2] * view.scale);
        ctx.lineTo(view.ox + line[i * 3] * view.scale, view.oy + line[i * 3 + 1] * view.scale);
      }
      ctx.strokeStyle = ramp[b];
      ctx.stroke();
    }
  }

  function drawTrace(first: Rec | undefined, cur: Rec | undefined): void {
    const { ctx, w, h } = ts;
    if (!w) return;
    ctx.clearRect(0, 0, w, h);
    const top = 16;
    const bot = h - 18;
    ctx.fillStyle = tk.hairline;
    ctx.fillRect(0, bot, w, 1);
    ctx.fillRect(0, top, w, 1);
    ctx.font = `500 11px ${tk.font}`;
    ctx.fillStyle = tk.ink3;
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    ctx.fillText('TOP SPEED', 0, top - 5);
    ctx.fillText('START', 0, h - 3);
    ctx.textAlign = 'right';
    ctx.fillText('FINISH', w, h - 3);
    // x is shared circuit progress (0..1), so both traces and scrub dots align at the same corners.
    const plot = (r: Rec, colored: boolean) => {
      const n = r.line.length / 3;
      if (n < 2) return;
      ctx.beginPath();
      for (let i = 0; i < n; i++) {
        const x = r.prog[i] * w;
        const y = bot - r.line[i * 3 + 2] * (bot - top);
        if (i) ctx.lineTo(x, y);
        else ctx.moveTo(x, y);
      }
      ctx.lineWidth = colored ? 1.75 : 1.25;
      ctx.strokeStyle = colored ? tk.accent : tk.ink3;
      ctx.setLineDash(colored ? [] : [3, 4]);
      ctx.stroke();
      ctx.setLineDash([]);
    };
    // The grip ceiling of the shown line: anything above it would slide off.
    if (cur && cur.lap > 0) {
      const lim = (cur.limit ??= gripLimit(cur.line));
      const n = lim.length;
      ctx.beginPath();
      ctx.moveTo(0, top);
      for (let i = 0; i < n; i++) ctx.lineTo(cur.prog[i] * w, bot - lim[i] * (bot - top));
      ctx.lineTo(w, top);
      ctx.closePath();
      ctx.fillStyle = tk.hairline;
      ctx.fill();
      ctx.font = `500 11px ${tk.font}`;
      ctx.fillStyle = tk.ink3;
      ctx.textAlign = 'right';
      ctx.fillText('GRIP LIMIT', w, top - 5);
    }
    if (first) plot(first, false);
    if (cur && cur !== first) plot(cur, true);
    if (scrub >= 0) {
      ctx.fillStyle = tk.ink2;
      ctx.fillRect(Math.min(Math.max(0, w - 1), Math.round(scrub * w)), top, 1, bot - top);
    }
  }
}

function describe(r: Rec): string {
  return r.lap > 0 ? `${r.lap.toFixed(2)} s lap` : `${Math.round(r.progress * 100)}% of a lap`;
}

function pair(label: string, v: HTMLElement): HTMLElement {
  const p = el('span', 'xs-pair');
  p.append(el('span', 'xs-micro', label), v);
  return p;
}
