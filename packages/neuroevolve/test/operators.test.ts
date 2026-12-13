import { expect, test } from 'vitest';
import { createNetwork, createRng, crossover, gaussian, mutate, tournament } from '../src/index.js';

test('rng is deterministic and uniform-ish', () => {
  const a = createRng(42), b = createRng(42);
  const xs = Array.from({ length: 1000 }, () => a());
  expect(xs).toEqual(Array.from({ length: 1000 }, () => b()));
  expect(Math.min(...xs)).toBeGreaterThanOrEqual(0);
  expect(Math.max(...xs)).toBeLessThan(1);
  const mean = xs.reduce((s, v) => s + v, 0) / xs.length;
  expect(mean).toBeGreaterThan(0.45);
  expect(mean).toBeLessThan(0.55);
  const r = createRng(9);
  const g = Array.from({ length: 4000 }, () => gaussian(r));
  const m = g.reduce((s, v) => s + v, 0) / g.length;
  const sd = Math.sqrt(g.reduce((s, v) => s + (v - m) ** 2, 0) / g.length);
  expect(Math.abs(m)).toBeLessThan(0.06);
  expect(sd).toBeGreaterThan(0.94);
  expect(sd).toBeLessThan(1.06);
});

test('crossover keeps each neuron whole from one parent', () => {
  const net = createNetwork([3, 4, 2]);
  const G = net.genomeSize;
  const a = new Float32Array(G).fill(1);
  const b = new Float32Array(G).fill(2);
  const out = new Float32Array(G + 5);
  crossover(net, a, 0, b, 0, out, 5, createRng(3));
  expect(out.subarray(0, 5).every((v) => v === 0)).toBe(true);
  const child = out.subarray(5);
  const seen = new Set<number>();
  for (let l = 1; l < net.layers.length; l++) {
    for (let o = 0; o < net.layers[l]; o++) {
      const v = child[net.biasIndex(l, o)];
      seen.add(v);
      for (let i = 0; i < net.layers[l - 1]; i++) expect(child[net.weightIndex(l, o, i)]).toBe(v);
    }
  }
  expect(seen).toEqual(new Set([1, 2]));
});

test('mutate touches about rate * length genes, only inside its range', () => {
  const buf = new Float32Array(10_020);
  mutate(buf, 10, 10_000, createRng(1), 0.1, 0.3);
  expect(buf[0]).toBe(0);
  expect(buf[10_019]).toBe(0);
  let changed = 0;
  for (let i = 10; i < 10_010; i++) if (buf[i] !== 0) changed++;
  expect(changed).toBeGreaterThan(900);
  expect(changed).toBeLessThan(1100);
  const none = new Float32Array(100);
  mutate(none, 0, 100, createRng(1), 0, 1);
  expect(none.every((v) => v === 0)).toBe(true);
});

test('tournament favours the fittest', () => {
  const fit = Float32Array.from({ length: 50 }, (_, i) => i);
  const rng = createRng(2);
  let sum = 0;
  for (let t = 0; t < 2000; t++) sum += tournament(fit, 50, 4, rng);
  expect(sum / 2000).toBeGreaterThan(35); // uniform picking would average 24.5
  expect(tournament(fit, 50, 1, createRng(2))).toBeLessThan(50);
});
