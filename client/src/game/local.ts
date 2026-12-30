import { DT, MAX_SEGMENTS, TICK_RATE } from '../../../shared/constants.ts';
import { MAX_GUARDIANS } from '../../../shared/difficulty.ts';
import { moverX, moverY, type Mover } from '../../../shared/grid.ts';
import type { Boss, Input, PlayerState, SimEvent } from '../../../shared/types.ts';
import { GRID_W } from '../../../shared/constants.ts';
import { World, type WorldOptions } from '../../../shared/world.ts';
import { MAX_TRAIL_POINTS, createView, type BossView, type PlayerView, type Session, type View } from './view.ts';

/** Turn a cell-by-cell trail into its corner points, ending at (x, y). */
export function writeTrail(v: PlayerView, ox: number, oy: number, trail: number[], x: number, y: number): void {
  const out = v.trail;
  let n = 0;
  out[0] = ox;
  out[1] = oy;
  n = 1;
  let px = ox, py = oy, dx = 0, dy = 0;
  for (let i = 0; i < trail.length; i++) {
    const cx = trail[i] % GRID_W;
    const cy = (trail[i] - cx) / GRID_W;
    const ndx = cx - px, ndy = cy - py;
    if (i > 0 && (ndx !== dx || ndy !== dy) && n < MAX_TRAIL_POINTS - 2) {
      out[n * 2] = px;
      out[n * 2 + 1] = py;
      n++;
    }
    dx = ndx;
    dy = ndy;
    px = cx;
    py = cy;
  }
  // The stretch between the last cell and the ship may turn a corner of its own.
  if ((x !== px && dy !== 0) || (y !== py && dx !== 0)) {
    out[n * 2] = px;
    out[n * 2 + 1] = py;
    n++;
  }
  out[n * 2] = x;
  out[n * 2 + 1] = y;
  v.trailN = n + 1;
  v.trailLen = trail.length + Math.abs(x - px) + Math.abs(y - py);
}

/** Runs the simulation in the page at a fixed 60 Hz and interpolates between ticks. */
export class LocalSession implements Session {
  readonly world: World;
  readonly view: View = createView();
  private acc = 0;
  private queue: SimEvent[] = [];
  private prev = { px: [0, 0, 0, 0], py: [0, 0, 0, 0], ex: new Float32Array(64), ey: new Float32Array(64), eid: new Int32Array(64), boss: Array.from({ length: MAX_GUARDIANS }, () => ({ x: 0, y: 0, sx: new Float32Array(MAX_SEGMENTS), sy: new Float32Array(MAX_SEGMENTS) })) };
  /** Lets the title screen and tests steer the ship instead of the human. */
  driver: ((w: World, out: Input) => void) | null = null;
  paused = false;

  constructor(opts: WorldOptions) {
    this.world = new World(opts);
    this.view.mode = opts.mode;
    this.view.difficulty = this.world.difficulty;
    this.view.self = opts.players[0].slot;
    this.remember();
    this.sync(1);
  }

  update(dt: number, input: Input): void {
    if (!this.paused) this.acc += Math.min(dt, 0.1);
    let n = 0;
    while (this.acc >= DT && n++ < 8) {
      this.acc -= DT;
      this.remember();
      const p = this.world.players[this.view.self];
      if (this.driver) this.driver(this.world, p.input);
      else this.world.setInput(p.slot, input.a, input.b, input.cut);
      this.world.step();
      for (const e of this.world.events) this.queue.push(e);
      this.world.events.length = 0;
    }
    this.sync(Math.min(1, this.acc * TICK_RATE));
  }

  drain(sink: (e: SimEvent) => void): void {
    for (const e of this.queue) sink(e);
    this.queue.length = 0;
  }

  skip(): void {
    this.world.skip();
  }

  dispose(): void {}

  private remember(): void {
    const w = this.world, q = this.prev;
    for (const p of w.players) {
      q.px[p.slot] = moverX(p);
      q.py[p.slot] = moverY(p);
    }
    for (let i = 0; i < w.enemies.length; i++) {
      q.ex[i] = w.enemies[i].x;
      q.ey[i] = w.enemies[i].y;
      q.eid[i] = w.enemies[i].active ? w.enemies[i].id : -1;
    }
    for (const b of w.bosses) {
      const o = q.boss[b.slot];
      o.x = b.x;
      o.y = b.y;
      for (let i = 0; i < b.segX.length; i++) {
        o.sx[i] = b.segX[i];
        o.sy[i] = b.segY[i];
      }
    }
  }

  private sync(t: number): void {
    const w = this.world, v = this.view, q = this.prev;
    v.tick = w.tick + t;
    v.level = w.level;
    v.phase = w.phase;
    v.phaseT = w.phaseT + t;
    v.pct = w.pct;
    v.target = w.target;
    v.matchTicks = w.matchTicks;
    v.freeze = w.freeze;
    v.winner = w.winner;
    v.grid = w.grid;
    for (const p of w.players) this.syncPlayer(p, v.players[p.slot], t);
    for (let i = 0; i < w.enemies.length; i++) {
      const s = w.enemies[i], d = v.enemies[i];
      d.active = s.active;
      if (!s.active) continue;
      const same = q.eid[i] === s.id;
      d.id = s.id;
      d.kind = s.kind;
      d.x = same ? q.ex[i] + (s.x - q.ex[i]) * t : s.x;
      d.y = same ? q.ey[i] + (s.y - q.ey[i]) * t : s.y;
      d.a = s.a;
      d.orbit = s.orbit;
    }
    for (let i = 0; i < w.shots.length; i++) {
      const s = w.shots[i], d = v.shots[i];
      d.active = s.active;
      if (!s.active) continue;
      const back = w.freeze > 0 && s.owner < 0 ? 0 : (1 - t) * DT;
      d.id = s.id;
      d.kind = s.kind;
      d.vx = s.vx;
      d.vy = s.vy;
      d.x = s.x - s.vx * back;
      d.y = s.y - s.vy * back;
      d.owner = s.owner;
    }
    for (let i = 0; i < w.powers.length; i++) Object.assign(v.powers[i], w.powers[i]);
    for (let i = 0; i < v.bosses.length; i++) {
      v.bosses[i].active = i < w.bosses.length;
      if (i < w.bosses.length) this.syncBoss(w.bosses[i], v.bosses[i], t);
      else v.bosses[i].alive = false;
    }
  }

  private syncBoss(b: Boss, o: BossView, t: number): void {
    const q = this.prev.boss[b.slot];
    const jump = Math.abs(b.x - q.x) + Math.abs(b.y - q.y) > 6;
    o.kind = b.kind;
    o.alive = b.alive;
    o.x = jump ? b.x : q.x + (b.x - q.x) * t;
    o.y = jump ? b.y : q.y + (b.y - q.y) * t;
    o.a = b.a;
    o.r = b.r;
    o.r0 = b.r0;
    o.state = b.state;
    o.st = b.st + t;
    o.left = b.left - t;
    o.phase = b.phase;
    o.beamA = b.beamA;
    o.beamLen = b.beamLen;
    o.field = b.field;
    o.stun = b.stun;
    o.segs = b.segs;
    for (let i = 0; i < b.segX.length; i++) {
      o.segX[i] = q.sx[i] + (b.segX[i] - q.sx[i]) * t;
      o.segY[i] = q.sy[i] + (b.segY[i] - q.sy[i]) * t;
    }
  }

  private syncPlayer(p: PlayerState, d: PlayerView, t: number): void {
    d.active = p.active;
    d.name = p.name;
    placeShip(d, p, this.prev.px[p.slot], this.prev.py[p.slot], t);
    d.alive = p.alive;
    d.out = p.out;
    d.lives = p.lives;
    d.shield = p.shield;
    d.invuln = p.invuln;
    d.respawn = p.respawn;
    d.speedT = p.speedT;
    d.laserT = p.laserT;
    d.score = p.score;
    d.cells = p.cells;
    d.kills = p.kills;
    d.spark = p.spark;
  }
}

/** Interpolate one ship between two ticks without ever leaving the lattice it flies on. */
export function placeShip(d: PlayerView, m: Mover, px: number, py: number, t: number): void {
  const x = moverX(m), y = moverY(m);
  const jump = Math.abs(x - px) + Math.abs(y - py) > 2.5;
  // On a straight run this is exact; across a corner it is off by under half a cell.
  d.x = jump || m.cutting ? x : px + (x - px) * t;
  d.y = jump || m.cutting ? y : py + (y - py) * t;
  if (m.cutting && !jump) {
    // Slide back along the lattice direction so the ship never leaves its own trail.
    const back = (1 - t) * (Math.abs(x - px) + Math.abs(y - py));
    if (x !== px && y === py) d.x = x - Math.sign(x - px) * back;
    else if (y !== py && x === px) d.y = y - Math.sign(y - py) * back;
  }
  d.moving = x !== px || y !== py;
  d.facing = m.facing;
  d.cutting = m.cutting;
  if (m.cutting) writeTrail(d, m.ox, m.oy, m.trail, d.x, d.y);
  else {
    d.trailN = 0;
    d.trailLen = 0;
  }
}
