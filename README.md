# Evolve Racer

Draw a track. Watch a thousand cars learn to drive it.

The engine behind it is [neuroevolve](https://github.com/KrrishKapoor/neuroevolve), a tiny, seeded neuroevolution library for TypeScript that lives in its own repo.

A browser-only interactive article about neuroevolution. Seven wall sensors and speed feed a tiny neural network; selection, crossover and mutation evolve its steering and throttle. There is no backend, training service or saved user data.

![Evolve Racer demo: a thousand cars crash early, learn a clean racing line over generations, then a car is clicked and the network inspector opens](docs/demo.webp)

## Run locally

Use Node.js 22.12+ (or a newer supported release).

```sh
npm ci
npm run dev
```

Open the local URL printed by Vite. For a production build:

```sh
npm run build
npm run preview
```

The generated `dist/` folder is static and suitable for Cloudflare Pages: build command `npm run build`, output directory `dist`. Nothing is deployed automatically by this repository.

## Explore

- Watch up to 1,000 cars evolve on four preset circuits, or draw a simple closed loop with a mouse or touch.
- Use **1×**, **4×**, or **Max** to accelerate evolution. Max hides the cars while the worker trains as quickly as possible.
- Click a car or a faded wreck to inspect its sensor readings, weights and neuron activations. Close the panel with its close button, Escape, or empty track.
- **Reset** restarts learning on the current circuit. Choosing a preset also restarts learning.
- Scroll through four interactive demos: sensors, the network, genetic operators, and the emerging racing line.
- The theme follows your OS color scheme by default; the theme button toggles and remembers your choice locally.

## Implementation

Vite, TypeScript and Canvas2D, with no UI framework. The hero simulation runs in a Web Worker using transferable frame buffers and typed arrays. Physics uses a fixed timestep and grip-limited steering; fitness rewards forward progress and then faster completed laps. A car that stops making progress (less than 150 units in 2.5 s) is taken out like one that hits a wall, and is drawn as a hollow outline instead of a filled wreck. A car that completes its lap parks just past the line; a generation ends as soon as no car is still driving, or 25% after the first finisher's lap time if others are still on course. The seeded random generator makes runs reproducible for any given track, population and seed. Initial page load uses seed 7 so the first run is reproducible; clicking **Reset** starts a fresh seed.

Each genome contains 140 weights and biases in an 8 → 8 → 6 → 2 network with tanh activations. Genomes start randomly; no driving policy or racing line is supplied. The best line is a replay of an evolved driver. Every run, including the first page load, starts from generation 1 with no best line until a generation has finished; there is no hidden warmup.

The hero pauses when off screen or the tab is hidden. Section demos animate only while visible and paint a still frame before first use. Decorative transitions respect reduced motion; the simulations remain interactive.

## The engine: `neuroevolve`

The network, genetic operators, seeded RNG, ray sensors and the car inspector's network diagram come from [neuroevolve](https://github.com/KrrishKapoor/neuroevolve), a small MIT-licensed library with no dependencies. Its home, issues and docs are in that repo.

Until neuroevolve is published to npm, this repo builds against a copy in [`packages/neuroevolve`](packages/neuroevolve). After it is published, that copy goes away and the app installs `neuroevolve` from npm.

## Checks

```sh
npm test
npm run build
BENCH=1 SEED=7 GENS=18 POP=1000 npx vitest run src/sim/dev/bench.test.ts
```

Unit and integration tests cover the local neuroevolve copy, track geometry, ray casting, physics, network inference, genetic operators, worker protocol, deterministic evolution, frontier exploration, and lap improvement.

## Prototype limits

- Track drawing accepts simple loops; crossed, very tight or degenerate circuits are rejected. Learning speed varies with track shape and random seed.
- Physics is intentionally simplified: cars do not collide with each other, and laps start from rest. This is an explainer, not a vehicle dynamics model.
- The genetics demo uses illustrative fitness scores while applying the real crossover and mutation operators.
- Frame rate depends on hardware and browser. Mobile viewport checks are emulation, not a guarantee for every physical phone.
- Custom tracks and evolved populations are not persisted across reloads.
