/** Most guardians one sector can hold. */
export const MAX_GUARDIANS = 3;

export type Difficulty = 0 | 1 | 2;

export interface DifficultyDef {
  name: string;
  /** The sector's own guardian plus its escorts. */
  guardians: number;
  /** How many of them may attack at the same time. The rest hold back until one is done. */
  attackers: number;
  /** Multiplier on speeds and attack frequency. */
  pace: number;
  /** Minions on top of what the sector brings, and a multiplier on the wait for new ones. */
  minions: number;
  reinforce: number;
}

export const DIFFICULTIES: readonly DifficultyDef[] = [
  { name: 'EASY', guardians: 1, attackers: 1, pace: 1, minions: 0, reinforce: 1 },
  { name: 'MEDIUM', guardians: 2, attackers: 1, pace: 1.06, minions: 0, reinforce: 0.9 },
  { name: 'HARD', guardians: 3, attackers: 2, pace: 1.14, minions: 1, reinforce: 0.8 },
];

/** Escorts are smaller than a guardian on its home ground. */
export const ESCORT_SCALE = 0.7;
/** Points for cutting a guardian off from the others. */
export const GUARDIAN_BONUS = 10000;

/** Anything a menu, a save file or a network message may contain, made safe. */
export const asDifficulty = (v: unknown): Difficulty => (v === 1 || v === 2 ? v : 0);
