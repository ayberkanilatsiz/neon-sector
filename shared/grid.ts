import { EMPTY, GRID_H, GRID_N, GRID_W, NEUTRAL } from './constants.ts';
import { DX, DY, OPPOSITE, type Input } from './types.ts';

export const idx = (x: number, y: number) => y * GRID_W + x;
export const inGrid = (x: number, y: number) => x >= 0 && y >= 0 && x < GRID_W && y < GRID_H;

const SQ2 = 1.4142135381698608;
const queue = new Int32Array(GRID_N);

/**
 * The authoritative territory lattice. Coordinates everywhere in the simulation are
 * "cell-centre" coordinates: an integer position is the centre of that cell.
 */
export class Grid {
  /** 0 empty, 1..4 player, 5 neutral perimeter. */
  owner = new Uint8Array(GRID_N);
  /** Slot + 1 of whoever has an open trail through the cell. */
  trail = new Uint8Array(GRID_N);
  /** 1 where a solid cell touches (8-way) an empty one: the walkable border. */
  border = new Uint8Array(GRID_N);
  /** Distance in cells from an empty cell to the closest solid one. */
  dist = new Float32Array(GRID_N);
  maxDist = 0;
  filled = 0;
  version = 0;

  reset(): void {
    this.owner.fill(EMPTY);
    this.trail.fill(0);
    for (let x = 0; x < GRID_W; x++) {
      this.owner[idx(x, 0)] = NEUTRAL;
      this.owner[idx(x, GRID_H - 1)] = NEUTRAL;
    }
    for (let y = 0; y < GRID_H; y++) {
      this.owner[idx(0, y)] = NEUTRAL;
      this.owner[idx(GRID_W - 1, y)] = NEUTRAL;
    }
    this.rebuild();
  }

  /** Recompute everything derived from `owner`. */
  rebuild(): void {
    const { owner, border, dist } = this;
    let filled = 0;
    for (let y = 0; y < GRID_H; y++) {
      for (let x = 0; x < GRID_W; x++) {
        const i = idx(x, y);
        if (owner[i] === EMPTY) {
          border[i] = 0;
          dist[i] = 1e6;
          continue;
        }
        dist[i] = 0;
        if (x > 0 && y > 0 && x < GRID_W - 1 && y < GRID_H - 1) filled++;
        let b = 0;
        for (let oy = -1; oy <= 1 && !b; oy++) {
          for (let ox = -1; ox <= 1; ox++) {
            if (inGrid(x + ox, y + oy) && owner[idx(x + ox, y + oy)] === EMPTY) {
              b = 1;
              break;
            }
          }
        }
        border[i] = b;
      }
    }
    // Two-pass chamfer distance. The outer ring is always solid, so no bounds checks.
    let max = 0;
    for (let y = 1; y < GRID_H - 1; y++) {
      for (let x = 1; x < GRID_W - 1; x++) {
        const i = idx(x, y);
        const d = Math.min(dist[i], dist[i - 1] + 1, dist[i - GRID_W] + 1, dist[i - GRID_W - 1] + SQ2, dist[i - GRID_W + 1] + SQ2);
        dist[i] = d;
      }
    }
    for (let y = GRID_H - 2; y > 0; y--) {
      for (let x = GRID_W - 2; x > 0; x--) {
        const i = idx(x, y);
        const d = Math.min(dist[i], dist[i + 1] + 1, dist[i + GRID_W] + 1, dist[i + GRID_W + 1] + SQ2, dist[i + GRID_W - 1] + SQ2);
        dist[i] = d;
        if (d > max) max = d;
      }
    }
    this.maxDist = max;
    this.filled = filled;
    this.version++;
  }

  ownerAt(x: number, y: number): number {
    const cx = Math.round(x);
    const cy = Math.round(y);
    return inGrid(cx, cy) ? this.owner[idx(cx, cy)] : NEUTRAL;
  }

  /** Bilinear distance to solid ground. */
  distAt(x: number, y: number): number {
    x = x < 0 ? 0 : x > GRID_W - 1.001 ? GRID_W - 1.001 : x;
    y = y < 0 ? 0 : y > GRID_H - 1.001 ? GRID_H - 1.001 : y;
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const fx = x - x0;
    const fy = y - y0;
    const i = idx(x0, y0);
    const d = this.dist;
    return (d[i] * (1 - fx) + d[i + 1] * fx) * (1 - fy) + (d[i + GRID_W] * (1 - fx) + d[i + GRID_W + 1] * fx) * fy;
  }

  /** Mark in `out` every empty cell 4-connected to the seed. Returns how many. */
  flood(seed: number, out: Uint8Array): number {
    out.fill(0);
    if (this.owner[seed] !== EMPTY) return 0;
    let head = 0;
    let tail = 0;
    queue[tail++] = seed;
    out[seed] = 1;
    while (head < tail) {
      const i = queue[head++];
      // the solid outer ring guarantees every neighbour index is valid
      const n0 = i - 1, n1 = i + 1, n2 = i - GRID_W, n3 = i + GRID_W;
      if (!out[n0] && this.owner[n0] === EMPTY) (out[n0] = 1), (queue[tail++] = n0);
      if (!out[n1] && this.owner[n1] === EMPTY) (out[n1] = 1), (queue[tail++] = n1);
      if (!out[n2] && this.owner[n2] === EMPTY) (out[n2] = 1), (queue[tail++] = n2);
      if (!out[n3] && this.owner[n3] === EMPTY) (out[n3] = 1), (queue[tail++] = n3);
    }
    return tail;
  }

  /** Breadth-first search for the closest cell satisfying `test`, or -1. */
  nearest(x: number, y: number, test: (i: number) => boolean): number {
    const seen = scratch;
    seen.fill(0);
    const sx = Math.min(GRID_W - 1, Math.max(0, Math.round(x)));
    const sy = Math.min(GRID_H - 1, Math.max(0, Math.round(y)));
    let head = 0;
    let tail = 0;
    queue[tail++] = idx(sx, sy);
    seen[idx(sx, sy)] = 1;
    while (head < tail) {
      const i = queue[head++];
      if (test(i)) return i;
      const cx = i % GRID_W;
      const cy = (i - cx) / GRID_W;
      for (let d = 1; d <= 4; d++) {
        const nx = cx + DX[d];
        const ny = cy + DY[d];
        if (!inGrid(nx, ny)) continue;
        const n = idx(nx, ny);
        if (!seen[n]) {
          seen[n] = 1;
          queue[tail++] = n;
        }
      }
    }
    return -1;
  }
}
const scratch = new Uint8Array(GRID_N);

/** Run-length encode an ownership map: pairs of (value, 16-bit length). */
export function encodeOwners(owner: Uint8Array): Uint8Array {
  const out: number[] = [];
  let i = 0;
  while (i < owner.length) {
    const v = owner[i];
    let n = 1;
    while (i + n < owner.length && owner[i + n] === v && n < 65535) n++;
    out.push(v, n & 255, n >> 8);
    i += n;
  }
  return Uint8Array.from(out);
}

export function decodeOwners(data: Uint8Array, owner: Uint8Array): void {
  let o = 0;
  for (let i = 0; i + 2 < data.length; i += 3) {
    const n = data[i + 1] | (data[i + 2] << 8);
    owner.fill(data[i], o, o + n);
    o += n;
  }
}

/** The part of a player that movement reads and writes. Shared with client prediction. */
export interface Mover {
  cx: number;
  cy: number;
  dir: number;
  prog: number;
  facing: number;
  cutting: boolean;
  ox: number;
  oy: number;
  trail: number[];
}

export const MOVE_CUT = 1;
export const MOVE_CANCEL = 2;
export const MOVE_CLOSE = 4;

/** Set when the last `stepMove` pushed against somebody else's trail: that cell index. */
export let bumped = -1;

function canGo(g: Grid, m: Mover, slot: number, d: number, cut: boolean): boolean {
  if (d === 0) return false;
  const nx = m.cx + DX[d];
  const ny = m.cy + DY[d];
  if (!inGrid(nx, ny)) return false;
  const i = idx(nx, ny);
  const solid = g.owner[i] !== EMPTY;
  if (m.cutting) {
    if (solid) return true;
    const t = g.trail[i];
    if (t === 0) return true;
    if (t === slot + 1) return m.trail.length > 1 && m.trail[m.trail.length - 2] === i;
    bumped = i;
    return false;
  }
  if (solid) return g.border[i] === 1 || g.border[idx(m.cx, m.cy)] === 0;
  if (!cut) return false;
  if (g.trail[i] !== 0) {
    if (g.trail[i] !== slot + 1) bumped = i;
    return false;
  }
  return true;
}

/**
 * Advance one player along the lattice by `budget` cells. Turns only happen on cell
 * centres, so the path is always exact no matter the frame rate or the latency.
 */
export function stepMove(g: Grid, m: Mover, slot: number, input: Input, budget: number): number {
  let events = 0;
  bumped = -1;
  while (budget > 1e-6) {
    if (m.dir === 0) {
      let d = 0;
      if (canGo(g, m, slot, input.a, input.cut)) d = input.a;
      else if (canGo(g, m, slot, input.b, input.cut) && !(m.cutting && input.b === OPPOSITE[m.facing])) d = input.b;
      if (d === 0) break;
      m.dir = d;
      m.facing = d;
      m.prog = 0;
    }
    const step = Math.min(budget, 1 - m.prog);
    m.prog += step;
    budget -= step;
    if (m.prog < 1 - 1e-6) break;

    // Arrived at the next lattice cell.
    const px = m.cx;
    const py = m.cy;
    const nx = px + DX[m.dir];
    const ny = py + DY[m.dir];
    const i = idx(nx, ny);
    m.dir = 0;
    m.prog = 0;
    const solid = g.owner[i] !== EMPTY;
    if (m.cutting) {
      const n = m.trail.length;
      if (solid) {
        m.cx = nx;
        m.cy = ny;
        if (n === 1 && nx === m.ox && ny === m.oy) {
          g.trail[m.trail[0]] = 0;
          m.trail.length = 0;
          m.cutting = false;
          events |= MOVE_CANCEL;
        } else {
          events |= MOVE_CLOSE;
        }
        return events;
      }
      if (g.trail[i] === slot + 1) {
        // Retrace: the trail reels back in behind the ship.
        g.trail[m.trail[n - 1]] = 0;
        m.trail.pop();
      } else if (g.trail[i] !== 0) {
        bumped = i;
        break;
      } else {
        m.trail.push(i);
        g.trail[i] = slot + 1;
      }
      m.cx = nx;
      m.cy = ny;
    } else {
      if (solid) {
        m.cx = nx;
        m.cy = ny;
        continue;
      }
      if (g.trail[i] !== 0) break;
      m.ox = px;
      m.oy = py;
      m.cutting = true;
      m.trail.length = 0;
      m.trail.push(i);
      g.trail[i] = slot + 1;
      m.cx = nx;
      m.cy = ny;
      events |= MOVE_CUT;
    }
  }
  return events;
}

export const moverX = (m: Mover) => m.cx + DX[m.dir] * m.prog;
export const moverY = (m: Mover) => m.cy + DY[m.dir] * m.prog;
