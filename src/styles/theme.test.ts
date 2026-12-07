import { afterEach, expect, test, vi } from 'vitest';
import { DARK, LIGHT, styledResize, stylesApplied, tokenReader } from './theme';

// Vitest does not hand CSS to tests, so read the file directly (no @types/node in this project).
type Fs = { readFileSync(path: URL, enc: 'utf8'): string };
const fs = (globalThis as unknown as { process: { getBuiltinModule(id: string): Fs } }).process.getBuiltinModule('node:fs');
const css = fs.readFileSync(new URL('./tokens.css', import.meta.url), 'utf8');

function block(selector: string): Record<string, string> {
  const start = css.indexOf(selector);
  expect(start).toBeGreaterThanOrEqual(0);
  const body = css.slice(css.indexOf('{', start) + 1, css.indexOf('}', start));
  const out: Record<string, string> = {};
  for (const m of body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) out[m[1]] = m[2].trim();
  return out;
}

test('light fallbacks match tokens.css', () => {
  const light = block(':root {');
  for (const [k, v] of Object.entries(LIGHT)) expect([k, light[k]]).toEqual([k, v]);
});

test('dark fallbacks match tokens.css', () => {
  const dark = block(":root[data-theme='dark']");
  for (const [k, v] of Object.entries(DARK)) expect([k, dark[k] ?? LIGHT[k]]).toEqual([k, v]);
});

function stubDom(props: Record<string, string>, theme?: string, systemDark = false) {
  vi.stubGlobal('document', { documentElement: { dataset: theme ? { theme } : {} } });
  vi.stubGlobal('getComputedStyle', () => ({ getPropertyValue: (n: string) => props[n] ?? '' }));
  vi.stubGlobal('matchMedia', () => ({ matches: systemDark }));
}

afterEach(() => vi.unstubAllGlobals());

test('before the stylesheet applies, every token still has a usable colour (never black by default)', () => {
  stubDom({});
  expect(stylesApplied()).toBe(false);
  const v = tokenReader();
  expect(v('--asphalt')).toBe('#e4e4e8');
  expect(v('--car')).toBe('rgba(29, 29, 31, 0.55)');
  for (const k of Object.keys(LIGHT)) expect(v(k)).not.toBe('');
});

test('fallbacks follow the active scheme', () => {
  stubDom({}, 'dark');
  expect(tokenReader()('--asphalt')).toBe('#1c1c1f');
  stubDom({}, undefined, true);
  expect(tokenReader()('--asphalt')).toBe('#1c1c1f');
  stubDom({}, 'light', true);
  expect(tokenReader()('--asphalt')).toBe('#e4e4e8');
});

test('applied stylesheet values win over fallbacks', () => {
  stubDom({ '--asphalt': ' #123456 ' });
  expect(stylesApplied()).toBe(true);
  expect(tokenReader()('--asphalt')).toBe('#123456');
});

test('styledResize defers sizing until the stylesheet applies, then runs once', () => {
  const props: Record<string, string> = {};
  stubDom(props);
  vi.stubGlobal('window', { addEventListener: () => {} });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => {} }));
  const frames: (() => void)[] = [];
  vi.stubGlobal('requestAnimationFrame', (f: () => void) => { frames.push(f); return frames.length; });
  vi.stubGlobal('document', { documentElement: { dataset: {} }, querySelectorAll: () => [] });
  let runs = 0;
  const onResize = styledResize(() => { runs++; });
  onResize();
  onResize(); // unstyled: a feedback loop would call this every frame
  expect(runs).toBe(0);
  props['--asphalt'] = '#e4e4e8';
  frames.splice(0).forEach((f) => f()); // the style poll notices and runs the deferred sizing once
  expect(runs).toBe(1);
  frames.splice(0).forEach((f) => f());
  expect(runs).toBe(1);
  onResize();
  expect(runs).toBe(2);
});
