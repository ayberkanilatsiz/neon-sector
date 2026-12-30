import { DataTexture, DataUtils, HalfFloatType, LinearFilter, RGBAFormat, RepeatWrapping } from 'three/webgpu';
import { Rng } from '../../../shared/math.ts';
import { Fn, type N, float, floor, fract, mix, texture, vec2, vec3 } from './tsl.ts';

/**
 * All procedural noise comes from one 256x256 random texture. Channel G is R shifted by
 * (37, 17) so a single bilinear fetch gives two slices of a 3D lattice, which makes 3D
 * noise a one-tap operation: cheap enough for nebulae on integrated GPUs.
 */
const SIZE = 256;
function makeNoiseTexture(): DataTexture {
  const rng = new Rng(20261230);
  const r = new Float32Array(SIZE * SIZE);
  const b = new Float32Array(SIZE * SIZE);
  for (let i = 0; i < r.length; i++) {
    r[i] = rng.next();
    b[i] = rng.next();
  }
  const data = new Uint16Array(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const i = y * SIZE + x;
      const j = ((y - 17 + SIZE) % SIZE) * SIZE + ((x - 37 + SIZE) % SIZE);
      data[i * 4] = DataUtils.toHalfFloat(r[i]);
      data[i * 4 + 1] = DataUtils.toHalfFloat(r[j]);
      data[i * 4 + 2] = DataUtils.toHalfFloat(b[i]);
      data[i * 4 + 3] = DataUtils.toHalfFloat(b[j]);
    }
  }
  const t = new DataTexture(data, SIZE, SIZE, RGBAFormat, HalfFloatType);
  t.wrapS = t.wrapT = RepeatWrapping;
  t.magFilter = t.minFilter = LinearFilter;
  t.generateMipmaps = false;
  t.needsUpdate = true;
  return t;
}
export const noiseTexture = makeNoiseTexture();

/** Value noise in [0, 1]. */
export const noise3: N = Fn(([x]: N[]) => {
  const p = floor(x);
  const f0 = fract(x);
  const f = f0.mul(f0).mul(f0.mul(-2).add(3));
  const u = p.xy.sub(vec2(37, 17).mul(p.z)).add(f.xy).add(0.5).div(SIZE);
  const rg = texture(noiseTexture, u).level(0).xy;
  return mix(rg.x, rg.y, f.z);
});

export const noise2: N = Fn(([x]: N[]) => {
  const p = floor(x);
  const f0 = fract(x);
  const f = f0.mul(f0).mul(f0.mul(-2).add(3));
  return texture(noiseTexture, p.add(f).add(0.5).div(SIZE)).level(0).x;
});

/** Random vec4 per integer lattice point. */
export const cell4: N = Fn(([p]: N[]) => texture(noiseTexture, floor(p).add(0.5).div(SIZE)).level(0));

export function fbm3(p: N, octaves: number): N {
  let sum: N = float(0);
  let amp = 0.5;
  let q: N = p;
  for (let i = 0; i < octaves; i++) {
    sum = sum.add(noise3(q).mul(amp));
    q = q.mul(2.03).add(vec3(17.1, 9.2, 3.7));
    amp *= 0.5;
  }
  return sum;
}
export function fbm2(p: N, octaves: number): N {
  let sum: N = float(0);
  let amp = 0.5;
  let q: N = p;
  for (let i = 0; i < octaves; i++) {
    sum = sum.add(noise2(q).mul(amp));
    q = q.mul(2.03).add(vec2(17.1, 9.2));
    amp *= 0.5;
  }
  return sum;
}
