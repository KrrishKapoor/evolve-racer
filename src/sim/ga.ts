import { crossover as crossoverNet, mutate as mutateGenes } from 'neuroevolve';
import { GENOME_SIZE } from './types';
import { NET } from './nn';

export { tournament } from 'neuroevolve';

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
  crossoverNet(NET, a, aOff, b, bOff, out, outOff, rng);
}

/** Adds N(0, sigma) to each gene with probability rate. */
export function mutate(
  genome: Float32Array,
  offset: number,
  rng: () => number,
  rate: number,
  sigma: number,
): void {
  mutateGenes(genome, offset, GENOME_SIZE, rng, rate, sigma);
}
