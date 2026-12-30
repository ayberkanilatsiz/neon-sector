import { CELL } from '../gfx/space.ts';
import { MAX_ENEMIES, MAX_PLAYERS, MAX_POWERUPS, MAX_SEGMENTS, MAX_SHOTS } from '../../../shared/constants.ts';
import { MAX_GUARDIANS, type Difficulty } from '../../../shared/difficulty.ts';
import { Grid } from '../../../shared/grid.ts';
import { BossKind, BossState, Phase, type Input, type Mode, type SimEvent } from '../../../shared/types.ts';

/**
 * Everything the renderer, HUD and audio may read. Positions are already interpolated for
 * this frame, in cell coordinates. One instance is reused for the whole session, so
 * filling it every frame allocates nothing.
 */
export interface PlayerView {
  slot: number;
  active: boolean;
  name: string;
  x: number;
  y: number;
  facing: number;
  moving: boolean;
  cutting: boolean;
  alive: boolean;
  out: boolean;
  lives: number;
  shield: number;
  invuln: number;
  respawn: number;
  speedT: number;
  laserT: number;
  score: number;
  cells: number;
  kills: number;
  /** Corner points of the open trail: x0, y0, x1, y1, ... ending at the ship. */
  trail: Float32Array;
  trailN: number;
  /** Length of the trail and position of the spark along it, in cells. */
  trailLen: number;
  spark: number;
}
export interface EnemyView { active: boolean; id: number; kind: number; x: number; y: number; a: number; orbit: number }
export interface ShotView { active: boolean; id: number; kind: number; x: number; y: number; vx: number; vy: number; owner: number }
export interface PowerView { active: boolean; id: number; kind: number; x: number; y: number }
export interface BossView {
  /** Part of this sector's line-up, fallen or not. */
  active: boolean;
  kind: BossKind; alive: boolean; x: number; y: number; a: number; r: number; r0: number;
  state: BossState; st: number; left: number; phase: number; beamA: number; beamLen: number; field: number; stun: number;
  segs: number; segX: Float32Array; segY: Float32Array;
}

export const MAX_TRAIL_POINTS = 256;

export interface View {
  mode: Mode;
  difficulty: Difficulty;
  self: number;
  tick: number;
  level: number;
  phase: Phase;
  phaseT: number;
  pct: number;
  target: number;
  matchTicks: number;
  freeze: number;
  winner: number;
  grid: Grid;
  players: PlayerView[];
  enemies: EnemyView[];
  shots: ShotView[];
  powers: PowerView[];
  /** The sector's own guardian first, then its escorts. Always MAX_GUARDIANS long. */
  bosses: BossView[];
}

export function createView(): View {
  return {
    mode: 'single', difficulty: 0, self: 0, tick: 0, level: 0, phase: Phase.Intro, phaseT: 0, pct: 0, target: 0.75, matchTicks: 0, freeze: 0, winner: -1,
    grid: new Grid(),
    players: Array.from({ length: MAX_PLAYERS }, (_, slot) => ({
      slot, active: false, name: '', x: 0, y: 0, facing: 1, moving: false, cutting: false, alive: false, out: false, lives: 0,
      shield: 0, invuln: 0, respawn: 0, speedT: 0, laserT: 0, score: 0, cells: 0, kills: 0,
      trail: new Float32Array(MAX_TRAIL_POINTS * 2), trailN: 0, trailLen: 0, spark: -1,
    })),
    enemies: Array.from({ length: MAX_ENEMIES }, () => ({ active: false, id: 0, kind: 0, x: 0, y: 0, a: 0, orbit: -1 })),
    shots: Array.from({ length: MAX_SHOTS }, () => ({ active: false, id: 0, kind: 0, x: 0, y: 0, vx: 0, vy: 0, owner: -1 })),
    powers: Array.from({ length: MAX_POWERUPS }, () => ({ active: false, id: 0, kind: 0, x: 0, y: 0 })),
    bosses: Array.from({ length: MAX_GUARDIANS }, () => ({
      active: false, kind: BossKind.Sentinel, alive: false, x: 84, y: 48, a: 0, r: 7, r0: 7, state: BossState.Drift, st: 0, left: 0, phase: 0,
      beamA: 0, beamLen: 0, field: 0, stun: 0, segs: 0, segX: new Float32Array(MAX_SEGMENTS), segY: new Float32Array(MAX_SEGMENTS),
    })),
  };
}

/** Whoever holds the sector now: its own guardian, or the first escort left standing. */
export const chief = (v: View): BossView => v.bosses.find((b) => b.alive) ?? v.bosses[0];

/** A running match, wherever it is simulated. */
export interface Session {
  readonly view: View;
  /** Advance by real time and refresh `view`. */
  update(dt: number, input: Input): void;
  /** Hand over simulation events that became visible since the last call. */
  drain(sink: (e: SimEvent) => void): void;
  skip(): void;
  dispose(): void;
}

export const cellsToWorld = (c: number) => c * CELL;
