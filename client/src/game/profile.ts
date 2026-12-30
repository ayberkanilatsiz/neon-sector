import { DIFFICULTIES, asDifficulty, type Difficulty } from '../../../shared/difficulty.ts';
import { LEVELS } from '../../../shared/levels.ts';

const KEY = 'neon-sector.pilot';

/** What this browser remembers about its player. */
export interface Profile {
  name: string;
  ship: number;
  difficulty: Difficulty;
  /** Best score and highest sector reached (0-based), one entry per difficulty. */
  best: number[];
  reached: number[];
  music: number;
  effects: number;
  /** The one-line control hint has done its job. */
  taught: boolean;
}

/** Scores saved before there was a choice were all flown on Easy. */
function perDifficulty(v: unknown, max: number): number[] {
  const list = Array.isArray(v) ? v : [v];
  return DIFFICULTIES.map((_, i) => (Number.isFinite(list[i]) ? Math.min(max, Math.max(0, Math.floor(list[i] as number))) : 0));
}

export function parseProfile(json: string | null): Profile {
  const p: Profile = { name: '', ship: 0, difficulty: 0, best: perDifficulty(0, 0), reached: perDifficulty(0, 0), music: 0.7, effects: 0.9, taught: false };
  try {
    const s = JSON.parse(json ?? 'null') as Record<string, unknown> | null;
    if (s && typeof s === 'object') {
      if (typeof s.name === 'string') p.name = s.name.slice(0, 12);
      const n = (k: 'ship' | 'music' | 'effects', max: number) => (Number.isFinite(s[k]) ? Math.min(max, Math.max(0, s[k] as number)) : p[k]);
      p.ship = Math.floor(n('ship', 3));
      p.music = n('music', 1);
      p.effects = n('effects', 1);
      p.difficulty = asDifficulty(s.difficulty);
      p.best = perDifficulty(s.best, Number.MAX_SAFE_INTEGER);
      p.reached = perDifficulty(s.reached, LEVELS.length - 1);
      p.taught = s.taught === true;
    }
  } catch {
    /* corrupt storage: start fresh */
  }
  return p;
}
export function loadProfile(): Profile {
  try {
    return parseProfile(localStorage.getItem(KEY));
  } catch {
    return parseProfile(null);
  }
}
export function saveProfile(p: Profile): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(p));
  } catch {
    /* private mode */
  }
}
