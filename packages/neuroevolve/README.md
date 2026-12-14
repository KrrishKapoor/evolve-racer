# neuroevolve

> This is a build copy used by Evolve Racer. The canonical home of neuroevolve is [github.com/KrrishKapoor/neuroevolve](https://github.com/KrrishKapoor/neuroevolve); send issues and changes there. This folder will be replaced by the npm package once it is published.

<p align="center">
  <img alt="neuroevolve: tiny, seeded neuroevolution for TypeScript" src="https://raw.githubusercontent.com/KrrishKapoor/neuroevolve/main/docs/banner.png" width="100%">
</p>

<!-- npm badge is static until neuroevolve is published. After publishing, swap its src for https://img.shields.io/npm/v/neuroevolve?style=flat -->
<p align="center">
  <a href="https://github.com/KrrishKapoor/neuroevolve/actions/workflows/ci.yml"><img alt="ci" src="https://img.shields.io/github/actions/workflow/status/KrrishKapoor/neuroevolve/ci.yml?branch=main&label=ci&style=flat"></a>
  <a href="https://www.npmjs.com/package/neuroevolve"><img alt="npm v0.1.0" src="https://img.shields.io/badge/npm-v0.1.0-blue?style=flat"></a>
  <a href="https://github.com/KrrishKapoor/neuroevolve/blob/main/LICENSE"><img alt="license MIT" src="https://img.shields.io/badge/license-MIT-green?style=flat"></a>
  <img alt="node 18+" src="https://img.shields.io/badge/node-18%2B-brightgreen?style=flat">
  <img alt="zero dependencies" src="https://img.shields.io/badge/dependencies-0-brightgreen?style=flat">
  <img alt="about 2.6 kB gzipped" src="https://img.shields.io/badge/gzipped-2.6%20kB-ff4d1a?style=flat">
  <img alt="TypeScript types" src="https://img.shields.io/badge/types-TypeScript-3178c6?style=flat">
</p>

Tiny, seeded neuroevolution for TypeScript and JavaScript. Evolve small neural networks with selection, crossover and mutation, then watch what they are thinking with a live network inspector you can drop into any page.

- **Small:** zero dependencies. The engine is about 2.6 kB gzipped, the inspector about 4.5 kB, and the inspector is a separate entry point so you only pay for it if you import it.
- **Reproducible:** every random choice comes from one seeded generator. Same seed and same fitness, same run, on every machine.
- **Fast:** genomes live back to back in one `Float32Array` and the forward pass allocates nothing, so a thousand agents at 60 fps is fine.
- **Bring your own world:** you write the environment and the fitness function. There is no game built in.
- **See inside:** the inspector draws every weight and neuron of an agent as it runs. Plain DOM and Canvas2D, no framework.

It powers [Evolve Racer](https://evolve-racer.pages.dev/), where a thousand cars learn to drive a track you draw. Click any car there to see the inspector in action.

![Evolve Racer demo: a thousand cars crash early, learn a clean racing line over generations, then a car is clicked and the network inspector opens](https://raw.githubusercontent.com/KrrishKapoor/neuroevolve/main/docs/demo.webp)

## Install

```sh
npm install neuroevolve
```

ESM only, with TypeScript types included. Works in browsers, Web Workers and Node 18+. The inspector needs a browser.

Try it: `npx neuroevolve demo` trains 80 networks to balance a cart-pole live in your terminal, in about five seconds.

## Quickstart (60 seconds)

Evolve a network that solves XOR:

```ts
import { createPopulation } from 'neuroevolve';

const pop = createPopulation({
  layers: [2, 4, 1],          // 2 inputs, 4 hidden neurons, 1 output
  size: 150,                  // genomes per generation
  seed: 1,                    // same seed => same run
  outputActivation: 'sigmoid',
});

const cases = [[0, 0, 0], [0, 1, 1], [1, 0, 1], [1, 1, 0]];

// Fitness: higher is better. Here, 4 minus the squared error.
const fitness = (i: number) => {
  let err = 0;
  for (const [a, b, want] of cases) err += (pop.think(i, [a, b])[0] - want) ** 2;
  return 4 - err;
};

for (let g = 0; g < 200; g++) {
  const stats = pop.evolve(fitness);
  if (stats.best > 3.9) break;
}

const best = pop.best()!;    // { genome, fitness, generation }
```

That is the whole loop: run each genome in your world with `pop.think(i, inputs)`, score it, call `pop.evolve(scores)`, repeat.

### Add the inspector

```ts
import { createInspector } from 'neuroevolve/inspector';

const inspector = createInspector(document.getElementById('panel')!, {
  layers: [2, 4, 1],
  inputLabels: ['A', 'B'],
  outputLabels: ['XOR'],
});

// After evolve(), genome 0 is last generation's champion (elites are copied first).
pop.think(0, [1, 0]);                 // fills pop.activations
inspector.update({ genome: pop.genome(0), activations: pop.activations, label: 'champion' });
```

Give the container a size (say 340 × 420 px). Call `update()` every frame while the agent moves and the diagram animates: edges are weights (orange positive, blue negative, thicker is larger, brighter is more signal flowing right now), filled cores are activations, outputs are bars. Hover a neuron to read its value. It picks a light or dark palette from your page's text colour, or you can pass a `theme`.

## Examples

- [`examples/cartpole/train.mjs`](examples/cartpole/train.mjs): Node. Cart-pole with wind and a moving target; the mean score climbs from about 25 to about 650 out of 1000 in 40 generations. Run `npm run build`, then `node examples/cartpole/train.mjs`.
- [`examples/cartpole/index.html`](examples/cartpole/index.html): the same task in the browser, with the inspector showing the champion live. Run `npm run build`, serve this package folder with any static server (for example `npx serve .`), and open `/examples/cartpole/`.
- [Evolve Racer](https://github.com/KrrishKapoor/evolve-racer): a full app built on this package, with ray sensors, a Web Worker sim and the inspector.

## API

### `createPopulation(options)`

| Option | Default | |
|---|---|---|
| `layers` | required | Neurons per layer, inputs first, outputs last. |
| `size` | required | Genomes per generation (at least 2). |
| `seed` | `1` | Seed for init, selection, crossover and mutation. |
| `activation` | `'tanh'` | Hidden layers: `'tanh'`, `'sigmoid'`, `'relu'` or `'linear'`. |
| `outputActivation` | same as `activation` | Output layer. |
| `elitism` | 2% of size, at least 1 | Best genomes copied unchanged. |
| `tournamentSize` | `4` | Genomes per tournament; the fittest becomes a parent. |
| `crossoverRate` | `0.7` | Chance a child has two parents. |
| `mutationRate` | `0.1` | Chance each gene is nudged. |
| `mutationSigma` | `0.3` | Noise size, or `(slot, bred, generation) => sigma` to schedule it. |
| `weightScale`, `biasScale` | `1.6`, `0.3` | Initial weight and bias spread. |

Returns a `Population`:

- `think(i, inputs)`: runs genome `i` and returns its outputs. The returned array is reused, so copy it if you keep it.
- `activations`: every neuron's value from the last `think()` (inputs, hidden, outputs). Pass it to the inspector.
- `evolve(fitness)`: `fitness` is an array, or `(i, pop) => number`. Scores this generation, breeds the next, returns `{ generation, best, mean, bestIndex }`. Non-finite scores count as worst.
- `best()`: a copy of the best genome seen so far, with its `fitness` and `generation`.
- `genome(i)`, `genomes`, `generation`, `size`, `network`, `rng` (the seeded generator; use it in your environment to keep whole runs reproducible).

### `createNetwork(layers, { activation?, outputActivation? })`

The building block under `createPopulation`, for when you manage genomes yourself (for example in a Web Worker).

- `forward(genome, inputs, activations, offset = 0)`: no allocation. `activations` has length `neuronCount`.
- `randomGenome(rng, out?, offset?, { weightScale?, biasScale? })`.
- `genomeSize`, `neuronCount`, `inputCount`, `outputCount`, `outputOffset`.
- `weightIndex(layer, to, from)` and `biasIndex(layer, to)`: where a weight lives in the genome. Layout per layer is weights row-major `[to][from]`, then biases.

### Operators

`crossover(net, a, aOff, b, bOff, out, outOff, rng)` takes each neuron's incoming weights and bias together from one parent, so useful feature detectors are not torn apart. `mutate(genome, offset, length, rng, rate, sigma)` adds Gaussian noise. `tournament(fitness, count, k, rng)` returns a parent index.

### `createRng(seed)` and `gaussian(rng)`

Seeded uniform generator (mulberry32) and a standard normal sample.

### `createRaycaster(walls, { angles, range, cellSize? })`

Distance sensors for 2D agents. `walls` is flat `x0, y0, x1, y1` per segment. Returns `cast(x, y, heading, out)`, which writes one reading per angle: 0 touching a wall, 1 clear for the whole range. Walls are binned in a grid, so cost depends on ray length, not on how many walls there are.

### `neuroevolve/inspector`

- `createInspector(container, options)`: panel with title, diagram and input bars. `update({ genome, activations, label?, status? })`, `hide()`, `setTheme()`, `destroy()`.
- `createNetView(canvas, options)`: just the diagram on a canvas you own. Options include `inputLabels`, `outputLabels` (strings or `(value) => string`), `columnLabels`, `theme`, `smoothing`, and `drawInputs` / `drawOutputs` hooks to draw your own glyphs. Evolve Racer uses those hooks to draw its ray sensors.
- `drawBipolarBar`, `LIGHT_THEME`, `DARK_THEME`, `autoTheme`.

## Checks

```sh
npm test          # engine and inspector tests (vitest)
npm run build     # dist/ with .js and .d.ts
```

## License

MIT
