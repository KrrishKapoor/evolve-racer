import type { Network } from './network.js';
import { gaussian, type Rng } from './rng.js';

/**
 * Uniform crossover per neuron: each neuron's incoming weights and bias come together
 * from one parent, so useful feature detectors are not torn apart. Writes the child to `out` at `outOff`.
 */
export function crossover(
  net: Pick<Network, 'layers'>,
  a: Float32Array,
  aOff: number,
  b: Float32Array,
  bOff: number,
  out: Float32Array,
  outOff: number,
  rng: Rng,
): void {
  const layers = net.layers;
  let g = 0;
  for (let l = 1; l < layers.length; l++) {
    const nIn = layers[l - 1];
    const nOut = layers[l];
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

/** Adds N(0, sigma) noise to each of `length` genes at `offset`, each with probability `rate`. */
export function mutate(
  genome: Float32Array,
  offset: number,
  length: number,
  rng: Rng,
  rate: number,
  sigma: number,
): void {
  for (let i = 0; i < length; i++) {
    if (rng() < rate) genome[offset + i] += gaussian(rng) * sigma;
  }
}

/** Index of the fittest of `k` entries drawn uniformly (with replacement) from the first `count`. */
export function tournament(fitness: ArrayLike<number>, count: number, k: number, rng: Rng): number {
  let best = (rng() * count) | 0;
  for (let j = 1; j < k; j++) {
    const c = (rng() * count) | 0;
    if (fitness[c] > fitness[best]) best = c;
  }
  return best;
}
