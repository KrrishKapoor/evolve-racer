/** A function returning uniform numbers in [0, 1). Math.random fits, but a seeded one makes runs repeatable. */
export type Rng = () => number;

/**
 * Seeded generator (mulberry32): small, fast and deterministic.
 * The same seed always gives the same sequence, on every platform.
 */
export function createRng(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Standard normal sample (mean 0, sd 1) via Box-Muller. Uses two draws from `rng`. */
export function gaussian(rng: Rng): number {
  const u = 1 - rng();
  const v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}
