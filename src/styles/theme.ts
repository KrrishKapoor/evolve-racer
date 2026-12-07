// Canvas colours come from the CSS custom properties in tokens.css, read through here.
//
// WebKit (iOS Safari especially) can run the module script before the stylesheet has
// applied. getPropertyValue() then returns '', canvas silently ignores an empty
// fillStyle/strokeStyle, and everything paints in the default black. So:
//   1. a token is never empty: each falls back to the tokens.css value for the active scheme;
//   2. one shared signal, onTokens(), fires on theme changes and once more when the real
//      stylesheet arrives, so every canvas re-reads its colours and repaints its cached layers.

type Scheme = Record<string, string>;

const FONT = "'Inter Variable', -apple-system, BlinkMacSystemFont, 'Helvetica Neue', Arial, sans-serif";

// Keep in step with src/styles/tokens.css (src/styles/theme.test.ts checks this).
export const LIGHT: Scheme = {
  '--bg': '#fbfbfd',
  '--stage': '#f2f2f4',
  '--ink': '#1d1d1f',
  '--ink-2': '#525257',
  '--ink-3': '#66666c',
  '--hairline': 'rgba(0, 0, 0, 0.09)',
  '--asphalt': '#e4e4e8',
  '--wall': '#1d1d1f',
  '--car': 'rgba(29, 29, 31, 0.55)',
  '--accent': '#ff4d1a',
  '--accent-soft': 'rgba(255, 77, 26, 0.14)',
  '--cool': '#2563ff',
  '--cool-soft': 'rgba(37, 99, 255, 0.14)',
  '--font': FONT,
};

export const DARK: Scheme = {
  ...LIGHT,
  '--bg': '#0a0a0b',
  '--stage': '#111113',
  '--ink': '#f5f5f7',
  '--ink-2': '#b4b4b9',
  '--ink-3': '#8e8e93',
  '--hairline': 'rgba(255, 255, 255, 0.12)',
  '--asphalt': '#1c1c1f',
  '--wall': '#f5f5f7',
  '--car': 'rgba(245, 245, 247, 0.55)',
  '--accent': '#ff6a3a',
  '--accent-soft': 'rgba(255, 106, 58, 0.18)',
  '--cool': '#5b8cff',
  '--cool-soft': 'rgba(91, 140, 255, 0.18)',
};

/** A token only the stylesheet defines; while it reads empty, the CSS has not applied yet. */
const SENTINEL = '--asphalt';
const DARK_QUERY = '(prefers-color-scheme: dark)';

function isDark(): boolean {
  const t = document.documentElement.dataset.theme;
  return t === 'dark' || (t !== 'light' && matchMedia(DARK_QUERY).matches);
}

export function stylesApplied(): boolean {
  return getComputedStyle(document.documentElement).getPropertyValue(SENTINEL).trim() !== '';
}

/** Returns a reader for the current computed tokens. It never returns an empty string for a known token. */
export function tokenReader(): (name: string) => string {
  const cs = getComputedStyle(document.documentElement);
  const fallback = isDark() ? DARK : LIGHT;
  return (name) => cs.getPropertyValue(name).trim() || fallback[name] || '';
}

const listeners = new Set<() => void>();
let started = false;

function emit(): void {
  for (const f of [...listeners]) f();
}

function start(): void {
  if (started) return;
  started = true;
  // The toggle sets data-theme and then dispatches; wait a frame so styles have settled.
  window.addEventListener('themechange', () => requestAnimationFrame(emit));
  matchMedia(DARK_QUERY).addEventListener('change', emit);
  if (!stylesApplied()) waitForStyles();
}

function waitForStyles(): void {
  let done = false;
  const check = (): boolean => {
    if (done) return true;
    if (!stylesApplied()) return false;
    done = true;
    emit();
    return true;
  };
  for (const link of document.querySelectorAll('link[rel="stylesheet"]')) {
    link.addEventListener('load', () => requestAnimationFrame(check), { once: true });
  }
  window.addEventListener('load', () => { check(); }, { once: true });
  // Belt and braces: poll for about ten seconds of visible frames.
  let frames = 600;
  const poll = () => {
    if (!check() && --frames > 0) requestAnimationFrame(poll);
  };
  requestAnimationFrame(poll);
}

/**
 * Calls `cb` whenever canvas colours may have changed: a manual theme toggle, a system
 * colour-scheme change, or the stylesheet finishing after the first paint. Returns an unsubscribe.
 */
export function onTokens(cb: () => void): () => void {
  start();
  listeners.add(cb);
  return () => { listeners.delete(cb); };
}

/**
 * Wraps a canvas resize handler so it runs only once the stylesheet applies. Unstyled, a canvas's
 * layout size follows its own backing size, so sizing it from its rect feeds back and doubles it on
 * every resize callback at 2x DPR (until WebKit refuses the allocation). A call skipped before the
 * stylesheet arrives runs once when it does.
 */
export function styledResize(fn: () => void): () => void {
  let off: (() => void) | null = null;
  const settle = () => {
    off?.();
    off = null;
    fn();
  };
  return () => {
    if (stylesApplied()) settle();
    else off ??= onTokens(() => { if (stylesApplied()) settle(); });
  };
}
