import { gaussian, type Rng } from './rng.js';

export type Activation = 'tanh' | 'sigmoid' | 'relu' | 'linear';

export interface NetworkOptions {
  /** Activation for hidden layers. Default 'tanh'. */
  activation?: Activation;
  /** Activation for the output layer. Defaults to `activation`. */
  outputActivation?: Activation;
}

export interface InitOptions {
  /** Weights are N(0, 1) * weightScale / sqrt(fan-in). Default 1.6. */
  weightScale?: number;
  /** Biases are N(0, 1) * biasScale. Default 0.3. */
  biasScale?: number;
}

/**
 * A fixed-shape feed-forward network. It holds no weights itself: a genome is a flat
 * Float32Array of `genomeSize` numbers, so a whole population fits in one buffer.
 *
 * Genome layout, per layer transition in order: weights row-major [to][from], then biases [to].
 */
export interface Network {
  /** Neurons per layer, inputs first, outputs last. */
  readonly layers: readonly number[];
  /** Weights + biases per genome. */
  readonly genomeSize: number;
  /** Total neurons across all layers; length of an activations buffer. */
  readonly neuronCount: number;
  readonly inputCount: number;
  readonly outputCount: number;
  /** Index of the first output neuron in an activations buffer. */
  readonly outputOffset: number;
  readonly activation: Activation;
  readonly outputActivation: Activation;
  /**
   * Runs the network. `activations` (length `neuronCount`) receives every neuron's value:
   * inputs, each hidden layer, then outputs. Allocates nothing.
   */
  forward(genome: ArrayLike<number>, inputs: ArrayLike<number>, activations: Float32Array, offset?: number): void;
  /** Writes a random genome into `out` at `offset`. Draws weights then biases, layer by layer. */
  randomGenome(rng: Rng, out?: Float32Array, offset?: number, init?: InitOptions): Float32Array;
  /** Genome index of the weight into neuron `to` of layer `layer` (1-based: 1 is the first hidden layer) from neuron `from` of layer `layer - 1`. */
  weightIndex(layer: number, to: number, from: number): number;
  /** Genome index of the bias of neuron `to` in layer `layer` (1-based). */
  biasIndex(layer: number, to: number): number;
}

const ACT_IDS: Record<Activation, number> = { tanh: 0, sigmoid: 1, relu: 2, linear: 3 };

function apply(id: number, x: number): number {
  switch (id) {
    case 0: return Math.tanh(x);
    case 1: return 1 / (1 + Math.exp(-x));
    case 2: return x > 0 ? x : 0;
    default: return x;
  }
}

export function createNetwork(layers: readonly number[], options: NetworkOptions = {}): Network {
  if (!Array.isArray(layers) || layers.length < 2) throw new Error('neuroevolve: a network needs at least an input and an output layer');
  for (const n of layers) {
    if (!Number.isInteger(n) || n < 1) throw new Error(`neuroevolve: layer sizes must be positive integers, got ${n}`);
  }
  const L = layers.length;
  const sizes = Object.freeze(layers.slice());
  const activation = options.activation ?? 'tanh';
  const outputActivation = options.outputActivation ?? activation;
  const known = (a: string) => Object.prototype.hasOwnProperty.call(ACT_IDS, a);
  if (!known(activation) || !known(outputActivation)) throw new Error('neuroevolve: unknown activation');
  const hidId = ACT_IDS[activation];
  const outId = ACT_IDS[outputActivation];

  // Per transition l (1..L-1): genome offset of its weight block.
  const blockStart = new Int32Array(L);
  let genomeSize = 0;
  for (let l = 1; l < L; l++) {
    blockStart[l] = genomeSize;
    genomeSize += sizes[l] * sizes[l - 1] + sizes[l];
  }
  let neuronCount = 0;
  for (const n of sizes) neuronCount += n;
  const n0 = sizes[0];

  const forward: Network['forward'] = (genome, inputs, activations, offset = 0) => {
    for (let i = 0; i < n0; i++) activations[i] = inputs[i];
    let g = offset;
    let inBase = 0;
    let outBase = n0;
    for (let l = 1; l < L; l++) {
      const nIn = sizes[l - 1];
      const nOut = sizes[l];
      const id = l === L - 1 ? outId : hidId;
      const biasBase = g + nOut * nIn;
      for (let o = 0; o < nOut; o++) {
        let sum = genome[biasBase + o];
        const row = g + o * nIn;
        for (let i = 0; i < nIn; i++) sum += genome[row + i] * activations[inBase + i];
        activations[outBase + o] = id === 0 ? Math.tanh(sum) : apply(id, sum);
      }
      g = biasBase + nOut;
      inBase = outBase;
      outBase += nOut;
    }
  };

  const randomGenome: Network['randomGenome'] = (rng, out = new Float32Array(genomeSize), offset = 0, init = {}) => {
    const ws = init.weightScale ?? 1.6;
    const bs = init.biasScale ?? 0.3;
    let g = offset;
    for (let l = 1; l < L; l++) {
      const nIn = sizes[l - 1];
      const nOut = sizes[l];
      const s = ws / Math.sqrt(nIn);
      for (let k = 0; k < nOut * nIn; k++) out[g++] = gaussian(rng) * s;
      for (let k = 0; k < nOut; k++) out[g++] = gaussian(rng) * bs;
    }
    return out;
  };

  const checkLayer = (layer: number) => {
    if (!Number.isInteger(layer) || layer < 1 || layer >= L) throw new RangeError(`neuroevolve: layer must be 1..${L - 1}`);
  };

  return {
    layers: sizes,
    genomeSize,
    neuronCount,
    inputCount: n0,
    outputCount: sizes[L - 1],
    outputOffset: neuronCount - sizes[L - 1],
    activation,
    outputActivation,
    forward,
    randomGenome,
    weightIndex(layer, to, from) {
      checkLayer(layer);
      return blockStart[layer] + to * sizes[layer - 1] + from;
    },
    biasIndex(layer, to) {
      checkLayer(layer);
      return blockStart[layer] + sizes[layer] * sizes[layer - 1] + to;
    },
  };
}
