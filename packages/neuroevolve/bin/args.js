// Argument parsing for the neuroevolve CLI, split out so tests can import it without running anything.
const DEMOS = ['racer', 'cartpole'];

export function parseArgs(argv) {
  const [cmd, ...rest] = argv;
  if (cmd === undefined || cmd === 'help' || cmd === '--help' || cmd === '-h') return { cmd: 'help' };
  if (cmd === '--version' || cmd === '-v') return { cmd: 'version' };
  if (cmd !== 'demo') return { error: `Unknown command: ${cmd}` };
  const opts = { cmd: 'demo', demo: 'racer', fast: false };
  if (rest.length && !rest[0].startsWith('-')) {
    const name = rest.shift();
    if (!DEMOS.includes(name)) return { error: `Unknown demo: ${name} (try ${DEMOS.join(' or ')})` };
    opts.demo = name;
  }
  for (let i = 0; i < rest.length; i++) {
    const [flag, inline] = rest[i].split('=', 2);
    if (flag === '--help' || flag === '-h') return { cmd: 'help' };
    if (flag === '--fast' && inline === undefined) { opts.fast = true; continue; }
    if (flag !== '--seed' && flag !== '--gens') return { error: `Unknown option: ${rest[i]}` };
    const raw = inline ?? rest[++i];
    const n = Number(raw);
    const gens = flag === '--gens';
    if (raw === undefined || raw === '' || !Number.isInteger(n) || n < (gens ? 1 : 0) || n > (gens ? 500 : 2 ** 31 - 1)) {
      return { error: `${flag} needs a whole number${gens ? ' from 1 to 500' : ''}, got ${raw ?? 'nothing'}` };
    }
    opts[flag.slice(2)] = n;
  }
  return opts;
}
