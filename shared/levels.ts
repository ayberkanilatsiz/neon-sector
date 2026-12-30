import { DIFFICULTIES, type Difficulty } from './difficulty.ts';
import { BossKind, EnemyKind } from './types.ts';

export interface LevelDef {
  name: string;
  bossName: string;
  boss: BossKind;
  target: number;
  minions: EnemyKind[];
  /** Minions kept alive by the boss, and seconds between reinforcements. */
  count: number;
  reinforce: number;
  /** Multiplier on boss and minion speed, and on attack frequency. */
  pace: number;
  /** Who joins the guardian on higher difficulties, in this order. */
  escorts: [BossKind, BossKind];
}

export const LEVELS: LevelDef[] = [
  { name: 'ORBITAL STATION', bossName: 'THE SENTINEL', boss: BossKind.Sentinel, target: 0.75, minions: [EnemyKind.Shard], count: 2, reinforce: 14, pace: 0.76, escorts: [BossKind.Sentinel, BossKind.Sentinel] },
  { name: 'NEBULA', bossName: 'THE ABYSS', boss: BossKind.Abyss, target: 0.78, minions: [EnemyKind.Shard, EnemyKind.Weaver], count: 4, reinforce: 11, pace: 1, escorts: [BossKind.Sentinel, BossKind.Abyss] },
  { name: 'ASTEROID FIELD', bossName: 'THE COLOSSUS', boss: BossKind.Colossus, target: 0.8, minions: [EnemyKind.Shard, EnemyKind.Seeker], count: 4, reinforce: 12, pace: 1, escorts: [BossKind.Abyss, BossKind.Sentinel] },
  { name: 'SOLAR STORM', bossName: 'THE SERPENT', boss: BossKind.Serpent, target: 0.8, minions: [EnemyKind.Weaver, EnemyKind.Seeker], count: 4, reinforce: 11, pace: 1.05, escorts: [BossKind.Colossus, BossKind.Abyss] },
  { name: 'BLACK HOLE', bossName: 'THE OVERLORD', boss: BossKind.Overlord, target: 0.8, minions: [EnemyKind.Shard, EnemyKind.Weaver, EnemyKind.Seeker], count: 3, reinforce: 12, pace: 1.1, escorts: [BossKind.Serpent, BossKind.Colossus] },
];

/** Name of a guardian wherever it appears, without the article. */
export const guardianName = (kind: BossKind): string => LEVELS[kind].bossName.replace('THE ', '');

/** Everyone guarding a sector: its own guardian first, then the escorts. */
export const lineup = (level: number, difficulty: Difficulty): BossKind[] =>
  [LEVELS[level].boss, ...LEVELS[level].escorts].slice(0, DIFFICULTIES[difficulty].guardians);
