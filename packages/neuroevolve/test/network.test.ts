import { describe, expect, test } from 'vitest';
import { createNetwork, createRng } from '../src/index.js';

describe('createNetwork', () => {
  test('layout sizes', () => {
    const net = createNetwork([8, 8, 6, 2]);
    expect(net.genomeSize).toBe(140);
    expect(net.neuronCount).toBe(24);
    expect(net.inputCount).toBe(8);
    expect(net.outputCount).toBe(2);
    expect(net.outputOffset).toBe(22);
    expect(net.weightIndex(1, 1, 7)).toBe(15);
    expect(net.biasIndex(1, 1)).toBe(65);
    expect(net.weightIndex(2, 0, 0)).toBe(72);
    expect(net.biasIndex(3, 1)).toBe(139);
  });

  test('rejects bad shapes', () => {
    expect(() => createNetwork([3])).toThrow();
    expect(() => createNetwork([3, 0, 1])).toThrow();
    expect(() => createNetwork([3, 1.5])).toThrow();
    const net = createNetwork([2, 1]);
    expect(() => net.weightIndex(0, 0, 0)).toThrow(RangeError);
  });

  test('forward matches a hand computation', () => {
    const net = createNetwork([2, 2, 1]);
    const g = new Float32Array(net.genomeSize);
    g[net.weightIndex(1, 0, 0)] = 1;
    g[net.weightIndex(1, 1, 1)] = -2;
    g[net.biasIndex(1, 1)] = 0.25;
    g[net.weightIndex(2, 0, 0)] = 1;
    g[net.weightIndex(2, 0, 1)] = 1;
    g[net.biasIndex(2, 0)] = 0.5;
    const act = new Float32Array(net.neuronCount);
    net.forward(g, [0.5, 0.3], act);
    const h0 = Math.tanh(0.5), h1 = Math.tanh(0.25 - 0.6);
    expect(act[0]).toBeCloseTo(0.5, 6);
    expect(act[2]).toBeCloseTo(h0, 5);
    expect(act[3]).toBeCloseTo(h1, 5);
    expect(act[4]).toBeCloseTo(Math.tanh(h0 + h1 + 0.5), 5);
  });

  test('activations', () => {
    const g = new Float32Array([2, -1]); // one weight, one bias
    const act = new Float32Array(2);
    const run = (a: 'tanh' | 'sigmoid' | 'relu' | 'linear', x: number) => {
      createNetwork([1, 1], { activation: a }).forward(g, [x], act);
      return act[1];
    };
    expect(run('linear', 1)).toBeCloseTo(1, 6);
    expect(run('relu', 0)).toBe(0);
    expect(run('relu', 2)).toBeCloseTo(3, 6);
    expect(run('sigmoid', 0.5)).toBeCloseTo(0.5, 6);
    expect(run('tanh', 1)).toBeCloseTo(Math.tanh(1), 6);
    const mixed = createNetwork([1, 1, 1], { activation: 'relu', outputActivation: 'linear' });
    expect(mixed.activation).toBe('relu');
    expect(mixed.outputActivation).toBe('linear');
  });

  test('randomGenome is seeded, respects offset and scales by fan-in', () => {
    const net = createNetwork([16, 4, 1]);
    const a = net.randomGenome(createRng(5));
    const b = net.randomGenome(createRng(5));
    expect(Array.from(a)).toEqual(Array.from(b));
    const buf = new Float32Array(net.genomeSize * 3);
    net.randomGenome(createRng(5), buf, net.genomeSize);
    expect(buf.subarray(0, net.genomeSize).every((v) => v === 0)).toBe(true);
    expect(Array.from(buf.subarray(net.genomeSize, 2 * net.genomeSize))).toEqual(Array.from(a));
    const big = createNetwork([400, 1]).randomGenome(createRng(1), undefined, 0, { weightScale: 1, biasScale: 0 });
    let s = 0;
    for (let i = 0; i < 400; i++) s += big[i] * big[i];
    expect(Math.sqrt(s / 400)).toBeGreaterThan(0.04);
    expect(Math.sqrt(s / 400)).toBeLessThan(0.06); // 1 / sqrt(400) = 0.05
    expect(Math.abs(big[400])).toBe(0);
  });
});
