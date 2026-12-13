/** Colours and font the inspector paints with. Any CSS colour string works. */
export interface InspectorTheme {
  /** Positive weights and activations. */
  positive: string;
  /** Negative weights and activations. */
  negative: string;
  /** Primary text and input activations. */
  ink: string;
  /** Secondary text. */
  ink2: string;
  /** Labels and neuron outlines. */
  ink3: string;
  /** Rules and empty bar tracks. */
  hairline: string;
  /** CSS font-family for canvas labels. */
  font: string;
}

const FONT = "ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif";

export const LIGHT_THEME: InspectorTheme = {
  positive: '#ff4d1a',
  negative: '#2563ff',
  ink: '#1d1d1f',
  ink2: '#525257',
  ink3: '#66666c',
  hairline: 'rgba(0, 0, 0, 0.09)',
  font: FONT,
};

export const DARK_THEME: InspectorTheme = {
  positive: '#ff6a3a',
  negative: '#5b8cff',
  ink: '#f5f5f7',
  ink2: '#b4b4b9',
  ink3: '#8e8e93',
  hairline: 'rgba(255, 255, 255, 0.12)',
  font: FONT,
};

/** Picks the light or dark palette from the element's computed text colour, so it suits the page it sits on. */
export function autoTheme(el: Element): InspectorTheme {
  const c = getComputedStyle(el).color;
  const m = c.match(/[\d.]+/g);
  if (!m || m.length < 3) return LIGHT_THEME;
  const [r, g, b] = m.map(Number);
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return lum > 140 ? DARK_THEME : LIGHT_THEME;
}

export type ThemeInput = Partial<InspectorTheme> | (() => Partial<InspectorTheme>);

export function resolveTheme(el: Element, input: ThemeInput | undefined): InspectorTheme {
  const base = autoTheme(el);
  const given = typeof input === 'function' ? input() : input;
  const out = { ...base };
  if (given) for (const k of Object.keys(given) as (keyof InspectorTheme)[]) if (given[k]) out[k] = given[k]!;
  return out;
}
