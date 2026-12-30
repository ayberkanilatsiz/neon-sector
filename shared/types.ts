export type Mode = 'single' | 'coop' | 'versus';

export const enum Dir {
  None = 0,
  Up = 1,
  Right = 2,
  Down = 3,
  Left = 4,
}

export const DX = [0, 0, 1, 0, -1] as const;
export const DY = [0, -1, 0, 1, 0] as const;
export const OPPOSITE = [0, 3, 4, 1, 2] as const;

/** One tick of player intent. `a` is the most recently pressed direction, `b` the other held one. */
export interface Input {
  a: number;
  b: number;
  cut: boolean;
}

export const packInput = (i: Input) => i.a | (i.b << 3) | (i.cut ? 64 : 0);
export const unpackInput = (v: number, out: Input): Input => {
  const a = v & 7;
  const b = (v >> 3) & 7;
  out.a = a <= 4 ? a : 0;
  out.b = b <= 4 ? b : 0;
  out.cut = (v & 64) !== 0;
  return out;
};

export const enum Phase {
  Intro = 0,
  Play = 1,
  Clear = 2,
  Over = 3,
  Victory = 4,
}

export const enum BossKind {
  Sentinel = 0,
  Abyss = 1,
  Colossus = 2,
  Serpent = 3,
  Overlord = 4,
}

export const enum BossState {
  Drift = 0,
  Aim = 1,
  Fire = 2,
  BeamCharge = 3,
  Beam = 4,
  LashCharge = 5,
  Lash = 6,
  DashCharge = 7,
  Dash = 8,
  FieldCharge = 9,
  Transform = 10,
  Breath = 11,
  Dead = 12,
}

export const enum EnemyKind {
  Shard = 0,
  Seeker = 1,
  Weaver = 2,
  Drone = 3,
}

export const enum ShotKind {
  Bolt = 0,
  Orb = 1,
  Shell = 2,
  Flame = 3,
  Laser = 4,
}

export const enum PowerKind {
  Speed = 0,
  Shield = 1,
  Freeze = 2,
  Laser = 3,
  Nova = 4,
  Life = 5,
}
export const POWER_NAMES = ['OVERDRIVE', 'SHIELD', 'STASIS', 'LANCE', 'NOVA', 'EXTRA SHIP'] as const;

export type SimEvent =
  | { t: 'cutStart'; p: number; x: number; y: number }
  | { t: 'cutCancel'; p: number }
  | { t: 'capture'; p: number; x: number; y: number; cells: number; gain: number; pct: number; score: number; trail: number }
  | { t: 'spark'; p: number; x: number; y: number }
  | { t: 'death'; p: number; x: number; y: number; by: number; out: boolean }
  | { t: 'respawn'; p: number; x: number; y: number }
  | { t: 'shieldHit'; p: number; x: number; y: number; ang: number }
  | { t: 'shieldLow'; p: number }
  | { t: 'shieldOut'; p: number }
  | { t: 'enemyDie'; id: number; kind: EnemyKind; x: number; y: number; p: number }
  | { t: 'enemySpawn'; id: number; kind: EnemyKind; x: number; y: number }
  | { t: 'shotDie'; x: number; y: number; kind: ShotKind }
  | { t: 'fire'; x: number; y: number; kind: ShotKind; a: number }
  | { t: 'power'; p: number; kind: PowerKind; x: number; y: number }
  | { t: 'powerSpawn'; kind: PowerKind; x: number; y: number }
  | { t: 'boss'; i: number; state: BossState; x: number; y: number }
  | { t: 'bossPhase'; i: number; phase: number; x: number; y: number }
  | { t: 'bossHit'; i: number; x: number; y: number }
  /** `i` is the guardian's place in the sector. `last` marks the one whose fall ends it. */
  | { t: 'bossDie'; i: number; x: number; y: number; p: number; bonus: number; last: boolean }
  | { t: 'phase'; phase: Phase; level: number }
  | { t: 'level'; level: number };

export interface PlayerState {
  slot: number;
  active: boolean;
  name: string;
  /** Last lattice cell reached, movement direction and progress towards the next cell. */
  cx: number;
  cy: number;
  dir: number;
  prog: number;
  facing: number;
  cutting: boolean;
  /** Border cell the current cut left from. */
  ox: number;
  oy: number;
  /** Cell indices of the open trail, oldest first. */
  trail: number[];
  /** Index along the trail of the travelling plasma spark, -1 when none. */
  spark: number;
  alive: boolean;
  out: boolean;
  lives: number;
  shield: number;
  invuln: number;
  respawn: number;
  speedT: number;
  laserT: number;
  laserCd: number;
  hitCd: number;
  score: number;
  cells: number;
  kills: number;
  input: Input;
}

export interface EnemyState {
  id: number;
  active: boolean;
  kind: EnemyKind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  a: number;
  r: number;
  t: number;
  /** Drones only: orbit slot while attached to the Overlord, -1 once released. */
  orbit: number;
}

export interface ShotState {
  id: number;
  active: boolean;
  kind: ShotKind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  life: number;
  /** Player slot for player lances, -1 for enemy fire. */
  owner: number;
}

export interface PowerState {
  id: number;
  active: boolean;
  kind: PowerKind;
  x: number;
  y: number;
}

export interface Boss {
  kind: BossKind;
  /** Place in `World.bosses`: 0 is the sector's own guardian, the others are escorts. */
  slot: number;
  /** Size next to a guardian on its home ground. */
  scale: number;
  alive: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  a: number;
  /** Current collision radius and the unshrunk one. */
  r: number;
  r0: number;
  state: BossState;
  st: number;
  /** Ticks left in the current state. */
  left: number;
  phase: number;
  cd: number;
  next: number;
  beamA: number;
  beamLen: number;
  beamDir: number;
  field: number;
  stun: number;
  target: number;
  segX: number[];
  segY: number[];
  segs: number;
}
