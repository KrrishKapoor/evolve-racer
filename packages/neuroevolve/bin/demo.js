// Picks which terminal demo to run. Both take the engine as an argument so tests can pass src/.
import { runCartpoleDemo } from './cartpole-demo.js';
import { runRacerDemo } from './racer-demo.js';

export const DEMOS = ['racer', 'cartpole'];

/**
 * @param {typeof import('../src/index.js')} lib
 * @param {{ demo?: 'racer' | 'cartpole', seed?: number, gens?: number, out?: { write(s: string): unknown },
 *           animate?: boolean, color?: boolean, now?: () => number }} [opts]
 */
export function runDemo(lib, opts = {}) {
  const { demo = 'racer', animate = false, ...rest } = opts;
  if (demo === 'cartpole') return runCartpoleDemo(lib, { ...rest, tty: animate });
  return runRacerDemo(lib, { ...rest, animate });
}
