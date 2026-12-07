import { expect, test } from 'vitest';
import {
  crossover, FINE_MUTATION_SIGMA, immigrantCount, IMMIGRANT_FRACTION,
  mutate, MUTATION_SIGMA, offspringSigma, STAGNATION_GENS, tournament,
} from './ga';
import { createRng } from './rng';
import { GENOME_SIZE, NET_LAYERS } from './types';

test('crossover takes each neuron (weights + bias) from exactly one parent', () => {
  const a = new Float32Array(GENOME_SIZE).fill(1);
  const b = new Float32Array(GENOME_SIZE * 2).fill(2);
  const out = new Float32Array(GENOME_SIZE * 2);
  crossover(a, 0, b, GENOME_SIZE, out, GENOME_SIZE, createRng(3));
  expect(out.subarray(0, GENOME_SIZE).every((v) => v === 0)).toBe(true);
  const child = out.subarray(GENOME_SIZE);
  let g = 0, fromA = 0, fromB = 0;
  for (let l = 1; l < NET_LAYERS.length; l++) {
    const nIn = NET_LAYERS[l - 1], nOut = NET_LAYERS[l];
    for (let o = 0; o < nOut; o++) {
      const v = child[g + nOut * nIn + o];
      for (let i = 0; i < nIn; i++) expect(child[g + o * nIn + i]).toBe(v);
      if (v === 1) fromA++; else if (v === 2) fromB++;
    }
    g += nOut * nIn + nOut;
  }
  expect(fromA + fromB).toBe(16);
  expect(fromA).toBeGreaterThan(0);
  expect(fromB).toBeGreaterThan(0);
});

test('mutate: rate 0 changes nothing, rate 1 changes everything, and stays in its slot', () => {
  const r = createRng(5);
  const g = new Float32Array(GENOME_SIZE * 2);
  mutate(g, 0, r, 0, 1);
  expect(g.every((v) => v === 0)).toBe(true);
  mutate(g, GENOME_SIZE, r, 1, 0.5);
  expect(g.subarray(0, GENOME_SIZE).every((v) => v === 0)).toBe(true);
  expect(g.subarray(GENOME_SIZE).every((v) => v !== 0)).toBe(true);
});

test('tournament favours fitter entries and stays in range', () => {
  const r = createRng(9);
  const f = Float32Array.from({ length: 100 }, (_, i) => i);
  let sum = 0;
  for (let t = 0; t < 2000; t++) {
    const w = tournament(f, 50, 4, r);
    expect(w).toBeGreaterThanOrEqual(0);
    expect(w).toBeLessThan(50);
    sum += w;
  }
  expect(sum / 2000).toBeGreaterThan(35); // uniform would average 24.5
  expect(tournament(f, 100, 400, r)).toBe(99);
});

test('offspringSigma uses full sigma before lapping and splits fine/explore tiers after lapping', () => {
  expect(FINE_MUTATION_SIGMA).toBeLessThan(MUTATION_SIGMA);
  for (let i = 0; i < 10; i++) expect(offspringSigma(i, 10, false)).toBe(MUTATION_SIGMA);
  let fine = 0, explore = 0;
  for (let i = 0; i < 10; i++) {
    const s = offspringSigma(i, 10, true);
    if (s === FINE_MUTATION_SIGMA) fine++;
    else if (s === MUTATION_SIGMA) explore++;
  }
  expect(fine).toBe(5);
  expect(explore).toBe(5);
});

test('immigrantCount injects 2%-5% fresh genomes only after stagnation threshold', () => {
  expect(IMMIGRANT_FRACTION).toBeGreaterThanOrEqual(0.02);
  expect(IMMIGRANT_FRACTION).toBeLessThanOrEqual(0.05);
  for (let g = 0; g < STAGNATION_GENS; g++) expect(immigrantCount(980, g)).toBe(0);
  const count = immigrantCount(980, STAGNATION_GENS);
  expect(count).toBeGreaterThanOrEqual(Math.floor(980 * 0.02));
  expect(count).toBeLessThanOrEqual(Math.ceil(980 * 0.05));
  expect(immigrantCount(10, STAGNATION_GENS)).toBeGreaterThanOrEqual(1);
  expect(immigrantCount(0, STAGNATION_GENS)).toBe(0);
  // Population 2 (nonElites = 1) alternates rescue with breeding and alternates mutation tiers.
  expect(immigrantCount(1, STAGNATION_GENS)).toBe(1);
  expect(immigrantCount(1, STAGNATION_GENS + 1)).toBe(0);
  expect(immigrantCount(1, STAGNATION_GENS + 2)).toBe(1);
  expect(offspringSigma(0, 1, true, 2)).toBe(FINE_MUTATION_SIGMA);
  expect(offspringSigma(0, 1, true, 3)).toBe(MUTATION_SIGMA);
});
