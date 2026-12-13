// `npx neuroevolve demo`: cars learn to drive a track, live in the terminal.
// Three scenes: generation 1 crashing, evolution with each champion's line drawn, then a race
// between the champions of an early, a middle and the last generation.
// Takes the engine as an argument so tests can run it against src/ without a build.
import { createRace, createTrack, segDist2, HALF_WIDTH, LAYERS, MAX_TIME, WORLD_H, WORLD_W } from './racer.js';
import { createScreen, pad, palette, sleep, spark, tick, usageHint } from './term.js';

const SIZE = 100;
const COLS = WORLD_W / 10, ROWS = WORLD_H / 20;
const ARROWS = ['→', '↘', '↓', '↙', '←', '↖', '↑', '↗'];
const FRAME_MS = 33;

/**
 * @param {typeof import('../src/index.js')} lib  the neuroevolve engine
 * @param {{ seed?: number, gens?: number, out?: { write(s: string): unknown }, animate?: boolean,
 *           color?: boolean, now?: () => number }} [opts]
 */
export async function runRacerDemo(lib, opts = {}) {
  const seed = opts.seed ?? 1;
  const gens = opts.gens ?? 30;
  const out = opts.out ?? process.stdout;
  const animate = opts.animate ?? false;
  const now = opts.now ?? (() => performance.now());
  const c = palette(opts.color ?? false);
  const started = now();

  const track = createTrack();
  const pop = lib.createPopulation({ layers: LAYERS, size: SIZE, seed });
  const map = animate ? createMap(track) : null;
  const screen = createScreen(out);
  const title = `  ${c.bold('neuroevolve demo')} ${c.dim(`· racer · seed ${seed}`)}`;
  const frame = (caption, overlay, status, foot) => screen.draw([title, `  ${caption}`, ...render(map, overlay, c), `  ${status}`, `  ${foot}`]);

  /** Per generation: champion genome, how far it got, its lap time, how many finished. */
  const history = [];
  const meanProgress = [];
  const summarize = (h) => (h.lapTime ? `lap in ${h.lapTime.toFixed(1)}s` : `${Math.round(h.progress * 100)}% of a lap`);

  if (animate) out.write('\x1b[?25l');
  else out.write(`neuroevolve demo: racer, seed ${seed}, ${gens} generations of ${SIZE} networks\n`);

  try {
    for (let g = 1; g <= gens; g++) {
      const race = createRace(lib, track, SIZE, (i, x) => pop.think(i, x));
      if (animate && g === 1) {
        // Scene 1: watch the random first generation, two physics steps per frame.
        for (let more = true; more;) {
          more = race.step() && race.step();
          frame(
            c.bold(`Generation 1: ${SIZE} random networks take the wheel.`),
            carsOverlay(race.cars, c),
            `still driving ${pad(race.running, 3)} / ${SIZE}   ${c.dim(clock(race.time))}`,
            '',
          );
          await sleep(FRAME_MS);
        }
      } else {
        while (race.step());
      }

      const scores = race.scores();
      let best = 0;
      for (let i = 1; i < SIZE; i++) if (scores[i] > scores[best]) best = i;
      const champ = race.cars[best];
      const finished = race.cars.filter((car) => car.lapTime).length;
      const h = { gen: g, genome: Float32Array.from(pop.genome(best)), progress: champ.progress, lapTime: champ.lapTime, finished };
      history.push(h);
      meanProgress.push(race.cars.reduce((s, car) => s + car.progress, 0) / SIZE);
      const crashes = race.cars.filter((car) => car.crashed).map((car) => ({ x: car.x, y: car.y }));
      pop.evolve(scores);

      if (animate) {
        if (g === 1) {
          frame(
            c.bold(`Nobody made it round. The best car got ${Math.round(h.progress * 100)}% of the way.`),
            crashOverlay(crashes, c),
            `${c.red('x')} ${c.dim('= crash')}`,
            '',
          );
          await sleep(1800);
          continue;
        }
        // Scene 2: one frame per generation with the champion's line and where everyone crashed.
        const trail = drive(lib, track, [h.genome], 1).paths[0];
        frame(
          c.bold('Evolving: the best drivers breed, the rest are replaced.'),
          [...crashOverlay(crashes, c), ...trailOverlay(trail, c)],
          `gen ${pad(g, 2)} / ${gens}   champion: ${c.green(summarize(h).padEnd(16))} finished a lap: ${pad(finished, 3)} / ${SIZE}`,
          `${c.dim('average progress')} ${c.green(spark(meanProgress, 1))}`,
        );
        await sleep(300);
      } else if (g === 1 || g % 5 === 0 || g === gens || (h.lapTime && !history[g - 2]?.lapTime)) {
        out.write(`gen ${pad(g, 3)}  champion: ${summarize(h).padEnd(17)} finished a lap: ${pad(finished, 3)} / ${SIZE}\n`);
      }
      if (!animate) await tick();
    }

    // Pick the racers: generation 1, the first generation to finish a lap (or the middle one), and the last.
    const firstLap = history.find((h) => h.lapTime);
    const middle = firstLap && firstLap.gen > 1 && firstLap.gen < gens ? firstLap : history[Math.floor((gens - 1) / 2)];
    const picks = [...new Set([history[0], middle, history[gens - 1]])];
    const last = history[gens - 1];

    if (animate) {
      // Scene 3: the champions race, one physics step per frame.
      const replay = drive(lib, track, picks.map((h) => h.genome), 0);
      const colors = picks.map((_, k) => (k === picks.length - 1 ? c.green : k === 0 ? c.red : c.yellow));
      const caption = c.bold(`The race: champions of ${picks.map((h) => `gen ${h.gen}`).join(' vs ')}.`);
      const legend = () => picks.map((h, k) => `${colors[k](c.bold(String(k + 1)))} gen ${h.gen} ${c.dim(raceState(replay.race.cars[k]))}`).join('    ');
      let after = 0;
      for (;;) {
        const more = replay.race.step();
        frame(caption, raceOverlay(replay.race.cars, colors, c), legend(), c.dim(`race clock ${clock(replay.race.time)}`));
        await sleep(FRAME_MS);
        if (!more) break;
        // Keep going about 1.5s after the newest champion stops, then call it.
        if (!replay.race.cars[picks.length - 1].alive && ++after > 45) break;
      }
      await sleep(1200);
    }

    const secs = ((now() - started) / 1000).toFixed(1);
    const lines = [
      '',
      `Gen 1's best car got ${c.bold(`${Math.round(history[0].progress * 100)}%`)} of the way round.`,
      firstLap
        ? `Gen ${firstLap.gen} finished the first lap, in ${firstLap.lapTime.toFixed(1)}s. Gen ${gens}'s best lap: ${c.bold(c.green(last.lapTime ? `${last.lapTime.toFixed(1)}s` : `${Math.round(last.progress * 100)}%`))}.`
        : `After ${gens} generations the best car gets ${Math.round(last.progress * 100)}% of the way. Try more with --gens.`,
      `${SIZE} networks (${LAYERS.join('-')} neurons), ${gens} generations, ${secs}s.`,
      '',
      ...usageHint(c),
    ];
    out.write(lines.map((l) => (l ? `  ${l}` : l)).join('\n') + '\n');
    return { history: history.map(({ genome, ...h }) => h), firstLap: firstLap?.gen ?? null };
  } finally {
    if (animate) out.write('\x1b[?25h');
  }
}

/** Replays fixed genomes on the track. With `every` > 0, runs to the end and records each path. */
function drive(lib, track, genomes, every) {
  const replay = lib.createPopulation({ layers: LAYERS, size: Math.max(2, genomes.length), seed: 1 });
  genomes.forEach((g, k) => replay.genome(k).set(g));
  const race = createRace(lib, track, genomes.length, (i, x) => replay.think(i, x));
  const paths = genomes.map(() => []);
  if (every > 0) {
    for (let n = 0; ; n++) {
      if (n % every === 0) race.cars.forEach((car, k) => car.alive && paths[k].push({ x: car.x, y: car.y }));
      if (!race.step()) break;
    }
    race.cars.forEach((car, k) => paths[k].push({ x: car.x, y: car.y, end: car.crashed ? 'crash' : car.lapTime ? 'lap' : 'stop' }));
  }
  return { race, paths };
}

/** Which cells are track (2), wall (1) or outside (0), plus the start line. */
function createMap(track) {
  const cells = new Uint8Array(COLS * ROWS);
  for (let r = 0; r < ROWS; r++) {
    for (let col = 0; col < COLS; col++) {
      const x = (col + 0.5) * 10, y = (r + 0.5) * 20;
      let d2 = Infinity;
      for (let s = 0; s < track.n; s++) d2 = Math.min(d2, segDist2(track, x, y, s).d2);
      const d = Math.sqrt(d2);
      cells[r * COLS + col] = d < HALF_WIDTH - 3 ? 2 : d < HALF_WIDTH + 18 ? 1 : 0;
    }
  }
  const startCol = Math.floor(track.startX / 10);
  for (let r = 0; r < ROWS; r++) {
    const near = Math.abs((r + 0.5) * 20 - track.startY) < HALF_WIDTH;
    if (near && cells[r * COLS + startCol] === 2) cells[r * COLS + startCol] = 3;
  }
  return cells;
}

function render(map, overlay, c) {
  const at = new Map(overlay.map((o) => [o.cell, o.text]));
  const rows = [];
  for (let r = 0; r < ROWS; r++) {
    let line = '  ';
    for (let col = 0; col < COLS; col++) {
      const i = r * COLS + col;
      const o = at.get(i);
      if (o) line += o;
      else line += map[i] === 1 ? c.gray('░') : map[i] === 3 ? c.dim('¦') : ' ';
    }
    rows.push(line);
  }
  return rows;
}

const cellOf = (x, y) => {
  const col = Math.floor(x / 10), r = Math.floor(y / 20);
  return col >= 0 && col < COLS && r >= 0 && r < ROWS ? r * COLS + col : -1;
};
const arrow = (angle) => ARROWS[((Math.round(angle / (Math.PI / 4)) % 8) + 8) % 8];

function carsOverlay(cars, c) {
  const dead = cars.filter((car) => !car.alive).map((car) => ({ cell: cellOf(car.x, car.y), text: c.red('x') }));
  const live = cars.filter((car) => car.alive).map((car) => ({ cell: cellOf(car.x, car.y), text: c.bold(c.green(arrow(car.angle))) }));
  return [...dead, ...live];
}

const crashOverlay = (crashes, c) => crashes.map((p) => ({ cell: cellOf(p.x, p.y), text: c.red('x') }));

function trailOverlay(trail, c) {
  return trail.map((p) => ({
    cell: cellOf(p.x, p.y),
    text: p.end === 'crash' ? c.bold(c.red('X')) : p.end === 'lap' ? c.bold(c.green('✓')) : c.green('•'),
  }));
}

function raceOverlay(cars, colors, c) {
  // Draw the newest champion last so it stays on top when cars share a cell.
  return cars.map((car, k) => ({ cell: cellOf(car.x, car.y), text: car.crashed ? colors[k]('x') : colors[k](c.bold(String(k + 1))) }));
}

function raceState(car) {
  if (car.lapTime) return `lap ${car.lapTime.toFixed(1)}s`;
  if (car.crashed) return `crashed at ${Math.round(car.progress * 100)}%`;
  return `${car.alive ? '' : 'stopped at '}${Math.round(car.progress * 100)}%`;
}

function clock(t) {
  return `${Math.min(t, MAX_TIME).toFixed(1)}s`;
}
