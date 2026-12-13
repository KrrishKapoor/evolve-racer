// A tiny top-down racer for `npx neuroevolve demo`: a closed track, ray sensors and simple car physics.
// Plain JS, no terminal code, so it can be tested on its own. The world is 760 x 360 units; one terminal
// cell is 10 x 20 units, because terminal cells are about twice as tall as they are wide.

export const WORLD_W = 760;
export const WORLD_H = 360;
export const HALF_WIDTH = 30;
export const DT = 1 / 30;
export const MAX_TIME = 24; // seconds per generation
export const RAY_ANGLES = [-1.2, -0.5, 0, 0.5, 1.2];
export const LAYERS = [RAY_ANGLES.length + 1, 8, 2];
const RAY_RANGE = 170;
const TOP_SPEED = 380, ACCEL = 240, BRAKE = 480, DRAG = 0.15, MAX_YAW = 3.5, GRIP = 480;
const STALL_TIME = 2, STALL_GAIN = 40, BACKWARD = 30;

// Control points of the loop, clockwise on screen (y grows downward).
const CONTROL = [
  [180, 52], [330, 52], [395, 110], [450, 52], [610, 52], [700, 115], [705, 225],
  [640, 305], [470, 308], [385, 250], [300, 308], [130, 305], [60, 230], [70, 115],
];

/** Builds the centreline (Catmull-Rom through CONTROL), its cumulative length and the wall segments. */
export function createTrack(samples = 14) {
  const P = CONTROL, m = P.length;
  const xs = [], ys = [];
  for (let i = 0; i < m; i++) {
    const p0 = P[(i - 1 + m) % m], p1 = P[i], p2 = P[(i + 1) % m], p3 = P[(i + 2) % m];
    for (let k = 0; k < samples; k++) {
      const t = k / samples, t2 = t * t, t3 = t2 * t;
      const f = (a, b, c, d) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      xs.push(f(p0[0], p1[0], p2[0], p3[0]));
      ys.push(f(p0[1], p1[1], p2[1], p3[1]));
    }
  }
  const n = xs.length;
  const cx = Float64Array.from(xs), cy = Float64Array.from(ys);
  const cum = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    cum[i + 1] = cum[i] + Math.hypot(cx[j] - cx[i], cy[j] - cy[i]);
  }
  // Walls: the centreline offset by HALF_WIDTH on each side, along the averaged normal.
  const walls = [];
  const side = (sign) => {
    const px = [], py = [];
    for (let i = 0; i < n; i++) {
      const a = (i - 1 + n) % n, b = (i + 1) % n;
      const dx = cx[b] - cx[a], dy = cy[b] - cy[a], len = Math.hypot(dx, dy) || 1;
      px.push(cx[i] - (dy / len) * HALF_WIDTH * sign);
      py.push(cy[i] + (dx / len) * HALF_WIDTH * sign);
    }
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      walls.push(px[i], py[i], px[j], py[j]);
    }
  };
  side(1);
  side(-1);
  return {
    n, cx, cy, cum, length: cum[n], walls,
    startX: cx[0], startY: cy[0], startAngle: Math.atan2(cy[1] - cy[0], cx[1] - cx[0]),
  };
}

/** Squared distance from (x, y) to the centreline segment s. */
export function segDist2(track, x, y, s) {
  const j = s + 1 === track.n ? 0 : s + 1;
  const ax = track.cx[s], ay = track.cy[s];
  const ex = track.cx[j] - ax, ey = track.cy[j] - ay;
  const l2 = ex * ex + ey * ey;
  let t = l2 > 0 ? ((x - ax) * ex + (y - ay) * ey) / l2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const dx = ax + ex * t - x, dy = ay + ey * t - y;
  return { d2: dx * dx + dy * dy, t };
}

/**
 * Runs `count` cars in lockstep. `think(i, inputs)` returns [steer, throttle] in -1..1.
 * Call step() until done; each car carries x, y, angle, alive, progress (0..1 of a lap) and lapTime.
 */
export function createRace(lib, track, count, think) {
  const cast = lib.createRaycaster(track.walls, { angles: RAY_ANGLES, range: RAY_RANGE, cellSize: 40 });
  const rays = new Float32Array(RAY_ANGLES.length);
  const inputs = new Float32Array(LAYERS[0]);
  const L = track.length, n = track.n;
  const cars = Array.from({ length: count }, () => ({
    x: track.startX, y: track.startY, angle: track.startAngle, speed: 0,
    alive: true, crashed: false, seg: 0, lap: 0, dist: 0, best: 0, mark: 0, markTime: 0, lapTime: 0,
    get progress() { return Math.min(1, Math.max(0, this.best / L)); },
  }));
  let time = 0;
  let running = count;

  const step = () => {
    if (running === 0) return false;
    time += DT;
    for (let i = 0; i < count; i++) {
      const c = cars[i];
      if (!c.alive) continue;
      cast(c.x, c.y, c.angle, rays);
      inputs.set(rays);
      inputs[RAY_ANGLES.length] = c.speed / TOP_SPEED;
      const out = think(i, inputs);
      const steer = out[0], throttle = out[1];
      let v = c.speed + (throttle >= 0 ? throttle * ACCEL : throttle * BRAKE) * DT;
      v -= v * DRAG * DT;
      v = Math.min(TOP_SPEED, Math.max(0, v));
      const maxYaw = v > 1 ? Math.min(MAX_YAW, GRIP / v) : MAX_YAW;
      c.angle += Math.max(-maxYaw, Math.min(maxYaw, steer * MAX_YAW)) * DT;
      c.speed = v;
      c.x += Math.cos(c.angle) * v * DT;
      c.y += Math.sin(c.angle) * v * DT;

      // Walk to the nearest centreline segment; count wraps past segment 0 as laps.
      let s = c.seg, lap = c.lap, here = segDist2(track, c.x, c.y, s);
      for (;;) {
        const nx = s + 1 === n ? 0 : s + 1, ahead = segDist2(track, c.x, c.y, nx);
        if (ahead.d2 < here.d2) { if (nx === 0) lap++; s = nx; here = ahead; continue; }
        const pv = s === 0 ? n - 1 : s - 1, behind = segDist2(track, c.x, c.y, pv);
        if (behind.d2 < here.d2) { if (s === 0) lap--; s = pv; here = behind; continue; }
        break;
      }
      c.seg = s; c.lap = lap;
      c.dist = lap * L + track.cum[s] + (track.cum[s + 1] - track.cum[s]) * here.t;
      if (here.d2 > (HALF_WIDTH - 3) ** 2) { c.alive = false; c.crashed = true; running--; continue; }
      if (c.dist > c.best) c.best = c.dist;
      if (c.best >= L) { c.lapTime = time; c.alive = false; running--; continue; }
      if (c.dist >= c.mark + STALL_GAIN) { c.mark = c.dist; c.markTime = time; }
      if (c.dist < c.best - BACKWARD || time - c.markTime > STALL_TIME) { c.alive = false; running--; continue; }
    }
    if (time >= MAX_TIME) {
      for (const c of cars) if (c.alive) { c.alive = false; running--; }
    }
    return running > 0;
  };

  return {
    cars, step,
    get time() { return time; },
    get running() { return running; },
    /** Fitness: lap progress, plus a bonus for finishing that grows with lap speed. */
    scores: () => cars.map((c) => c.progress * 100 + (c.lapTime ? (MAX_TIME - c.lapTime) * 10 : 0)),
  };
}
