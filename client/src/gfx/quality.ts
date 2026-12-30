export type PresetName = 'low' | 'medium' | 'high' | 'ultra';
export type AaMode = 'off' | 'fxaa' | 'msaa';

export interface GfxSettings {
  preset: PresetName | 'auto' | 'custom';
  /** What AUTO settled on for this machine. */
  auto: PresetName;
  renderScale: number;
  particles: number;
  bloom: 0 | 1 | 2;
  shadows: 0 | 1 | 2;
  environment: 0 | 1 | 2;
  volumetrics: boolean;
  distortion: boolean;
  aa: AaMode;
  shake: number;
  fpsLimit: 0 | 30 | 60 | 120;
  showFps: boolean;
}

type PresetValues = Omit<GfxSettings, 'preset' | 'auto' | 'shake' | 'fpsLimit' | 'showFps'>;

export const PRESETS: Record<PresetName, PresetValues> = {
  low: { renderScale: 0.7, particles: 5_000, bloom: 1, shadows: 0, environment: 0, volumetrics: false, distortion: false, aa: 'off' },
  medium: { renderScale: 0.85, particles: 25_000, bloom: 1, shadows: 1, environment: 1, volumetrics: true, distortion: true, aa: 'fxaa' },
  high: { renderScale: 1, particles: 100_000, bloom: 2, shadows: 2, environment: 1, volumetrics: true, distortion: true, aa: 'msaa' },
  ultra: { renderScale: 1, particles: 250_000, bloom: 2, shadows: 2, environment: 2, volumetrics: true, distortion: true, aa: 'msaa' },
};
export const PRESET_ORDER: PresetName[] = ['low', 'medium', 'high', 'ultra'];
export const PARTICLE_STEPS = [5_000, 25_000, 100_000, 250_000];

const KEY = 'neon-sector.graphics';

export function applyPreset(s: GfxSettings, name: PresetName): void {
  Object.assign(s, PRESETS[name]);
}

export function isMobile(): boolean {
  return matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 900;
}

export function loadSettings(): GfxSettings {
  const base: GfxSettings = { preset: 'auto', auto: isMobile() ? 'medium' : 'high', ...PRESETS.high, shake: 1, fpsLimit: 0, showFps: false };
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<GfxSettings> | null;
    if (saved && typeof saved === 'object') Object.assign(base, saved);
  } catch {
    /* corrupt or unavailable storage: use defaults */
  }
  if (base.preset === 'auto') applyPreset(base, base.auto in PRESETS ? base.auto : 'high');
  else if (base.preset !== 'custom') applyPreset(base, base.preset);
  return base;
}

export function saveSettings(s: GfxSettings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* private mode */
  }
}

/**
 * Watches real frame times. Drops resolution first, then the preset, and only raises
 * resolution again after a long calm stretch so quality never oscillates.
 *
 * Some browsers hold every page at 30 frames a second, Safari in Low Power Mode for one.
 * That looks like a slow machine but no setting can help, so when shrinking the picture all
 * the way changed nothing and script time is short, the picture is restored and left alone.
 */
export class AdaptiveQuality {
  scale = 1;
  avg = 16.7;
  private slow = 0;
  private fast = 0;
  private hold = 0;
  /** Average when the first reduction was made, 0 while at full size. */
  private before = 0;
  /** Frame time the browser itself enforces, once found out. */
  capped = 0;

  /** Returns 'scale' or 'preset' when something should change. */
  sample(ms: number, limit: number, script = 0): 'scale' | 'preset' | null {
    if (ms > 250) return null; // tab switch or debugger, not a rendering problem
    this.avg += (ms - this.avg) * 0.05;
    if (this.hold > 0) {
      this.hold--;
      return null;
    }
    const budget = Math.max(limit === 30 ? 36 : 19, this.capped * 1.15);
    if (this.avg > budget) {
      this.fast = 0;
      if (++this.slow > 45) {
        this.slow = 0;
        this.hold = 60;
        if (this.scale === 1) this.before = this.avg;
        if (this.scale > 0.62) {
          this.scale = Math.max(0.6, this.scale - 0.12);
          return 'scale';
        }
        if (this.before && Math.abs(this.avg - 33.4) < 1.6 && this.avg > this.before * 0.92 && script < 10) {
          this.capped = this.avg;
          this.scale = 1;
          return 'scale';
        }
        this.scale = 0.8;
        return 'preset';
      }
    } else {
      this.slow = 0;
      if (this.avg < budget * 0.93 && this.scale < 1) {
        if (++this.fast > 600) {
          this.fast = 0;
          this.hold = 120;
          this.scale = Math.min(1, this.scale + 0.08);
          return 'scale';
        }
      } else this.fast = 0;
    }
    return null;
  }

  reset(): void {
    this.scale = 1;
    this.avg = 16.7;
    this.slow = this.fast = 0;
    this.hold = 90;
  }
}
