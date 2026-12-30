const KEY = 'neon-sector.pilot';

/** What this browser remembers about its player. */
export interface Profile {
  name: string;
  ship: number;
  best: number;
  /** Highest sector reached, 0-based. */
  reached: number;
  music: number;
  effects: number;
  /** The one-line control hint has done its job. */
  taught: boolean;
}

export function loadProfile(): Profile {
  const p: Profile = { name: '', ship: 0, best: 0, reached: 0, music: 0.7, effects: 0.9, taught: false };
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<Profile> | null;
    if (s && typeof s === 'object') {
      if (typeof s.name === 'string') p.name = s.name.slice(0, 12);
      for (const k of ['ship', 'best', 'reached', 'music', 'effects'] as const) if (Number.isFinite(s[k])) p[k] = Math.max(0, s[k]!);
      p.ship = Math.min(3, Math.floor(p.ship));
      p.reached = Math.min(4, Math.floor(p.reached));
      p.music = Math.min(1, p.music);
      p.effects = Math.min(1, p.effects);
      p.taught = s.taught === true;
    }
  } catch {
    /* corrupt or unavailable storage: start fresh */
  }
  return p;
}
export function saveProfile(p: Profile): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(p));
  } catch {
    /* private mode */
  }
}
