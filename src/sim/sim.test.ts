import { expect, test } from 'vitest';
import { createDriver, createSimulation, GRIP, TOP_SPEED } from './sim';
import { PRESETS } from './presets';
import { CAR_WIDTH, DT, GENOME_SIZE, NEURON_COUNT, RAY_COUNT, type GenerationStats } from './types';

const track = PRESETS[0].track;

test('physics: speed bounded and yaw rate never exceeds grip / speed', () => {
  const d = createDriver(track, 1);
  const g = new Float32Array(GENOME_SIZE);
  g[GENOME_SIZE - 2] = 5; // steer hard right
  g[GENOME_SIZE - 1] = 5; // full throttle
  const c = d.cars;
  c.x[0] = track.startX; c.y[0] = track.startY; c.angle[0] = track.startAngle;
  c.speed[0] = TOP_SPEED; c.alive[0] = 1;
  const rays = new Float32Array(RAY_COUNT), act = new Float32Array(NEURON_COUNT);
  let time = 0;
  for (let s = 0; s < 120 && c.alive[0]; s++) {
    const a0 = c.angle[0];
    d.stepCar(0, g, 0, time, rays, act);
    time += DT;
    const v = c.speed[0];
    expect(v).toBeGreaterThanOrEqual(0);
    expect(v).toBeLessThanOrEqual(TOP_SPEED);
    expect(Math.abs(c.angle[0] - a0) / DT).toBeLessThanOrEqual(GRIP / v + 1e-3);
  }
  expect(c.alive[0]).toBe(0); // understeered into the wall
});

test('alive cars stay inside the track; crashed cars fade', () => {
  const sim = createSimulation(track, { population: 200, seed: 3 });
  const limit = track.halfWidth - CAR_WIDTH / 2;
  for (let s = 0; s < 600; s++) {
    sim.step();
    const snap = sim.snapshot();
    expect(snap.alive).toBeLessThanOrEqual(snap.count);
    if (s % 20 !== 0) continue;
    for (let i = 0; i < snap.count; i++) {
      expect(Number.isFinite(snap.x[i])).toBe(true);
      expect(snap.fade[i]).toBeGreaterThanOrEqual(0);
      expect(snap.fade[i]).toBeLessThanOrEqual(1);
      if (snap.fade[i] < 1) continue;
      let best = Infinity;
      for (let j = 0; j < track.n; j++) {
        const k = (j + 1) % track.n;
        const ex = track.cx[k] - track.cx[j], ey = track.cy[k] - track.cy[j];
        const u = Math.max(0, Math.min(1, ((snap.x[i] - track.cx[j]) * ex + (snap.y[i] - track.cy[j]) * ey) / (ex * ex + ey * ey)));
        best = Math.min(best, Math.hypot(track.cx[j] + ex * u - snap.x[i], track.cy[j] + ey * u - snap.y[i]));
      }
      expect(best).toBeLessThanOrEqual(limit + 1);
    }
  }
});

function run(seed: number, gens: number, population = 150): GenerationStats[] {
  const sim = createSimulation(track, { population, seed });
  const out: GenerationStats[] = [];
  while (out.length < gens) { const s = sim.step(); if (s) out.push(s); }
  return out;
}

test('determinism: same seed gives identical stats', () => {
  const a = run(11, 3), b = run(11, 3), c = run(12, 3);
  const key = (s: GenerationStats[]) => s.map((x) => [x.bestFitness, x.meanFitness, x.bestLap, x.bestLine.length].join(',')).join('|');
  expect(key(a)).toBe(key(b));
  expect(key(a)).not.toBe(key(c));
});

test('stagnation triggers fresh random immigrants while preserving elite champion', () => {
  // Tiny population on Citadel stagnates quickly; verify after 5 flat generations the tail
  // genome receives a fresh random draw (far from elite 0) while elite 0 remains unchanged.
  const citadel = PRESETS.find((p) => p.id === 'citadel')!.track;
  const sim = createSimulation(citadel, { population: 8, seed: 13 });
  let best = -Infinity;
  let flat = 0;
  let prevElite = new Float32Array(GENOME_SIZE);
  let sawImmigrant = false;
  for (let gen = 0; gen < 60; gen++) {
    let stats: GenerationStats | null = null;
    while (!stats) stats = sim.step();
    if (stats.bestFitness > best + 1e-6) {
      best = stats.bestFitness;
      flat = 0;
    } else {
      flat++;
    }
    sim.inspect(0);
    const elite = new Float32Array(sim.snapshot().detail!.genome);
    if (flat > 0) expect(elite).toEqual(prevElite);
    prevElite = elite;
    if (flat >= 5) {
      // Tail slot (index pop - 1) is an immigrant: check it differs substantially from elite 0.
      sim.inspect(sim.population - 1);
      const tail = sim.snapshot().detail!.genome;
      let diffCount = 0;
      for (let i = 0; i < GENOME_SIZE; i++) if (Math.abs(tail[i] - elite[i]) > 1e-4) diffCount++;
      // A normal mutated clone alters ~10% (~14) of genes; a fresh random genome alters virtually all 140.
      expect(diffCount).toBeGreaterThan(GENOME_SIZE * 0.8);
      sawImmigrant = true;
      break;
    }
  }
  expect(sawImmigrant).toBe(true);
});

test('inspect and pick', () => {
  const sim = createSimulation(track, { population: 50, seed: 1 });
  for (let s = 0; s < 30; s++) sim.step();
  const snap = sim.snapshot();
  expect(snap.detail).toBeNull();
  const i = sim.pick(snap.x[7], snap.y[7], 5);
  expect(i).toBeGreaterThanOrEqual(0);
  expect(sim.pick(-1e5, -1e5, 10)).toBe(-1);
  sim.inspect(i);
  sim.step();
  const d = sim.snapshot().detail!;
  expect(d.index).toBe(i);
  expect(d.genome.length).toBe(GENOME_SIZE);
  expect(d.activations.length).toBe(NEURON_COUNT);
  sim.inspect(-1);
  expect(sim.snapshot().detail).toBeNull();
});

test('a crashed inspected car reports zero speed and stays in place while fading', () => {
  const sim = createSimulation(track, { population: 200, seed: 3 });
  for (let s = 0; s < 30; s++) sim.step();
  const moving: number[] = [];
  for (let i = 0; i < sim.population; i++) {
    sim.inspect(i);
    if (sim.snapshot().detail!.speed > 0.05) moving.push(i);
  }
  expect(moving.length).toBeGreaterThan(0);
  for (let s = 0; s < 90; s++) {
    expect(sim.step()).toBeNull();
    const snap = sim.snapshot();
    const crashed = moving.find((i) => snap.fade[i] > 0 && snap.fade[i] < 1);
    if (crashed === undefined) continue;
    sim.inspect(crashed);
    const { x, y, speed, alive } = sim.snapshot().detail!;
    expect(alive).toBe(false);
    expect(speed).toBe(0);
    const fade = snap.fade[crashed];
    for (let i = 0; i < 4; i++) expect(sim.step()).toBeNull();
    expect(sim.snapshot().detail).toMatchObject({ x, y, speed: 0, alive: false });
    expect(sim.snapshot().fade[crashed]).toBeLessThan(fade);
    return;
  }
  throw new Error('expected a moving car to crash');
});

test.each([1, 7, 42])('early non-lapping generations cull crawlers without waiting twenty seconds (seed %s)', (seed) => {
  const sim = createSimulation(track, { population: 1000, seed });
  let steps = 0, generation = 0;
  while (generation < 3) {
    steps++;
    const s = sim.step();
    if (s) {
      // A generation that completes a full lap legitimately runs up to firstLap * 1.25;
      // non-lapping early generations should cull crawlers well under 20s.
      if (s.bestLap === 0) expect(steps * DT).toBeLessThan(15);
      generation++;
      steps = 0;
    }
  }
});

test('rolling pace check keeps cautious cornering drivers alive while still culling crawlers', () => {
  const oval = PRESETS.find((p) => p.id === 'oval')!.track;
  const runConstantThrottle = (bias: number, seconds: number) => {
    const d = createDriver(oval, 1);
    const g = new Float32Array(GENOME_SIZE);
    g[GENOME_SIZE - 1] = bias; // output throttle = tanh(bias)
    const c = d.cars;
    c.x[0] = oval.startX; c.y[0] = oval.startY; c.angle[0] = oval.startAngle;
    c.alive[0] = 1; c.fade[0] = 1;
    const rays = new Float32Array(RAY_COUNT), act = new Float32Array(NEURON_COUNT);
    let t = 0;
    while (c.alive[0] && t < seconds) {
      d.stepCar(0, g, 0, t, rays, act);
      t += DT;
    }
    return { alive: c.alive[0] === 1, time: t, maxProgress: c.maxProgress[0] };
  };

  // Zero-throttle car stalls and is culled right after STALL_TIME (~2.5s).
  const stalled = runConstantThrottle(0, 5);
  expect(stalled.alive).toBe(false);
  expect(stalled.time).toBeGreaterThanOrEqual(2.4);
  expect(stalled.time).toBeLessThan(3);

  // A cautious car accelerating gently (avg speed ~90 u/s < old 120 u/s MIN_PACE cutoff)
  // survives past the old 1.5s PACE_GRACE cutoff until it reaches the corner wall naturally.
  const cautious = runConstantThrottle(0.28, 3.2);
  expect(cautious.time).toBeGreaterThan(2.5);
  expect(cautious.maxProgress).toBeGreaterThan(200);
});

test('inspected car reports distinct driving, crashed, and stalled statuses', () => {
  const sim = createSimulation(track, { population: 200, seed: 3 });
  sim.inspect(0);
  expect(sim.snapshot().detail!.status).toBe('driving');
  let sawCrashed = false, sawStalled = false;
  for (let s = 0; s < 240 && !(sawCrashed && sawStalled); s++) {
    if (sim.step()) break;
    if (s % 10 !== 0) continue;
    const snap = sim.snapshot();
    for (let i = 0; i < snap.count; i++) {
      if (snap.fade[i] >= 1) continue;
      sim.inspect(i);
      const st = sim.snapshot().detail!.status;
      if (st === 'crashed') sawCrashed = true;
      if (st === 'stalled') sawStalled = true;
      if (sawCrashed && sawStalled) break;
    }
  }
  expect(sawCrashed).toBe(true);
  expect(sawStalled).toBe(true);
});

test('wall collision on finish-crossing step marks car crashed without awarding a lap', () => {
  const oval = PRESETS.find((p) => p.id === 'oval')!.track;
  const d = createDriver(oval, 1);
  const g = new Float32Array(GENOME_SIZE);
  g[GENOME_SIZE - 1] = 5; // full throttle
  const c = d.cars;
  const lastSeg = oval.n - 1;
  // Place car ~2 units before finish, near the outer wall, angled outward so it both crosses L
  // and hits the wall in the same step (~6.67 units travel at TOP_SPEED).
  const dx = oval.cx[0] - oval.cx[lastSeg], dy = oval.cy[0] - oval.cy[lastSeg];
  const segLen = Math.hypot(dx, dy);
  const tx = dx / segLen, ty = dy / segLen;
  const ux = -ty, uy = tx;
  const limit = oval.halfWidth - CAR_WIDTH / 2;
  c.x[0] = oval.cx[0] - tx * 2 + ux * (limit - 0.5);
  c.y[0] = oval.cy[0] - ty * 2 + uy * (limit - 0.5);
  c.angle[0] = Math.atan2(dy, dx) + 0.35;
  c.speed[0] = TOP_SPEED;
  c.alive[0] = 1; c.fade[0] = 1; c.seg[0] = lastSeg; c.lap[0] = 0;
  c.progress[0] = oval.length - 2; c.maxProgress[0] = oval.length - 2;
  const rays = new Float32Array(RAY_COUNT), act = new Float32Array(NEURON_COUNT);
  d.stepCar(0, g, 0, 5, rays, act);
  expect(c.progress[0]).toBeGreaterThanOrEqual(oval.length);
  expect(c.alive[0]).toBe(0);
  expect(c.deadReason[0]).toBe(1);
  expect(c.lapTime[0]).toBe(0);
});

test('inspected car refreshes rays/activations at generation spawn and keeps dead speed input at 0', () => {
  const sim = createSimulation(track, { population: 120, seed: 3 });
  sim.inspect(0);
  // Step until car 0 dies or generation ends; verify consistent speed input whenever dead.
  let checkedDead = false;
  let genStats: GenerationStats | null = null;
  while (!genStats) {
    genStats = sim.step();
    const d = sim.snapshot().detail!;
    if (!d.alive && !checkedDead) {
      expect(d.speed).toBe(0);
      expect(d.activations[RAY_COUNT]).toBe(0);
      // Re-inspecting a dead car keeps speed input at 0 too.
      sim.inspect(d.index);
      expect(sim.snapshot().detail!.activations[RAY_COUNT]).toBe(0);
      checkedDead = true;
    }
  }
  // Right after generation spawn (time === 0), inspected detail must reflect spawn pose (speed 0, not prior gen).
  const spawned = sim.snapshot();
  expect(spawned.time).toBe(0);
  expect(spawned.detail!.alive).toBe(true);
  expect(spawned.detail!.speed).toBe(0);
  expect(spawned.detail!.activations[RAY_COUNT]).toBe(0);
  expect(spawned.detail!.x).toBeCloseTo(track.startX, 4);
  expect(spawned.detail!.y).toBeCloseTo(track.startY, 4);
});

test('live leader advancing past prior frontier is not cut off behind a crashed champion (Meridian 120 cars)', () => {
  // Reproduces QA1 finding: on Meridian seed 1 pop 120, a live survivor past the prior frontier
  // must not be cut off by endAt just because a crashed champion had slightly higher progress.
  const sim = createSimulation(track, { population: 120, seed: 1 });
  let prevFrontier = 0;
  const replayTo = (genome: Float32Array, targetTime: number) => {
    const d = createDriver(track, 1);
    const c = d.cars;
    c.x[0] = track.startX; c.y[0] = track.startY; c.angle[0] = track.startAngle;
    c.alive[0] = 1; c.fade[0] = 1;
    const rays = new Float32Array(RAY_COUNT), act = new Float32Array(NEURON_COUNT);
    let t = 0;
    while (c.alive[0] && t < targetTime) {
      d.stepCar(0, genome, 0, t, rays, act);
      t += DT;
    }
    return { alive: c.alive[0] === 1, maxProgress: c.maxProgress[0] };
  };
  const leaderGenome = new Float32Array(GENOME_SIZE);
  for (let gen = 0; gen < 14; gen++) {
    let hasLeader = false;
    let prevTime = 0;
    for (;;) {
      const stats = sim.step();
      if (stats) {
        if (stats.bestLap === 0 && hasLeader && prevTime < 29) {
          const r = replayTo(leaderGenome, prevTime + DT + 1e-6);
          if (r.alive) {
            // If cut off alive by endAt, the live leader must NOT have been past the prior frontier.
            expect(r.maxProgress).toBeLessThanOrEqual(prevFrontier + 1e-3);
          }
        }
        prevFrontier = Math.max(prevFrontier, stats.bestProgress * track.length);
        break;
      }
      const snap = sim.snapshot();
      prevTime = snap.time;
      if (snap.leader >= 0) {
        sim.inspect(snap.leader);
        leaderGenome.set(sim.snapshot().detail!.genome);
        hasLeader = true;
      }
    }
  }
});

test('post-first-lap grace keeps the generation open until 1.25x firstLap while other cars are still driving', () => {
  const oval = PRESETS.find((p) => p.id === 'oval')!.track;
  const sim = createSimulation(oval, { population: 600, seed: 1 });
  let firstLap = 0;
  let elapsed = 0;
  for (;;) {
    const stats = sim.step();
    elapsed += DT;
    if (stats) {
      if (stats.bestLap > 0) {
        firstLap = stats.bestLap;
        // Generation runs past the old 1.15x cutoff and stops by 1.25x + one step (unless all cars died earlier).
        expect(elapsed).toBeGreaterThan(firstLap * 1.15);
        expect(elapsed).toBeLessThanOrEqual(firstLap * 1.25 + DT * 2);
        return;
      }
      elapsed = 0;
    }
  }
});

test('a generation ends on the step its last driving car finishes, not after the grace', () => {
  // Regression: a lone survivor used to cross the line and keep lapping for another 25% of
  // its lap time before the reset. Oval, 60 cars, seed 7: in generation 2 every other car is
  // out by the time the first finisher crosses, so nothing is left to wait for.
  const oval = PRESETS.find((p) => p.id === 'oval')!.track;
  const sim = createSimulation(oval, { population: 60, seed: 7 });
  let elapsed = 0;
  for (;;) {
    const stats = sim.step();
    elapsed += DT;
    if (!stats) continue;
    if (stats.generation === 2) {
      expect(stats.bestLap).toBeGreaterThan(0);
      expect(elapsed - stats.bestLap).toBeGreaterThanOrEqual(0);
      expect(elapsed - stats.bestLap).toBeLessThan(DT * 1.01);
      return;
    }
    elapsed = 0;
  }
});

test('a finished car parks past the line, stays the leader and counted, and reports finished', () => {
  const oval = PRESETS.find((p) => p.id === 'oval')!.track;
  const sim = createSimulation(oval, { population: 60, seed: 1 });
  let parked = -1, px = 0, py = 0, pa = 0, checks = 0;
  for (let n = 0; n < 400000 && checks < 30; n++) {
    if (sim.step()) { parked = -1; continue; } // that generation ended before we saw enough; try the next
    const snap = sim.snapshot();
    if (parked < 0) {
      if (snap.leader < 0) continue;
      sim.inspect(snap.leader);
      const d = sim.snapshot().detail!;
      if (d.status !== 'finished') continue;
      parked = snap.leader;
      px = snap.x[parked]; py = snap.y[parked]; pa = snap.angle[parked];
      expect(d.alive).toBe(true);
      expect(d.speed).toBe(0);
      // Its controls are at rest, and the HUD's best lap already includes its time.
      expect([d.activations[NEURON_COUNT - 2], d.activations[NEURON_COUNT - 1]]).toEqual([0, 0]);
      expect(snap.bestLap).toBeGreaterThan(0);
      continue;
    }
    const d = snap.detail!;
    expect(d.index).toBe(parked);
    expect(d.status).toBe('finished');
    expect(snap.leader).toBe(parked);
    expect([snap.x[parked], snap.y[parked], snap.angle[parked]]).toEqual([px, py, pa]);
    expect(snap.fade[parked]).toBe(1);
    expect(snap.alive).toBeGreaterThanOrEqual(2); // the parked finisher plus a car still driving
    checks++;
  }
  expect(checks).toBe(30);
});

test('straggler cutoff does not kill an exploring leader pushing past the frontier', () => {
  // On Meridian with 1000 cars (few = 10), verify that before the first lap:
  // 1) a leader advancing past the previous frontier keeps running well beyond FEW_GRACE (2s)
  //    after fewer than 10 cars remain alive, and
  // 2) no generation ends via straggler cutoff while a frontier-pushing leader is still alive.
  const sim = createSimulation(track, { population: 1000, seed: 1 });
  const few = 10;
  let extendedPastGrace = false;
  let prevFrontier = 0;

  const replayTo = (genome: Float32Array, targetTime: number): { alive: boolean; maxProgress: number } => {
    const d = createDriver(track, 1);
    const c = d.cars;
    c.x[0] = track.startX; c.y[0] = track.startY; c.angle[0] = track.startAngle;
    c.speed[0] = 0; c.alive[0] = 1; c.fade[0] = 1;
    const rays = new Float32Array(RAY_COUNT), act = new Float32Array(NEURON_COUNT);
    let t = 0;
    while (c.alive[0] && t < targetTime) {
      d.stepCar(0, genome, 0, t, rays, act);
      t += DT;
    }
    return { alive: c.alive[0] === 1, maxProgress: c.maxProgress[0] };
  };

  const leaderGenome = new Float32Array(GENOME_SIZE);
  for (let gen = 0; gen < 12; gen++) {
    let fewAt = -1;
    let hasLeader = false;
    let prevTime = 0;
    for (;;) {
      const stats = sim.step();
      if (stats) {
        if (stats.bestLap === 0 && stats.bestProgress < 0.9 && stats.bestProgress * track.length > prevFrontier + 1 && hasLeader && prevTime < 29) {
          // If the generation ended via endAt while a car was still alive, that car must be a
          // trailing straggler behind an already-dead champion, never the frontier-pushing leader.
          const r = replayTo(leaderGenome, prevTime + DT + 1e-6);
          if (r.alive) expect(r.maxProgress).toBeLessThan(stats.bestProgress * track.length - 1);
        }
        if (stats.bestLap > 0) {
          expect(extendedPastGrace).toBe(true);
          return;
        }
        prevFrontier = Math.max(prevFrontier, stats.bestProgress * track.length);
        break;
      }
      const snap = sim.snapshot();
      prevTime = snap.time;
      if (snap.leader >= 0) {
        sim.inspect(snap.leader);
        leaderGenome.set(sim.snapshot().detail!.genome);
        hasLeader = true;
      }
      if (snap.alive < few) {
        if (fewAt < 0) fewAt = snap.time;
        else if (snap.time - fewAt > 2.2) extendedPastGrace = true;
      }
    }
  }
  expect(extendedPastGrace).toBe(true);
});

test('evolution finishes a lap and keeps improving (Meridian, 1000 cars)', () => {
  const stats = run(1, 20, 1000);
  const firstLap = stats.findIndex((s) => s.bestLap > 0);
  expect(firstLap).toBeGreaterThanOrEqual(0);
  expect(firstLap).toBeLessThan(15);
  for (let g = 1; g < stats.length; g++) expect(stats[g].bestFitness).toBeGreaterThanOrEqual(stats[g - 1].bestFitness - 1e-6);
  expect(stats[19].bestLapEver).toBeLessThan(stats[firstLap].bestLap);
  expect(stats[19].bestLine.length % 3).toBe(0);
}, 60000);

test('evolved line beats the best possible centreline lap (Oval, 600 cars)', async () => {
  const { centrelineLapTime } = await import('./line');
  const oval = PRESETS.find((p) => p.id === 'oval')!.track;
  const sim = createSimulation(oval, { population: 600, seed: 1 });
  let last: GenerationStats | null = null;
  while (!last || last.generation < 20) last = sim.step() ?? last;
  expect(last.bestLapEver).toBeGreaterThan(0);
  expect(last.bestLapEver).toBeLessThan(centrelineLapTime(oval));
}, 120000);

test('stalled cars are marked as such and fade more slowly than crashed ones', () => {
  const sim = createSimulation(track, { population: 300, seed: 3 });
  let stalled = -1, crashed = -1;
  for (let n = 0; n < 20000 && (stalled < 0 || crashed < 0); n++) {
    if (sim.step()) { stalled = crashed = -1; continue; }
    const snap = sim.snapshot();
    for (let i = 0; i < snap.count; i++) {
      // Just went out this step.
      if (snap.fade[i] < 1 && snap.fade[i] > 0.95) {
        if (snap.reason[i] === 2 && stalled < 0) stalled = i;
        if (snap.reason[i] === 1 && crashed < 0) crashed = i;
      }
    }
  }
  expect(stalled).toBeGreaterThanOrEqual(0);
  expect(crashed).toBeGreaterThanOrEqual(0);
  // Crashed cars fade in 0.5 s, stalled ones in 1.2 s: after 0.6 s only the stalled mark is still fading.
  const start = sim.snapshot();
  const fs0 = start.fade[stalled];
  for (let k = 0; k < Math.round(0.6 / DT); k++) if (sim.step()) return; // generation ended first: nothing more to check
  const snap = sim.snapshot();
  expect(snap.reason[stalled]).toBe(2);
  expect(snap.fade[stalled]).toBeGreaterThan(0);
  expect(snap.fade[stalled]).toBeLessThan(fs0);
  expect(snap.reason[crashed]).toBe(1);
  expect(snap.fade[crashed]).toBe(0);
});
