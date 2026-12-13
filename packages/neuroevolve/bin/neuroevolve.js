#!/usr/bin/env node
// CLI for the neuroevolve package. Kept out of the main entry, so importing the library costs nothing extra.
import { readFileSync } from 'node:fs';
import { parseArgs } from './args.js';

const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

const HELP = `neuroevolve ${version}: tiny, seeded neuroevolution

Usage:
  npx neuroevolve demo            watch 100 cars learn to drive a track (about 25 seconds)
  npx neuroevolve demo cartpole   watch 80 networks learn to balance a pole (about 5 seconds)
  npx neuroevolve --help          show this help
  npx neuroevolve --version       print the version

Demo options:
  --seed N   pick a different run (same seed, same run)
  --gens N   how many generations to evolve
  --fast     skip the animation and print the results

Use it in your code:
  npm install neuroevolve
  import { createPopulation } from 'neuroevolve';
`;

async function main() {
  // Piping into `head` closes stdout early; that is not an error worth a stack trace.
  process.stdout.on('error', (e) => {
    if (e.code === 'EPIPE') process.exit(0);
    throw e;
  });
  const args = parseArgs(process.argv.slice(2));
  if (args.error) {
    process.stderr.write(`${args.error}\n\n${HELP}`);
    process.exitCode = 1;
    return;
  }
  if (args.cmd === 'help') return void process.stdout.write(HELP);
  if (args.cmd === 'version') return void process.stdout.write(`${version}\n`);

  const tty = Boolean(process.stdout.isTTY);
  const color = tty && !process.env.NO_COLOR && process.env.TERM !== 'dumb';
  // The racer needs an 80 x 24 terminal; smaller ones get the plain version.
  const fits = args.demo !== 'racer' || ((process.stdout.columns ?? 0) >= 80 && (process.stdout.rows ?? 0) >= 24);
  const animate = tty && !args.fast && fits;
  if (tty && !args.fast && !fits) process.stdout.write('This terminal is smaller than 80 x 24, so here is the plain version.\n');
  process.on('SIGINT', () => {
    if (animate) process.stdout.write('\x1b[?25h\n');
    process.exit(130);
  });
  const [lib, { runDemo }] = await Promise.all([import('../dist/index.js'), import('./demo.js')]);
  await runDemo(lib, { demo: args.demo, seed: args.seed, gens: args.gens, animate, color });
}

main();
