import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createNetwork, createRng } from '../src/index.js';
import { autoTheme, createNetView, DARK_THEME, LIGHT_THEME, type NetViewFrame } from '../src/inspector/index.js';

// Headless smoke test: a recording 2D context stands in for the browser canvas.
// The real rendering is checked in a browser (see README "Checks").
function fakeCanvas() {
  const calls: string[] = [];
  const ctx = new Proxy({} as Record<string, unknown>, {
    get(t, k) {
      if (k in t) return t[k as string];
      return (...args: unknown[]) => { calls.push(String(k)); void args; };
    },
    set(t, k, v) { t[k as string] = v; return true; },
  });
  const canvas = {
    width: 0, height: 0, clientWidth: 320, clientHeight: 240,
    getContext: () => ctx,
    addEventListener: () => {}, removeEventListener: () => {},
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 320, height: 240 }),
  };
  return { canvas: canvas as unknown as HTMLCanvasElement, calls, ctx };
}

let rafQueue: FrameRequestCallback[] = [];
beforeEach(() => {
  rafQueue = [];
  vi.stubGlobal('getComputedStyle', () => ({ color: 'rgb(20, 20, 20)' }));
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { rafQueue.push(cb); return rafQueue.length; });
  vi.stubGlobal('cancelAnimationFrame', () => {});
});
afterEach(() => vi.unstubAllGlobals());

const flush = (t: number) => { const q = rafQueue; rafQueue = []; for (const cb of q) cb(t); };

test('draws a genome and calls the hooks with laid-out neurons', () => {
  const net = createNetwork([3, 4, 2]);
  const genome = net.randomGenome(createRng(1));
  const act = new Float32Array(net.neuronCount);
  net.forward(genome, [0.2, -0.5, 1], act);
  const { canvas, calls } = fakeCanvas();
  let seen: NetViewFrame | null = null;
  const view = createNetView(canvas, { layers: net.layers, smoothing: 0, drawInputs: (f) => { seen = f; } });
  view.update(genome, act);
  flush(16);
  expect(canvas.width).toBe(320);
  expect(calls).toContain('bezierCurveTo');
  expect(calls).toContain('arc');
  expect(seen).not.toBeNull();
  const f = seen as unknown as NetViewFrame;
  expect(f.layerStart).toEqual([0, 3, 7, 9]);
  expect(Array.from(f.values)).toEqual(Array.from(act));
  expect(f.x[0]).toBeLessThan(f.x[3]);
  expect(f.x[3]).toBeLessThan(f.x[7]);
  expect(f.barW).toBeGreaterThan(0);
  expect(f.theme).toEqual(LIGHT_THEME);
  view.setTheme({ positive: 'red' });
  view.destroy();
});

test('autoTheme follows the text colour', () => {
  vi.stubGlobal('getComputedStyle', () => ({ color: 'rgb(245, 245, 247)' }));
  expect(autoTheme({} as Element)).toEqual(DARK_THEME);
  vi.stubGlobal('getComputedStyle', () => ({ color: 'rgb(0, 0, 0)' }));
  expect(autoTheme({} as Element)).toEqual(LIGHT_THEME);
});
