import { expect, test } from 'vitest';
import { createRaycaster } from '../src/index.js';

// A 200 x 100 box.
const BOX = [0, 0, 200, 0, 200, 0, 200, 100, 200, 100, 0, 100, 0, 100, 0, 0];

test('hits the right walls at the right distance', () => {
  const cast = createRaycaster(BOX, { angles: [0, Math.PI / 2, -Math.PI / 2, Math.PI], range: 100 });
  const out = new Float32Array(4);
  cast(50, 50, 0, out); // facing +x
  expect(out[0]).toBe(1); // wall at 150 > range
  expect(out[1]).toBeCloseTo(0.5, 5); // +y wall at 50
  expect(out[2]).toBeCloseTo(0.5, 5);
  expect(out[3]).toBeCloseTo(0.5, 5); // x = 0 wall
  cast(180, 50, 0, out);
  expect(out[0]).toBeCloseTo(0.2, 5);
});

test('agrees with brute force on random rays, at any cell size', () => {
  const walls: number[] = [...BOX];
  for (let i = 0; i < 30; i++) {
    const x = (i * 37) % 190 + 5, y = (i * 53) % 90 + 5;
    walls.push(x, y, x + ((i * 7) % 20) - 10, y + ((i * 11) % 20) - 10);
  }
  const angles = [-1.2, -0.4, 0, 0.4, 1.2];
  const brute = (x: number, y: number, h: number, a: number) => {
    const dx = Math.cos(h + a) * 120, dy = Math.sin(h + a) * 120;
    let best = 1;
    for (let s = 0; s < walls.length / 4; s++) {
      const [x0, y0, x1, y1] = walls.slice(4 * s, 4 * s + 4);
      const ex = x1 - x0, ey = y1 - y0, den = dx * ey - dy * ex;
      if (den === 0) continue;
      const qx = x0 - x, qy = y0 - y;
      const t = (qx * ey - qy * ex) / den, u = (qx * dy - qy * dx) / den;
      if (t >= 0 && t < best && u >= 0 && u <= 1) best = t;
    }
    return best;
  };
  for (const cellSize of [8, 32, 500]) {
    const cast = createRaycaster(walls, { angles, range: 120, cellSize });
    const out = new Float32Array(angles.length);
    for (let k = 0; k < 200; k++) {
      const x = 3 + ((k * 97) % 194), y = 3 + ((k * 31) % 94), h = k * 0.37;
      cast(x, y, h, out);
      for (let j = 0; j < angles.length; j++) expect(out[j]).toBeCloseTo(brute(x, y, h, angles[j]), 3);
    }
  }
});

test('non-finite poses read 0 and bad options throw', () => {
  const cast = createRaycaster(BOX, { angles: [0, 1], range: 50 });
  const out = new Float32Array([5, 5]);
  cast(NaN, 1, 0, out);
  expect(Array.from(out)).toEqual([0, 0]);
  expect(() => createRaycaster([0, 0, 1], { angles: [0], range: 1 })).toThrow();
  expect(() => createRaycaster(BOX, { angles: [0], range: 0 })).toThrow();
  const empty = createRaycaster([], { angles: [0], range: 10 });
  empty(0, 0, 0, out);
  expect(out[0]).toBe(1);
});
