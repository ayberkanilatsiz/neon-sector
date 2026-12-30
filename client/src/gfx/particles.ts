import {
  AdditiveBlending, BufferGeometry, InstancedBufferAttribute, Mesh, MeshBasicNodeMaterial, PlaneGeometry, Vector3, Vector4, type Scene, type WebGPURenderer,
} from 'three/webgpu';
import { Rng } from '../../../shared/math.ts';
import { g } from './globals.ts';
import { noise3 } from './noise.ts';
import { ARENA_H, ARENA_W } from './space.ts';
import {
  Break, Fn, If, Loop, type N, attribute, cameraViewMatrix, cos, cross, dot, exp, float, hash, instanceIndex, instancedArray, int, length, max, mix, normalize,
  positionGeometry, pow, sin, smoothstep, sqrt, step, uint, uniform, uniformArray, varying, vec2, vec3, vec4,
} from './tsl.ts';

/** A burst of particles. One reusable object; the system copies what it needs. */
export class Emit {
  count = 0;
  x = 0; y = 0.3; z = 0;
  /** Second endpoint: particles spawn along the segment. */
  x2 = 0; y2 = 0.3; z2 = 0;
  dx = 0; dy = 1; dz = 0;
  /** 0 = tight beam along the direction, 1 = full sphere. */
  spread = 1;
  /** Squash vertical velocity: 1 keeps the sphere, 0 makes a disc hugging the arena. */
  flat = 1;
  v0 = 1; v1 = 4;
  s0 = 0.05; s1 = 0.12;
  r = 1; g = 1; b = 1;
  life = 1;
  radius = 0;
  drag = 1.5;
  gravity = 0;
  turbulence = 0;
  /** Streak length along the velocity. */
  stretch = 1;

  reset(): this {
    this.count = 0;
    this.y = this.y2 = 0.3;
    this.dx = this.dz = 0;
    this.dy = 1;
    this.spread = this.flat = 1;
    this.v0 = 1;
    this.v1 = 4;
    this.s0 = 0.05;
    this.s1 = 0.12;
    this.r = this.g = this.b = 1;
    this.life = 1;
    this.radius = 0;
    this.drag = 1.5;
    this.gravity = this.turbulence = 0;
    this.stretch = 1;
    return this;
  }
}

export interface Ambience {
  color: [number, number, number];
  drift: [number, number, number];
  turbulence: number;
  size: number;
}

export interface ParticleSystem {
  readonly capacity: number;
  /** Particles currently alive, estimated on the CPU without reading back. */
  readonly active: number;
  emit(e: Emit): void;
  setAttractor(i: number, x: number, y: number, z: number, strength: number): void;
  setAmbience(a: Ambience): void;
  update(renderer: WebGPURenderer, dt: number): void;
  dispose(): void;
}

const MAX_REQ = 40;
const ROWS = 6;
const MAX_SPAWN = 24_576;
const MAX_ATTR = 4;

/** Tracks how many particles live without touching the GPU. */
class Census {
  private t: number[] = [];
  private n: number[] = [];
  total = 0;
  add(count: number, until: number): void {
    this.t.push(until);
    this.n.push(count);
    this.total += count;
  }
  tick(now: number): void {
    let w = 0;
    for (let i = 0; i < this.t.length; i++) {
      if (this.t[i] > now) {
        this.t[w] = this.t[i];
        this.n[w++] = this.n[i];
      } else this.total -= this.n[i];
    }
    this.t.length = this.n.length = w;
  }
}

function particleMaterial(pos: N, vel: N, col: N, age: N, size: N, stretch: N): MeshBasicNodeMaterial {
  const m = new MeshBasicNodeMaterial() as MeshBasicNodeMaterial & { emissiveNode: N };
  const alive = step(age, 0.9999).mul(step(0, age));
  // Billboard in the view plane, long axis along the projected velocity.
  const right = vec3(cameraViewMatrix.element(0).x, cameraViewMatrix.element(1).x, cameraViewMatrix.element(2).x);
  const up = vec3(cameraViewMatrix.element(0).y, cameraViewMatrix.element(1).y, cameraViewMatrix.element(2).y);
  const pv = vec2(dot(vel, right), dot(vel, up));
  const sp = length(pv);
  const ax = pv.add(vec2(0.0001, 0)).div(max(sp, 0.0001));
  const s = size.mul(float(1).sub(age.mul(age).mul(0.85))).mul(alive);
  const longK = float(1).add(sp.mul(stretch).mul(0.16)).min(9);
  const q = positionGeometry.xy;
  const o = ax.mul(q.x.mul(s).mul(longK)).add(vec2(ax.y.negate(), ax.x).mul(q.y.mul(s)));
  m.positionNode = pos.add(right.mul(o.x)).add(up.mul(o.y));
  const vq = varying(q);
  const va = varying(age);
  const vc = varying(col);
  const d = length(vq.mul(2));
  const soft = pow(max(d.oneMinus(), 0), 2.2);
  const hot = pow(max(float(1).sub(d.mul(2.1)), 0), 1.5);
  const fade = smoothstep(1, 0.55, va).mul(smoothstep(0, 0.04, va).mul(0.4).add(0.6));
  // Colour over life: white-hot, then the tint, then an ember of it.
  const c = mix(mix(vc, vec3(1), smoothstep(0.35, 0, va).mul(0.55)), vc.mul(vec3(1, 0.55, 0.45)), smoothstep(0.55, 1, va));
  m.colorNode = vec4(0, 0, 0, 1);
  m.emissiveNode = c.mul(soft.mul(1.5).add(hot.mul(2.4))).mul(fade);
  m.transparent = true;
  m.depthWrite = false;
  m.blending = AdditiveBlending;
  return m;
}

/** Spawning, integration and rendering all happen in compute and vertex stages. */
export class GpuParticles implements ParticleSystem {
  readonly capacity: number;
  private readonly ambient: number;
  private mesh: Mesh & { count: number };
  private req = Array.from({ length: MAX_REQ * ROWS }, () => new Vector4());
  private attr = Array.from({ length: MAX_ATTR }, () => new Vector4());
  private n = 0;
  private spawned = 0;
  private head = 0;
  private uHead = uniform(0, 'uint') as N;
  private uTotal = uniform(0, 'uint') as N;
  private uReqs = uniform(0, 'int') as N;
  private uDt = uniform(0) as N;
  private uSeed = uniform(0, 'uint') as N;
  private uDrift = uniform(new Vector3()) as N;
  private uAmb = uniform(new Vector4(1, 1, 1, 0)) as N;
  private uAmbSize = uniform(0.05) as N;
  private spawn: N;
  private step: N;
  private init: N;
  private booted = false;
  private census = new Census();
  private now = 0;
  private buffers: N[];

  constructor(private scene: Scene, capacity: number) {
    this.capacity = capacity;
    this.ambient = Math.floor(capacity * 0.12);
    const ring = capacity - this.ambient;
    const P: N = instancedArray(capacity, 'vec4'); // xyz, age 0..1
    const V: N = instancedArray(capacity, 'vec4'); // xyz, size
    const C: N = instancedArray(capacity, 'vec4'); // rgb, 1 / lifetime
    const X: N = instancedArray(capacity, 'vec4'); // drag, gravity, turbulence, stretch
    this.buffers = [P, V, C, X];
    const R: N = uniformArray(this.req);
    const A: N = uniformArray(this.attr);
    const amb = uint(this.ambient);

    this.init = Fn(() => {
      const i = instanceIndex;
      const isAmb = i.lessThan(amb);
      const r = vec4(hash(i), hash(i.add(77777)), hash(i.add(155555)), hash(i.add(233333)));
      P.element(i).assign(isAmb.select(vec4(r.x.sub(0.5).mul(76), r.y.mul(22).sub(17), r.z.sub(0.5).mul(50), 0.3), vec4(0, -50, 0, 1)));
      V.element(i).assign(vec4(0, 0, 0, r.w.mul(0.7).add(0.3)));
      C.element(i).assign(vec4(1, 1, 1, 0));
      X.element(i).assign(vec4(0));
    })().compute(capacity);

    this.spawn = Fn(() => {
      const k = instanceIndex;
      If(k.lessThan(this.uTotal), () => {
        // Find the request this invocation belongs to.
        const at = int(0).toVar();
        Loop(MAX_REQ, ({ i }: N) => {
          If(i.greaterThanEqual(this.uReqs), () => Break());
          at.assign(i);
          If(float(k).lessThan(R.element(i.mul(ROWS)).w), () => Break());
        });
        const o = at.mul(ROWS);
        const a = R.element(o), b = R.element(o.add(1)), c = R.element(o.add(2)), d = R.element(o.add(3)), e = R.element(o.add(4)), f = R.element(o.add(5));
        const seed = k.add(this.uSeed);
        const h = (n: number) => hash(seed.add(n * 7919));
        const i = amb.add(this.uHead.add(k).mod(uint(ring)));
        const cz = h(1).mul(2).sub(1);
        const phi = h(2).mul(6.28318);
        const sr = sqrt(max(cz.mul(cz).oneMinus(), 0));
        const ball = vec3(sr.mul(cos(phi)), cz, sr.mul(sin(phi)));
        const dir = normalize(mix(b.xyz, ball, b.w).add(vec3(0.00001, 0, 0)));
        const speed = mix(c.x, c.y, h(3));
        const vel = dir.mul(speed).mul(vec3(1, f.w, 1));
        const base = mix(a.xyz, f.xyz, h(4));
        P.element(i).assign(vec4(base.add(ball.mul(e.x).mul(h(5))), 0));
        V.element(i).assign(vec4(vel, mix(c.z, c.w, h(6))));
        const flicker = h(7).mul(0.5).add(0.65);
        C.element(i).assign(vec4(d.xyz.mul(flicker), float(1).div(max(d.w.mul(h(8).mul(0.65).add(0.45)), 0.02))));
        X.element(i).assign(vec4(e.y, e.z, e.w, this.stretch.element(at)));
      });
    })().compute(MAX_SPAWN);

    this.step = Fn(() => {
      const i = instanceIndex;
      const p = P.element(i);
      const v = V.element(i);
      const dt = this.uDt;
      const t = g.time;
      If(i.lessThan(amb), () => {
        // Environmental dust wraps around the volume forever.
        const q = p.xyz.toVar();
        const n = vec3(noise3(q.mul(0.13).add(vec3(0, t.mul(0.07), 0))), noise3(q.mul(0.13).add(vec3(31, 0, t.mul(0.06)))), noise3(q.mul(0.13).add(vec3(0, 57, t.mul(0.05))))).sub(0.5);
        const vel = this.uDrift.mul(hash(i).mul(0.8).add(0.5)).add(n.mul(this.uAmb.w));
        q.addAssign(vel.mul(dt));
        q.x.assign(q.x.add(38).mod(76).sub(38));
        q.y.assign(q.y.add(17).mod(22).sub(17));
        q.z.assign(q.z.add(25).mod(50).sub(25));
        p.assign(vec4(q, 0.3));
        v.xyz.assign(vel);
        C.element(i).assign(vec4(this.uAmb.rgb.mul(hash(i.add(9)).mul(0.9).add(0.15)).mul(sin(t.mul(hash(i.add(4)).mul(2).add(0.4)).add(float(i))).mul(0.35).add(0.65)), 0));
      }).ElseIf(p.w.lessThan(1), () => {
        const x = X.element(i);
        const vel = v.xyz.toVar();
        const q = p.xyz.toVar();
        vel.y.subAssign(x.y.mul(dt));
        const f = q.mul(0.75).add(vec3(0, t.mul(0.9), 0));
        const curl = vec3(noise3(f).sub(noise3(f.add(vec3(0, 19, 7)))), noise3(f.add(vec3(41, 0, 3))).sub(noise3(f.add(vec3(5, 61, 0)))), noise3(f.add(vec3(0, 11, 83))).sub(noise3(f.add(vec3(73, 0, 29)))));
        vel.addAssign(curl.mul(x.z.mul(dt)));
        Loop(MAX_ATTR, ({ i: j }: N) => {
          const a = A.element(j);
          const d = a.xyz.sub(q);
          const l = max(length(d), 0.35);
          vel.addAssign(d.div(l).mul(a.w.div(l.mul(0.5).add(1))).mul(dt));
          vel.addAssign(cross(d.div(l), vec3(0, 1, 0)).mul(a.w.mul(0.45).div(l.add(1))).mul(dt));
        });
        vel.mulAssign(exp(x.x.mul(dt).negate()));
        q.addAssign(vel.mul(dt));
        // Heavy fragments bounce off the arena instead of falling through it.
        const over = step(q.x.abs(), ARENA_W / 2 + 1.4).mul(step(q.z.abs(), ARENA_H / 2 + 1.4));
        If(q.y.lessThan(0.06).and(q.y.greaterThan(-0.6)).and(x.y.greaterThan(0)).and(over.greaterThan(0.5)), () => {
          q.y.assign(0.06);
          vel.y.assign(vel.y.abs().mul(0.42));
          vel.x.mulAssign(0.8);
          vel.z.mulAssign(0.8);
        });
        v.xyz.assign(vel);
        p.assign(vec4(q, p.w.add(C.element(i).w.mul(dt))));
      });
    })().compute(capacity);

    const i = instanceIndex;
    const P0 = P.element(i), V0 = V.element(i), C0 = C.element(i), X0 = X.element(i);
    const isAmb = step(float(i), float(this.ambient - 1));
    const mat = particleMaterial(P0.xyz, V0.xyz, C0.xyz, P0.w, mix(V0.w, V0.w.mul(this.uAmbSize), isAmb), mix(X0.w, 0.3, isAmb));
    this.mesh = new Mesh(new PlaneGeometry(1, 1) as BufferGeometry, mat) as unknown as Mesh & { count: number };
    this.mesh.count = capacity;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 20;
    scene.add(this.mesh);
  }

  private stretchData = Array.from({ length: MAX_REQ }, () => 1);
  private stretch: N = uniformArray(this.stretchData, 'float');

  get active(): number {
    return this.ambient + Math.min(this.census.total, this.capacity - this.ambient);
  }

  emit(e: Emit): void {
    const count = Math.min(Math.round(e.count), MAX_SPAWN - this.spawned);
    if (count <= 0 || this.n >= MAX_REQ) return;
    this.spawned += count;
    const o = this.n * ROWS;
    const l = Math.hypot(e.dx, e.dy, e.dz) || 1;
    this.req[o].set(e.x, e.y, e.z, this.spawned);
    this.req[o + 1].set(e.dx / l, e.dy / l, e.dz / l, e.spread);
    this.req[o + 2].set(e.v0, e.v1, e.s0, e.s1);
    this.req[o + 3].set(e.r, e.g, e.b, e.life);
    this.req[o + 4].set(e.radius, e.drag, e.gravity, e.turbulence);
    this.req[o + 5].set(e.x2, e.y2, e.z2, e.flat);
    this.stretchData[this.n] = e.stretch;
    this.n++;
    this.census.add(count, this.now + e.life * 1.1);
  }

  setAttractor(i: number, x: number, y: number, z: number, strength: number): void {
    this.attr[i].set(x, y, z, strength);
  }

  setAmbience(a: Ambience): void {
    this.uAmb.value.set(...a.color, a.turbulence);
    this.uDrift.value.set(...a.drift);
    this.uAmbSize.value = a.size;
  }

  update(renderer: WebGPURenderer, dt: number): void {
    this.now += dt;
    this.census.tick(this.now);
    if (!this.booted) {
      this.booted = true;
      renderer.compute(this.init);
    }
    if (this.spawned > 0) {
      this.uHead.value = this.head;
      this.uTotal.value = this.spawned;
      this.uReqs.value = this.n;
      this.uSeed.value = (Math.random() * 1e9) >>> 0;
      this.spawn.count = this.spawned;
      renderer.compute(this.spawn);
      this.head = (this.head + this.spawned) % (this.capacity - this.ambient);
    }
    this.n = 0;
    this.spawned = 0;
    this.uDt.value = dt;
    if (dt > 0) renderer.compute(this.step);
  }

  dispose(): void {
    this.scene.remove(this.mesh);
    this.mesh.geometry.dispose();
    (this.mesh.material as MeshBasicNodeMaterial).dispose();
    for (const b of this.buffers) b.dispose?.();
    this.spawn.dispose?.();
    this.step.dispose?.();
    this.init.dispose?.();
  }
}

/** The WebGL2 path: the same interface over fixed typed arrays, no allocation per frame. */
export class CpuParticles implements ParticleSystem {
  readonly capacity: number;
  private p: InstancedBufferAttribute;
  private v: InstancedBufferAttribute;
  private c: InstancedBufferAttribute;
  private inv: Float32Array;
  private x: Float32Array;
  private head = 0;
  private live = 0;
  private rng = new Rng(9);
  private attr = Array.from({ length: MAX_ATTR }, () => new Vector4());
  private mesh: Mesh & { count: number };
  private ambient: number;
  private amb: Ambience = { color: [1, 1, 1], drift: [0, 0, 0], turbulence: 0, size: 0.05 };

  constructor(private scene: Scene, capacity: number) {
    this.capacity = capacity;
    this.ambient = Math.floor(capacity * 0.12);
    const n = capacity;
    this.p = new InstancedBufferAttribute(new Float32Array(n * 4), 4);
    this.v = new InstancedBufferAttribute(new Float32Array(n * 4), 4);
    this.c = new InstancedBufferAttribute(new Float32Array(n * 4), 4);
    this.inv = new Float32Array(n);
    this.x = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      this.p.array[i * 4 + 3] = 1;
      if (i < this.ambient) {
        this.p.array.set([(this.rng.next() - 0.5) * 76, this.rng.next() * 22 - 17, (this.rng.next() - 0.5) * 50, 0.3], i * 4);
        this.v.array[i * 4 + 3] = 0.03 + this.rng.next() * 0.04;
      }
    }
    const geo = new PlaneGeometry(1, 1) as BufferGeometry;
    geo.setAttribute('aP', this.p);
    geo.setAttribute('aV', this.v);
    geo.setAttribute('aC', this.c);
    const P: N = attribute('aP', 'vec4'), V: N = attribute('aV', 'vec4'), C: N = attribute('aC', 'vec4');
    this.mesh = new Mesh(geo, particleMaterial(P.xyz, V.xyz, C.xyz, P.w, V.w, C.w)) as unknown as Mesh & { count: number };
    this.mesh.count = n;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 20;
    scene.add(this.mesh);
  }

  get active(): number {
    return this.live + this.ambient;
  }

  emit(e: Emit): void {
    // Scale bursts down so the small pool still shows every effect.
    const want = Math.min(this.capacity * 0.12, Math.ceil(e.count * 0.12));
    const r = this.rng;
    const l = Math.hypot(e.dx, e.dy, e.dz) || 1;
    const P = this.p.array, V = this.v.array, C = this.c.array;
    const ring = this.capacity - this.ambient;
    for (let k = 0; k < want; k++) {
      const i = this.ambient + this.head;
      this.head = (this.head + 1) % ring;
      const cz = r.next() * 2 - 1, phi = r.next() * 6.283, sr = Math.sqrt(1 - cz * cz);
      const bx = sr * Math.cos(phi), by = cz, bz = sr * Math.sin(phi);
      let dx = (e.dx / l) * (1 - e.spread) + bx * e.spread, dy = (e.dy / l) * (1 - e.spread) + by * e.spread, dz = (e.dz / l) * (1 - e.spread) + bz * e.spread;
      const dl = Math.hypot(dx, dy, dz) || 1;
      const sp = r.range(e.v0, e.v1) / dl;
      dx *= sp;
      dy *= sp * e.flat;
      dz *= sp;
      const f = r.next(), rr = e.radius * r.next();
      const o = i * 4;
      P[o] = e.x + (e.x2 - e.x) * f + bx * rr;
      P[o + 1] = e.y + (e.y2 - e.y) * f + by * rr;
      P[o + 2] = e.z + (e.z2 - e.z) * f + bz * rr;
      P[o + 3] = 0;
      V[o] = dx;
      V[o + 1] = dy;
      V[o + 2] = dz;
      V[o + 3] = r.range(e.s0, e.s1) * 1.35;
      C[o] = e.r;
      C[o + 1] = e.g;
      C[o + 2] = e.b;
      C[o + 3] = e.stretch;
      this.inv[i] = 1 / Math.max(0.02, e.life * r.range(0.45, 1.1));
      this.x[i * 3] = e.drag;
      this.x[i * 3 + 1] = e.gravity;
      this.x[i * 3 + 2] = e.turbulence;
    }
  }

  setAttractor(i: number, x: number, y: number, z: number, strength: number): void {
    this.attr[i].set(x, y, z, strength);
  }
  setAmbience(a: Ambience): void {
    this.amb = a;
    for (let i = 0; i < this.ambient; i++) {
      const k = 0.2 + ((i * 7919) % 100) / 110;
      this.c.array.set([a.color[0] * k, a.color[1] * k, a.color[2] * k, 0.3], i * 4);
      this.v.array[i * 4 + 3] = a.size * (0.4 + ((i * 31) % 10) / 14);
    }
    this.c.needsUpdate = true;
  }

  update(_renderer: WebGPURenderer, dt: number): void {
    const P = this.p.array, V = this.v.array;
    let live = 0;
    const d = this.amb.drift;
    for (let i = 0; i < this.ambient; i++) {
      const o = i * 4;
      const k = 0.5 + ((i * 13) % 10) / 12;
      P[o] = ((P[o] + d[0] * k * dt + 114) % 76) - 38;
      P[o + 1] = ((P[o + 1] + d[1] * k * dt + 61) % 22) - 17;
      P[o + 2] = ((P[o + 2] + d[2] * k * dt + 75) % 50) - 25;
    }
    for (let i = this.ambient; i < this.capacity; i++) {
      const o = i * 4;
      if (P[o + 3] >= 1) continue;
      live++;
      const f = Math.exp(-this.x[i * 3] * dt);
      const tb = this.x[i * 3 + 2] * dt;
      if (tb > 0) {
        V[o] += Math.sin(P[o + 2] * 2.1 + i) * tb * 0.5;
        V[o + 1] += Math.sin(P[o] * 1.7 + i * 2) * tb * 0.5;
        V[o + 2] += Math.cos(P[o] * 2.3 + i) * tb * 0.5;
      }
      for (const a of this.attr) {
        if (a.w === 0) continue;
        const ax = a.x - P[o], ay = a.y - P[o + 1], az = a.z - P[o + 2];
        const l = Math.max(0.35, Math.hypot(ax, ay, az));
        const s = ((a.w / (l * 0.5 + 1)) * dt) / l;
        V[o] += ax * s;
        V[o + 1] += ay * s;
        V[o + 2] += az * s;
      }
      V[o] *= f;
      V[o + 1] = (V[o + 1] - this.x[i * 3 + 1] * dt) * f;
      V[o + 2] *= f;
      P[o] += V[o] * dt;
      P[o + 1] += V[o + 1] * dt;
      P[o + 2] += V[o + 2] * dt;
      if (this.x[i * 3 + 1] > 0 && P[o + 1] < 0.06 && P[o + 1] > -0.6 && Math.abs(P[o]) < ARENA_W / 2 + 1.4 && Math.abs(P[o + 2]) < ARENA_H / 2 + 1.4) {
        P[o + 1] = 0.06;
        V[o + 1] = Math.abs(V[o + 1]) * 0.42;
      }
      P[o + 3] += this.inv[i] * dt;
    }
    this.live = live;
    this.p.needsUpdate = this.v.needsUpdate = this.c.needsUpdate = true;
  }

  dispose(): void {
    this.scene.remove(this.mesh);
    this.mesh.geometry.dispose();
    (this.mesh.material as MeshBasicNodeMaterial).dispose();
  }
}
