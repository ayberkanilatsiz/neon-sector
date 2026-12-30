import { Color, Group, InstancedMesh, Matrix4, Mesh, Quaternion, Vector3, type BufferGeometry, type MeshStandardNodeMaterial, type NodeMaterial, type Object3D, type PointLight } from 'three/webgpu';
import type { BossView, View } from '../../game/view.ts';
import type { Effects } from '../fx.ts';
import { g } from '../globals.ts';
import { energyMaterial } from '../materials.ts';
import { noise3 } from '../noise.ts';
import { Emit, type ParticleSystem } from '../particles.ts';
import { CELL, wx, wz } from '../space.ts';
import { type N, abs, cameraPosition, dot, float, mix, normalWorld, normalize, positionLocal, positionWorld, pow, uniform, vec3 } from '../tsl.ts';

export interface BossContext {
  hull: MeshStandardNodeMaterial;
  fx: Effects;
  particles: () => ParticleSystem;
  shake: (amount: number) => void;
  flash: (r: number, g: number, b: number) => void;
  /** Which entry of `View.bosses` the model shows, and its size next to a full-grown one. */
  slot: number;
  scale: number;
}

export const objUniform = (name: string, fallback: number): N =>
  uniform(fallback).onObjectUpdate(({ object }: { object: Object3D }) => (object.userData[name] as number | undefined) ?? fallback);

/** A boiling plasma body: Fresnel rim, crawling filaments, and `heat` pushing it to white. */
export function plasmaMaterial(inner: Color, outer: Color, scale = 3): NodeMaterial {
  const heat = objUniform('heat', 0);
  const pow0 = objUniform('power', 1);
  const vdir = normalize(cameraPosition.sub(positionWorld));
  const f = abs(dot(normalWorld, vdir));
  const p: N = positionLocal.mul(scale);
  const w = noise3(p.add(vec3(0, g.time.mul(0.9), 0)));
  const n = noise3(p.mul(1.9).add(w.mul(3)).sub(vec3(g.time.mul(1.2), 0, 0)));
  const veins = pow(float(1).sub(abs(n.sub(0.5).mul(2))), 7);
  const a = vec3(inner.r, inner.g, inner.b), b = vec3(outer.r, outer.g, outer.b);
  const c = mix(b, a, f.mul(0.8).add(w.mul(0.3)));
  return energyMaterial(mix(c, vec3(1, 0.85, 0.7), heat.mul(0.7)).mul(f.mul(0.9).add(veins.mul(1.9)).add(pow(f, 5).mul(1.6)).add(heat.mul(0.8))).mul(pow0).mul(0.5));
}

/** Quaternion that points a model's nose (-Z) along (x, y, z), keeping its top up. */
const _aim = new Matrix4();
const _o = new Vector3();
const _to = new Vector3();
const _up = new Vector3(0, 1, 0);
export function aimQuat(out: Quaternion, x: number, y: number, z: number): Quaternion {
  return out.setFromRotationMatrix(_aim.lookAt(_o, _to.set(x, y, z), _up));
}

/** Many copies of one part: posed individually in life, flung individually in death. */
export class Scatter {
  readonly mesh: InstancedMesh;
  readonly pos: Vector3[];
  readonly quat: Quaternion[];
  readonly scl: Vector3[];
  private vel: Vector3[] = [];
  private spin: Vector3[] = [];
  private at: number[] = [];
  private m = new Matrix4();

  constructor(geo: BufferGeometry, mat: NodeMaterial, readonly n: number) {
    this.mesh = new InstancedMesh(geo, mat, n);
    this.mesh.frustumCulled = false;
    this.mesh.userData = { glow: 1, heat: 0, dissolve: 0, flash: 0 };
    this.pos = Array.from({ length: n }, () => new Vector3());
    this.quat = Array.from({ length: n }, () => new Quaternion());
    this.scl = Array.from({ length: n }, () => new Vector3(1, 1, 1));
  }
  flush(): void {
    for (let i = 0; i < this.n; i++) this.mesh.setMatrixAt(i, this.m.compose(this.pos[i], this.quat[i], this.scl[i]));
    this.mesh.instanceMatrix.needsUpdate = true;
  }
  /** `when(i)` is the moment each copy lets go. */
  release(when: (i: number) => number): void {
    for (let i = 0; i < this.n; i++) {
      const p = this.pos[i];
      const l = Math.max(0.2, Math.hypot(p.x, p.z));
      const s = 1.5 + Math.random() * 3.5;
      this.vel.push(new Vector3((p.x / l) * s + Math.random() - 0.5, 1 + Math.random() * 2.4, (p.z / l) * s + Math.random() - 0.5));
      this.spin.push(new Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize());
      this.at.push(when(i));
    }
  }
  fly(now: number, dt: number): void {
    for (let i = 0; i < this.n; i++) {
      if (now < this.at[i]) continue;
      this.vel[i].y -= 2.4 * dt;
      this.pos[i].addScaledVector(this.vel[i], dt);
      this.quat[i].premultiply(_q.setFromAxisAngle(this.spin[i], dt * 4));
    }
    this.flush();
  }
}

interface Piece {
  mesh: Object3D;
  at: number;
  v: Vector3;
  w: Vector3;
  loose: boolean;
  wp: Vector3;
}

const DEATH = 2.7;
const _v = new Vector3();
const _white = new Color(1, 1, 1);
const _q = new Quaternion();
const _e = new Emit();

/**
 * Shared behaviour of every boss: following the simulation, shrinking with it, and the
 * staged destruction. Subclasses own the anatomy and how it moves.
 */
export abstract class BossModel {
  readonly root = new Group();
  protected parts: Mesh[] = [];
  protected cores: Mesh[] = [];
  protected scatters: Scatter[] = [];
  /** 0 = full size, 1 = folded in on itself because its territory is nearly gone. */
  protected fold = 0;
  protected heat = 0;
  /** World radius the anatomy was modelled at; the live hitbox scales it. */
  protected authored = 1.75;
  private dying = -1;
  private pieces: Piece[] = [];
  private boomed = false;
  private nextPop = 0;
  private flashT = 0;
  /** Borrowed from the stage, which shares a fixed number of lights between all guardians. */
  lamp: PointLight | null = null;
  /** Speed and weight of the destruction: only the fall that ends a sector gets the full show. */
  private rush = 1;
  private weight = 1;
  protected readonly color: Color;
  get dead(): boolean {
    return this.dying >= DEATH;
  }
  get deathTime(): number {
    return this.dying;
  }

  constructor(protected ctx: BossContext, color: number) {
    this.color = new Color(color);
  }

  protected part(geo: BufferGeometry, parent: Object3D = this.root, mat: MeshStandardNodeMaterial = this.ctx.hull): Mesh {
    const m = new Mesh(geo, mat);
    m.castShadow = true;
    m.receiveShadow = true;
    m.userData = { glow: 1, heat: 0, dissolve: 0, flash: 0 };
    this.parts.push(m);
    parent.add(m);
    return m;
  }
  protected scatter(geo: BufferGeometry, n: number, parent: Object3D = this.root): Scatter {
    const s = new Scatter(geo, this.ctx.hull, n);
    s.mesh.castShadow = true;
    s.mesh.receiveShadow = true;
    this.scatters.push(s);
    parent.add(s.mesh);
    return s;
  }
  protected core(geo: BufferGeometry, mat: NodeMaterial, parent: Object3D = this.root): Mesh {
    const m = new Mesh(geo, mat);
    m.userData = { heat: 0, power: 1 };
    m.renderOrder = 8;
    this.cores.push(m);
    parent.add(m);
    return m;
  }

  abstract animate(b: BossView, view: View, dt: number, t: number): void;

  hit(): void {
    this.flashT = 1;
  }

  /** `dt` runs slow during cinematic slow motion, `realDt` never does. */
  update(view: View, dt: number, t: number, realDt = dt): void {
    const b = view.bosses[this.ctx.slot];
    if (this.dying >= 0) {
      this.die(realDt, dt, t);
      return;
    }
    const prog = Math.min(1, view.pct / view.target);
    this.fold += (prog - this.fold) * Math.min(1, dt * 2);
    this.heat = Math.max(0, (this.fold - 0.35) / 0.65);
    this.flashT = Math.max(0, this.flashT - dt * 7);
    this.root.position.set(wx(b.x), 0, wz(b.y));
    // The model is authored at its full hitbox radius, so this keeps the two locked.
    this.root.scale.setScalar((b.r * CELL) / this.authored);
    const flick = this.heat > 0.4 ? (Math.sin(t * 31) * Math.sin(t * 17) > 0.55 ? 0.5 : 1) : 1;
    const cold = view.freeze > 0;
    for (const m of this.parts) {
      m.userData.heat = this.heat * 0.75;
      m.userData.flash = this.flashT * 0.5;
      m.userData.glow = cold ? 0.15 : flick * (1 + this.heat * 0.5);
    }
    for (const s of this.scatters) {
      s.mesh.userData.heat = this.heat * 0.75;
      s.mesh.userData.flash = this.flashT * 0.5;
      s.mesh.userData.glow = cold ? 0.15 : flick * (1 + this.heat * 0.5);
    }
    for (const m of this.cores) {
      m.userData.heat = this.heat;
      m.userData.power = cold ? 0.3 : flick * (1 + this.heat * 0.4);
    }
    this.animate(b, view, cold ? 0 : dt, t);
    this.shine(cold ? 3 : 9 * (0.8 + this.heat * 0.7 + Math.sin(t * 5) * 0.12));
    // An unstable core sheds sparks.
    if (this.heat > 0.3 && Math.random() < dt * 26 * this.heat) {
      const a = Math.random() * 6.28, r = b.r * CELL;
      const e = _e.reset();
      e.count = 14;
      e.x = e.x2 = wx(b.x) + Math.cos(a) * r * 0.5;
      e.z = e.z2 = wz(b.y) + Math.sin(a) * r * 0.5;
      e.y = e.y2 = 0.9;
      e.dx = Math.cos(a);
      e.dz = Math.sin(a);
      e.spread = 0.35;
      e.v0 = 2;
      e.v1 = 7;
      e.gravity = 5;
      e.r = 1;
      e.g = 0.42;
      e.b = 0.12;
      e.s0 = 0.03;
      e.s1 = 0.07;
      e.life = 0.7;
      this.ctx.particles().emit(e);
    }
  }

  private shine(power: number): void {
    const l = this.lamp, s = this.ctx.scale;
    if (!l) return;
    l.color.copy(this.color).lerp(_white, 0.35);
    l.position.set(this.root.position.x, 2.2 * s, this.root.position.z);
    l.distance = 16;
    l.decay = 1.6;
    l.intensity = power * s;
  }

  /** Begin the staged destruction. `last` is the one that ends the sector. */
  kill(last = true): void {
    if (this.dying >= 0) return;
    this.dying = 0;
    this.rush = last ? 1 : 1.5 + this.ctx.slot * 0.35;
    this.weight = last ? 1 : 0.4;
    this.root.updateMatrixWorld(true);
    const c = this.root.position;
    let far = 0.001;
    const list: { m: Mesh; d: number }[] = [];
    for (const m of this.parts) {
      m.geometry.computeBoundingSphere();
      _v.copy(m.geometry.boundingSphere!.center).applyMatrix4(m.matrixWorld);
      const d = Math.hypot(_v.x - c.x, _v.z - c.z);
      far = Math.max(far, d);
      list.push({ m, d });
    }
    for (const { m, d } of list) {
      m.geometry.computeBoundingSphere();
      const wp = _v.copy(m.geometry.boundingSphere!.center).applyMatrix4(m.matrixWorld).clone();
      const dir = new Vector3(wp.x - c.x, 0, wp.z - c.z);
      if (dir.lengthSq() < 0.01) dir.set(Math.random() - 0.5, 0, Math.random() - 0.5);
      dir.normalize();
      const s = 1.6 + Math.random() * 2.6;
      this.pieces.push({
        mesh: m,
        // Outer plates go first, the frame around the reactor last.
        at: 0.25 + (1 - d / far) * 0.95 + Math.random() * 0.25,
        v: new Vector3(dir.x * s, 1.2 + Math.random() * 2.2, dir.z * s),
        w: new Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize().multiplyScalar(1.2 + Math.random() * 3.4),
        loose: false,
        wp,
      });
    }
    for (const s of this.scatters) {
      let far2 = 0.01;
      for (const p of s.pos) far2 = Math.max(far2, Math.hypot(p.x, p.z));
      s.release((i) => 0.2 + (1 - Math.hypot(s.pos[i].x, s.pos[i].z) / far2) * 1.1 + Math.random() * 0.2);
    }
    this.ctx.shake(0.45 * this.weight);
  }

  private die(realDt: number, dt: number, t: number): void {
    const now = (this.dying += realDt * this.rush);
    const { fx } = this.ctx;
    const c = this.root.position;
    const k = this.weight, R = 1.8 * this.ctx.scale;
    const ps = this.ctx.particles();

    for (const p of this.pieces) {
      if (!p.loose && now > p.at) {
        p.loose = true;
        // Hand the plate over to world space so its parent can keep moving.
        this.root.parent?.attach(p.mesh);
        p.mesh.updateMatrixWorld(true);
        const e = _e.reset();
        e.count = 90 * k;
        e.x = e.x2 = p.wp.x;
        e.y = e.y2 = 0.8;
        e.z = e.z2 = p.wp.z;
        e.v0 = 1.5;
        e.v1 = 8;
        e.gravity = 6;
        e.r = 1;
        e.g = 0.5;
        e.b = 0.18;
        e.s0 = 0.03;
        e.s1 = 0.09;
        e.life = 0.9;
        this.ctx.particles().emit(e);
      }
      if (p.loose) {
        const m = p.mesh;
        // Spin about the plate's own centre of mass, not its modelling origin.
        const ang = p.w.length() * dt;
        _q.setFromAxisAngle(_v.copy(p.w).normalize(), ang);
        m.position.sub(p.wp).applyQuaternion(_q).add(p.wp);
        m.quaternion.premultiply(_q);
        _v.copy(p.v).multiplyScalar(dt);
        m.position.add(_v);
        p.wp.add(_v);
        p.v.y -= 2.4 * dt;
        p.v.multiplyScalar(Math.exp(-0.35 * dt));
      }
      p.mesh.userData.heat = Math.min(1, 0.5 + now * 0.6);
      p.mesh.userData.glow = Math.random() < 0.3 ? 0.2 : 2;
      p.mesh.userData.dissolve = Math.max(0, (now - 1.75) / 0.95);
    }

    for (const s of this.scatters) {
      s.fly(now, dt);
      s.mesh.userData.heat = Math.min(1, 0.5 + now * 0.6);
      s.mesh.userData.glow = Math.random() < 0.3 ? 0.2 : 2;
      s.mesh.userData.dissolve = Math.max(0, (now - 1.75) / 0.95);
    }

    // Arcs crawl over the body, then secondary explosions walk around it.
    if (now < 1.6 && Math.random() < realDt * 30) {
      const a = Math.random() * 6.28, b = a + 1 + Math.random() * 3;
      fx.bolt(c.x + Math.cos(a) * R, 1, c.z + Math.sin(a) * R, c.x + Math.cos(b) * R, 1.1, c.z + Math.sin(b) * R, 0.16, new Color(0.6, 0.85, 1));
    }
    if (now > this.nextPop && now < 1.55) {
      this.nextPop = now + 0.13 + Math.random() * 0.1;
      const a = Math.random() * 6.28, r = R * Math.random();
      const x = c.x + Math.cos(a) * r, z = c.z + Math.sin(a) * r;
      burst(ps, x, z, 260 * k, 6, [1, 0.45, 0.13], 0.8);
      fx.ring(x, 0.7, z, 1.6, 0.4, new Color(1, 0.5, 0.2), 0.2);
      fx.debris(x, 0.8, z, 6, 6, 0.2, 1.6);
      this.ctx.shake(0.2 * k);
    }

    // The reactor swells, stutters, then falls in on itself.
    const swell = now < 1.35 ? 1 + now * 0.28 + Math.sin(t * 60) * 0.05 : Math.max(0, 1 - Math.pow((now - 1.35) / 0.28, 2)) * 1.4;
    for (const m of this.cores) {
      m.scale.setScalar(Math.max(0.0001, swell));
      m.userData.heat = Math.min(1, now);
      m.userData.power = 1 + now * 1.4;
      m.visible = now < 1.63;
    }
    const last = k === 1;
    if (last && now > 1.32 && now < 1.62) ps.setAttractor(0, c.x, 0.8, c.z, 90);
    if (now > 1.35 && now - realDt * this.rush <= 1.35) fx.warp(c.x, 0.5, c.z, 5.5, 0.34, 2.4 * k, true);
    this.shine((now < 1.6 ? 30 + now * 60 : Math.max(0, 420 * Math.exp((1.63 - now) * 4.2))) * k);

    if (now >= 1.62 && !this.boomed) {
      this.boomed = true;
      if (last) ps.setAttractor(0, 0, 0, 0, 0);
      burst(ps, c.x, c.z, 6500 * k, 26, [this.color.r, this.color.g, this.color.b], 2.4, 0.35);
      burst(ps, c.x, c.z, 4200 * k, 15, [1, 0.62, 0.3], 2.6, 0.8);
      burst(ps, c.x, c.z, 1500 * k, 36, [1, 0.95, 0.9], 0.9, 0.1);
      if (last) fx.ring(c.x, 0.5, c.z, 26, 1.5, new Color(1, 0.86, 0.72), 0.028);
      fx.ring(c.x, 0.5, c.z, 15, 1.0, this.color, 0.14);
      fx.ring(c.x, 0.6, c.z, 7, 0.55, new Color(1, 1, 1), 0.3);
      fx.warp(c.x, 0.5, c.z, last ? 27 : 15, 1.35, 3.2 * k);
      fx.debris(c.x, 1, c.z, 90 * k, 17, 0.34 * this.ctx.scale, 2.8);
      const f = last ? 1 : 0.2;
      this.ctx.flash(0.36 * f, 0.29 * f, 0.23 * f);
      this.ctx.shake(last ? 1 : 0.6);
    }
    if (now >= DEATH) for (const p of this.pieces) p.mesh.visible = false;
  }

  dispose(): void {
    for (const p of this.pieces) p.mesh.removeFromParent();
    this.root.removeFromParent();
    for (const m of [...this.parts, ...this.cores]) m.geometry.dispose();
    for (const s of this.scatters) {
      s.mesh.geometry.dispose();
      s.mesh.dispose();
    }
    if (this.lamp) this.lamp.intensity = 0;
  }
}

/** Spherical spray of sparks used all over the place. */
export function burst(ps: ParticleSystem, x: number, z: number, count: number, speed: number, rgb: [number, number, number], life: number, flat = 0.5, y = 0.5): void {
  const e = _e.reset();
  e.count = count;
  e.x = e.x2 = x;
  e.y = e.y2 = y;
  e.z = e.z2 = z;
  e.v0 = speed * 0.08;
  e.v1 = speed;
  e.flat = flat;
  e.r = rgb[0];
  e.g = rgb[1];
  e.b = rgb[2];
  e.s0 = 0.035;
  e.s1 = 0.12;
  e.life = life;
  e.drag = 1.9;
  e.turbulence = 5;
  e.radius = 0.25;
  ps.emit(e);
}
