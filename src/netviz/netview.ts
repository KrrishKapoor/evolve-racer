import { createNetView as createPackageNetView, drawBipolarBar, type NetViewFrame } from 'neuroevolve/inspector';
import { NET_LAYERS, NEURON_COUNT, RAY_COUNT, RAY_ANGLES } from '../sim/types';
import { onTokens, styledResize, tokenReader } from '../styles/theme';

export interface NetView {
  update(genome: Float32Array, activations: Float32Array): void;
  destroy(): void;
}

const OUT_BASE = NEURON_COUNT - NET_LAYERS[NET_LAYERS.length - 1];

function readTheme() {
  const v = tokenReader();
  return {
    positive: v('--accent'),
    negative: v('--cool'),
    ink: v('--ink'),
    ink2: v('--ink-2'),
    ink3: v('--ink-3'),
    hairline: v('--hairline'),
    font: v('--font'),
  };
}

// Car-specific input glyphs: each ray drawn at its angle, faint full length with the reading solid, plus a speed gauge.
function drawInputGlyphs(f: NetViewFrame) {
  const { ctx, r, columnX, y: ny, values: shown, theme } = f;
  const gx = columnX[0] - r - 13;
  const len = Math.max(8, Math.min(12, r * 1.9));
  ctx.lineCap = 'round';
  for (let i = 0; i < RAY_COUNT; i++) {
    const dx = Math.sin(RAY_ANGLES[i]);
    const dy = -Math.cos(RAY_ANGLES[i]);
    // Centre each glyph on its neuron row; the dot marks the car end.
    const ox = gx - (dx * len) / 2;
    const oy = ny[i] - (dy * len) / 2;
    const reach = Math.max(0, Math.min(1, shown[i]));
    ctx.strokeStyle = theme.ink3;
    ctx.globalAlpha = 0.5;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(ox, oy);
    ctx.lineTo(ox + dx * len, oy + dy * len);
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.strokeStyle = theme.ink2;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(ox, oy);
    ctx.lineTo(ox + dx * len * reach, oy + dy * len * reach);
    ctx.stroke();
    ctx.fillStyle = theme.ink2;
    ctx.beginPath();
    ctx.arc(ox, oy, 1.4, 0, Math.PI * 2);
    ctx.fill();
  }
  // Speed input: a small gauge bar.
  const k = RAY_COUNT;
  const sw = 12;
  const sx = gx - sw / 2;
  const sy = ny[k] - 1;
  ctx.fillStyle = theme.ink3;
  ctx.globalAlpha = 0.45;
  ctx.fillRect(sx, sy, sw, 2);
  ctx.globalAlpha = 1;
  ctx.fillStyle = theme.ink2;
  ctx.fillRect(sx, sy, sw * Math.max(0, Math.min(1, shown[k])), 2);
  ctx.font = f.labelFont;
  ctx.fillStyle = theme.ink3;
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'center';
  ctx.fillText('SPD', gx, ny[k] + 12);
}

// Steering is ink (a direction, not a judgement) with a needle; throttle accent, brake cool.
function drawOutputs(f: NetViewFrame) {
  const { ctx, barX, y: ny, values: shown, theme } = f;
  const steer = shown[OUT_BASE];
  const thr = shown[OUT_BASE + 1];
  ctx.font = f.labelFont;
  ctx.fillStyle = theme.ink3;
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  ctx.fillText('STEER', barX, ny[OUT_BASE] - 8);
  ctx.fillText(thr < 0 ? 'BRAKE' : 'THROTTLE', barX, ny[OUT_BASE + 1] - 8);
  drawBipolarBar(f, ny[OUT_BASE] + 2, steer, theme.ink, theme.ink, true);
  drawBipolarBar(f, ny[OUT_BASE + 1] + 2, thr, theme.positive, theme.negative);
}

/** The racer's network diagram: the neuroevolve inspector view with car glyphs and the site's colour tokens. */
export function createNetView(canvas: HTMLCanvasElement): NetView {
  const view = createPackageNetView(canvas, {
    layers: NET_LAYERS,
    theme: readTheme,
    signedInputs: false,
    leftGutter: 26,
    drawInputs: drawInputGlyphs,
    drawOutputs,
    resizeGate: styledResize,
  });
  const offTokens = onTokens(() => view.setTheme());
  return {
    update: (genome, activations) => view.update(genome, activations),
    destroy() {
      view.destroy();
      offTokens();
    },
  };
}
