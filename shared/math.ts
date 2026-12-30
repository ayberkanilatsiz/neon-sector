/**
 * Deterministic math for the simulation.
 *
 * Math.sin/cos/atan2 are implementation-defined in ECMAScript, so two engines may
 * disagree in the last bits. The simulation only uses +,-,*,/ and sqrt (all exactly
 * specified by IEEE-754), which keeps replays bit-identical everywhere.
 */
export const PI = 3.141592653589793;
export const TAU = 6.283185307179586;

export function dsin(x: number): number {
  x = x - TAU * Math.floor(x / TAU + 0.5); // [-PI, PI)
  // fold into [-PI/2, PI/2] where the polynomial is accurate
  if (x > PI / 2) x = PI - x;
  else if (x < -PI / 2) x = -PI - x;
  const x2 = x * x;
  return x * (1 + x2 * (-0.16666666641626524 + x2 * (0.008333329385889463 + x2 * (-0.00019839334836096632 + x2 * 0.0000027183114939898219))));
}

export function dcos(x: number): number {
  return dsin(x + PI / 2);
}

export function datan2(y: number, x: number): number {
  if (x === 0 && y === 0) return 0;
  const ax = x < 0 ? -x : x;
  const ay = y < 0 ? -y : y;
  const a = ax > ay ? ay / ax : ax / ay;
  const s = a * a;
  let r = ((-0.0464964749 * s + 0.15931422) * s - 0.327622764) * s * a + a;
  if (ay > ax) r = PI / 2 - r;
  if (x < 0) r = PI - r;
  return y < 0 ? -r : r;
}

/** Wrap an angle to [-PI, PI). */
export function wrapAngle(a: number): number {
  return a - TAU * Math.floor(a / TAU + 0.5);
}

/** Rotate `from` towards `to` by at most `max` radians. */
export function turnTowards(from: number, to: number, max: number): number {
  const d = wrapAngle(to - from);
  if (d > max) return from + max;
  if (d < -max) return from - max;
  return from + d;
}

export const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** mulberry32: tiny, fast, integer-only PRNG with a single 32-bit state. */
export class Rng {
  state: number;
  constructor(seed: number) {
    this.state = seed >>> 0;
  }
  next(): number {
    let t = (this.state = (this.state + 0x6d2b79f5) >>> 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  range(a: number, b: number): number {
    return a + (b - a) * this.next();
  }
  int(n: number): number {
    return Math.floor(this.next() * n);
  }
  sign(): number {
    return this.next() < 0.5 ? -1 : 1;
  }
}
