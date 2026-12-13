// Evolves cart-pole drivers in Node: balance the pole and chase a moving target.
//   npm run build                      (once, in packages/neuroevolve)
//   node examples/cartpole/train.mjs
// In your own project, import from 'neuroevolve' instead of the dist path.
import { createPopulation } from '../../dist/index.js';
import { createCartPole, observe, step, MAX_STEPS } from './env.js';

const pop = createPopulation({ layers: [4, 6, 1], size: 80, seed: 7 });
const obs = new Float32Array(4);

// Fitness: points for staying near the target while upright, averaged over 4 random episodes.
function fitness(i) {
  let total = 0;
  for (let trial = 0; trial < 4; trial++) {
    const s = createCartPole(pop.rng);
    while (!s.done) step(s, pop.think(i, observe(s, obs))[0]);
    total += s.score;
  }
  return total / 4;
}

for (let g = 1; g <= 40; g++) {
  const stats = pop.evolve(fitness);
  if (g === 1 || g % 5 === 0) console.log(`gen ${String(stats.generation).padStart(2)}  best ${stats.best.toFixed(0).padStart(4)} / ${MAX_STEPS}  mean ${stats.mean.toFixed(0).padStart(4)}`);
}

// Check the champion on episodes it has never seen.
const champ = pop.best();
const check = createPopulation({ layers: [4, 6, 1], size: 2, seed: 99 });
check.genome(0).set(champ.genome);
let sum = 0;
for (let t = 0; t < 20; t++) {
  const s = createCartPole(check.rng);
  while (!s.done) step(s, check.think(0, observe(s, obs))[0]);
  sum += s.score;
}
console.log(`Best genome (gen ${champ.generation}) scores ${(sum / 20).toFixed(0)} / ${MAX_STEPS} on 20 new episodes.`);
