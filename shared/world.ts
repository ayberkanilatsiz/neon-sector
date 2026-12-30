import {
  CAPTURABLE, DT, EMPTY, GRID_H, GRID_N, GRID_W, MAX_ENEMIES, MAX_LIVES, MAX_PLAYERS, MAX_POWERUPS, MAX_SHOTS,
  PLAYER_BOOST, PLAYER_RADIUS, PLAYER_SPEED, SHIELD_SECONDS, SPARK_SPEED, START_LIVES, TICKS, TICK_RATE,
  VERSUS_FILL, VERSUS_SECONDS,
} from './constants.ts';
import { Grid, MOVE_CANCEL, MOVE_CLOSE, MOVE_CUT, bumped, idx, moverX, moverY, stepMove } from './grid.ts';
import { LEVELS, lineup, type LevelDef } from './levels.ts';
import { Rng, datan2, dcos, dsin, turnTowards } from './math.ts';
import { createBoss, updateBosses } from './bosses.ts';
import { DIFFICULTIES, ESCORT_SCALE, GUARDIAN_BONUS, type Difficulty, type DifficultyDef } from './difficulty.ts';
import {
  BossKind, DX, DY, EnemyKind, Phase, PowerKind, ShotKind,
  type Boss, type EnemyState, type Mode, type PlayerState, type PowerState, type ShotState, type SimEvent,
} from './types.ts';

/** Working maps of the space a guardian can reach. */
let reach = new Uint8Array(GRID_N);
let other = new Uint8Array(GRID_N);

const START: [number, number, number][] = [
  [GRID_W >> 1, GRID_H - 1, 1],
  [GRID_W >> 1, 0, 3],
  [0, GRID_H >> 1, 2],
  [GRID_W - 1, GRID_H >> 1, 4],
];

export interface WorldOptions {
  mode: Mode;
  seed: number;
  players: { slot: number; name: string }[];
  level?: number;
  difficulty?: Difficulty;
}

/**
 * The whole game, advanced one fixed tick at a time. No DOM, no rendering, no clock:
 * same options + same inputs = same state. Runs in the browser for single player and
 * on the server for online modes.
 */
export class World {
  readonly mode: Mode;
  readonly difficulty: Difficulty;
  readonly rng: Rng;
  readonly grid = new Grid();
  tick = 0;
  level = 0;
  loop = 0;
  phase: Phase = Phase.Intro;
  phaseT = 0;
  players: PlayerState[] = [];
  enemies: EnemyState[] = [];
  shots: ShotState[] = [];
  powers: PowerState[] = [];
  /** The sector's own guardian first, then its escorts. */
  bosses: Boss[] = [];
  /** Captured fraction. Frozen at its winning value once the last guardian falls. */
  pct = 0;
  freeze = 0;
  matchTicks = 0;
  levelTicks = 0;
  winner = -1;
  events: SimEvent[] = [];
  private nextId = 1;
  private reinforceT = 0;
  private powerT = 0;
  private lastHitBy = [-1, -1, -1, -1];
  private finisher = 0;
  /** The guardian whose fall ended the sector. */
  private finale: Boss | null = null;

  constructor(opts: WorldOptions) {
    this.mode = opts.mode;
    this.difficulty = opts.difficulty ?? 0;
    this.rng = new Rng(opts.seed);
    for (let i = 0; i < MAX_PLAYERS; i++) this.players.push(makePlayer(i));
    for (let i = 0; i < MAX_ENEMIES; i++) {
      this.enemies.push({ id: 0, active: false, kind: EnemyKind.Shard, x: 0, y: 0, vx: 0, vy: 0, a: 0, r: 1.3, t: 0, orbit: -1 });
    }
    for (let i = 0; i < MAX_SHOTS; i++) {
      this.shots.push({ id: 0, active: false, kind: ShotKind.Bolt, x: 0, y: 0, vx: 0, vy: 0, r: 0.6, life: 0, owner: -1 });
    }
    for (let i = 0; i < MAX_POWERUPS; i++) this.powers.push({ id: 0, active: false, kind: PowerKind.Speed, x: 0, y: 0 });
    for (const p of opts.players) {
      this.players[p.slot].active = true;
      this.players[p.slot].name = p.name;
    }
    this.startLevel(opts.level ?? 0);
  }

  get def(): LevelDef {
    return LEVELS[this.level];
  }
  get rules(): DifficultyDef {
    return DIFFICULTIES[this.difficulty];
  }
  /** Speed multiplier of the current level, loop and difficulty. */
  get pace(): number {
    return this.def.pace * (1 + this.loop * 0.18) * (this.mode === 'versus' ? 0.9 : 1) * this.rules.pace;
  }
  /** The guardian in charge: the sector's own, or the first escort left once it has fallen. */
  get boss(): Boss {
    return this.bosses.find((b) => b.alive) ?? this.bosses[0];
  }
  /** Minions kept alive at once. */
  private get swarm(): number {
    return this.def.count + this.rules.minions;
  }
  /** 0 at the start of a level, 1 when the target is reached. */
  get progress(): number {
    return Math.min(1, this.pct / this.target);
  }
  get target(): number {
    return this.mode === 'versus' ? VERSUS_FILL : this.def.target;
  }
  get introTicks(): number {
    if (this.mode !== 'single') return TICKS.introNet;
    return this.level === LEVELS.length - 1 ? TICKS.introFinal : TICKS.introSingle;
  }

  startLevel(level: number): void {
    this.level = level;
    this.grid.reset();
    this.phase = Phase.Intro;
    this.phaseT = 0;
    this.pct = 0;
    this.freeze = 0;
    this.levelTicks = 0;
    this.matchTicks = this.mode === 'versus' ? VERSUS_SECONDS * TICK_RATE : 0;
    this.reinforceT = Math.round(this.def.reinforce * this.rules.reinforce * TICK_RATE);
    this.powerT = 10 * TICK_RATE;
    for (const e of this.enemies) e.active = false;
    for (const s of this.shots) s.active = false;
    for (const p of this.powers) p.active = false;
    this.placeGuardians();
    for (const p of this.players) {
      if (!p.active) continue;
      const [x, y, f] = START[p.slot];
      p.cx = x;
      p.cy = y;
      p.facing = f;
      p.dir = 0;
      p.prog = 0;
      p.cutting = false;
      p.trail.length = 0;
      p.spark = -1;
      p.alive = true;
      if (p.out) p.lives = 1;
      p.out = false;
      p.shield = 1;
      p.invuln = TICKS.invuln;
      p.respawn = 0;
      p.speedT = 0;
      p.laserT = 0;
      p.cells = 0;
    }
    const own = this.bosses[0], n = this.swarm;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * 6.283 + this.rng.range(0, 1);
      this.spawnEnemy(this.def.minions[i % this.def.minions.length], own.x + dcos(a) * 18, own.y + dsin(a) * 14, a);
    }
    if (own.kind === BossKind.Overlord) {
      for (let i = 0; i < 4; i++) {
        const e = this.spawnEnemy(EnemyKind.Drone, own.x, own.y, 0);
        if (e) e.orbit = i;
      }
    }
    for (let i = 0; i < 4; i++) this.spawnPower();
    this.events.push({ t: 'level', level }, { t: 'phase', phase: this.phase, level });
  }

  /** The sector's guardian holds the centre; escorts flank it, clear of every starting border. */
  private placeGuardians(): void {
    const [own, ...escorts] = lineup(this.level, this.difficulty);
    this.bosses = [createBoss(own, 0, GRID_W / 2, GRID_H / 2)];
    this.bosses[0].a = this.rng.range(0, 6.28);
    if (!escorts.length) return;
    const side = this.rng.sign();
    for (let i = 1; i <= escorts.length; i++) {
      const b = createBoss(escorts[i - 1], i, GRID_W / 2 + (i === 1 ? side : -side) * 40, GRID_H / 2, ESCORT_SCALE);
      b.a = this.rng.range(0, 6.28);
      // Staggered, so the opening seconds do not bring every first attack at once.
      b.left += i * 70;
      this.bosses.push(b);
    }
  }

  setInput(slot: number, a: number, b: number, cut: boolean): void {
    const i = this.players[slot].input;
    i.a = a;
    i.b = b;
    i.cut = cut;
  }

  /** Remove a player who left a network game. */
  drop(slot: number): void {
    const p = this.players[slot];
    if (!p.active) return;
    this.clearTrail(p);
    p.active = false;
    p.alive = false;
    p.out = true;
  }

  /** Jump past an intro or a results screen. Only meaningful offline. */
  skip(): void {
    if (this.phase === Phase.Intro) this.phaseT = this.introTicks;
    else if (this.phase === Phase.Clear && this.phaseT > 170) this.phaseT = TICKS.clear;
  }

  step(): void {
    this.tick++;
    this.phaseT++;
    switch (this.phase) {
      case Phase.Intro:
        if (this.phaseT >= this.introTicks) this.setPhase(Phase.Play);
        break;
      case Phase.Play:
        this.play();
        break;
      case Phase.Clear:
        // Once the boss has come apart, the freed energy claims whatever is left.
        if (this.phaseT === 165) this.claimRest();
        if (this.phaseT >= TICKS.clear) {
          if (this.level + 1 < LEVELS.length) this.startLevel(this.level + 1);
          else this.setPhase(Phase.Victory);
        }
        break;
    }
  }

  private setPhase(phase: Phase): void {
    this.phase = phase;
    this.phaseT = 0;
    this.events.push({ t: 'phase', phase, level: this.level });
  }

  private play(): void {
    this.levelTicks++;
    for (const p of this.players) if (p.active) this.updatePlayer(p);
    if (this.phase !== Phase.Play) return;

    if (this.freeze > 0) this.freeze--;
    else {
      updateBosses(this);
      for (const e of this.enemies) if (e.active) this.updateEnemy(e);
      this.reinforce();
    }
    this.updateShots();
    this.updateSparks();
    this.updatePowers();

    if (this.mode === 'versus') {
      this.matchTicks--;
      this.checkVersus();
    } else {
      this.matchTicks++;
      if (this.players.every((p) => !p.active || p.out)) this.setPhase(Phase.Over);
    }
  }

  // ---------------------------------------------------------------- players

  private updatePlayer(p: PlayerState): void {
    if (!p.alive) {
      if (!p.out && --p.respawn <= 0) this.revive(p);
      return;
    }
    if (p.invuln > 0) p.invuln--;
    if (p.hitCd > 0) p.hitCd--;
    if (p.speedT > 0) p.speedT--;

    const speed = PLAYER_SPEED * (p.speedT > 0 ? PLAYER_BOOST : 1) * DT;
    const ev = stepMove(this.grid, p, p.slot, p.input, speed);
    if (bumped >= 0 && this.mode === 'versus') {
      const victim = this.players[this.grid.trail[bumped] - 1];
      if (victim && victim !== p) this.ignite(victim, bumped, p.slot);
    }
    if (ev & MOVE_CUT) {
      p.invuln = 0;
      this.events.push({ t: 'cutStart', p: p.slot, x: p.cx, y: p.cy });
    }
    if (ev & MOVE_CANCEL) {
      p.spark = -1;
      this.events.push({ t: 'cutCancel', p: p.slot });
    }
    if (ev & MOVE_CLOSE) {
      this.capture(p);
      if (this.phase !== Phase.Play) return;
    }

    if (!p.cutting && p.shield > 0) {
      const before = p.shield;
      p.shield = Math.max(0, p.shield - DT / SHIELD_SECONDS);
      if (before > 0.2 && p.shield <= 0.2) this.events.push({ t: 'shieldLow', p: p.slot });
      if (p.shield === 0) this.events.push({ t: 'shieldOut', p: p.slot });
    }

    if (p.laserT > 0) {
      p.laserT--;
      if (--p.laserCd <= 0) {
        const nx = p.cx + DX[p.facing];
        const ny = p.cy + DY[p.facing];
        if (nx > 0 && ny > 0 && nx < GRID_W - 1 && ny < GRID_H - 1 && this.grid.owner[idx(nx, ny)] === EMPTY) {
          p.laserCd = 13;
          this.fire(ShotKind.Laser, moverX(p) + DX[p.facing] * 1.5, moverY(p) + DY[p.facing] * 1.5, datan2(DY[p.facing], DX[p.facing]), 62, p.slot);
        }
      }
    }
  }

  private revive(p: PlayerState): void {
    const i = this.grid.nearest(p.cx, p.cy, (c) => this.grid.border[c] === 1);
    if (i >= 0) {
      p.cx = i % GRID_W;
      p.cy = (i - p.cx) / GRID_W;
    }
    p.alive = true;
    p.dir = 0;
    p.prog = 0;
    p.cutting = false;
    p.spark = -1;
    p.shield = Math.max(p.shield, 0.7);
    p.invuln = TICKS.invuln;
    this.events.push({ t: 'respawn', p: p.slot, x: p.cx, y: p.cy });
  }

  private clearTrail(p: PlayerState): void {
    for (const i of p.trail) if (this.grid.trail[i] === p.slot + 1) this.grid.trail[i] = 0;
    p.trail.length = 0;
    p.spark = -1;
    p.cutting = false;
  }

  private kill(p: PlayerState, by: number): void {
    if (!p.alive) return;
    const x = moverX(p);
    const y = moverY(p);
    const wasCutting = p.cutting;
    this.clearTrail(p);
    p.alive = false;
    p.dir = 0;
    p.prog = 0;
    p.lives--;
    p.speedT = 0;
    p.laserT = 0;
    p.out = p.lives <= 0;
    p.respawn = this.mode === 'versus' ? TICKS.respawnVersus : TICKS.respawn;
    if (wasCutting) {
      p.cx = p.ox;
      p.cy = p.oy;
    }
    if (by >= 0 && by !== p.slot) {
      this.players[by].kills++;
      this.players[by].score += 1500;
    }
    this.events.push({ t: 'death', p: p.slot, x, y, by, out: p.out });
  }

  /** Something hostile touched an open trail: send a plasma spark running to the ship. */
  ignite(p: PlayerState, cell: number, by: number): void {
    if (!p.cutting || !p.alive) return;
    const at = p.trail.lastIndexOf(cell);
    if (at < 0) return;
    if (p.spark >= 0 && at < p.spark + 14) return;
    p.spark = at;
    this.lastHitBy[p.slot] = by;
    const x = cell % GRID_W;
    this.events.push({ t: 'spark', p: p.slot, x, y: (cell - x) / GRID_W });
  }

  private updateSparks(): void {
    for (const p of this.players) {
      if (!p.active || !p.alive || p.spark < 0) continue;
      p.spark += SPARK_SPEED * DT;
      if (p.spark >= p.trail.length - 1 + p.prog) this.kill(p, this.lastHitBy[p.slot]);
    }
  }

  /**
   * Apply a hostile disc to trails and ships. Returns true when it hit anything, so
   * projectiles know to burst.
   */
  hazard(x: number, y: number, r: number, by = -1): boolean {
    let hit = false;
    const x0 = Math.max(1, Math.ceil(x - r)), x1 = Math.min(GRID_W - 2, Math.floor(x + r));
    const y0 = Math.max(1, Math.ceil(y - r)), y1 = Math.min(GRID_H - 2, Math.floor(y + r));
    const r2 = r * r;
    for (let cy = y0; cy <= y1; cy++) {
      for (let cx = x0; cx <= x1; cx++) {
        const t = this.grid.trail[idx(cx, cy)];
        if (t === 0 || t === by + 1) continue;
        const dx = cx - x;
        const dy = cy - y;
        if (dx * dx + dy * dy > r2) continue;
        this.ignite(this.players[t - 1], idx(cx, cy), by);
        hit = true;
      }
    }
    for (const p of this.players) {
      if (!p.active || !p.alive || p.slot === by) continue;
      const dx = moverX(p) - x;
      const dy = moverY(p) - y;
      const rr = r + PLAYER_RADIUS;
      if (dx * dx + dy * dy > rr * rr) continue;
      if (by >= 0 && !p.cutting) continue; // player lances never pierce a docked ship
      hit = true;
      if (p.cutting) this.kill(p, by);
      else if (p.invuln > 0) continue;
      else if (p.shield > 0) {
        if (p.hitCd === 0) {
          p.hitCd = 18;
          p.shield = Math.max(0, p.shield - 0.05);
          this.events.push({ t: 'shieldHit', p: p.slot, x: moverX(p), y: moverY(p), ang: datan2(-dy, -dx) });
          if (p.shield === 0) this.events.push({ t: 'shieldOut', p: p.slot });
        }
      } else this.kill(p, by);
    }
    return hit;
  }

  // -------------------------------------------------------------- territory

  private capture(p: PlayerState): void {
    const g = this.grid;
    const mark = p.slot + 1;
    const trailLen = p.trail.length;
    for (const i of p.trail) {
      g.owner[i] = mark;
      g.trail[i] = 0;
    }
    p.trail.length = 0;
    p.cutting = false;
    p.spark = -1;

    // Whatever a guardian can still reach stays hostile; everything else is sealed off. When
    // the cut runs between guardians the largest part stays, and those outside it are caught.
    const caught = this.surround();

    let cells = trailLen;
    const lost: PlayerState[] = [];
    for (let i = 0; i < GRID_N; i++) {
      if (g.owner[i] !== EMPTY || reach[i]) continue;
      const t = g.trail[i];
      if (t !== 0) {
        const o = this.players[t - 1];
        if (!lost.includes(o)) lost.push(o);
      }
      g.owner[i] = mark;
      cells++;
    }
    for (const o of lost) {
      if (this.mode === 'versus') this.kill(o, p.slot);
      else this.clearTrail(o);
    }
    g.rebuild();

    const before = this.pct;
    this.pct = g.filled / CAPTURABLE;
    const gain = this.pct - before;
    p.cells += cells;
    p.shield = Math.min(1, p.shield + gain * 2.5);
    const score = Math.round((gain * 10000 * (1 + gain * 20)) / 10) * 10;
    p.score += score;
    this.events.push({ t: 'capture', p: p.slot, x: p.cx, y: p.cy, cells, gain, pct: this.pct, score, trail: trailLen });

    for (const b of caught) this.fell(b, p.slot, GUARDIAN_BONUS, false);
    let chain = 0;
    for (const e of this.enemies) {
      if (!e.active || g.ownerAt(e.x, e.y) === EMPTY || e.orbit >= 0) continue;
      chain++;
      this.destroyEnemy(e, p.slot, chain);
    }
    for (const s of this.shots) {
      if (s.active && g.ownerAt(s.x, s.y) !== EMPTY) this.killShot(s);
    }
    for (const w of this.powers) {
      if (!w.active || g.ownerAt(w.x, w.y) === EMPTY) continue;
      w.active = false;
      this.applyPower(p, w);
    }
    this.finisher = p.slot;
    if (this.mode !== 'versus' && this.pct >= this.target) this.win(p);
  }

  /** Leave the hostile space that survives a cut in `reach`. Returns the guardians outside it. */
  private surround(): Boss[] {
    const g = this.grid;
    const live = this.bosses.filter((b) => b.alive);
    const seeds = live.map((b) => g.nearest(b.x, b.y, (i) => g.owner[i] === EMPTY));
    let size = 0;
    reach.fill(0);
    for (const seed of seeds) {
      if (seed < 0 || reach[seed]) continue;
      const n = g.flood(seed, other);
      if (n <= size) continue;
      size = n;
      [reach, other] = [other, reach];
    }
    return live.filter((_, i) => seeds[i] >= 0 && !reach[seeds[i]]);
  }

  private fell(b: Boss, by: number, bonus: number, last: boolean): void {
    b.alive = false;
    b.field = 0;
    if (bonus) this.players[by].score += bonus;
    // The Overlord's drones lose their anchor and fly on by themselves.
    if (b.kind === BossKind.Overlord) for (const e of this.enemies) if (e.active && e.orbit >= 0) this.release(e);
    this.events.push({ t: 'bossDie', i: b.slot, x: b.x, y: b.y, p: by, bonus, last });
  }

  private win(p: PlayerState): void {
    const over = Math.max(0, this.pct - this.target);
    p.score += Math.round((over * 60000) / 10) * 10 + 5000 * (this.level + 1);
    this.endBosses(p.slot);
    this.setPhase(Phase.Clear);
  }

  private endBosses(by: number): void {
    for (const e of this.enemies) if (e.active) this.destroyEnemy(e, -1, 0);
    this.finale = this.boss;
    for (const b of this.bosses) if (b.alive) this.fell(b, by, 0, b === this.finale);
    for (const s of this.shots) if (s.active) this.killShot(s);
    for (const w of this.powers) w.active = false;
    for (const o of this.players) {
      if (!o.active) continue;
      if (o.cutting) {
        const { ox, oy } = o;
        this.clearTrail(o);
        o.cx = ox;
        o.cy = oy;
        o.dir = 0;
        o.prog = 0;
      }
    }
  }

  private claimRest(): void {
    const g = this.grid;
    let cells = 0;
    for (let i = 0; i < GRID_N; i++) {
      if (g.owner[i] === EMPTY) {
        g.owner[i] = this.finisher + 1;
        cells++;
      }
    }
    g.rebuild();
    this.events.push({ t: 'capture', p: this.finisher, x: this.finale!.x, y: this.finale!.y, cells, gain: 0, pct: this.pct, score: 0, trail: 0 });
  }

  private checkVersus(): void {
    const live = this.players.filter((p) => p.active && !p.out);
    const best = this.leader();
    const done =
      this.matchTicks <= 0 ||
      this.pct >= VERSUS_FILL ||
      live.length === 0 ||
      (live.length === 1 && live[0].slot === best);
    if (!done) return;
    this.winner = best;
    this.endBosses(best);
    this.setPhase(Phase.Over);
  }

  /** Slot holding the most territory; score breaks ties. */
  leader(): number {
    let best = -1;
    for (const p of this.players) {
      if (!p.active) continue;
      if (best < 0) best = p.slot;
      const b = this.players[best];
      if (p.cells > b.cells || (p.cells === b.cells && p.score > b.score)) best = p.slot;
    }
    return best;
  }

  // --------------------------------------------------------------- power-ups

  private spawnPower(): void {
    const slot = this.powers.find((w) => !w.active);
    if (!slot) return;
    const r = this.rng.next();
    let kind = PowerKind.Speed;
    if (r > 0.94) kind = PowerKind.Life;
    else if (r > 0.8) kind = PowerKind.Nova;
    else if (r > 0.62) kind = PowerKind.Laser;
    else if (r > 0.44) kind = PowerKind.Freeze;
    else if (r > 0.24) kind = PowerKind.Shield;
    if (kind === PowerKind.Life && this.mode === 'versus') kind = PowerKind.Shield;
    for (let tries = 0; tries < 12; tries++) {
      const x = 6 + this.rng.int(GRID_W - 12);
      const y = 6 + this.rng.int(GRID_H - 12);
      if (this.grid.dist[idx(x, y)] < 3.5) continue;
      if (this.powers.some((w) => w.active && (w.x - x) ** 2 + (w.y - y) ** 2 < 300)) continue;
      slot.active = true;
      slot.id = this.nextId++;
      slot.kind = kind;
      slot.x = x;
      slot.y = y;
      this.events.push({ t: 'powerSpawn', kind, x, y });
      return;
    }
  }

  private updatePowers(): void {
    if (--this.powerT > 0) return;
    this.powerT = Math.round(this.rng.range(13, 18) * TICK_RATE);
    let n = 0;
    for (const w of this.powers) if (w.active) n++;
    if (n < 4) this.spawnPower();
  }

  private applyPower(p: PlayerState, w: PowerState): void {
    this.events.push({ t: 'power', p: p.slot, kind: w.kind, x: w.x, y: w.y });
    p.score += 1000;
    switch (w.kind) {
      case PowerKind.Speed: p.speedT = 12 * TICK_RATE; break;
      case PowerKind.Shield: p.shield = 1; break;
      case PowerKind.Freeze: this.freeze = 5 * TICK_RATE; break;
      case PowerKind.Laser: p.laserT = 10 * TICK_RATE; p.laserCd = 0; break;
      case PowerKind.Nova:
        for (const e of this.enemies) if (e.active && e.orbit < 0) this.destroyEnemy(e, p.slot, 1);
        for (const s of this.shots) if (s.active && s.owner < 0) this.killShot(s);
        break;
      case PowerKind.Life: p.lives = Math.min(MAX_LIVES, p.lives + 1); break;
    }
  }

  // ---------------------------------------------------------------- enemies

  spawnEnemy(kind: EnemyKind, x: number, y: number, a: number): EnemyState | null {
    const e = this.enemies.find((s) => !s.active);
    if (!e) return null;
    const speed = [15, 11, 13, 16][kind] * this.pace;
    e.id = this.nextId++;
    e.active = true;
    e.kind = kind;
    e.x = x;
    e.y = y;
    e.a = a;
    e.vx = dcos(a) * speed;
    e.vy = dsin(a) * speed;
    e.r = [1.25, 1.35, 1.25, 1.5][kind];
    e.t = this.rng.int(200);
    e.orbit = -1;
    this.settle(e);
    this.events.push({ t: 'enemySpawn', id: e.id, kind, x: e.x, y: e.y });
    return e;
  }

  destroyEnemy(e: EnemyState, by: number, chain: number): void {
    e.active = false;
    if (by >= 0) this.players[by].score += 500 * Math.max(1, chain);
    this.events.push({ t: 'enemyDie', id: e.id, kind: e.kind, x: e.x, y: e.y, p: by });
  }

  /** Let go of a drone that was circling the Overlord. */
  release(e: EnemyState): void {
    e.orbit = -1;
    e.vx = dcos(e.a) * 14;
    e.vy = dsin(e.a) * 14;
  }

  private updateEnemy(e: EnemyState): void {
    e.t++;
    if (e.orbit >= 0) {
      const b = this.bosses[0];
      const a = b.a * 0.6 + e.orbit * (6.283185 / 4);
      const rad = b.r + 4.2;
      e.x = b.x + dcos(a) * rad;
      e.y = b.y + dsin(a) * rad;
      e.a = a;
    } else {
      const speed = [15, 11, 13, 14][e.kind] * this.pace;
      let a = datan2(e.vy, e.vx);
      if (e.kind === EnemyKind.Seeker || e.kind === EnemyKind.Drone) {
        const p = this.prey(e.x, e.y, true);
        if (p) a = turnTowards(a, datan2(moverY(p) - e.y, moverX(p) - e.x), (e.kind === EnemyKind.Drone ? 1.5 : 1.1) * DT);
      } else if (e.kind === EnemyKind.Weaver) {
        a += dsin(e.t * 0.055) * 2.6 * DT;
      }
      e.vx = dcos(a) * speed;
      e.vy = dsin(a) * speed;
      this.moveBody(e, e.r * 1.1);
      e.a = datan2(e.vy, e.vx);
    }
    if (this.grid.ownerAt(e.x, e.y) === EMPTY) this.hazard(e.x, e.y, e.r);
  }

  private reinforce(): void {
    if (--this.reinforceT > 0) return;
    this.reinforceT = Math.round(((this.def.reinforce * this.rules.reinforce) / this.pace) * TICK_RATE);
    let n = 0;
    for (const e of this.enemies) if (e.active && e.orbit < 0) n++;
    if (n >= this.swarm || this.progress > 0.92) return;
    const kinds = this.def.minions;
    const b = this.boss;
    this.spawnEnemy(kinds[this.rng.int(kinds.length)], b.x, b.y, this.rng.range(0, 6.283));
  }

  /** Closest living ship, optionally only those exposed outside the border. */
  prey(x: number, y: number, exposedOnly: boolean): PlayerState | null {
    let best: PlayerState | null = null;
    let bd = 1e9;
    for (const p of this.players) {
      if (!p.active || !p.alive || (exposedOnly && !p.cutting)) continue;
      const d = (moverX(p) - x) ** 2 + (moverY(p) - y) ** 2;
      if (d < bd) {
        bd = d;
        best = p;
      }
    }
    return best;
  }

  /** Move a body inside hostile space, bouncing off solid ground. */
  moveBody(b: { x: number; y: number; vx: number; vy: number }, clearance: number): boolean {
    const g = this.grid;
    const clear = Math.min(clearance, g.maxDist * 0.85);
    const nx = b.x + b.vx * DT;
    const ny = b.y + b.vy * DT;
    const d = g.distAt(nx, ny);
    let bounced = false;
    if (d < clear) {
      let gx = g.distAt(nx + 1, ny) - g.distAt(nx - 1, ny);
      let gy = g.distAt(nx, ny + 1) - g.distAt(nx, ny - 1);
      const l = Math.sqrt(gx * gx + gy * gy);
      if (l > 1e-4) {
        gx /= l;
        gy /= l;
        const dot = b.vx * gx + b.vy * gy;
        if (dot < 0) {
          b.vx -= 2 * dot * gx;
          b.vy -= 2 * dot * gy;
          bounced = true;
        }
        const push = Math.min(0.6, (clear - d) * 0.35);
        b.x += gx * push;
        b.y += gy * push;
      } else {
        b.x = nx;
        b.y = ny;
      }
    } else {
      b.x = nx;
      b.y = ny;
    }
    this.settle(b);
    return bounced;
  }

  /** Snap a body that ended up on solid ground to the closest hostile cell. */
  settle(b: { x: number; y: number }): void {
    const g = this.grid;
    if (g.ownerAt(b.x, b.y) === EMPTY) return;
    const i = g.nearest(b.x, b.y, (c) => g.owner[c] === EMPTY);
    if (i < 0) return;
    b.x = i % GRID_W;
    b.y = (i - b.x) / GRID_W;
  }

  // ------------------------------------------------------------ projectiles

  fire(kind: ShotKind, x: number, y: number, a: number, speed: number, owner = -1): void {
    const s = this.shots.find((o) => !o.active);
    if (!s) return;
    s.id = this.nextId++;
    s.active = true;
    s.kind = kind;
    s.x = x;
    s.y = y;
    s.vx = dcos(a) * speed;
    s.vy = dsin(a) * speed;
    s.r = [0.75, 0.95, 1.4, 1.1, 0.6][kind];
    s.life = kind === ShotKind.Flame ? 70 : 600;
    s.owner = owner;
    this.events.push({ t: 'fire', x, y, kind, a });
  }

  private killShot(s: ShotState): void {
    s.active = false;
    this.events.push({ t: 'shotDie', x: s.x, y: s.y, kind: s.kind });
  }

  private updateShots(): void {
    for (const s of this.shots) {
      if (!s.active) continue;
      if (s.owner < 0 && this.freeze > 0) continue;
      s.x += s.vx * DT;
      s.y += s.vy * DT;
      if (--s.life <= 0 || this.grid.ownerAt(s.x, s.y) !== EMPTY) {
        this.killShot(s);
        continue;
      }
      if (s.owner >= 0) {
        if (this.mode === 'versus' && this.hazard(s.x, s.y, s.r, s.owner)) {
          this.killShot(s);
          continue;
        }
        for (const e of this.enemies) {
          if (!e.active || (e.x - s.x) ** 2 + (e.y - s.y) ** 2 > (e.r + 1.1) ** 2) continue;
          if (e.orbit < 0) this.destroyEnemy(e, s.owner, 1);
          this.killShot(s);
          break;
        }
        for (const b of this.bosses) {
          if (!s.active || !b.alive || (b.x - s.x) ** 2 + (b.y - s.y) ** 2 >= b.r * b.r) continue;
          b.stun = 30;
          this.players[s.owner].score += 50;
          this.events.push({ t: 'bossHit', i: b.slot, x: s.x, y: s.y });
          this.killShot(s);
        }
      } else if (this.hazard(s.x, s.y, s.r)) this.killShot(s);
    }
  }

  /** Order-sensitive digest of the state, used to prove determinism and detect desyncs. */
  hash(): number {
    let h = 2166136261;
    const mix = (v: number) => {
      h = Math.imul(h ^ (v | 0), 16777619);
    };
    const o = this.grid.owner;
    for (let i = 0; i < GRID_N; i++) mix(o[i]);
    for (const p of this.players) mix(p.cx * 1000 + p.cy), mix(p.score), mix(p.lives), mix(p.prog * 1e6), mix(p.trail.length);
    for (const e of this.enemies) if (e.active) mix(e.x * 1e5), mix(e.y * 1e5);
    for (const s of this.shots) if (s.active) mix(s.x * 1e5), mix(s.y * 1e5);
    for (const b of this.bosses) mix(b.x * 1e5), mix(b.y * 1e5);
    mix(this.rng.state);
    return h >>> 0;
  }
}

function makePlayer(slot: number): PlayerState {
  return {
    slot, active: false, name: '', cx: 0, cy: 0, dir: 0, prog: 0, facing: 1, cutting: false, ox: 0, oy: 0, trail: [],
    spark: -1, alive: false, out: false, lives: START_LIVES, shield: 1, invuln: 0, respawn: 0, speedT: 0, laserT: 0,
    laserCd: 0, hitCd: 0, score: 0, cells: 0, kills: 0, input: { a: 0, b: 0, cut: false },
  };
}
