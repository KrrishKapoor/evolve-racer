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

test('parses demo flags and rejects bad ones', () => {
  expect(parseArgs([])).toEqual({ cmd: 'help' });
  expect(parseArgs(['--version'])).toEqual({ cmd: 'version' });
  expect(parseArgs(['demo'])).toEqual({ cmd: 'demo', seed: 7, gens: 40 });
  expect(parseArgs(['demo', '--seed', '3', '--gens=12'])).toEqual({ cmd: 'demo', seed: 3, gens: 12 });
  expect(parseArgs(['demo', '--gens', '0']).error).toMatch(/--gens/);
  expect(parseArgs(['demo', '--seed']).error).toMatch(/--seed/);
  expect(parseArgs(['demo', '--fast']).error).toMatch(/Unknown option/);
  expect(parseArgs(['train']).error).toMatch(/Unknown command/);
});

test('the demo learns: average score climbs well above a random population', async () => {
  const { result, text } = await capture({ gens: 20 });
  expect(result.means[0]).toBeLessThan(100);
  expect(result.means.at(-1)).toBeGreaterThan(400);
  expect(result.unseen).toBeGreaterThan(400);
  expect(text).toContain('npm install neuroevolve');
  expect(text).not.toContain('\x1b['); // no escape codes when not a terminal
});

test('the demo is deterministic for a seed', async () => {
  const a = await capture({ gens: 5, seed: 3 });
  const b = await capture({ gens: 5, seed: 3 });
  const c = await capture({ gens: 5, seed: 4 });
  expect(a.text).toBe(b.text);
  expect(a.text).not.toBe(c.text);
});

test('bare `neuroevolve` prints help that points at the demo', () => {
  const text = execFileSync(process.execPath, [new URL('../bin/neuroevolve.js', import.meta.url).pathname], { encoding: 'utf8' });
  expect(text).toContain('npx neuroevolve demo');
});
