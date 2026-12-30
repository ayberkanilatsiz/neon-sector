import { GRID_W, MAX_PLAYERS, MAX_SEGMENTS } from './constants.ts';
import { decodeOwners, encodeOwners } from './grid.ts';
import type { Difficulty } from './difficulty.ts';
import type { Boss, Mode, PlayerState, SimEvent } from './types.ts';
import type { World } from './world.ts';

/** Bumped whenever client and server stop understanding each other. */
export const PROTOCOL = 2;
/** Simulation ticks between snapshots. */
export const SNAP_EVERY = 2;
export const NAME_MAX = 12;

export type NetMode = Exclude<Mode, 'single'>;
export interface LobbyPlayer {
  slot: number;
  name: string;
  ready: boolean;
  host: boolean;
  online: boolean;
}
export interface Lobby {
  code: string;
  mode: NetMode;
  /** Set by the host. */
  difficulty: Difficulty;
  open: boolean;
  state: 'lobby' | 'starting' | 'playing';
  /** Milliseconds until launch while `starting`. */
  startsIn: number;
  players: LobbyPlayer[];
}
export type Reply<T> = ({ ok: true } & T) | { ok: false; error: string };
export type JoinReply = Reply<{ slot: number; token: string; lobby: Lobby }>;

export interface ClientEvents {
  create: (q: { v: number; mode: NetMode; difficulty: Difficulty; name: string }, cb: (r: JoinReply) => void) => void;
  join: (q: { v: number; code: string; name: string }, cb: (r: JoinReply) => void) => void;
  quick: (q: { v: number; mode: NetMode; difficulty: Difficulty; name: string }, cb: (r: JoinReply) => void) => void;
  resume: (q: { code: string; token: string }, cb: (r: JoinReply) => void) => void;
  ready: (ready: boolean) => void;
  ship: (slot: number) => void;
  /** Host only. */
  difficulty: (d: Difficulty) => void;
  leave: () => void;
  /** Sequence number of the first input in the batch, then one packed input per tick. */
  i: (seq: number, inputs: number[]) => void;
  p: (cb: (tickRate: number) => void) => void;
}
export interface ServerEvents {
  lobby: (l: Lobby) => void;
  /** The caller's slot changed (ship pick). */
  slot: (slot: number) => void;
  start: (q: { level: number; slot: number; difficulty: Difficulty }) => void;
  s: (state: ArrayBuffer | Uint8Array, events: SimEvent[]) => void;
}

// ------------------------------------------------------------------ snapshot

export interface SnapPlayer {
  slot: number; active: boolean; alive: boolean; out: boolean; cutting: boolean;
  cx: number; cy: number; dir: number; prog: number; facing: number; ox: number; oy: number;
  spark: number; lives: number; shield: number; invuln: number; respawn: number; speedT: number; laserT: number;
  score: number; cells: number; kills: number; ack: number;
  /** Corner cells of the open trail: x0, y0, x1, y1 ... from its first to its last cell. */
  corners: number[];
}
export interface SnapEnemy { id: number; kind: number; x: number; y: number; a: number; orbit: number }
export interface SnapShot { id: number; kind: number; owner: number; x: number; y: number; vx: number; vy: number }
export interface SnapPower { id: number; kind: number; x: number; y: number }
export interface SnapBoss {
  kind: number; alive: boolean; x: number; y: number; a: number; r: number; r0: number; state: number; st: number; left: number;
  phase: number; beamA: number; beamLen: number; field: number; stun: number; segs: number; segX: number[]; segY: number[];
}
export interface Snapshot {
  tick: number; level: number; phase: number; phaseT: number; pct: number; matchTicks: number; freeze: number; winner: number;
  players: SnapPlayer[]; enemies: SnapEnemy[]; shots: SnapShot[]; powers: SnapPower[]; bosses: SnapBoss[];
  version: number;
  /** Ownership map, only present when it changed. */
  owners: Uint8Array | null;
}

const buf = new ArrayBuffer(65536);
const W = new DataView(buf);
let o = 0;
const u8 = (v: number) => W.setUint8(o++, v);
const u16 = (v: number) => (W.setUint16(o, v, true), (o += 2));
const u32 = (v: number) => (W.setUint32(o, v, true), (o += 4));
const i16 = (v: number) => (W.setInt16(o, Math.max(-32768, Math.min(32767, Math.round(v))), true), (o += 2));
const pos = (v: number) => i16(v * 128);
const ang = (v: number) => i16((Math.atan2(Math.sin(v), Math.cos(v)) / Math.PI) * 32767);

/** Reduce a cell path to the cells where it starts, turns and ends. */
export function trailCorners(p: Pick<PlayerState, 'trail'>, out: number[]): number[] {
  out.length = 0;
  const t = p.trail;
  for (let i = 0; i < t.length; i++) {
    if (i > 0 && i < t.length - 1 && t[i] - t[i - 1] === t[i + 1] - t[i]) continue;
    const x = t[i] % GRID_W;
    out.push(x, (t[i] - x) / GRID_W);
  }
  return out;
}
/** Inverse of `trailCorners`. */
export function expandCorners(c: number[], out: number[]): number[] {
  out.length = 0;
  for (let i = 0; i < c.length; i += 2) {
    const x = c[i], y = c[i + 1];
    if (i === 0) {
      out.push(y * GRID_W + x);
      continue;
    }
    let px = c[i - 2], py = c[i - 1];
    const dx = Math.sign(x - px), dy = Math.sign(y - py);
    while (px !== x || py !== y) {
      px += dx;
      py += dy;
      out.push(py * GRID_W + px);
    }
  }
  return out;
}

const corners: number[] = [];

export function encodeSnapshot(w: World, acks: number[], withGrid: boolean): Uint8Array {
  o = 0;
  u32(w.tick);
  u8(w.level);
  u8(w.phase);
  u16(w.phaseT);
  u16(Math.round(w.pct * 65535));
  u16(Math.max(0, Math.min(65535, w.matchTicks)));
  u16(w.freeze);
  u8(w.winner + 1);

  let mask = 0;
  for (const p of w.players) if (p.active || p.name) mask |= 1 << p.slot;
  u8(mask);
  for (const p of w.players) {
    if (!(mask & (1 << p.slot))) continue;
    u8((p.active ? 1 : 0) | (p.alive ? 2 : 0) | (p.out ? 4 : 0) | (p.cutting ? 8 : 0));
    u8(p.dir | (p.facing << 3));
    u8(p.cx);
    u8(p.cy);
    u16(Math.round(p.prog * 65535));
    u8(p.ox);
    u8(p.oy);
    i16(p.spark < 0 ? -1 : p.spark * 8);
    u8(Math.max(0, p.lives));
    u16(Math.round(p.shield * 65535));
    u16(p.invuln);
    u16(Math.max(0, p.respawn));
    u16(p.speedT);
    u16(p.laserT);
    u32(p.score);
    u16(p.cells);
    u8(p.kills);
    u16(acks[p.slot] & 65535);
    trailCorners(p, corners);
    u16(corners.length);
    for (const c of corners) u8(c);
  }

  let n = 0;
  for (const e of w.enemies) if (e.active) n++;
  u8(n);
  for (const e of w.enemies) {
    if (!e.active) continue;
    u16(e.id & 65535);
    u8(e.kind | ((e.orbit + 1) << 3));
    pos(e.x);
    pos(e.y);
    ang(e.a);
  }
  n = 0;
  for (const s of w.shots) if (s.active) n++;
  u8(n);
  for (const s of w.shots) {
    if (!s.active) continue;
    u16(s.id & 65535);
    u8(s.kind | ((s.owner + 1) << 4));
    pos(s.x);
    pos(s.y);
    i16(s.vx * 256);
    i16(s.vy * 256);
  }
  n = 0;
  for (const p of w.powers) if (p.active) n++;
  u8(n);
  for (const p of w.powers) {
    if (!p.active) continue;
    u16(p.id & 65535);
    u8(p.kind);
    u8(p.x);
    u8(p.y);
  }

  u8(w.bosses.length);
  for (const b of w.bosses) guardian(b);

  u16(w.grid.version & 65535);
  if (withGrid) {
    const g = encodeOwners(w.grid.owner);
    u16(g.length);
    new Uint8Array(buf, o, g.length).set(g);
    o += g.length;
  } else u16(0);
  return new Uint8Array(buf.slice(0, o));
}

function guardian(b: Boss): void {
  u8(b.kind | (b.alive ? 8 : 0) | (b.phase << 4));
  pos(b.x);
  pos(b.y);
  ang(b.a);
  u16(Math.round(b.r * 1024));
  u16(Math.round(b.r0 * 1024));
  u8(b.state);
  u16(b.st);
  i16(b.left);
  ang(b.beamA);
  pos(b.beamLen);
  pos(b.field);
  u8(Math.min(255, b.stun));
  u8(b.segs);
  for (let i = 0; i < b.segs; i++) {
    pos(b.segX[i]);
    pos(b.segY[i]);
  }
}

export function decodeSnapshot(data: ArrayBuffer | Uint8Array): Snapshot {
  const R = data instanceof Uint8Array ? new DataView(data.buffer, data.byteOffset, data.byteLength) : new DataView(data);
  let q = 0;
  const r8 = () => R.getUint8(q++);
  const r16 = () => ((q += 2), R.getUint16(q - 2, true));
  const r32 = () => ((q += 4), R.getUint32(q - 4, true));
  const ri = () => ((q += 2), R.getInt16(q - 2, true));
  const rp = () => ri() / 128;
  const ra = () => (ri() / 32767) * Math.PI;

  const tick = r32(), level = r8(), phase = r8(), phaseT = r16(), pct = r16() / 65535, matchTicks = r16(), freeze = r16(), winner = r8() - 1;
  const mask = r8();
  const players: SnapPlayer[] = [];
  for (let slot = 0; slot < MAX_PLAYERS; slot++) {
    if (!(mask & (1 << slot))) continue;
    const f = r8(), d = r8();
    const p: SnapPlayer = {
      slot, active: !!(f & 1), alive: !!(f & 2), out: !!(f & 4), cutting: !!(f & 8), dir: d & 7, facing: d >> 3,
      cx: r8(), cy: r8(), prog: r16() / 65535, ox: r8(), oy: r8(), spark: ri(), lives: r8(), shield: r16() / 65535, invuln: r16(), respawn: r16(),
      speedT: r16(), laserT: r16(), score: r32(), cells: r16(), kills: r8(), ack: r16(), corners: [],
    };
    p.spark = p.spark < 0 ? -1 : p.spark / 8;
    const n = r16();
    for (let i = 0; i < n; i++) p.corners.push(r8());
    players.push(p);
  }
  const enemies: SnapEnemy[] = [];
  for (let n = r8(); n > 0; n--) {
    const id = r16(), k = r8();
    enemies.push({ id, kind: k & 7, orbit: (k >> 3) - 1, x: rp(), y: rp(), a: ra() });
  }
  const shots: SnapShot[] = [];
  for (let n = r8(); n > 0; n--) {
    const id = r16(), k = r8();
    shots.push({ id, kind: k & 15, owner: (k >> 4) - 1, x: rp(), y: rp(), vx: ri() / 256, vy: ri() / 256 });
  }
  const powers: SnapPower[] = [];
  for (let n = r8(); n > 0; n--) powers.push({ id: r16(), kind: r8(), x: r8(), y: r8() });

  const bosses: SnapBoss[] = [];
  for (let n = r8(); n > 0; n--) {
    const k = r8();
    const b: SnapBoss = {
      kind: k & 7, alive: !!(k & 8), phase: k >> 4, x: rp(), y: rp(), a: ra(), r: r16() / 1024, r0: r16() / 1024, state: r8(), st: r16(), left: ri(),
      beamA: ra(), beamLen: rp(), field: rp(), stun: r8(), segs: r8(), segX: [], segY: [],
    };
    for (let i = 0; i < Math.min(b.segs, MAX_SEGMENTS); i++) {
      b.segX.push(rp());
      b.segY.push(rp());
    }
    bosses.push(b);
  }
  const version = r16();
  const len = r16();
  const owners = len ? new Uint8Array(R.buffer, R.byteOffset + q, len) : null;
  return { tick, level, phase, phaseT, pct, matchTicks, freeze, winner, players, enemies, shots, powers, bosses, version, owners };
}
export { decodeOwners };

export const cleanName = (v: unknown): string => {
  const s = typeof v === 'string' ? v.replace(/[^\p{L}\p{N} _.\-]/gu, '').trim().slice(0, NAME_MAX) : '';
  return s || 'PILOT';
};
