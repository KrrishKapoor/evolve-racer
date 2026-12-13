import { createRaycaster as createWallRaycaster } from 'neuroevolve';
import { RAY_ANGLES, RAY_RANGE, type Track } from './types';

/**
 * Builds a ray caster for both walls of a track, using the neuroevolve package's grid ray caster.
 * Readings are 0..1 (1 = nothing within RAY_RANGE).
 */
export function createRaycaster(track: Track): (x: number, y: number, angle: number, out: Float32Array) => void {
  const n = track.n;
  const walls = new Float32Array(2 * n * 4);
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    walls.set([track.lx[i], track.ly[i], track.lx[j], track.ly[j]], 4 * i);
    walls.set([track.rx[i], track.ry[i], track.rx[j], track.ry[j]], 4 * (n + i));
  }
  return createWallRaycaster(walls, { angles: RAY_ANGLES, range: RAY_RANGE, cellSize: 32 });
}
