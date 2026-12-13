export interface RaycasterOptions {
  /** Ray directions relative to the heading, radians. Example: [-0.8, 0, 0.8]. */
  angles: readonly number[];
  /** Ray length in world units. Readings are distance / range, so 1 means nothing was hit. */
  range: number;
  /** Spatial grid cell size in world units. Default 32. Around the typical wall length works well. */
  cellSize?: number;
}

/** Fills `out` with one reading per angle: 0 = touching a wall, 1 = clear for the whole range. */
export type Raycast = (x: number, y: number, heading: number, out: Float32Array) => void;

/**
 * Builds a fast 2D ray caster over static wall segments, the usual "distance sensors" input
 * for neuroevolution agents. `walls` is flat: x0, y0, x1, y1 for each segment.
 *
 * Segments are binned into a uniform grid and each ray walks the cells it crosses (DDA),
 * so the cost depends on ray length, not on how many walls there are.
 */
export function createRaycaster(walls: ArrayLike<number>, options: RaycasterOptions): Raycast {
  const CELL = options.cellSize ?? 32;
  const range = options.range;
  if (!(range > 0)) throw new Error('neuroevolve: raycaster range must be positive');
  if (!(CELL > 0)) throw new Error('neuroevolve: raycaster cellSize must be positive');
  if (walls.length % 4 !== 0) throw new Error('neuroevolve: walls must be flat x0, y0, x1, y1 groups');
  const segCount = walls.length / 4;
  const rayCount = options.angles.length;
  const sx = new Float32Array(segCount), sy = new Float32Array(segCount);
  const sdx = new Float32Array(segCount), sdy = new Float32Array(segCount);
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let s = 0; s < segCount; s++) {
    const x0 = walls[4 * s], y0 = walls[4 * s + 1], x1 = walls[4 * s + 2], y1 = walls[4 * s + 3];
    sx[s] = x0; sy[s] = y0; sdx[s] = x1 - x0; sdy[s] = y1 - y0;
    minX = Math.min(minX, x0, x1); maxX = Math.max(maxX, x0, x1);
    minY = Math.min(minY, y0, y1); maxY = Math.max(maxY, y0, y1);
  }
  if (segCount === 0) { minX = minY = 0; maxX = maxY = 1; }
  const ox = minX - CELL, oy = minY - CELL;
  const cols = Math.ceil((maxX - ox) / CELL) + 2;
  const rows = Math.ceil((maxY - oy) / CELL) + 2;
  const cellCount = cols * rows;

  // Two passes into a CSR layout: count, then fill.
  const start = new Int32Array(cellCount + 1);
  const forEachCell = (s: number, fn: (c: number) => void) => {
    const x0 = sx[s], y0 = sy[s], x1 = x0 + sdx[s], y1 = y0 + sdy[s];
    const c0 = Math.floor((Math.min(x0, x1) - ox) / CELL), c1 = Math.floor((Math.max(x0, x1) - ox) / CELL);
    const r0 = Math.floor((Math.min(y0, y1) - oy) / CELL), r1 = Math.floor((Math.max(y0, y1) - oy) / CELL);
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) fn(r * cols + c);
  };
  for (let s = 0; s < segCount; s++) forEachCell(s, (c) => start[c + 1]++);
  for (let c = 0; c < cellCount; c++) start[c + 1] += start[c];
  const items = new Int32Array(start[cellCount]);
  const fill = start.slice(0, cellCount);
  for (let s = 0; s < segCount; s++) forEachCell(s, (c) => { items[fill[c]++] = s; });

  const rayCos = Float64Array.from(options.angles, Math.cos), raySin = Float64Array.from(options.angles, Math.sin);
  return (x, y, angle, out) => {
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(angle)) {
      out.fill(0, 0, rayCount);
      return;
    }
    const ch = Math.cos(angle) * range, sh = Math.sin(angle) * range;
    for (let k = 0; k < rayCount; k++) {
      // Heading rotated by the ray's fixed offset; avoids two trig calls per ray.
      const rdx = ch * rayCos[k] - sh * raySin[k], rdy = sh * rayCos[k] + ch * raySin[k];
      // DDA over cells, in units of t (0..1 along the ray).
      let cx = Math.floor((x - ox) / CELL), cy = Math.floor((y - oy) / CELL);
      const stepX = rdx > 0 ? 1 : -1, stepY = rdy > 0 ? 1 : -1;
      const tdx = rdx !== 0 ? Math.abs(CELL / rdx) : Infinity;
      const tdy = rdy !== 0 ? Math.abs(CELL / rdy) : Infinity;
      let tmx = rdx !== 0 ? ((rdx > 0 ? cx + 1 : cx) * CELL + ox - x) / rdx : Infinity;
      let tmy = rdy !== 0 ? ((rdy > 0 ? cy + 1 : cy) * CELL + oy - y) / rdy : Infinity;
      let best = 1;
      for (;;) {
        if (cx >= 0 && cy >= 0 && cx < cols && cy < rows) {
          const cell = cy * cols + cx;
          for (let p = start[cell], e = start[cell + 1]; p < e; p++) {
            const s = items[p];
            const ex = sdx[s], ey = sdy[s];
            const den = rdx * ey - rdy * ex;
            if (den === 0) continue;
            const qx = sx[s] - x, qy = sy[s] - y;
            const t = (qx * ey - qy * ex) / den;
            if (t < 0 || t >= best) continue;
            const u = (qx * rdy - qy * rdx) / den;
            if (u >= 0 && u <= 1) best = t;
          }
        }
        const tNext = tmx < tmy ? tmx : tmy;
        if (best <= tNext || tNext >= 1) break;
        if (tmx < tmy) { tmx += tdx; cx += stepX; } else { tmy += tdy; cy += stepY; }
      }
      out[k] = best;
    }
  };
}
