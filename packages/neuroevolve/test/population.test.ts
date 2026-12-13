import { expect, test } from 'vitest';
import { createPopulation } from '../src/index.js';

const XOR = [[0, 0, 0], [0, 1, 1], [1, 0, 1], [1, 1, 0]];

function xorFitness(pop: ReturnType<typeof createPopulation>) {
  return (i: number) => {
    let err = 0;
    for (const [a, b, want] of XOR) err += (pop.think(i, [a, b])[0] - want) ** 2;
    return 4 - err;
  };
}

test('same seed and fitness give the same run', () => {
  const run = (seed: number) => {
    const pop = createPopulation({ layers: [2, 4, 1], size: 40, seed, outputActivation: 'sigmoid' });
    const out: number[] = [];
    for (let g = 0; g < 20; g++) out.push(pop.evolve(xorFitness(pop)).best);
    return { out, genomes: Array.from(pop.genomes) };
  };
  expect(run(3)).toEqual(run(3));
  expect(run(3).genomes).not.toEqual(run(4).genomes);
});

test('learns XOR', () => {
  const pop = createPopulation({ layers: [2, 4, 1], size: 150, seed: 1, outputActivation: 'sigmoid' });
  let stats = pop.evolve(xorFitness(pop));
  for (let g = 0; g < 150 && stats.best < 3.9; g++) stats = pop.evolve(xorFitness(pop));
  expect(stats.best).toBeGreaterThan(3.9);
  const best = pop.best()!;
  expect(best.fitness).toBe(stats.best);
  const out = new Float32Array(pop.network.neuronCount);
  for (const [a, b, want] of XOR) {
    pop.network.forward(best.genome, [a, b], out);
    expect(Math.round(out[pop.network.outputOffset])).toBe(want);
  }
});

test('elites survive unchanged and stats are right', () => {
  const pop = createPopulation({ layers: [1, 1], size: 10, seed: 2, elitism: 2 });
  const before = pop.genomes.slice();
  const fit = [0, 1, 2, 3, 4, 5, 6, 7, 9, 8];
  const s = pop.evolve(fit);
  expect(s).toEqual({ generation: 1, best: 9, mean: 4.5, bestIndex: 8 });
  expect(pop.generation).toBe(2);
  const G = pop.network.genomeSize;
  expect(Array.from(pop.genome(0))).toEqual(Array.from(before.subarray(8 * G, 9 * G)));
  expect(Array.from(pop.genome(1))).toEqual(Array.from(before.subarray(9 * G, 10 * G)));
});

test('array fitness, NaN handling, sigma schedule and argument checks', () => {
  const calls: [number, number, number][] = [];
  const pop = createPopulation({
    layers: [2, 2], size: 6, seed: 1, elitism: 1,
    mutationSigma: (slot, bred, gen) => { calls.push([slot, bred, gen]); return 0.1; },
  });
  const s = pop.evolve([1, NaN, 3, 2, 0, -1]);
  expect(s.best).toBe(3);
  expect(Number.isFinite(s.mean)).toBe(true);
  expect(calls).toEqual([[0, 5, 1], [1, 5, 1], [2, 5, 1], [3, 5, 1], [4, 5, 1]]);
  expect(() => createPopulation({ layers: [1, 1], size: 1 })).toThrow();
  expect(() => pop.genome(6)).toThrow(RangeError);
  expect(() => pop.think(-1, [0, 0])).toThrow(RangeError);
  expect(pop.think(0, [1, 1])).toBe(pop.think(1, [0, 0])); // reused output buffer
});

test('rejects inputs that would fail silently', () => {
  const pop = createPopulation({ layers: [3, 2], size: 4, seed: 1 });
  expect(() => pop.think(0, [1, 2])).toThrow(RangeError); // too few inputs would give NaN outputs
  expect(() => pop.think(1.5, [1, 2, 3])).toThrow(RangeError);
  expect(() => pop.genome(0.5)).toThrow(RangeError);
  expect(() => pop.evolve([1, 2, 3])).toThrow(RangeError); // one score short
  expect(pop.think(0, [1, 2, 3, 4]).length).toBe(2); // extra inputs are ignored
  expect(() => createPopulation({ layers: [2, 1], size: 4, activation: 'toString' as never })).toThrow();
});
