# Evolve Racer

Draw a track and watch a thousand cars learn to drive it: a browser-only interactive article about neuroevolution. No backend; the engine is the [`neuroevolve`](https://github.com/KrrishKapoor/neuroevolve) npm package (its own repo at `~/Code/neuroevolve`).

Shared rules for all repos: `~/Code/CLAUDE.md`.

## Stack

Vite 8, TypeScript 7, Canvas2D, plain DOM/CSS, no UI framework. The hero sim runs in a Web Worker. Tests: Vitest 5. Node 22.12+. Hosted on Cloudflare Pages.

## Commands

```sh
npm ci                 # install
npm run dev            # Vite dev server
npm run build          # tsc --noEmit && vite build -> dist/
npm run preview        # serve dist/
npm run typecheck      # tsc --noEmit
npm test               # vitest run
BENCH=1 SEED=7 GENS=18 POP=1000 npx vitest run src/sim/dev/bench.test.ts   # sim benchmark
```

CI (`.github/workflows/ci.yml`) runs `npm ci`, typecheck, test and build on PRs and on pushes to `main`.

## Deploy

Cloudflare Pages project `evolve-racer` is Git-connected: build `npm run build`, output `dist`.

- Production: every push to `main` deploys https://evolve-racer.pages.dev. Never push or merge to `main` without Krrish's yes.
- Preview: every pushed branch gets `https://<branch>.evolve-racer.pages.dev`. Put it in the PR.

(The README says "nothing is deployed automatically by this repository"; that means there is no deploy script here. Cloudflare's Git integration still deploys on push.)

## Key folders

- `src/sim/`: simulation core, worker, presets and tests. `src/sim/types.ts` is the contract.
- `src/hero/`: hero stage, draw tool, HUD, controls.
- `src/sections/`: the explainer sections and their demos.
- `src/netviz/`: network visualiser and inspector panel.
- `src/styles/`: `tokens.css` holds every colour, font and spacing token; no hard-coded colours elsewhere.
- `docs/PLAN.md`: the original v1 build brief (product, rules, module APIs). Read it before larger changes.

## Conventions (from docs/PLAN.md)

- Typed arrays and no per-frame allocation in sim/render hot paths. `Math.random` is banned in `src/sim`; use the seeded RNG.
- Canvases cap `devicePixelRatio` at 2, resize with `ResizeObserver`, and pause when off-screen or the tab is hidden.
- Must work at 1440x900, 390x844 and 844x390 with no horizontal scroll.

## Status

_Updated 2026-12-21._

- `main` is live on Cloudflare Pages (production deploy from `b9b921c`, PR #7: install `neuroevolve` from npm and drop the in-repo `packages/neuroevolve` copy).
- The local checkout at `~/Code/evolve-racer` was left on `npm-package`, which is fully merged and 8 commits behind `main`; run `git switch main && git pull` before new work.
- Local branches still around, all merged or superseded: `npm-package`, `qa-npm-package`, `fix/refresh-warmup-glitch`, `demo-video-astra` (has a T3 worktree under `~/.t3/worktrees/evolve-racer/` with an untracked `demo-video-astra/` capture folder), `t3-serve-npm-check` (1 commit, same change as PR #7).
- Next: clean up merged branches once Krrish confirms; nothing else is in flight.
