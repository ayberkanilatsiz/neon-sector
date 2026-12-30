import { Color, Vector2, Vector4 } from 'three/webgpu';
import { PLAYER_HEX } from './space.ts';
import { type N, uniform, uniformArray } from './tsl.ts';

/** Uniforms shared by every material. Updated once per frame by the stage. */
export const g = {
  time: uniform(0) as N,
  dt: uniform(0) as N,
  /** 0 calm, 1 when the match is close to decided. */
  tension: uniform(0) as N,
  accent: uniform(new Color(0x2f7dff)) as N,
  accent2: uniform(new Color(0x19d8ff)) as N,
  parallax: uniform(new Vector2()) as N,
  aspect: uniform(16 / 9) as N,
};

/** Linear colours indexed by territory owner: 0 none, 1-4 players, 5 neutral. */
export const ownerColor = [new Color(0x000000), ...PLAYER_HEX.map((h) => new Color(h)), new Color(0x5f86b8)];
export const ownerColors: N = uniformArray(ownerColor.map((c) => new Vector4(c.r, c.g, c.b, 1)));

/** x, z, radius, heat of the most relevant hostile bodies. Slot 0 is always the boss. */
export const MAX_THREATS = 8;
export const threatData = Array.from({ length: MAX_THREATS }, () => new Vector4(0, 0, 0, 0));
export const threats: N = uniformArray(threatData);

/** x, z, light intensity, unused. One per ship. */
export const shipData = Array.from({ length: 4 }, () => new Vector4(0, 0, 0, 0));
export const shipLights: N = uniformArray(shipData);

/** x, z, start time, strength of travelling surface ripples. */
export const MAX_RIPPLES = 8;
export const rippleData = Array.from({ length: MAX_RIPPLES }, () => new Vector4(0, 0, -100, 0));
export const ripples: N = uniformArray(rippleData);
let rippleHead = 0;
export function addRipple(x: number, z: number, strength: number): void {
  rippleData[rippleHead].set(x, z, g.time.value, strength);
  rippleHead = (rippleHead + 1) % MAX_RIPPLES;
}
