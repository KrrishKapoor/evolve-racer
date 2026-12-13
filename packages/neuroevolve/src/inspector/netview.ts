import { resolveTheme, type InspectorTheme, type ThemeInput } from './theme.js';

/** What a draw hook sees. Coordinates are CSS pixels; arrays are indexed by neuron (inputs first). */
export interface NetViewFrame {
  readonly ctx: CanvasRenderingContext2D;
  readonly layers: readonly number[];
  /** Index of the first neuron of each layer, plus a final entry equal to the neuron count. */
  readonly layerStart: readonly number[];
  /** Smoothed neuron values currently on screen. */
  readonly values: Float32Array;
  /** Neuron centres. */
  readonly x: Float32Array;
  readonly y: Float32Array;
  /** Neuron radius. */
  readonly r: number;
  /** x of each layer column. */
  readonly columnX: Float32Array;
  /** Left edge and width of the output bar area (0 width when bars are off). */
  readonly barX: number;
  readonly barW: number;
  readonly width: number;
  readonly height: number;
  readonly inset: number;
  /** Ready-to-use canvas font for small caps labels. */
  readonly labelFont: string;
  readonly theme: InspectorTheme;
}

export interface NetViewOptions {
  /** Neurons per layer, inputs first. Must match the genomes you pass to update(). */
  layers: readonly number[];
  /** Short labels drawn left of the input neurons, e.g. ['X', 'VEL']. */
  inputLabels?: readonly string[];
  /** One label per output; a function gets the output value, e.g. (v) => v < 0 ? 'BRAKE' : 'GAS'. */
  outputLabels?: readonly (string | ((value: number) => string))[];
  /** Draw outputs as bipolar bars to the right (default true). */
  outputBars?: boolean;
  /** Column headings: [inputs, hidden, outputs]. Pass null for none. Default ['IN', 'HIDDEN', 'OUT']. */
  columnLabels?: readonly [string, string, string] | null;
  /** Colours. Default: picks light or dark from the canvas text colour. A function is re-read on setTheme(). */
  theme?: ThemeInput;
  /** Show input neurons with signed colour like other layers (default true). False: inputs are 0..1 magnitudes in ink. */
  signedInputs?: boolean;
  /** Width in px reserved left of the inputs for labels or glyphs. Default 30 with inputLabels, else 4. */
  leftGutter?: number;
  /** Width in px reserved right of the outputs for bars. Default 27% of the width, 66 to 110 px. */
  rightGutter?: (width: number) => number;
  /** Output row spacing relative to the other columns. Default 2.4 with bars, else 1. */
  outputSpacing?: number;
  /** Display smoothing time constant in seconds. 0 = no smoothing. Default 0.09. */
  smoothing?: number;
  /** |weight| that gets the widest stroke. Default 1.6. */
  weightFull?: number;
  /** |weight * activation| that gets full opacity. Default 1.2. */
  signalFull?: number;
  /** Replace the default input labels (draw your own glyphs). */
  drawInputs?: (frame: NetViewFrame) => void;
  /** Replace the default output bars. */
  drawOutputs?: (frame: NetViewFrame) => void;
  /** Wrap the resize handler, e.g. to wait until your stylesheet has applied. */
  resizeGate?: (handler: () => void) => () => void;
}

export interface NetView {
  /** Show a genome and its activations (from network.forward or population.think). Values are copied. */
  update(genome: ArrayLike<number>, activations: ArrayLike<number>): void;
  /** Re-read the theme (pass a new one to replace it) and repaint. */
  setTheme(theme?: ThemeInput): void;
  /** Repaint now, e.g. after fonts load. */
  redraw(): void;
  destroy(): void;
}

// Edge style buckets: sign x width x alpha. Drawn dim to bright so live paths sit on top.
const W_LEVELS = 4;
const A_LEVELS = 8;
const BUCKETS = 2 * W_LEVELS * A_LEVELS;

// Signed two-decimal labels, prebuilt so hover readouts never allocate.
const VALUE_LABEL: string[] = [];
for (let i = -100; i <= 100; i++) {
  const v = Math.abs(i) / 100;
  VALUE_LABEL.push((i < 0 ? '−' : i > 0 ? '+' : '') + v.toFixed(2));
}

/** Bipolar bar centred in the bar area: fills left for negative, right for positive. A needle marks the value. */
export function drawBipolarBar(f: NetViewFrame, y: number, value: number, pos: string, neg: string, needle = false): void {
  const { ctx, barX, barW, theme } = f;
  const c = barX + barW / 2;
  const half = barW / 2;
  const v = Math.max(-1, Math.min(1, value));
  ctx.fillStyle = theme.hairline;
  ctx.fillRect(barX, y - 1, barW, 2);
  ctx.fillStyle = theme.ink3;
  ctx.fillRect(c - 0.5, y - 4, 1, 8);
  ctx.fillStyle = v < 0 ? neg : pos;
  if (needle) {
    ctx.globalAlpha = 0.35;
    ctx.fillRect(Math.min(c, c + v * half), y - 1, Math.abs(v) * half, 2);
    ctx.globalAlpha = 1;
    ctx.fillRect(c + v * half - 1, y - 5, 2, 10);
  } else {
    ctx.fillRect(Math.min(c, c + v * half), y - 2, Math.abs(v) * half, 4);
  }
}

/**
 * Live network diagram on a canvas you own: weights as edges (colour = sign, width = size,
 * brightness = signal flowing now), neurons as filled cores (area = activation), outputs as bars.
 * Hover a neuron to read its value. Animates only while values change and the canvas is on screen.
 */
export function createNetView(canvas: HTMLCanvasElement, options: NetViewOptions): NetView {
  const layers = options.layers.slice();
  const LAYERS = layers.length;
  if (LAYERS < 2) throw new Error('neuroevolve/inspector: need at least two layers');
  const NEURONS = layers.reduce((a, b) => a + b, 0);
  let genomeSize = 0;
  let EDGES = 0;
  for (let l = 1; l < LAYERS; l++) {
    EDGES += layers[l - 1] * layers[l];
    genomeSize += layers[l - 1] * layers[l] + layers[l];
  }
  const OUT_BASE = NEURONS - layers[LAYERS - 1];
  const bars = options.outputBars ?? true;
  const columnLabels = options.columnLabels === undefined ? (['IN', 'HIDDEN', 'OUT'] as const) : options.columnLabels;
  const signedInputs = options.signedInputs ?? true;
  const leftGutter = options.leftGutter ?? (options.inputLabels ? 30 : 4);
  const rightGutter = options.rightGutter ?? ((w: number) => Math.max(66, Math.min(110, w * 0.27)));
  const outSpacing = options.outputSpacing ?? (bars ? 2.4 : 1);
  const TAU = options.smoothing ?? 0.09;
  const WEIGHT_FULL = options.weightFull ?? 1.6;
  const SIGNAL_FULL = options.signalFull ?? 1.2;

  // Static edge topology: genome index of each weight and its source / target neuron.
  const edgeGene = new Uint32Array(EDGES);
  const edgeSrc = new Uint32Array(EDGES);
  const edgeDst = new Uint32Array(EDGES);
  const layerStart: number[] = [0];
  for (let l = 0; l < LAYERS; l++) layerStart.push(layerStart[l] + layers[l]);
  {
    let g = 0, e = 0, inBase = 0;
    for (let l = 1; l < LAYERS; l++) {
      const nIn = layers[l - 1];
      const nOut = layers[l];
      const outBase = inBase + nIn;
      for (let o = 0; o < nOut; o++) {
        for (let i = 0; i < nIn; i++) {
          edgeGene[e] = g + o * nIn + i;
          edgeSrc[e] = inBase + i;
          edgeDst[e] = outBase + o;
          e++;
        }
      }
      g += nIn * nOut + nOut;
      inBase = outBase;
    }
  }

  const ctx = canvas.getContext('2d')!;
  const genome = new Float32Array(genomeSize);
  const target = new Float32Array(NEURONS);
  const shown = new Float32Array(NEURONS);
  const nx = new Float32Array(NEURONS);
  const ny = new Float32Array(NEURONS);
  const bucketOf = new Uint8Array(EDGES);
  const bucketCount = new Uint32Array(BUCKETS);
  const bucketStart = new Uint32Array(BUCKETS + 1);
  const order = new Uint32Array(EDGES);
  const colX = new Float32Array(LAYERS);

  let themeInput = options.theme;
  let theme = resolveTheme(canvas, themeInput);
  let labelFont = '';
  let w = 0, h = 0, dpr = 1;
  let r = 5;
  let inset = 8;
  let hovered = -1;
  let barX = 0, barW = 0;
  let hasData = false;
  let visible = true;
  let raf = 0;
  let last = 0;
  let destroyed = false;

  const frameInfo = (): NetViewFrame => ({
    ctx, layers, layerStart, values: shown, x: nx, y: ny, r, columnX: colX,
    barX, barW, width: w, height: h, inset, labelFont, theme,
  });

  function setFonts() {
    labelFont = `600 ${w < 300 ? 8.5 : 9}px ${theme.font}`;
  }

  function layout(cw = canvas.clientWidth, ch = canvas.clientHeight) {
    w = cw;
    h = ch;
    dpr = Math.min(2, (typeof window !== 'undefined' && window.devicePixelRatio) || 1);
    const bw = Math.max(1, Math.round(w * dpr));
    const bh = Math.max(1, Math.round(h * dpr));
    if (canvas.width !== bw) canvas.width = bw;
    if (canvas.height !== bh) canvas.height = bh;
    setFonts();

    inset = Math.max(6, Math.min(16, w * 0.035));
    const top = inset + (columnLabels ? 18 : 4);
    const bottom = inset + 4;
    const right = bars ? rightGutter(w) : inset + 8;
    const x0 = inset + leftGutter + 2;
    const x1 = w - right;
    for (let l = 0; l < LAYERS; l++) colX[l] = x0 + ((x1 - x0) * l) / (LAYERS - 1);
    let maxN = 1;
    for (let l = 0; l < LAYERS; l++) {
      const n = l === LAYERS - 1 ? layers[l] * outSpacing : layers[l];
      if (n > maxN) maxN = n;
    }
    const span = h - top - bottom;
    const gap = span / maxN;
    r = Math.max(3.5, Math.min(7, gap * 0.3));
    const mid = top + span / 2;
    for (let l = 0; l < LAYERS; l++) {
      const n = layers[l];
      const g = l === LAYERS - 1 ? gap * outSpacing : gap;
      for (let i = 0; i < n; i++) {
        const k = layerStart[l] + i;
        nx[k] = colX[l];
        ny[k] = mid + (i - (n - 1) / 2) * g;
      }
    }
    barX = bars ? x1 + r + 10 : 0;
    barW = bars ? Math.max(0, w - barX - inset) : 0;
  }

  function bucketEdges() {
    bucketCount.fill(0);
    for (let e = 0; e < EDGES; e++) {
      const wt = genome[edgeGene[e]];
      const mag = Math.abs(wt);
      const wl = Math.min(W_LEVELS - 1, Math.floor((mag / WEIGHT_FULL) * W_LEVELS));
      const sig = Math.min(1, Math.abs(wt * shown[edgeSrc[e]]) / SIGNAL_FULL);
      let al = Math.min(A_LEVELS - 1, Math.floor(Math.sqrt(sig) * A_LEVELS));
      // Hover focus: connected edges stay visible, the rest drop to the ghost level.
      if (hovered >= 0) al = edgeSrc[e] === hovered || edgeDst[e] === hovered ? Math.max(1, al) : 0;
      const b = (al * 2 + (wt < 0 ? 1 : 0)) * W_LEVELS + wl;
      bucketOf[e] = b;
      bucketCount[b]++;
    }
    bucketStart[0] = 0;
    for (let b = 0; b < BUCKETS; b++) bucketStart[b + 1] = bucketStart[b] + bucketCount[b];
    bucketCount.fill(0);
    for (let e = 0; e < EDGES; e++) {
      const b = bucketOf[e];
      order[bucketStart[b] + bucketCount[b]++] = e;
    }
  }

  function drawEdges() {
    bucketEdges();
    ctx.lineCap = 'round';
    for (let b = 0; b < BUCKETS; b++) {
      const s = bucketStart[b];
      const t = bucketStart[b + 1];
      if (s === t) continue;
      const wl = b % W_LEVELS;
      const neg = ((b / W_LEVELS) | 0) % 2 === 1;
      const al = (b / (2 * W_LEVELS)) | 0;
      ctx.strokeStyle = neg ? theme.negative : theme.positive;
      ctx.globalAlpha = al === 0 && hovered >= 0 ? 0.02 : 0.045 + 0.9 * Math.pow(al / (A_LEVELS - 1), 1.6);
      ctx.lineWidth = 0.6 + wl * 0.75;
      ctx.beginPath();
      for (let k = s; k < t; k++) {
        const e = order[k];
        const a = edgeSrc[e];
        const d = edgeDst[e];
        const xa = nx[a] + r;
        const xb = nx[d] - r;
        const xm = (xa + xb) / 2;
        ctx.moveTo(xa, ny[a]);
        ctx.bezierCurveTo(xm, ny[a], xm, ny[d], xb, ny[d]);
      }
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  function drawNeurons() {
    const n0 = layers[0];
    for (let k = 0; k < NEURONS; k++) {
      const a = shown[k];
      const x = nx[k];
      const y = ny[k];
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      // Punch out the edges underneath so the canvas works on any background.
      ctx.globalCompositeOperation = 'destination-out';
      ctx.globalAlpha = 1;
      ctx.fill();
      ctx.globalCompositeOperation = 'source-over';
      ctx.strokeStyle = theme.ink3;
      ctx.lineWidth = 1;
      ctx.stroke();
      // Activation as the area of a solid core.
      const plainInput = k < n0 && !signedInputs;
      const m = plainInput ? Math.max(0, Math.min(1, a)) : Math.min(1, Math.abs(a));
      const rr = (r - 1.5) * Math.sqrt(m);
      if (rr < 0.4) continue;
      ctx.fillStyle = plainInput ? theme.ink : a < 0 ? theme.negative : theme.positive;
      ctx.beginPath();
      ctx.arc(x, y, rr, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function defaultInputs(f: NetViewFrame) {
    const labels = options.inputLabels;
    if (!labels) return;
    ctx.font = f.labelFont;
    ctx.fillStyle = theme.ink3;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (let i = 0; i < layers[0] && i < labels.length; i++) ctx.fillText(labels[i], colX[0] - r - 5, ny[i]);
    ctx.textBaseline = 'alphabetic';
  }

  function drawLabels() {
    if (!columnLabels) return;
    ctx.font = labelFont;
    ctx.fillStyle = theme.ink3;
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'center';
    const y = inset + 6;
    ctx.fillText(columnLabels[0], colX[0], y);
    if (LAYERS > 2) ctx.fillText(columnLabels[1], (colX[1] + colX[LAYERS - 2]) / 2, y);
    if (bars) {
      ctx.textAlign = 'left';
      ctx.fillText(columnLabels[2], barX - r - 16, y);
    } else {
      ctx.fillText(columnLabels[2], colX[LAYERS - 1], y);
    }
  }

  function defaultOutputs(f: NetViewFrame) {
    if (!bars) return;
    const labels = options.outputLabels;
    ctx.font = labelFont;
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    for (let o = 0; o < layers[LAYERS - 1]; o++) {
      const k = OUT_BASE + o;
      const v = shown[k];
      const lab = labels?.[o];
      const text = typeof lab === 'function' ? lab(v) : lab ?? `OUT ${o + 1}`;
      ctx.fillStyle = theme.ink3;
      ctx.fillText(text, barX, ny[k] - 8);
      drawBipolarBar(f, ny[k] + 2, v, theme.positive, theme.negative);
    }
  }

  function drawHover() {
    if (hovered < 0) return;
    const v = Math.max(-1, Math.min(1, shown[hovered]));
    ctx.font = labelFont;
    ctx.fillStyle = theme.ink;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(VALUE_LABEL[Math.round(v * 100) + 100], nx[hovered], ny[hovered] - r - 4);
    ctx.strokeStyle = theme.ink;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(nx[hovered], ny[hovered], r + 2.5, 0, Math.PI * 2);
    ctx.stroke();
  }

  function draw() {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    if (!hasData || w < 40 || h < 40) return;
    drawEdges();
    drawNeurons();
    const f = frameInfo();
    (options.drawInputs ?? defaultInputs)(f);
    drawLabels();
    (options.drawOutputs ?? defaultOutputs)(f);
    drawHover();
  }

  function frame(now: number) {
    raf = 0;
    if (destroyed) return;
    const dt = last ? Math.min(0.1, (now - last) / 1000) : 1;
    last = now;
    const k = TAU > 0 ? 1 - Math.exp(-dt / TAU) : 1;
    let moving = false;
    for (let i = 0; i < NEURONS; i++) {
      const d = target[i] - shown[i];
      shown[i] += d * k;
      if (Math.abs(d) > 1e-3) moving = true;
    }
    if (visible) draw();
    if (moving) schedule();
    else last = 0;
  }

  function schedule() {
    if (!raf && !destroyed) raf = requestAnimationFrame(frame);
  }

  // Mouse hover only: touch keeps scrolling the page, and taps belong to the host.
  function onMove(ev: PointerEvent) {
    if (ev.pointerType === 'touch') return;
    const rect = canvas.getBoundingClientRect();
    const px = ev.clientX - rect.left;
    const py = ev.clientY - rect.top;
    let best = -1;
    let bestD = (r * 2.4) ** 2;
    for (let k = 0; k < NEURONS; k++) {
      const d = (nx[k] - px) ** 2 + (ny[k] - py) ** 2;
      if (d < bestD) {
        bestD = d;
        best = k;
      }
    }
    if (best !== hovered) {
      hovered = best;
      if (visible) draw();
    }
  }
  function onLeave() {
    if (hovered < 0) return;
    hovered = -1;
    if (visible) draw();
  }
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerleave', onLeave);

  const onResize = () => {
    const rect = canvas.getBoundingClientRect(); // no border or padding: same as the content box
    layout(rect.width, rect.height);
    draw();
  };
  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(options.resizeGate ? options.resizeGate(onResize) : onResize) : null;
  ro?.observe(canvas);
  const io = typeof IntersectionObserver !== 'undefined'
    ? new IntersectionObserver((entries) => {
      visible = entries[entries.length - 1].isIntersecting;
      if (visible) schedule();
    })
    : null;
  io?.observe(canvas);
  // Web fonts may arrive after the first paint.
  if (typeof document !== 'undefined') document.fonts?.ready.then(() => !destroyed && draw());

  layout();

  return {
    update(g, activations) {
      // Copy: callers recycle (and may transfer) their buffers.
      for (let i = 0; i < genomeSize; i++) genome[i] = g[i];
      for (let i = 0; i < NEURONS; i++) target[i] = activations[i];
      if (!hasData || TAU <= 0) {
        shown.set(target);
        hasData = true;
      }
      schedule();
    },
    setTheme(t) {
      if (t !== undefined) themeInput = t;
      theme = resolveTheme(canvas, themeInput);
      setFonts();
      if (visible) draw();
    },
    redraw() {
      if (!destroyed) draw();
    },
    destroy() {
      destroyed = true;
      if (raf) cancelAnimationFrame(raf);
      ro?.disconnect();
      io?.disconnect();
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerleave', onLeave);
    },
  };
}
