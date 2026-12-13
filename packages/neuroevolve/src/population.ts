import { createNetwork, type Activation, type Network } from './network.js';
import { crossover, mutate, tournament } from './operators.js';
import { createRng, type Rng } from './rng.js';

export interface PopulationOptions {
  /** Neurons per layer, inputs first, outputs last. Example: [4, 8, 1]. */
  layers: readonly number[];
  /** Number of genomes. At least 2. */
  size: number;
  /** Seed for every random choice (init, selection, crossover, mutation). Default 1. Same seed and same fitness => same run. */
  seed?: number;
  /** Hidden-layer activation. Default 'tanh'. */
  activation?: Activation;
  /** Output-layer activation. Defaults to `activation`. */
  outputActivation?: Activation;
  /** Top genomes copied unchanged into the next generation. Default 2% of size, at least 1. */
  elitism?: number;
  /** Genomes drawn per tournament; the fittest wins. Default 4. */
  tournamentSize?: number;
  /** Chance a child has two parents (per-neuron crossover) rather than cloning one. Default 0.7. */
  crossoverRate?: number;
  /** Chance each gene is mutated. Default 0.1. */
  mutationRate?: number;
  /**
   * Mutation noise sd. Default 0.3. A function gets the child's slot among bred children,
   * how many are bred, and the generation being bred from, so you can schedule exploration.
   */
  mutationSigma?: number | ((slot: number, bred: number, generation: number) => number);
  /** Initial weight scale (N(0,1) * scale / sqrt(fan-in)). Default 1.6. */
  weightScale?: number;
  /** Initial bias scale. Default 0.3. */
  biasScale?: number;
}

export interface GenerationStats {
  /** The generation that was just scored (first is 1). */
  generation: number;
  best: number;
  mean: number;
  /** Index of the best genome in the scored generation. */
  bestIndex: number;
}

export type FitnessInput = ArrayLike<number> | ((index: number, population: Population) => number);

export interface Population {
  readonly network: Network;
  readonly size: number;
  /** Current generation, starting at 1. Increases on each evolve(). */
  readonly generation: number;
  /** All genomes, back to back (`size * network.genomeSize`). Replaced on each evolve(). */
  readonly genomes: Float32Array;
  /** The seeded random source. Use it in your environment to keep whole runs reproducible. */
  readonly rng: Rng;
  /** View of genome i (no copy). */
  genome(index: number): Float32Array;
  /**
   * Runs genome i on `inputs` and returns its outputs. The returned array, and `activations`,
   * are reused: copy them if you need to keep them past the next call.
   */
  think(index: number, inputs: ArrayLike<number>): Float32Array;
  /** Every neuron's value from the last think() call: inputs, hidden layers, outputs. Feed this to the inspector. */
  readonly activations: Float32Array;
  /** Scores the current generation and breeds the next one. Fitness: higher is better. */
  evolve(fitness: FitnessInput): GenerationStats;
  /** Copy of the best genome seen in any evolve() so far, with its fitness, or null before the first. */
  best(): { genome: Float32Array; fitness: number; generation: number } | null;
}

export function createPopulation(options: PopulationOptions): Population {
  const size = Math.floor(options.size);
  if (!Number.isFinite(size) || size < 2) throw new Error('neuroevolve: population size must be at least 2');
  const net = createNetwork(options.layers, { activation: options.activation, outputActivation: options.outputActivation });
  const G = net.genomeSize;
  const rng = createRng(options.seed ?? 1);
  const init = { weightScale: options.weightScale, biasScale: options.biasScale };
  const elitism = Math.min(size, Math.max(0, Math.floor(options.elitism ?? Math.max(1, Math.round(size * 0.02)))));
  const k = Math.max(1, Math.floor(options.tournamentSize ?? 4));
  const crossoverRate = options.crossoverRate ?? 0.7;
  const mutationRate = options.mutationRate ?? 0.1;
  const sigmaOpt = options.mutationSigma ?? 0.3;
  const sigmaOf = typeof sigmaOpt === 'function' ? sigmaOpt : () => sigmaOpt;

  let genomes = new Float32Array(size * G);
  let next = new Float32Array(size * G);
  for (let i = 0; i < size; i++) net.randomGenome(rng, genomes, i * G, init);
  const fitness = new Float64Array(size);
  const order = new Int32Array(size);
  const activations = new Float32Array(net.neuronCount);
  const outputs = activations.subarray(net.outputOffset);
  let generation = 1;
  let bestEver: { genome: Float32Array; fitness: number; generation: number } | null = null;

  const pop: Population = {
    network: net,
    size,
    get generation() { return generation; },
    get genomes() { return genomes; },
    rng,
    activations,
    genome(i) {
      if (!(Number.isInteger(i) && i >= 0 && i < size)) throw new RangeError(`neuroevolve: genome index ${i} out of range`);
      return genomes.subarray(i * G, (i + 1) * G);
    },
    think(i, inputs) {
      if (!(Number.isInteger(i) && i >= 0 && i < size)) throw new RangeError(`neuroevolve: genome index ${i} out of range`);
      if (inputs.length < net.inputCount) {
        throw new RangeError(`neuroevolve: think() got ${inputs.length} inputs, the network expects ${net.inputCount}`);
      }
      net.forward(genomes, inputs, activations, i * G);
      return outputs;
    },
    evolve(input) {
      if (typeof input !== 'function' && input.length < size) {
        throw new RangeError(`neuroevolve: evolve() got ${input.length} fitness scores for ${size} genomes`);
      }
      let sum = 0;
      for (let i = 0; i < size; i++) {
        const f = typeof input === 'function' ? input(i, pop) : input[i];
        const v = Number.isFinite(f) ? f : -Infinity;
        fitness[i] = v;
        sum += Number.isFinite(v) ? v : 0;
        order[i] = i;
      }
      order.sort((a, b) => fitness[b] - fitness[a] || a - b);
      const champ = order[0];
      const stats: GenerationStats = { generation, best: fitness[champ], mean: sum / size, bestIndex: champ };
      if (!bestEver || fitness[champ] > bestEver.fitness) {
        bestEver = { genome: genomes.slice(champ * G, (champ + 1) * G), fitness: fitness[champ], generation };
      }

      for (let e = 0; e < elitism; e++) next.set(genomes.subarray(order[e] * G, (order[e] + 1) * G), e * G);
      const bred = size - elitism;
      for (let i = elitism; i < size; i++) {
        const a = tournament(fitness, size, k, rng);
        const off = i * G;
        if (rng() < crossoverRate) {
          const b = tournament(fitness, size, k, rng);
          crossover(net, genomes, a * G, genomes, b * G, next, off, rng);
        } else {
          next.set(genomes.subarray(a * G, (a + 1) * G), off);
        }
        mutate(next, off, G, rng, mutationRate, sigmaOf(i - elitism, bred, generation));
      }
      const tmp = genomes; genomes = next; next = tmp;
      generation++;
      return stats;
    },
    best() {
      return bestEver ? { genome: bestEver.genome.slice(), fitness: bestEver.fitness, generation: bestEver.generation } : null;
    },
  };
  return pop;
}
