export const GRID_W = 168;
export const GRID_H = 96;
export const GRID_N = GRID_W * GRID_H;
/** Cells inside the neutral outer ring: the capturable area. */
export const CAPTURABLE = (GRID_W - 2) * (GRID_H - 2);

export const TICK_RATE = 60;
export const DT = 1 / TICK_RATE;

export const MAX_PLAYERS = 4;
export const EMPTY = 0;
/** Owners 1..4 are player slots + 1; 5 is the neutral perimeter. */
export const NEUTRAL = 5;

/** Speeds are in cells per second. */
export const PLAYER_SPEED = 27;
export const PLAYER_BOOST = 1.42;
export const PLAYER_RADIUS = 1.35;
export const SPARK_SPEED = 45;
export const SHIELD_SECONDS = 55;
export const START_LIVES = 3;
export const MAX_LIVES = 6;

export const MAX_ENEMIES = 24;
export const MAX_SHOTS = 160;
export const MAX_POWERUPS = 6;
export const MAX_SEGMENTS = 14;

export const TICKS = {
  introSingle: 60 * 5,
  introFinal: 60 * 7,
  introNet: 60 * 5,
  clear: 60 * 6,
  over: 60 * 8,
  respawn: 78,
  respawnVersus: 150,
  invuln: 120,
} as const;

export const VERSUS_SECONDS = 180;
export const VERSUS_FILL = 0.88;
