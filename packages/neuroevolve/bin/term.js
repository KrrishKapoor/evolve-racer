// Small terminal helpers shared by the demos. No dependencies.

export const SPARK = '▁▂▃▄▅▆▇█';

/** One block character per value, scaled to 0..max. */
export function spark(values, max) {
  return values.map((v) => SPARK[Math.max(0, Math.min(SPARK.length - 1, Math.floor((v / max) * SPARK.length)))]).join('');
}

export function pad(v, n) {
  return String(v).padStart(n);
}

/** ANSI styles, or plain text when `on` is false. */
export function palette(on) {
  const wrap = (code) => (s) => (on ? `\x1b[${code}m${s}\x1b[0m` : String(s));
  return {
    bold: wrap(1), dim: wrap(2), red: wrap(31), green: wrap(32), yellow: wrap(33),
    blue: wrap(34), magenta: wrap(35), cyan: wrap(36), gray: wrap(90),
  };
}

/** Redraws a block of lines in place: moves up over the previous frame and overwrites it. */
export function createScreen(out) {
  let drawn = 0;
  return {
    draw(lines) {
      const up = drawn ? `\x1b[${drawn}F` : '';
      out.write(up + lines.map((l) => `${l}\x1b[K`).join('\n') + '\n\x1b[J');
      drawn = lines.length;
    },
  };
}

export const tick = () => new Promise((r) => setImmediate(r));
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function usageHint(c) {
  return [
    'Use it in your code:',
    `  ${c.cyan('npm install neuroevolve')}`,
    `  ${c.cyan("import { createPopulation } from 'neuroevolve';")}`,
    `  ${c.dim('Docs: https://www.npmjs.com/package/neuroevolve')}`,
  ];
}
