import { execFileSync } from 'node:child_process';
import { expect, test } from 'vitest';
import * as lib from '../src/index.js';
import { parseArgs } from '../bin/args.js';
import { runDemo } from '../bin/demo.js';

const capture = async (opts: Record<string, unknown>) => {
  let text = '';
  const result = await runDemo(lib, { out: { write: (s: string) => (text += s) }, now: () => 0, ...opts });
  return { text, result };
};

test('parses demo names and flags, and rejects bad ones', () => {
  expect(parseArgs([])).toEqual({ cmd: 'help' });
  expect(parseArgs(['--version'])).toEqual({ cmd: 'version' });
  expect(parseArgs(['demo'])).toEqual({ cmd: 'demo', demo: 'racer', fast: false });
  expect(parseArgs(['demo', 'cartpole', '--seed', '3', '--gens=12', '--fast']))
    .toEqual({ cmd: 'demo', demo: 'cartpole', seed: 3, gens: 12, fast: true });
  expect(parseArgs(['demo', 'boat']).error).toMatch(/Unknown demo/);
  expect(parseArgs(['demo', '--gens', '0']).error).toMatch(/--gens/);
  expect(parseArgs(['demo', '--seed']).error).toMatch(/--seed/);
  expect(parseArgs(['demo', '--turbo']).error).toMatch(/Unknown option/);
  expect(parseArgs(['train']).error).toMatch(/Unknown command/);
});

test('racer demo: cars learn to finish a lap, then get faster', async () => {
  const { result, text } = await capture({ gens: 30 });
  const first = result.history[0];
  const last = result.history.at(-1);
  expect(first.lapTime).toBe(0);
  expect(first.progress).toBeLessThan(0.5);
  expect(result.firstLap).not.toBeNull();
  const firstLap = result.history.find((h: { gen: number }) => h.gen === result.firstLap);
  expect(last.lapTime).toBeGreaterThan(0);
  expect(last.lapTime).toBeLessThan(firstLap.lapTime);
  expect(text).toContain('npm install neuroevolve');
  expect(text).not.toContain('\x1b['); // no escape codes when not animating
});

test('racer demo is deterministic for a seed', async () => {
  const a = await capture({ gens: 6, seed: 3 });
  const b = await capture({ gens: 6, seed: 3 });
  const c = await capture({ gens: 6, seed: 4 });
  expect(a.text).toBe(b.text);
  expect(a.result).not.toEqual(c.result);
});

test('cartpole demo: average score climbs well above a random population', async () => {
  const { result, text } = await capture({ demo: 'cartpole', gens: 20 });
  expect(result.means[0]).toBeLessThan(100);
  expect(result.means.at(-1)).toBeGreaterThan(400);
  expect(result.unseen).toBeGreaterThan(400);
  expect(text).not.toContain('\x1b[');
});

test('bare `neuroevolve` prints help that points at the demo', () => {
  const text = execFileSync(process.execPath, [new URL('../bin/neuroevolve.js', import.meta.url).pathname], { encoding: 'utf8' });
  expect(text).toContain('npx neuroevolve demo');
});
