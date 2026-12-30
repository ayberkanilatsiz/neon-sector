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
}

export const LEVELS: LevelDef[] = [
  { name: 'ORBITAL STATION', bossName: 'THE SENTINEL', boss: BossKind.Sentinel, target: 0.75, minions: [EnemyKind.Shard], count: 2, reinforce: 14, pace: 0.76 },
  { name: 'NEBULA', bossName: 'THE ABYSS', boss: BossKind.Abyss, target: 0.78, minions: [EnemyKind.Shard, EnemyKind.Weaver], count: 4, reinforce: 11, pace: 1 },
  { name: 'ASTEROID FIELD', bossName: 'THE COLOSSUS', boss: BossKind.Colossus, target: 0.8, minions: [EnemyKind.Shard, EnemyKind.Seeker], count: 4, reinforce: 12, pace: 1 },
  { name: 'SOLAR STORM', bossName: 'THE SERPENT', boss: BossKind.Serpent, target: 0.8, minions: [EnemyKind.Weaver, EnemyKind.Seeker], count: 4, reinforce: 11, pace: 1.05 },
  { name: 'BLACK HOLE', bossName: 'THE OVERLORD', boss: BossKind.Overlord, target: 0.8, minions: [EnemyKind.Shard, EnemyKind.Weaver, EnemyKind.Seeker], count: 3, reinforce: 12, pace: 1.1 },
];
