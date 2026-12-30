/**
 * Untyped re-export of Three's shading language.
 *
 * TSL builds shader graphs, not values: `a.mul(b).add(c)` has no useful static type here
 * and the published typings reject many valid graphs. Shader code therefore goes through
 * this one module as `any`, and everything outside shader graphs stays strictly typed.
 */
import * as TSL from 'three/tsl';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type N = any;
const T = TSL as N;

export const {
  float, int, uint, vec2, vec3, vec4, mat3, color, Fn, If, Loop, Break, Discard, select, uniform, uniformArray, texture,
  textureLoad, attribute, instancedArray, instancedBufferAttribute, instancedDynamicBufferAttribute, instanceIndex,
  positionLocal, positionWorld, positionGeometry, normalLocal, normalWorld, normalView, normalGeometry, cameraPosition,
  uv, screenUV, screenSize, mix, smoothstep, step, clamp, saturate, abs, sign, floor, fract, mod, min, max, pow, exp,
  log, sqrt, sin, cos, atan, acos, dot, cross, normalize, length, distance, reflect, varying, hash, pass, mrt, output,
  emissive, fwidth, transformNormalToView, modelWorldMatrix, userData, positionViewDirection, frontFacing, viewportUV,
  cameraProjectionMatrix, cameraViewMatrix, renderOutput,
}: Record<string, N> = T;

/** GLSL-style smooth pulse: 1 at `c`, 0 outside `w`. */
export const band = (x: N, c: N, w: N): N => smoothstep(float(c).sub(w), c, x).mul(smoothstep(float(c).add(w), c, x));
export const sat = (x: N): N => clamp(x, 0, 1);
