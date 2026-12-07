// The hero stage: a live, worker-backed evolution on a circuit the reader can redraw.
import { CAR_LENGTH, CAR_WIDTH, RAY_ANGLES, RAY_COUNT, RAY_RANGE } from '../sim/types';
import type { GenerationStats, SimSpeed, Snapshot, Track } from '../sim/types';
import { createInspector } from '../netviz';
import { PRESETS } from '../sim/presets';
import { buildTrack } from '../sim/track';
import { createSimClient } from '../sim/client';
import { createHud } from './hud';
import { drawLineLayer, drawTrackLayer, makeLayer } from './layers';
import { onTheme, palette, readPalette } from './theme';
import { styledResize } from '../styles/theme';
import { applyView, fitView, toWorld } from './view';
import './hero.css';

declare global {
  interface Window {
    __evolve: { fps: number; generation: number; bestLap: number; alive: number; population: number };
  }
}

const FADE_BUCKETS = 4;
const INITIAL_SEED = 7;

function makeFreshSeed(prev: number): number {
  const buf = new Uint32Array(1);
  let s = prev;
  for (let tries = 0; tries < 8 && s === prev; tries++) {
    s = typeof crypto !== 'undefined' ? crypto.getRandomValues(buf)[0] : (Math.random() * 0x100000000) >>> 0;
  }
  return s === prev ? ((prev + 1) >>> 0) : s;
}

function h<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = cls;
  if (text) e.textContent = text;
  return e;
}

export function mountHero(root: HTMLElement): void {
  // DOM
  const bar = h('div', 'stage-bar');
  const presets = h('div', 'stage-presets');
  presets.setAttribute('role', 'group');
  presets.setAttribute('aria-label', 'Circuit');
  const drawBtn = h('button', 'text-btn draw-btn', 'Draw a track');
  drawBtn.type = 'button';
  drawBtn.setAttribute('aria-pressed', 'false');
  const resetBtn = h('button', 'text-btn', 'Reset');
  resetBtn.type = 'button';
  resetBtn.setAttribute('aria-label', 'Reset evolution');
  const actions = h('div', 'stage-actions');
  actions.append(resetBtn, drawBtn);
  bar.append(presets, actions);

  const stage = h('div', 'stage');
  const box = h('div', 'stage-box');
  const canvas = h('canvas', 'stage-canvas');
  canvas.tabIndex = 0;
  canvas.setAttribute('aria-label', 'Evolution running live. Click a car or press Enter to inspect the leader; use arrow keys to switch cars.');
  const hint = h('div', 'stage-hint');
  hint.hidden = true;
  const hintText = h('span', '', 'Draw one closed loop. Lift to build it.');
  const cancel = h('button', 'text-btn', 'Cancel');
  cancel.type = 'button';
  hint.append(hintText, cancel);
  const toast = h('div', 'stage-toast');
  toast.setAttribute('role', 'status');
  toast.setAttribute('aria-live', 'polite');
  const tip = h(
    'div',
    'stage-tip',
    matchMedia('(pointer: coarse)').matches
      ? 'Tap any car to inspect its network'
      : 'Click any car to inspect its network',
  );
  box.append(canvas, hint, tip, toast);
  const inspectorEl = h('div', 'stage-inspector');
  inspectorEl.hidden = true;
  stage.append(box, inspectorEl);

  const hudEl = h('div', 'hud');
  root.append(bar, stage, hudEl);

  // State
  let track: Track = PRESETS[0].track;
  let population = 1000;
  let speed: Exclude<SimSpeed, 0> = 1;
  let playing = true;
  let visible = true;
  let inspected = -1;
  let inspectedGen = -1;
  let hasInspected = false;
  try {
    hasInspected = localStorage.getItem('inspected') === '1';
  } catch {
    // Private mode: dismissal remains for the current session only.
  }
  let drawing = false;
  let stroke: number[] = [];
  let bestLine: Float32Array | null = null;

  let seed = INITIAL_SEED;
  // No warmup: a fresh load shows generation 1 and no best line until a generation has really finished on screen.
  const client = createSimClient({ track, population, seed });
  const inspector = createInspector(inspectorEl);
  const closeInspector = h('button', 'icon-btn inspector-close');
  closeInspector.type = 'button';
  closeInspector.setAttribute('aria-label', 'Close car inspector');
  closeInspector.innerHTML = '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="m4 4 8 8m0-8-8 8" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>';
  closeInspector.addEventListener('click', () => clearInspect(true));
  inspectorEl.append(closeInspector);
  const view = { s: 1, ox: 0, oy: 0, rot: false };
  const trackLayer = makeLayer();
  const prevLayer = makeLayer();
  const lineLayer = makeLayer();
  let trackFadeStart = -1;
  const g = canvas.getContext('2d')!;
  let w = 0, ht = 0;
  const dpr = Math.min(2, devicePixelRatio || 1);

  const hud = createHud(hudEl, {
    onPlay(p) { playing = p; applySpeed(); },
    onSpeed(s) { speed = s; if (s === 'max') clearInspect(); applySpeed(); },
    onPopulation(p) { population = p; client.setPopulation(p); restartUi(); },
  });

  function updateTip(): void {
    const nextHidden = hasInspected || drawing || speed === 'max';
    if (tip.hidden === nextHidden) return;
    tip.hidden = nextHidden;
    renderLayers();
  }

  function applySpeed(): void {
    client.setSpeed(playing && visible ? speed : 0);
    box.classList.toggle('is-max', speed === 'max');
    updateTip();
  }

  // On wide screens the inspector floats over the right of the stage; the circuit slides left to clear it.
  const wide = matchMedia('(min-width: 900px)');
  let inset = 0, insetFrom = 0, insetTo = 0, insetStart = -1;
  function setInset(): void {
    const to = !inspectorEl.hidden && wide.matches ? inspectorEl.offsetWidth + 24 : 0;
    if (to === insetTo) return;
    insetTo = to;
    insetFrom = inset;
    insetStart = matchMedia('(prefers-reduced-motion: reduce)').matches ? -1 : performance.now();
    if (insetStart < 0) { inset = to; renderLayers(); }
  }
  function stepInset(now: number): void {
    if (insetStart < 0) return;
    const k = Math.min(1, (now - insetStart) / 360);
    const e = k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2;
    inset = insetFrom + (insetTo - insetFrom) * e;
    if (k >= 1) insetStart = -1;
    renderLayers();
  }

  function renderLayers(): void {
    if (!w || !ht) return;
    const pad = w < 500 ? 12 : 28;
    const tipReserve = tip.hidden ? 0 : 28;
    fitView(view, track, w - inset, ht, pad, tipReserve);
    drawTrackLayer(trackLayer, track, w, ht, dpr, view);
    drawLineLayer(lineLayer, bestLine, w, ht, dpr, view);
  }

  function restartUi(): void {
    bestLine = null;
    hud.reset();
    clearInspect();
    renderLayers();
  }

  // Presets
  const presetBtns = PRESETS.map((p, i) => {
    const b = h('button', 'text-btn', p.name);
    b.type = 'button';
    b.setAttribute('aria-pressed', String(i === 0));
    b.addEventListener('click', () => loadTrack(p.track, b));
    return b;
  });
  presets.append(...presetBtns);
  resetBtn.addEventListener('click', () => {
    setDrawing(false);
    seed = makeFreshSeed(seed);
    client.setTrack(track, seed);
    restartUi();
  });

  function loadTrack(t: Track, active: HTMLButtonElement | null): void {
    setDrawing(false);
    for (const b of presetBtns) b.setAttribute('aria-pressed', String(b === active));
    // Keep the old circuit around for a short cross-fade.
    prevLayer.width = trackLayer.width;
    prevLayer.height = trackLayer.height;
    prevLayer.getContext('2d')!.drawImage(trackLayer, 0, 0);
    trackFadeStart = matchMedia('(prefers-reduced-motion: reduce)').matches ? -1 : performance.now();
    track = t;
    client.setTrack(t);
    restartUi();
  }

  client.onGeneration((s: GenerationStats) => {
    bestLine = s.bestLine;
    // Before the stage is sized (stylesheet not applied yet) the resize redraws this layer later.
    if (w && ht) drawLineLayer(lineLayer, bestLine, w, ht, dpr, view);
    hud.push(s);
  });

  // Size and visibility
  new ResizeObserver(styledResize(() => {
    const r = box.getBoundingClientRect();
    w = r.width; ht = r.height;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(ht * dpr);
    insetTo = -1; setInset(); inset = insetTo; insetStart = -1; // snap, no animation on resize
    renderLayers();
    hud.redraw();
  })).observe(box);

  let inView = true;
  const updateVisible = () => {
    visible = inView && !document.hidden;
    applySpeed();
  };
  new IntersectionObserver((e) => {
    inView = e[0].isIntersecting;
    updateVisible();
  }).observe(box);
  document.addEventListener('visibilitychange', updateVisible);

  onTheme(() => {
    readPalette();
    renderLayers();
    hud.redraw();
  });
  readPalette();

  // Inspect
  let pendingReveal = false;
  function openInspect(index: number, snap: Snapshot): void {
    const wasHidden = inspectorEl.hidden;
    inspected = index;
    inspectedGen = snap.generation;
    if (!hasInspected) {
      hasInspected = true;
      try { localStorage.setItem('inspected', '1'); } catch { /* ignore private mode */ }
      updateTip();
    }
    client.inspect(index);
    inspectorEl.hidden = false;
    setInset();
    if (wasHidden && !wide.matches) pendingReveal = true;
  }

  function clearInspect(restoreFocus = false): void {
    const hadFocus = inspectorEl.contains(document.activeElement);
    pendingReveal = false;
    inspected = -1;
    client.inspect(-1);
    inspector.hide();
    inspectorEl.hidden = true;
    setInset();
    if (restoreFocus || hadFocus) canvas.focus({ preventScroll: true });
  }

  function pick(snap: Snapshot, x: number, y: number, radius: number): number {
    let best = -1, bestD = radius * radius, any = -1, anyD = radius * radius;
    for (let i = 0; i < snap.count; i++) {
      const dx = snap.x[i] - x, dy = snap.y[i] - y;
      const d = dx * dx + dy * dy;
      if (snap.fade[i] >= 1 && d < bestD) { bestD = d; best = i; }
      // Faded wrecks remain visible on the circuit, so they must remain inspectable too.
      if (d < anyD) { anyD = d; any = i; }
    }
    return best >= 0 ? best : any;
  }

  const pt: [number, number] = [0, 0];
  function localPoint(e: MouseEvent): [number, number] {
    const r = canvas.getBoundingClientRect();
    return toWorld(view, e.clientX - r.left, e.clientY - r.top, pt);
  }

  // Drawing uses pointer events; picking uses click so a swipe on the stage still scrolls the page on phones.
  let justDrew = false;
  let downCar = -1, downGen = -1, downX = 0, downY = 0;
  canvas.addEventListener('pointerdown', (e) => {
    justDrew = drawing;
    const [x, y] = localPoint(e);
    if (!drawing) {
      const snap = client.latest;
      downCar = snap && speed !== 'max' ? pick(snap, x, y, 36 / view.s) : -1;
      downGen = snap?.generation ?? -1;
      downX = e.clientX; downY = e.clientY;
      return;
    }
    canvas.setPointerCapture(e.pointerId);
    stroke = [x, y];
    toast.classList.remove('is-on');
  });

  canvas.addEventListener('click', (e) => {
    if (justDrew || drawing) return;
    const [x, y] = localPoint(e);
    const snap = client.latest;
    if (!snap || speed === 'max') return;
    // A fast car can move away between press and release. Keep the car the reader pressed.
    const heldPick = downCar >= 0 && downGen === snap.generation && Math.hypot(e.clientX - downX, e.clientY - downY) < 12;
    const i = heldPick ? downCar : pick(snap, x, y, 36 / view.s);
    downCar = -1;
    if (i < 0) { clearInspect(); return; }
    openInspect(i, snap);
  });

  canvas.addEventListener('keydown', (e) => {
    if (drawing || speed === 'max') return;
    const snap = client.latest;
    if (!snap || snap.count <= 0) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      const target = snap.leader >= 0 ? snap.leader : 0;
      openInspect(target, snap);
      return;
    }
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      const dir = e.key === 'ArrowRight' ? 1 : -1;
      const start = inspected >= 0 ? inspected : (snap.leader >= 0 ? snap.leader : 0);
      let next = (start + dir + snap.count) % snap.count;
      // Prefer cycling across live cars when any remain alive.
      if (snap.alive > 0) {
        for (let step = 1; step <= snap.count; step++) {
          const cand = (start + dir * step + snap.count * 2) % snap.count;
          if (snap.fade[cand] >= 1) { next = cand; break; }
        }
      }
      openInspect(next, snap);
    }
  });

  canvas.addEventListener('pointermove', (e) => {
    if (!drawing || !stroke.length || !canvas.hasPointerCapture(e.pointerId)) return;
    const [x, y] = localPoint(e);
    const lx = stroke[stroke.length - 2], ly = stroke[stroke.length - 1];
    if ((x - lx) ** 2 + (y - ly) ** 2 > (2 / view.s) ** 2) stroke.push(x, y);
  });

  function endStroke(e: PointerEvent): void {
    if (!drawing || !stroke.length) return;
    if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (let i = 0; i < stroke.length; i += 2) {
      minX = Math.min(minX, stroke[i]); maxX = Math.max(maxX, stroke[i]);
      minY = Math.min(minY, stroke[i + 1]); maxY = Math.max(maxY, stroke[i + 1]);
    }
    const t = Math.min(maxX - minX, maxY - minY) * view.s >= 40 ? buildTrack(stroke) : null;
    stroke = [];
    if (!t) {
      showToast('Draw a single closed loop without crossing itself, and make it a bit bigger.');
      return;
    }
    setDrawing(false);
    loadTrack(t, null);
  }
  canvas.addEventListener('pointerup', endStroke);
  canvas.addEventListener('pointercancel', () => { stroke = []; });

  let toastTimer = 0;
  function showToast(msg: string): void {
    toast.textContent = msg;
    toast.classList.add('is-on');
    clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => toast.classList.remove('is-on'), 3200);
  }

  function setDrawing(on: boolean): void {
    drawing = on;
    stroke = [];
    box.classList.toggle('is-drawing', on);
    hint.hidden = !on;
    updateTip();
    drawBtn.setAttribute('aria-pressed', String(on));
    toast.classList.remove('is-on');
    if (on) {
      clearInspect();
      // Freeze the drawing transform before the first pointer sample.
      inset = 0; insetTo = 0; insetStart = -1;
      renderLayers();
    }
  }
  drawBtn.addEventListener('click', () => setDrawing(!drawing));
  cancel.addEventListener('click', () => setDrawing(false));
  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (drawing) setDrawing(false);
    else if (inspected >= 0) clearInspect(true);
  });

  // Frame loop
  const dbg = (window.__evolve = { fps: 0, generation: 0, bestLap: 0, alive: 0, population });
  let lastT = performance.now();

  function frame(now: number): void {
    requestAnimationFrame(frame);
    const dt = now - lastT;
    lastT = now;
    if (dt > 0) dbg.fps = dbg.fps ? dbg.fps * 0.95 + (1000 / dt) * 0.05 : 1000 / dt;
    if (!visible) return;

    const snap = client.latest;
    if (snap) {
      // The inspected car's generation ended: follow the champion.
      if (inspected >= 0 && snap.generation !== inspectedGen) {
        inspected = 0;
        inspectedGen = snap.generation;
        client.inspect(0);
      }
      hud.set(snap.generation, snap.bestLap, snap.alive, snap.count);
      dbg.generation = snap.generation;
      dbg.bestLap = snap.bestLap;
      dbg.alive = snap.alive;
      dbg.population = snap.count;
      if (inspected >= 0 && snap.detail && snap.detail.index === inspected) {
        inspector.update(snap.detail);
        if (pendingReveal) {
          pendingReveal = false;
          const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
          requestAnimationFrame(() => inspectorEl.scrollIntoView({ block: 'nearest', behavior: reduced ? 'auto' : 'smooth' }));
        }
      }
    }
    stepInset(now);
    draw(snap, now);
    client.tick();
  }

  function draw(snap: Snapshot | null, now: number): void {
    // Unsized stage (stylesheet not applied yet): nothing to draw into, and 0x0 layers would throw.
    // Returning keeps frame() ticking the sim.
    if (!w || !ht) return;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, canvas.width, canvas.height);
    if (trackFadeStart >= 0) {
      const k = Math.min(1, (now - trackFadeStart) / 600);
      const e = 1 - (1 - k) ** 3;
      g.globalAlpha = 1 - e;
      g.drawImage(prevLayer, 0, 0);
      g.globalAlpha = e;
      g.drawImage(trackLayer, 0, 0);
      g.globalAlpha = 1;
      if (k >= 1) trackFadeStart = -1;
    } else {
      // While drawing, the old circuit recedes so the new stroke reads clearly.
      g.globalAlpha = drawing ? 0.3 : 1;
      g.drawImage(trackLayer, 0, 0);
      g.globalAlpha = 1;
    }
    if (!drawing) g.drawImage(lineLayer, 0, 0);

    applyView(g, view, dpr);
    if (snap && speed !== 'max' && !drawing) drawCars(snap);
    if (drawing && stroke.length >= 4) {
      g.strokeStyle = palette.ink;
      g.lineWidth = 2.5 / view.s;
      g.lineCap = 'round';
      g.lineJoin = 'round';
      g.beginPath();
      g.moveTo(stroke[0], stroke[1]);
      for (let i = 2; i < stroke.length; i += 2) g.lineTo(stroke[i], stroke[i + 1]);
      g.stroke();
    }
  }

  // Cars are batched: one path per fade bucket, plus the leader.
  const hl = CAR_LENGTH / 2, hw = CAR_WIDTH / 2;
  function carPath(snap: Snapshot, i: number, grow: number): void {
    const x = snap.x[i], y = snap.y[i], c = Math.cos(snap.angle[i]), s = Math.sin(snap.angle[i]);
    const L = hl * grow, W = hw * grow;
    g.moveTo(x + c * L - s * W, y + s * L + c * W);
    g.lineTo(x + c * L + s * W, y + s * L - c * W);
    g.lineTo(x - c * L + s * W, y - s * L - c * W);
    g.lineTo(x - c * L - s * W, y - s * L + c * W);
    g.closePath();
  }

  // Out-of-race cars leave marks until the generation ends, so the track shows where the population fails.
  // Crashed (hit a wall): filled, fading quickly to a faint smudge. Stalled (stopped making progress):
  // a hollow grey outline that fades more slowly to a faint outline where the car gave up.
  const STALLED = 2;
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  function drawCars(snap: Snapshot): void {
    // Below about 0.6 px per world unit cars would vanish; keep them at least a few pixels long.
    const grow = Math.max(1, 5 / (CAR_LENGTH * view.s));
    const n = snap.count, fade = snap.fade, reason = snap.reason;
    g.fillStyle = palette.car;
    g.globalAlpha = 0.16;
    g.beginPath();
    for (let i = 0; i < n; i++) {
      if (fade[i] <= 0 && reason[i] !== STALLED) carPath(snap, i, grow);
    }
    g.fill();
    for (let b = 0; b < FADE_BUCKETS; b++) {
      g.globalAlpha = 0.16 + (b + 0.5) / FADE_BUCKETS * 0.44;
      g.beginPath();
      for (let i = 0; i < n; i++) {
        const f = fade[i];
        if (f <= 0 || f >= 1 || reason[i] === STALLED || Math.min(FADE_BUCKETS - 1, Math.floor(f * FADE_BUCKETS)) !== b) continue;
        carPath(snap, i, grow);
      }
      g.fill();
    }

    // Stalled outlines. With reduced motion they skip the fade and show the resting mark at once.
    g.strokeStyle = palette.ink3;
    g.lineWidth = 1.25 / view.s;
    g.lineJoin = 'round';
    const still = reducedMotion.matches;
    for (let b = -1; b < FADE_BUCKETS; b++) {
      g.globalAlpha = b < 0 ? 0.4 : 0.4 + (b + 0.5) / FADE_BUCKETS * 0.6;
      g.beginPath();
      let any = false;
      for (let i = 0; i < n; i++) {
        if (reason[i] !== STALLED) continue;
        const f = still ? 0 : fade[i];
        const bucket = f <= 0 ? -1 : Math.min(FADE_BUCKETS - 1, Math.floor(f * FADE_BUCKETS));
        if (bucket !== b) continue;
        carPath(snap, i, grow);
        any = true;
      }
      if (any) g.stroke();
    }

    g.globalAlpha = 1;
    g.fillStyle = palette.car;
    g.beginPath();
    for (let i = 0; i < n; i++) {
      if (fade[i] >= 1 && i !== snap.leader) carPath(snap, i, grow);
    }
    g.fill();

    if (snap.leader >= 0) {
      g.fillStyle = palette.accent;
      g.beginPath();
      carPath(snap, snap.leader, grow * 1.15);
      g.fill();
    }

    const d = snap.detail;
    if (inspected >= 0 && d && d.index === inspected) {
      const px = 1 / view.s;
      g.strokeStyle = palette.ink2;
      g.lineWidth = px;
      g.beginPath();
      for (let r = 0; r < RAY_COUNT; r++) {
        const a = d.angle + RAY_ANGLES[r], len = d.rays[r] * RAY_RANGE;
        g.moveTo(d.x, d.y);
        g.lineTo(d.x + Math.cos(a) * len, d.y + Math.sin(a) * len);
      }
      g.stroke();
      g.fillStyle = palette.ink;
      g.beginPath();
      for (let r = 0; r < RAY_COUNT; r++) {
        if (d.rays[r] >= 1) continue;
        const a = d.angle + RAY_ANGLES[r], len = d.rays[r] * RAY_RANGE;
        const hx = d.x + Math.cos(a) * len, hy = d.y + Math.sin(a) * len;
        g.moveTo(hx + 2.5 * px, hy);
        g.arc(hx, hy, 2.5 * px, 0, Math.PI * 2);
      }
      g.fill();
      g.strokeStyle = d.alive ? palette.ink : palette.ink3;
      g.lineWidth = 1.5 * px;
      g.beginPath();
      g.arc(d.x, d.y, 14 * px, 0, Math.PI * 2);
      g.stroke();
    }
  }

  // QA hook for the Playwright checks; stripped from production builds.
  if (import.meta.env.DEV) (window as unknown as { __hero: unknown }).__hero = { client, view };

  applySpeed();
  requestAnimationFrame(frame);
}
