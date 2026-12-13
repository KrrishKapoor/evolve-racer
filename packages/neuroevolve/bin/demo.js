// `npx neuroevolve demo`: evolve cart-pole drivers live in the terminal.
// Takes the engine as an argument so tests can run it against src/ without a build.
import { createCartPole, observe, step, MAX_STEPS, TRACK } from './cartpole.js';

const LAYERS = [4, 6, 1];
const SIZE = 80;
const TRIALS = 4;
const SPARK = '▁▂▃▄▅▆▇█';
const TRACK_W = 48;

/**
 * @param {typeof import('../src/index.js')} lib  the neuroevolve engine
 * @param {{ seed?: number, gens?: number, out?: { write(s: string): unknown },
 *           tty?: boolean, color?: boolean, playback?: boolean, now?: () => number }} [opts]
 */
export async function runDemo(lib, opts = {}) {
  const seed = opts.seed ?? 7;
  const gens = opts.gens ?? 40;
  const out = opts.out ?? process.stdout;
  const tty = opts.tty ?? false;
  const playback = opts.playback ?? tty;
  const now = opts.now ?? (() => performance.now());
  const c = palette(opts.color ?? false);
  const started = now();

  const pop = lib.createPopulation({ layers: LAYERS, size: SIZE, seed });
  const obs = new Float32Array(4);
  const episode = (think, rng) => {
    const s = createCartPole(rng);
    while (!s.done) step(s, think(observe(s, obs))[0]);
    return s.score;
  };
  const fitness = (i) => {
    let total = 0;
    for (let t = 0; t < TRIALS; t++) total += episode((x) => pop.think(i, x), pop.rng);
    return total / TRIALS;
  };

  const head = [
    `  ${c.bold('neuroevolve demo')} ${c.dim(`· cart-pole · seed ${seed}`)}`,
    `  ${c.dim(`${SIZE} tiny networks learn to balance a pole and chase a moving target.`)}`,
    '',
  ];
  const means = [];
  let stats;
  let drawn = 0;
  const draw = (lines) => {
    // Move up over the previous frame, clear it, then write the new one.
    out.write((drawn ? `\x1b[${drawn}F\x1b[0J` : '') + lines.join('\n') + '\n');
    drawn = lines.length;
  };

  if (tty) out.write('\x1b[?25l'); // hide the cursor while animating
  else out.write(`neuroevolve demo: cart-pole, seed ${seed}, ${gens} generations of ${SIZE} networks\n`);

  try {
    for (let g = 1; g <= gens; g++) {
      stats = pop.evolve(fitness);
      means.push(stats.mean);
      if (tty) {
        draw([
          ...head,
          `  gen ${pad(g, 3)} / ${gens}    average ${c.green(pad(stats.mean.toFixed(0), 4))} / ${MAX_STEPS}`,
          `  ${c.green(spark(means))}`,
        ]);
        await tick();
      } else if (g === 1 || g % 5 === 0 || g === gens) {
        out.write(`gen ${pad(g, 3)}  average ${pad(stats.mean.toFixed(0), 4)} / ${MAX_STEPS}\n`);
      }
    }

    // Score the champion on episodes it has never seen.
    const champ = pop.best();
    const check = lib.createPopulation({ layers: LAYERS, size: 2, seed: seed + 1000 });
    check.genome(0).set(champ.genome);
    const think = (x) => check.think(0, x);
    let sum = 0;
    for (let t = 0; t < 20; t++) sum += episode(think, check.rng);
    const unseen = sum / 20;

    if (playback) {
      const s = createCartPole(check.rng);
      const frames = [...head, `  gen ${gens} / ${gens}    average ${c.green(means.at(-1).toFixed(0))} / ${MAX_STEPS}`, `  ${c.green(spark(means))}`, ''];
      while (!s.done && s.steps < 500) {
        for (let k = 0; k < 5 && !s.done; k++) step(s, think(observe(s, obs))[0]);
        draw([...frames, `  ${c.dim('champion driving a new episode')}   step ${pad(s.steps, 3)}`, ...scene(s, c)]);
        await sleep(25);
      }
    }

    const secs = ((now() - started) / 1000).toFixed(1);
    const lines = [
      '',
      `The average network went from ${c.bold(means[0].toFixed(0))} to ${c.bold(c.green(means.at(-1).toFixed(0)))} out of ${MAX_STEPS} in ${gens} generations.`,
      `Champion (gen ${champ.generation}) scores ${c.bold(unseen.toFixed(0))} / ${MAX_STEPS} on 20 episodes it never saw. Done in ${secs}s.`,
      '',
      'Use it in your code:',
      `  ${c.cyan('npm install neuroevolve')}`,
      `  ${c.cyan("import { createPopulation } from 'neuroevolve';")}`,
      `  ${c.dim('https://github.com/KrrishKapoor/evolve-racer/tree/main/packages/neuroevolve#readme')}`,
    ];
    out.write(lines.map((l) => (l ? `  ${l}` : l)).join('\n') + '\n');
    return { means, unseen, champion: champ.generation };
  } finally {
    if (tty) out.write('\x1b[?25h');
  }
}

/** Four rows: target marker, pole, cart, track. */
function scene(s, c) {
  const col = (x) => Math.round(((x + TRACK) / (2 * TRACK)) * (TRACK_W - 1));
  const row = (at, ch, width = TRACK_W) => {
    const a = Math.max(0, Math.min(width - ch.length, at));
    return ' '.repeat(a) + ch + ' '.repeat(width - a - ch.length);
  };
  const x = col(s.x);
  const pole = s.a > 0.04 ? '/' : s.a < -0.04 ? '\\' : '|';
  return [
    `   ${c.yellow(row(col(s.target), 'v'))}`,
    `   ${row(x, pole)}`,
    `   ${c.bold(row(x - 1, '[#]'))}`,
    `  ${c.dim('|' + '='.repeat(TRACK_W) + '|')}`,
  ];
}

function spark(values) {
  return values.map((v) => SPARK[Math.max(0, Math.min(SPARK.length - 1, Math.floor((v / MAX_STEPS) * SPARK.length)))]).join('');
}

function pad(v, n) {
  return String(v).padStart(n);
}

function palette(on) {
  const wrap = (code) => (s) => (on ? `\x1b[${code}m${s}\x1b[0m` : String(s));
  return { bold: wrap(1), dim: wrap(2), green: wrap(32), yellow: wrap(33), cyan: wrap(36) };
}

const tick = () => new Promise((r) => setImmediate(r));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
