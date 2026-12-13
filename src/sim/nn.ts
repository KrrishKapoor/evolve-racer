import { createNetwork } from 'neuroevolve';
import { NET_LAYERS, GENOME_SIZE, NEURON_COUNT } from './types';

/** The racer's network: 8 -> 8 -> 6 -> 2, tanh throughout. Built on the neuroevolve package. */
export const NET = createNetwork(NET_LAYERS);
if (NET.genomeSize !== GENOME_SIZE || NET.neuronCount !== NEURON_COUNT) throw new Error('genome layout mismatch');

/** Runs the net. activations gets inputs, hidden layers and outputs concatenated. */
export function forward(
  genome: Float32Array,
  offset: number,
  inputs: Float32Array,
  activations: Float32Array,
): void {
  NET.forward(genome, inputs, activations, offset);
}

/** Gaussian init scaled by fan-in; small biases. */
export function randomGenome(rng: () => number, out: Float32Array, offset: number): void {
  NET.randomGenome(rng, out, offset);
}
