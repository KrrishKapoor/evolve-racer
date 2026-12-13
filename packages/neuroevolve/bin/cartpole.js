// Cart-pole with a moving target: push the cart left or right to keep the pole upright
// AND park the cart under a target that jumps every few seconds. Wind gusts shove it around.
// Plain JS so the same file runs in Node and in the browser. Used by `npx neuroevolve demo` and examples/cartpole.
const GRAVITY = 9.8, CART = 1, POLE = 0.1, HALF_LEN = 0.5, FORCE = 10, DT = 0.02;
export const MAX_STEPS = 1000;
export const TRACK = 2.4; // the cart falls off past +-TRACK
export const MAX_ANGLE = 0.21; // about 12 degrees
const GUST = 6; // newtons
const TARGET_EVERY = 250; // steps between target jumps

export function createCartPole(rng) {
  return {
    rng,
    x: (rng() - 0.5) * 2, v: 0, a: (rng() - 0.5) * 0.2, w: 0,
    target: (rng() - 0.5) * 3, steps: 0, score: 0, done: false,
  };
}

/** Network inputs, about -1..1: distance to target, velocity, angle, angular velocity. */
export function observe(s, out = new Float32Array(4)) {
  out[0] = (s.x - s.target) / TRACK; out[1] = s.v / 2; out[2] = s.a / MAX_ANGLE; out[3] = s.w / 2;
  return out;
}

/** push is -1..1 (the network's tanh output). Adds up to 1 point per step for staying close to the target. */
export function step(s, push) {
  const f = Math.max(-1, Math.min(1, push)) * FORCE + (s.rng() - 0.5) * GUST;
  const cos = Math.cos(s.a), sin = Math.sin(s.a), total = CART + POLE;
  const tmp = (f + POLE * HALF_LEN * s.w * s.w * sin) / total;
  const alpha = (GRAVITY * sin - cos * tmp) / (HALF_LEN * (4 / 3 - (POLE * cos * cos) / total));
  const acc = tmp - (POLE * HALF_LEN * alpha * cos) / total;
  s.x += DT * s.v; s.v += DT * acc; s.a += DT * s.w; s.w += DT * alpha;
  s.steps++;
  if (s.steps % TARGET_EVERY === 0) s.target = (s.rng() - 0.5) * 3;
  s.done = Math.abs(s.x) > TRACK || Math.abs(s.a) > MAX_ANGLE || s.steps >= MAX_STEPS;
  if (!s.done || s.steps >= MAX_STEPS) s.score += Math.max(0, 1 - Math.abs(s.x - s.target) / 1.5);
}
