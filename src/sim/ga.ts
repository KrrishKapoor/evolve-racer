import { NET_LAYERS, GENOME_SIZE } from './types';
import { gaussian } from './rng';

export const TOURNAMENT_K = 4;
export const MUTATION_RATE = 0.1;
export const MUTATION_SIGMA = 0.3;
export const FINE_MUTATION_SIGMA = 0.1;
export const STAGNATION_GENS = 5;
export const IMMIGRANT_FRACTION = 0.04;

/**
 * Choose mutation sigma for offspring `slot` among `total` bred offspring.
 * Before any car finishes a lap, all offspring explore with MUTATION_SIGMA.
 * Once cars are lapping, half fine-tune with FINE_MUTATION_SIGMA and half keep exploring.
 */
export function offspringSigma(slot: number, total: number, lapping: boolean, generation = 1): number {
  if (!lapping) return MUTATION_SIGMA;
  if (total === 1) return generation % 2 === 0 ? FINE_MUTATION_SIGMA : MUTATION_SIGMA;
  return slot * 2 < total ? FINE_MUTATION_SIGMA : MUTATION_SIGMA;
}

/** Number of fresh random genomes to inject into `nonElites` slots after stagnation. */
export function immigrantCount(nonElites: number, stagnantGens: number): number {
  if (stagnantGens < STAGNATION_GENS || nonElites <= 0) return 0;
  // When only one non-elite slot exists (population 2), alternate rescue with breeding.
  if (nonElites === 1) return (stagnantGens - STAGNATION_GENS) % 2 === 0 ? 1 : 0;
  return Math.min(nonElites, Math.max(1, Math.round(nonElites * IMMIGRANT_FRACTION)));
}

/**
 * Uniform crossover per neuron: each neuron's incoming weights and bias come
 * together from one parent, so useful feature detectors are not torn apart.
 */
export function crossover(
  a: Float32Array,
  aOff: number,
  b: Float32Array,
  bOff: number,
  out: Float32Array,
  outOff: number,
  rng: () => number,
): void {
  let g = 0;
  for (let l = 1; l < NET_LAYERS.length; l++) {
    const nIn = NET_LAYERS[l - 1];
    const nOut = NET_LAYERS[l];
    const biasBase = g + nOut * nIn;
    for (let o = 0; o < nOut; o++) {
      const fromA = rng() < 0.5;
      const src = fromA ? a : b;
      const so = fromA ? aOff : bOff;
      const row = g + o * nIn;
      for (let i = 0; i < nIn; i++) out[outOff + row + i] = src[so + row + i];
      out[outOff + biasBase + o] = src[so + biasBase + o];
    }
    g = biasBase + nOut;
  }
}

/** Adds N(0, sigma) to each gene with probability rate. */
export function mutate(
  genome: Float32Array,
  offset: number,
  rng: () => number,
  rate: number,
  sigma: number,
): void {
  for (let i = 0; i < GENOME_SIZE; i++) {
    if (rng() < rate) genome[offset + i] += gaussian(rng) * sigma;
  }
}

/** Index of the fittest of k uniformly drawn entries among the first count. */
export function tournament(fitness: Float32Array, count: number, k: number, rng: () => number): number {
  let best = (rng() * count) | 0;
  for (let j = 1; j < k; j++) {
    const c = (rng() * count) | 0;
    if (fitness[c] > fitness[best]) best = c;
  }
  return best;
}
