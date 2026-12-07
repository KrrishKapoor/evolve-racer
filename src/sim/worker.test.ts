import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { PRESETS } from './presets';
import { frameLength, type FromWorker, type ToWorker } from './protocol';
import { createSimulation } from './sim';
import type { GenerationStats } from './types';

const track = PRESETS[0].track;
const population = 60, seed = 7;
let posted: FromWorker[];
let scope: { onmessage: ((e: { data: ToWorker }) => void) | null; postMessage: (m: FromWorker) => void };
const send = (data: ToWorker) => scope.onmessage!({ data });
const reset = (epoch = 1) => send({ type: 'reset', epoch, track, population, seed });
const frame = () => {
  send({ type: 'frame', buf: new Float32Array(frameLength(population)) });
  const m = posted[posted.length - 1];
  if (m.type !== 'frame') throw new Error('missing frame response');
  return m;
};
const generations = () => posted.filter((m) => m.type === 'gen');

beforeEach(async () => {
  vi.resetModules();
  vi.useFakeTimers();
  let now = 0;
  // Advance the slice clock independently of simulation speed so each timer
  // yields after at most 12 steps; the simulation itself remains real.
  vi.spyOn(performance, 'now').mockImplementation(() => now++);
  posted = [];
  scope = { onmessage: null, postMessage: (m) => posted.push(structuredClone(m)) };
  vi.stubGlobal('self', scope);
  await import('./worker');
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

test('default init starts at generation 1 and waits for frame requests', () => {
  reset();
  expect(vi.getTimerCount()).toBe(0);
  const s = frame();
  expect(s.generation).toBe(1);
  expect(s.time).toBeCloseTo(1 / 60);
});

test('a reset never fast-forwards: no background work or generation stats until frames advance it', () => {
  // Regression: page load used to free-run ten generations while frames were drawn,
  // so cars flickered back to the start and a best line appeared before any was watched.
  reset();
  vi.runAllTimers();
  expect(generations()).toHaveLength(0);
  expect(vi.getTimerCount()).toBe(0);
  const s = frame();
  expect(s.generation).toBe(1);
  expect(s.time).toBeCloseTo(1 / 60);
  send({ type: 'speed', speed: 4 });
  vi.runAllTimers();
  expect(vi.getTimerCount()).toBe(0);
  expect(frame().time).toBeCloseTo(5 / 60);
  expect(generations()).toHaveLength(0);
});

test('Max yields between slices and posts every genuine generation', () => {
  reset();
  send({ type: 'speed', speed: 'max' });
  expect(vi.getTimerCount()).toBe(1);
  vi.advanceTimersToNextTimer();
  expect(vi.getTimerCount()).toBe(1);
  const partial = frame();
  expect(partial.generation).toBe(1);
  expect(partial.time).toBeGreaterThan(0);
  expect(partial.time).toBeLessThan(1);
  while (generations().length < 3) vi.advanceTimersToNextTimer();
  send({ type: 'speed', speed: 0 });
  vi.runAllTimers();
  const results = generations();
  expect(results.every((m) => m.epoch === 1)).toBe(true);
  const direct = createSimulation(track, { population, seed });
  const expected: GenerationStats[] = [];
  while (expected.length < results.length) { const s = direct.step(); if (s) expected.push(s); }
  expect(results.map((m) => m.stats)).toEqual(expected);
  expect(vi.getTimerCount()).toBe(0);
});

test('a queued Max slice still accepts pause', () => {
  reset();
  send({ type: 'speed', speed: 'max' });
  while (generations().length === 0) vi.advanceTimersToNextTimer();
  expect(vi.getTimerCount()).toBe(1);
  send({ type: 'speed', speed: 0 });
  const paused = frame();
  vi.runAllTimers();
  expect(frame().time).toBe(paused.time);
  expect(vi.getTimerCount()).toBe(0);
});

test('reset during Max starts the new epoch at generation 1', () => {
  reset();
  send({ type: 'speed', speed: 'max' });
  while (generations().length === 0) vi.advanceTimersToNextTimer();
  send({ type: 'speed', speed: 0 });
  reset(2);
  vi.runAllTimers();
  expect(generations().every((m) => m.epoch === 1)).toBe(true);
  const s = frame();
  expect(s.epoch).toBe(2);
  expect(s.generation).toBe(1);
  expect(s.time).toBe(0);
  expect(vi.getTimerCount()).toBe(0);
});
