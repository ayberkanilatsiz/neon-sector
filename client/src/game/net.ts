import { io, type Socket } from 'socket.io-client';
import { DT, EMPTY, GRID_N, GRID_W, MAX_PLAYERS, PLAYER_BOOST, PLAYER_SPEED, SPARK_SPEED, TICK_RATE } from '../../../shared/constants.ts';
import { MAX_GUARDIANS, type Difficulty } from '../../../shared/difficulty.ts';
import { Grid, MOVE_CANCEL, MOVE_CLOSE, MOVE_CUT, decodeOwners, moverX, moverY, stepMove, type Mover } from '../../../shared/grid.ts';
import { wrapAngle } from '../../../shared/math.ts';
import {
  PROTOCOL, decodeSnapshot, expandCorners,
  type ClientEvents, type JoinReply, type Lobby, type NetMode, type ServerEvents, type SnapBoss, type SnapPlayer, type Snapshot,
} from '../../../shared/net.ts';
import { DX, DY, Phase, packInput, unpackInput, type Input, type SimEvent } from '../../../shared/types.ts';
import { LEVELS, lineup } from '../../../shared/levels.ts';
import { VERSUS_FILL } from '../../../shared/constants.ts';
import { placeShip } from './local.ts';
import { MAX_TRAIL_POINTS, createView, type BossView, type PlayerView, type Session, type View } from './view.ts';

const MS = 1000 / TICK_RATE;
/** Remote ships are shown this many ticks in the past, plus measured jitter. */
const DELAY = 4;
const newer = (a: number, b: number) => ((a - b) & 65535) < 32768 && a !== b;

/** One connection to the server: rooms, lobby state, ping. Outlives individual matches. */
export class Link {
  readonly socket: Socket<ServerEvents, ClientEvents>;
  lobby: Lobby | null = null;
  slot = 0;
  ping = 0;
  tickRate = TICK_RATE;
  private token = '';
  private timer = 0;
  onLobby: (l: Lobby | null) => void = () => {};
  onStart: (q: { level: number; slot: number; difficulty: Difficulty }) => void = () => {};
  onSnapshot: (data: ArrayBuffer | Uint8Array, events: SimEvent[]) => void = () => {};
  /** The seat is gone for good. */
  onLost: (why: string) => void = () => {};
  onResume: () => void = () => {};

  constructor(url?: string) {
    this.socket = url ? io(url, { transports: ['websocket'], autoConnect: false }) : io({ transports: ['websocket'], autoConnect: false });
    const s = this.socket;
    s.on('lobby', (l) => this.onLobby((this.lobby = l)));
    s.on('slot', (n) => {
      this.slot = n;
      this.onLobby(this.lobby);
    });
    s.on('start', (q) => {
      this.slot = q.slot;
      this.onStart(q);
    });
    s.on('s', (d, e) => this.onSnapshot(d, e));
    s.on('connect', () => {
      if (!this.token || !this.lobby) return;
      const code = this.lobby.code;
      s.emit('resume', { code, token: this.token }, (r) => {
        if (r.ok) {
          this.lobby = r.lobby;
          this.onResume();
          this.onLobby(r.lobby);
        } else this.fail(r.error);
      });
    });
    s.on('connect_error', () => {
      if (!this.token) return;
      if (++this.misses > 6) this.fail('SERVER UNREACHABLE');
    });
    this.timer = window.setInterval(() => {
      if (!s.connected) return;
      const t = performance.now();
      s.volatile.emit('p', (rate) => {
        const ms = performance.now() - t;
        this.ping = this.ping ? this.ping + (ms - this.ping) * 0.3 : ms;
        this.tickRate = rate;
        this.misses = 0;
      });
    }, 1000);
  }
  private misses = 0;
  private fail(why: string): void {
    this.token = '';
    this.lobby = null;
    this.onLost(why);
  }

  get connected(): boolean {
    return this.socket.connected;
  }

  private open(): Promise<void> {
    if (this.socket.connected) return Promise.resolve();
    return new Promise((res, rej) => {
      const t = window.setTimeout(() => done(new Error('SERVER UNREACHABLE')), 5000);
      const done = (e?: Error) => {
        window.clearTimeout(t);
        this.socket.off('connect', ok);
        if (e) {
          this.socket.disconnect();
          rej(e);
        } else res();
      };
      const ok = () => done();
      this.socket.on('connect', ok);
      this.socket.connect();
    });
  }
  private async seat(ask: (cb: (r: JoinReply) => void) => void): Promise<Lobby> {
    this.token = '';
    await this.open();
    const r = await new Promise<JoinReply>((res) => ask(res));
    if (!r.ok) throw new Error(r.error);
    this.slot = r.slot;
    this.token = r.token;
    this.lobby = r.lobby;
    return r.lobby;
  }
  create(mode: NetMode, difficulty: Difficulty, name: string): Promise<Lobby> {
    return this.seat((cb) => this.socket.emit('create', { v: PROTOCOL, mode, difficulty, name }, cb));
  }
  join(code: string, name: string): Promise<Lobby> {
    return this.seat((cb) => this.socket.emit('join', { v: PROTOCOL, code, name }, cb));
  }
  quick(mode: NetMode, difficulty: Difficulty, name: string): Promise<Lobby> {
    return this.seat((cb) => this.socket.emit('quick', { v: PROTOCOL, mode, difficulty, name }, cb));
  }
  ready(v: boolean): void {
    this.socket.emit('ready', v);
  }
  pick(slot: number): void {
    this.socket.emit('ship', slot);
  }
  setDifficulty(d: Difficulty): void {
    this.socket.emit('difficulty', d);
  }
  leave(): void {
    this.token = '';
    this.lobby = null;
    if (this.socket.connected) this.socket.emit('leave');
  }
  close(): void {
    window.clearInterval(this.timer);
    this.socket.disconnect();
  }
}

interface Ghost { x: number; y: number; seen: number }

/**
 * A match simulated elsewhere. The local ship is predicted with the very same movement
 * code the server runs and corrected by replaying unacknowledged inputs. Other ships are
 * interpolated along their real path. Hostiles are carried forward to the moment our
 * inputs will land, so what you dodge on screen is what the server checks.
 */
export class NetSession implements Session {
  readonly view: View = createView();
  private snaps: Snapshot[] = [];
  private events: { tick: number; e: SimEvent }[] = [];
  private out: SimEvent[] = [];
  private maps: { tick: number; owners: Uint8Array; version: number }[] = [];
  /** Latest confirmed ownership, and the lattice prediction runs on. */
  private truth = new Uint8Array(GRID_N);
  private grid = new Grid();
  private dirty = false;
  private me: Mover = { cx: 0, cy: 0, dir: 0, prog: 0, facing: 1, cutting: false, ox: 0, oy: 0, trail: [] };
  private speedT = 0;
  private live = false;
  private px = 0;
  private py = 0;
  private off = { x: 0, y: 0 };
  /** The trail of a cut we have closed but the server has not confirmed. */
  private sealed: { trail: number[]; ox: number; oy: number; x: number; y: number; t: number } | null = null;
  private pending: { seq: number; v: number }[] = [];
  private batch: number[] = [];
  private seq = 0;
  private acc = 0;
  private clock = -1;
  private offset = -Infinity;
  private jitter = 0;
  private near = new Map<number, Ghost>();
  private bossAt: Ghost[] = Array.from({ length: MAX_GUARDIANS }, () => ({ x: 84, y: 48, seen: 0 }));
  private frame = 0;
  private tmp: Input = { a: 0, b: 0, cut: false };
  private scratch: number[] = [];

  constructor(private link: Link, mode: NetMode, private slot: number, level: number, difficulty: Difficulty, names: { slot: number; name: string }[]) {
    const v = this.view;
    v.mode = mode;
    v.difficulty = difficulty;
    v.self = slot;
    v.level = level;
    v.target = mode === 'versus' ? VERSUS_FILL : LEVELS[level].target;
    v.grid.reset();
    this.grid.reset();
    this.truth.set(this.grid.owner);
    for (const n of names) v.players[n.slot].name = n.name;
    // The line-up is known before the first snapshot arrives, so the set can be dressed for it.
    lineup(level, difficulty).forEach((kind, i) => Object.assign(v.bosses[i], { active: true, kind }));
    link.onSnapshot = (d, e) => this.receive(decodeSnapshot(d), e, performance.now());
    link.onResume = () => this.resync();
  }

  private resync(): void {
    this.pending.length = 0;
    this.batch.length = 0;
    this.seq = 0;
    this.snaps.length = 0;
    this.offset = -Infinity;
    this.clock = -1;
  }

  // ----------------------------------------------------------------- incoming

  private receive(s: Snapshot, events: SimEvent[], now: number): void {
    const off = s.tick * MS - now;
    if (this.offset === -Infinity) this.offset = off;
    this.jitter += (Math.abs(off - this.offset) - this.jitter) * 0.06;
    this.offset += (off - this.offset) * (off > this.offset ? 0.5 : 0.015);
    this.snaps.push(s);
    if (this.snaps.length > 40) this.snaps.shift();

    let hold = false;
    for (const e of events) {
      const p = 'p' in e ? e.p : -1;
      if (p === this.slot && (e.t === 'cutStart' || e.t === 'cutCancel')) continue; // already shown when predicted
      if (p === this.slot && (e.t === 'capture' || e.t === 'death')) this.sealed = null;
      const remote = p >= 0 && p !== this.slot && (e.t === 'capture' || e.t === 'cutStart' || e.t === 'cutCancel' || e.t === 'death' || e.t === 'respawn');
      if (remote) {
        this.events.push({ tick: s.tick, e });
        if (e.t === 'capture') hold = true;
      } else this.out.push(e);
      if (e.t === 'level') hold = false;
    }
    if (s.owners) {
      decodeOwners(s.owners, this.truth);
      this.dirty = true;
      this.maps.push({ tick: s.tick, owners: this.truth.slice(), version: s.version });
      if (!hold) this.showMaps(Infinity);
    }
    this.reconcile(s);
  }

  private showMaps(until: number): void {
    let last = null;
    while (this.maps.length && this.maps[0].tick <= until) last = this.maps.shift()!;
    if (!last) return;
    this.view.grid.owner.set(last.owners);
    this.view.grid.rebuild();
  }

  private reconcile(s: Snapshot): void {
    const p = s.players.find((q) => q.slot === this.slot);
    if (!p) return;
    const g = this.grid, m = this.me;
    if (this.dirty) {
      g.owner.set(this.truth);
      g.rebuild();
      this.dirty = false;
    }
    g.trail.fill(0);
    for (const q of s.players) {
      if (!q.cutting) continue;
      for (const c of expandCorners(q.corners, q.slot === this.slot ? m.trail : this.scratch)) g.trail[c] = q.slot + 1;
    }
    if (!p.cutting) m.trail.length = 0;
    const wasX = moverX(m), wasY = moverY(m), was = this.live;
    m.cx = p.cx;
    m.cy = p.cy;
    m.dir = p.dir;
    m.prog = p.prog;
    m.facing = p.facing;
    m.cutting = p.cutting;
    m.ox = p.ox;
    m.oy = p.oy;
    this.speedT = p.speedT;
    this.live = p.alive && p.active && s.phase === Phase.Play;
    while (this.pending.length && !newer(this.pending[0].seq, p.ack)) this.pending.shift();
    for (const q of this.pending) this.step(q.v, false);

    // Whatever prediction got wrong melts away over a few frames.
    const dx = wasX - moverX(m), dy = wasY - moverY(m);
    if (was && this.live && Math.abs(dx) + Math.abs(dy) < 8) {
      this.off.x += dx;
      this.off.y += dy;
      this.px -= dx;
      this.py -= dy;
    } else {
      this.off.x = this.off.y = 0;
      this.px = moverX(m);
      this.py = moverY(m);
    }
  }

  // --------------------------------------------------------------- prediction

  private step(v: number, first: boolean): void {
    if (!this.live) return;
    const m = this.me, g = this.grid;
    const speed = PLAYER_SPEED * (this.speedT > 0 ? PLAYER_BOOST : 1) * DT;
    if (this.speedT > 0) this.speedT--;
    const ev = stepMove(g, m, this.slot, unpackInput(v, this.tmp), speed);
    if (first && ev & MOVE_CUT) this.out.push({ t: 'cutStart', p: this.slot, x: m.cx, y: m.cy });
    if (first && ev & MOVE_CANCEL) this.out.push({ t: 'cutCancel', p: this.slot });
    if (ev & MOVE_CLOSE) {
      // Treat the line as solid ground until the server fills in the rest.
      this.sealed ??= { trail: m.trail.slice(), ox: m.ox, oy: m.oy, x: m.cx, y: m.cy, t: performance.now() };
      for (const c of m.trail) {
        g.owner[c] = this.slot + 1;
        g.trail[c] = 0;
      }
      m.trail.length = 0;
      m.cutting = false;
      g.rebuild();
      this.dirty = true;
    }
  }

  update(dt: number, input: Input): void {
    this.frame++;
    this.acc = Math.min(this.acc + dt, 0.25);
    while (this.acc >= DT) {
      this.acc -= DT;
      this.px = moverX(this.me);
      this.py = moverY(this.me);
      const v = packInput(input);
      this.seq = (this.seq + 1) & 65535;
      this.pending.push({ seq: this.seq, v });
      if (this.pending.length > 240) this.pending.shift();
      this.batch.push(v);
      this.step(v, true);
      if (this.batch.length >= 2) this.flush();
    }
    const k = Math.exp(-dt * 14);
    this.off.x *= k;
    this.off.y *= k;
    this.sync(dt);
  }

  private flush(): void {
    if (this.link.connected) this.link.socket.emit('i', (this.seq - this.batch.length + 1) & 65535, this.batch);
    this.batch = [];
  }

  // ------------------------------------------------------------------- output

  private sync(dt: number): void {
    const n = this.snaps.length;
    if (n === 0) return;
    const v = this.view;
    const last = this.snaps[n - 1];
    const seen = (performance.now() + this.offset) / MS;
    const goal = seen - DELAY - Math.min(8, (this.jitter * 2) / MS);
    if (this.clock < 0 || Math.abs(goal - this.clock) > 30) this.clock = goal;
    this.clock += dt * TICK_RATE;
    this.clock += (goal - this.clock) * Math.min(1, dt * 3);

    let i = n - 1;
    while (i > 0 && this.snaps[i].tick > this.clock) i--;
    const A = this.snaps[i], B = this.snaps[Math.min(n - 1, i + 1)];
    const span = B.tick - A.tick;
    const t = span > 0 ? Math.max(0, Math.min(1, (this.clock - A.tick) / span)) : 1;
    if (i > 2) this.snaps.splice(0, i - 2);

    while (this.events.length && this.events[0].tick <= this.clock) this.out.push(this.events.shift()!.e);
    this.showMaps(this.clock);

    const ahead = Math.max(0, Math.min(8, seen - last.tick));
    v.tick = last.tick + ahead;
    v.level = last.level;
    v.phase = last.phase;
    v.phaseT = last.phaseT + ahead;
    v.pct = last.pct;
    v.target = v.mode === 'versus' ? VERSUS_FILL : LEVELS[last.level].target;
    v.matchTicks = last.matchTicks;
    v.freeze = last.freeze;
    v.winner = last.winner;

    for (let s = 0; s < MAX_PLAYERS; s++) {
      const d = v.players[s];
      const now = last.players.find((p) => p.slot === s);
      if (!now) {
        d.active = false;
        continue;
      }
      d.active = now.active;
      d.lives = now.lives;
      d.out = now.out;
      d.shield = now.shield;
      d.invuln = now.invuln;
      d.respawn = now.respawn;
      d.speedT = now.speedT;
      d.laserT = now.laserT;
      d.score = now.score;
      d.cells = now.cells;
      d.kills = now.kills;
      if (s === this.slot) this.own(d, now, ahead);
      else this.remote(d, A.players.find((p) => p.slot === s) ?? now, B.players.find((p) => p.slot === s) ?? now, t);
    }
    this.hostiles(last, dt, ahead + Math.min(12, this.link.ping / MS) + 1);
  }

  private own(d: PlayerView, s: SnapPlayer, ahead: number): void {
    d.alive = s.alive;
    placeShip(d, this.me, this.px, this.py, this.live ? this.acc / DT : 1);
    d.moving = d.moving && this.live;
    d.spark = s.spark >= 0 ? s.spark + (ahead * SPARK_SPEED) / TICK_RATE : -1;
    d.x += this.off.x;
    d.y += this.off.y;
    if (this.sealed) {
      if (performance.now() - this.sealed.t > 900) this.sealed = null;
      else if (!d.cutting) this.drawSealed(d);
    }
  }
  private drawSealed(d: PlayerView): void {
    const q = this.sealed!;
    const cells = q.trail;
    let n = 0;
    const put = (x: number, y: number) => {
      if (n >= MAX_TRAIL_POINTS) return;
      d.trail[n * 2] = x;
      d.trail[n * 2 + 1] = y;
      n++;
    };
    put(q.ox, q.oy);
    for (let i = 0; i < cells.length; i++) {
      const x = cells[i] % GRID_W;
      if (i > 0 && i < cells.length - 1 && cells[i] - cells[i - 1] === cells[i + 1] - cells[i]) continue;
      put(x, (cells[i] - x) / GRID_W);
    }
    put(q.x, q.y);
    d.trailN = n;
    d.trailLen = cells.length + 1;
    d.cutting = true;
  }

  private remote(d: PlayerView, a: SnapPlayer, b: SnapPlayer, t: number): void {
    d.alive = a.alive && b.alive ? true : t < 0.5 ? a.alive : b.alive;
    const ax = a.cx + DX[a.dir] * a.prog, ay = a.cy + DY[a.dir] * a.prog;
    const bx = b.cx + DX[b.dir] * b.prog, by = b.cy + DY[b.dir] * b.prog;
    d.moving = ax !== bx || ay !== by;
    d.facing = t > 0.5 ? b.facing : a.facing;
    d.spark = a.spark >= 0 ? a.spark + (this.clock - this.snaps[0].tick > 0 ? t * (b.spark >= 0 ? b.spark - a.spark : 0) : 0) : -1;
    d.cutting = b.cutting && (a.cutting || t > 0.5);
    if (d.cutting) {
      // Reveal the newer path up to the interpolated length: the ship rides its own line.
      const same = a.cutting && a.ox === b.ox && a.oy === b.oy;
      const la = same ? pathLength(a, ax, ay) : 0;
      const lb = pathLength(b, bx, by);
      walk(d, b, bx, by, la + (lb - la) * t);
      return;
    }
    d.trailN = 0;
    d.trailLen = 0;
    const jump = Math.abs(ax - bx) + Math.abs(ay - by) > 6;
    d.x = jump ? bx : ax + (bx - ax) * t;
    d.y = jump ? by : ay + (by - ay) * t;
  }

  /** Place hostiles where they will be when an input sent now is applied. */
  private hostiles(s: Snapshot, dt: number, lead: number): void {
    const v = this.view;
    const g = v.grid;
    const old = this.snaps.length > 2 ? this.snaps[this.snaps.length - 3] : s;
    const gap = Math.max(1, s.tick - old.tick);
    const still = s.freeze > 0 || s.phase !== Phase.Play;
    const k = still ? 1 : 1 - Math.exp(-dt * 20);

    for (let i = 0; i < v.enemies.length; i++) {
      const e = s.enemies[i], d = v.enemies[i];
      d.active = !!e;
      if (!e) continue;
      const was = old.enemies.find((q) => q.id === e.id);
      let x = e.x, y = e.y;
      if (was && !still) {
        for (let f = lead / gap; f > 0.05; f *= 0.5) {
          const nx = e.x + (e.x - was.x) * f, ny = e.y + (e.y - was.y) * f;
          if (g.ownerAt(nx, ny) !== EMPTY) continue;
          x = nx;
          y = ny;
          break;
        }
      }
      let q = this.near.get(e.id);
      if (!q || Math.abs(q.x - x) + Math.abs(q.y - y) > 9) this.near.set(e.id, (q = { x, y, seen: 0 }));
      q.x += (x - q.x) * k;
      q.y += (y - q.y) * k;
      q.seen = this.frame;
      d.id = e.id;
      d.kind = e.kind;
      d.x = q.x;
      d.y = q.y;
      d.a = e.a;
      d.orbit = e.orbit;
    }
    if (this.frame % 120 === 0) for (const [id, q] of this.near) if (this.frame - q.seen > 60) this.near.delete(id);

    for (let i = 0; i < v.shots.length; i++) {
      const q = s.shots[i], d = v.shots[i];
      d.active = !!q;
      if (!q) continue;
      const f = s.phase !== Phase.Play || (s.freeze > 0 && q.owner < 0) ? 0 : lead * DT;
      d.id = q.id;
      d.kind = q.kind;
      d.owner = q.owner;
      d.vx = q.vx;
      d.vy = q.vy;
      d.x = q.x + q.vx * f;
      d.y = q.y + q.vy * f;
      if (g.ownerAt(d.x, d.y) !== EMPTY) d.active = false;
    }
    for (let i = 0; i < v.powers.length; i++) {
      const q = s.powers[i], d = v.powers[i];
      d.active = !!q;
      if (q) Object.assign(d, q);
    }

    for (let i = 0; i < v.bosses.length; i++) {
      const b = s.bosses[i], d = v.bosses[i];
      d.active = !!b;
      if (b) this.guardian(b, old.bosses[i] ?? b, d, this.bossAt[i], still, lead, gap, k);
      else d.alive = false;
    }
  }

  private guardian(b: SnapBoss, o: SnapBoss, d: BossView, q: Ghost, still: boolean, lead: number, gap: number, k: number): void {
    const g = this.view.grid;
    const same = o.kind === b.kind && o.alive && b.alive;
    const f = same && !still ? lead / gap : 0;
    let x = b.x + (b.x - o.x) * f, y = b.y + (b.y - o.y) * f;
    if (g.ownerAt(x, y) !== EMPTY) {
      x = b.x;
      y = b.y;
    }
    if (Math.abs(q.x - x) + Math.abs(q.y - y) > 16) {
      q.x = x;
      q.y = y;
    }
    q.x += (x - q.x) * k;
    q.y += (y - q.y) * k;
    d.kind = b.kind;
    d.alive = b.alive;
    d.x = q.x;
    d.y = q.y;
    d.a = b.a + (same ? wrapAngle(b.a - o.a) * f : 0);
    d.r = b.r;
    d.r0 = b.r0;
    d.state = b.state;
    d.st = b.st + lead;
    d.left = Math.max(0, b.left - lead);
    d.phase = b.phase;
    d.beamA = b.beamA + (same && o.state === b.state ? wrapAngle(b.beamA - o.beamA) * f : 0);
    d.beamLen = b.beamLen;
    d.field = b.field > 0 && o.field > 0 && o.state === b.state ? Math.max(0, b.field + (b.field - o.field) * f) : b.field;
    d.stun = b.stun;
    d.segs = b.segs;
    for (let i = 0; i < d.segX.length; i++) {
      const j = Math.min(i, b.segs - 1);
      if (j < 0) break;
      const px = b.segX[j], py = b.segY[j];
      const ox = o.segX[j] ?? px, oy = o.segY[j] ?? py;
      d.segX[i] = px + (px - ox) * f;
      d.segY[i] = py + (py - oy) * f;
    }
  }

  drain(sink: (e: SimEvent) => void): void {
    for (const e of this.out) sink(e);
    this.out.length = 0;
  }
  skip(): void {}
  dispose(): void {
    this.link.onSnapshot = () => {};
    this.link.onResume = () => {};
  }
}

function pathLength(p: SnapPlayer, hx: number, hy: number): number {
  let l = 0, x = p.ox, y = p.oy;
  for (let i = 0; i < p.corners.length; i += 2) {
    l += Math.abs(p.corners[i] - x) + Math.abs(p.corners[i + 1] - y);
    x = p.corners[i];
    y = p.corners[i + 1];
  }
  return l + Math.abs(hx - x) + Math.abs(hy - y);
}

/** Write the first `len` cells of a path into a player view and stand the ship on its end. */
function walk(d: PlayerView, p: SnapPlayer, hx: number, hy: number, len: number): void {
  let x = p.ox, y = p.oy, left = len, n = 1;
  d.trail[0] = x;
  d.trail[1] = y;
  const c = p.corners;
  for (let i = 0; i <= c.length && n < MAX_TRAIL_POINTS; i += 2) {
    const tx = i < c.length ? c[i] : hx, ty = i < c.length ? c[i + 1] : hy;
    const l = Math.abs(tx - x) + Math.abs(ty - y);
    const f = l > 0 ? Math.min(1, left / l) : 1;
    x += (tx - x) * f;
    y += (ty - y) * f;
    d.trail[n * 2] = x;
    d.trail[n * 2 + 1] = y;
    n++;
    left -= l;
    if (left <= 0) break;
  }
  d.trailN = n;
  d.trailLen = len;
  d.x = x;
  d.y = y;
}
