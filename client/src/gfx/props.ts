import {
  Group, IcosahedronGeometry, InstancedBufferAttribute, Mesh, MeshStandardNodeMaterial, Vector3, type BufferGeometry, type Object3D,
} from 'three/webgpu';
import { Rng } from '../../../shared/math.ts';
import { g } from './globals.ts';
import { Kit, M, glow, surf } from './kit.ts';
import { noise3 } from './noise.ts';
import { ARENA_H, ARENA_W } from './space.ts';
import {
  type N, attribute, cos, cross, dot, fract, mix, normalLocal, normalize, positionGeometry, positionLocal, sin, smoothstep, transformNormalToView, varying, vec3,
} from './tsl.ts';

const PANEL = surf(0x14265a, 0.7, 0.18);
const FOIL = surf(0xa8792f, 1, 0.32);

/** Lumpy boulder with flat fracture faces. */
function boulder(rng: Rng, detail: number): BufferGeometry {
  const geo = new IcosahedronGeometry(1, detail);
  const p = geo.getAttribute('position');
  const v = new Vector3();
  const lumps = Array.from({ length: 9 }, () => ({ d: new Vector3(rng.range(-1, 1), rng.range(-1, 1), rng.range(-1, 1)).normalize(), k: rng.range(-0.42, 0.34) }));
  const cuts = Array.from({ length: 6 }, () => ({ d: new Vector3(rng.range(-1, 1), rng.range(-1, 1), rng.range(-1, 1)).normalize(), h: rng.range(0.62, 0.9) }));
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i).normalize();
    let r = 1;
    for (const l of lumps) r += l.k * Math.max(0, v.dot(l.d)) ** 5;
    r += Math.sin(v.x * 9 + 2) * Math.sin(v.y * 11) * Math.sin(v.z * 8 + 1) * 0.07;
    for (const c of cuts) {
      const d = v.dot(c.d) * r;
      if (d > c.h) r *= c.h / d;
    }
    p.setXYZ(i, v.x * r, v.y * r * 0.82, v.z * r);
  }
  geo.computeVertexNormals();
  return geo;
}

/** Rodrigues rotation of `v` about unit `axis`. */
const spinAbout = (v: N, axis: N, a: N): N => v.mul(cos(a)).add(cross(axis, v).mul(sin(a))).add(axis.mul(dot(axis, v)).mul(cos(a).oneMinus()));

function rockMaterial(tint: N, ember: N): MeshStandardNodeMaterial {
  const m = new MeshStandardNodeMaterial();
  const at: N = attribute('iAt', 'vec4'), sp: N = attribute('iSpin', 'vec4');
  const axis = normalize(sp.xyz);
  const a = g.time.mul(sp.w).add(at.x.mul(3));
  // Slow conveyor drift; the wrap happens far outside the frame.
  const drift = fract(at.x.div(96).add(g.time.mul(0.0011).mul(at.w.mul(0.4).add(1))).add(0.5)).sub(0.5).mul(96);
  m.positionNode = spinAbout(positionLocal.mul(at.w), axis, a).add(vec3(drift, at.y, at.z));
  m.normalNode = transformNormalToView(spinAbout(normalLocal, axis, a));
  const q: N = varying(positionGeometry);
  const n = noise3(q.mul(5)).mul(0.6).add(noise3(q.mul(13)).mul(0.4));
  m.colorNode = tint.mul(mix(0.35, 1.25, n));
  m.roughnessNode = n.mul(0.2).add(0.74);
  m.metalnessNode = n.mul(0.18);
  m.emissiveNode = ember.mul(smoothstep(0.72, 0.86, noise3(q.mul(3.4).add(5))));
  return m;
}

/** Real geometry drifting around and below the platform, one set per sector. */
export class Props {
  readonly group = new Group();
  private sets = new Map<number, Group>();
  private movers = new Map<number, { o: Object3D; axis: 'x' | 'y' | 'z'; v: number }[]>();
  private level = -1;

  constructor(private hull: MeshStandardNodeMaterial) {}

  setLevel(level: number, on: boolean): void {
    for (const s of this.sets.values()) s.visible = false;
    this.level = on ? level : -1;
    if (!on) return;
    let s = this.sets.get(level);
    if (!s) {
      s = new Group();
      this.movers.set(level, []);
      [this.station, this.wrecks, this.belt, this.collectors, this.shards][level].call(this, s, level);
      this.sets.set(level, s);
      this.group.add(s);
    }
    s.visible = true;
  }

  private spin(level: number, o: Object3D, axis: 'x' | 'y' | 'z', v: number): void {
    this.movers.get(level)!.push({ o, axis, v });
  }
  private mesh(k: Kit, parent: Object3D, x: number, y: number, z: number, s = 1): Mesh {
    const m = new Mesh(k.build(), this.hull);
    m.userData = { glow: 1 };
    m.position.set(x, y, z);
    m.scale.setScalar(s);
    parent.add(m);
    return m;
  }

  /** Rocks scattered in a frame around the arena, never under it where they would hurt reading the field. */
  private rocks(parent: Group, seed: number, count: number, size: [number, number], tint: N, ember: N): void {
    const rng = new Rng(seed);
    const mat = rockMaterial(tint, ember);
    for (let v = 0; v < 3; v++) {
      const geo = boulder(rng, v === 0 ? 5 : 4);
      const n = Math.ceil(count / 3);
      const at = new Float32Array(n * 4), sp = new Float32Array(n * 4);
      for (let i = 0; i < n; i++) {
        const far = rng.next();
        const s = size[0] + (size[1] - size[0]) * Math.pow(rng.next(), 4);
        const edge = (rng.next() < 0.5 ? -1 : 1) * (ARENA_H / 2 + 3.5 + s * 1.6 + rng.next() * 9);
        at.set([rng.range(-48, 48), -4 - far * 20 - s * 1.5, edge * (1 + far * 0.35), s], i * 4);
        sp.set([rng.range(-1, 1), rng.range(-1, 1), rng.range(-1, 1), rng.range(-0.16, 0.16)], i * 4);
      }
      geo.setAttribute('iAt', new InstancedBufferAttribute(at, 4));
      geo.setAttribute('iSpin', new InstancedBufferAttribute(sp, 4));
      const m = new Mesh(geo, mat) as Mesh & { count: number };
      m.count = n;
      m.frustumCulled = false;
      parent.add(m);
    }
  }

  private satellite(parent: Group, level: number, x: number, y: number, z: number, s: number): void {
    const o = new Group();
    o.position.set(x, y, z);
    o.scale.setScalar(s);
    o.rotation.set(0.5, 0.7, 0.2);
    parent.add(o);
    const k = new Kit();
    k.cyl(0.5, 0.5, 1.5, FOIL, {}, 8).cyl(0.56, 0.56, 0.2, M.gun, { p: [0, 0.5, 0] }, 8).cyl(0.56, 0.56, 0.2, M.gun, { p: [0, -0.5, 0] }, 8);
    k.turn([[0.05, 1.0], [0.4, 1.12], [0.72, 1.4], [0.76, 1.38], [0.42, 1.06], [0.05, 0.94]], M.titanium, {}, 28).cyl(0.03, 0.03, 0.7, M.gold, { p: [0, 1.3, 0] }, 6);
    k.mirror((q) => {
      q.cyl(0.05, 0.05, 1, M.steel, { p: [0.9, 0, 0], r: [0, 0, Math.PI / 2] }, 8);
      for (let i = 0; i < 4; i++) {
        q.box(0.78, 0.04, 1.3, PANEL, { p: [1.8 + i * 0.86, 0, 0] }, 0.01);
        q.bar(0.04, 0.06, 1.34, M.titanium, { p: [1.39 + i * 0.86, 0, 0] }).bar(0.78, 0.055, 0.02, M.titanium, { p: [1.8 + i * 0.86, 0, 0.22] }).bar(0.78, 0.055, 0.02, M.titanium, { p: [1.8 + i * 0.86, 0, -0.22] });
      }
      q.cyl(0.05, 0.05, 0.05, glow(0xff3020, 5), { p: [4.85, 0.05, 0] }, 8);
    });
    this.mesh(k, o, 0, 0, 0);
    this.spin(level, o, 'y', 0.05);
  }

  private station(s: Group, level: number): void {
    // A rotating habitat ring with a docking spine, half hidden behind the platform.
    const o = new Group();
    o.position.set(27.5, -15, -13);
    o.rotation.set(0.9, 0.3, -0.5);
    s.add(o);
    const ring = new Kit();
    ring.ring(8, 7.1, 1.1, M.steel, {}, 72).ring(8.12, 7.9, 0.5, M.titanium, {}, 72).torus(7.55, 0.06, glow(0xffd8a0, 2), { p: [0, 0.6, 0] }, 90, 6);
    ring.radial(24, 7.55, (k, i) => {
      k.box(1.3, 0.5, 0.7, i % 3 ? M.gun : M.titanium, { p: [0, 0.62, 0] }, 0.08);
      for (let w = 0; w < 4; w++) if ((i * 7 + w * 3) % 5) k.bar(0.14, 0.05, 0.12, glow(i % 4 ? 0xffe2b0 : 0x9fd8ff, 2.2), { p: [-0.42 + w * 0.28, 0.88, 0] });
    });
    ring.radial(6, 3.6, (k) => k.box(0.5, 0.5, 6.4, M.gun, {}, 0.1).bar(0.1, 0.54, 6, M.copper).bar(0.06, 0.03, 5.6, glow(0x6fc0ff, 1.3), { p: [0, 0.27, 0] }));
    this.spin(level, this.mesh(ring, o, 0, 0, 0), 'y', 0.045);
    const spine = new Kit().cyl(1.1, 1.1, 7, M.titanium, {}, 20).cyl(1.5, 1.5, 1, M.gun, { p: [0, 1.4, 0] }, 20).cyl(0.7, 1.1, 1.6, M.steel, { p: [0, 4.2, 0] }, 20).ring(1.7, 1.45, 0.3, M.gold, { p: [0, -2, 0] }, 32);
    spine.radial(4, 1.3, (k) => k.box(0.4, 2.2, 0.5, M.dark, { p: [0, -0.8, 0] }).cyl(0.07, 0.07, 0.1, glow(0xff3820, 5), { p: [0, 0.4, 0.2] }, 8));
    this.mesh(spine, o, 0, 0, 0);
    this.satellite(s, level, -26, -7, -12.5, 0.9);
    this.satellite(s, level, 20, -12, 17.5, 0.62);
    this.rocks(s, 11, 36, [0.06, 0.34], vec3(0.16, 0.17, 0.2), vec3(0));
  }

  private wrecks(s: Group, level: number): void {
    // A cruiser that lost an argument with whatever lives in the cloud.
    const hullK = new Kit();
    hullK.plate([[-1.4, -7], [1.4, -7], [2.2, -3], [2.4, 2], [0.9, 3.2], [1.4, 4.4], [-0.6, 3.4], [-2.4, 4.2], [-2.2, -3]], 1.5, M.gun, {}, 0.3);
    hullK.plate([[-0.8, -6.4], [0.8, -6.4], [1.2, -2], [0.9, 1.6], [-0.9, 1.8], [-1.2, -2]], 0.7, M.steel, { p: [0, 0.95, 0] }, 0.2);
    for (let i = 0; i < 9; i++) hullK.box(0.7, 0.3, 0.36, i % 2 ? M.dark : M.titanium, { p: [((i * 7) % 5) * 0.4 - 0.8, 1.35, -5.6 + i * 0.8] });
    hullK.mirror((k) => k.box(1.2, 0.9, 3, M.dark, { p: [2.7, 0, -1] }).bar(0.05, 0.06, 1.6, glow(0xc060ff, 1.6), { p: [2.7, 0.5, -1] }));
    for (let i = 0; i < 5; i++) hullK.tube([[-1 + i * 0.5, 0, 3], [-1.2 + i * 0.6, 0.3, 4.2], [-0.7 + i * 0.4, -0.3, 5.1 + (i % 2)]], 0.07, i % 2 ? M.copper : M.black);
    const o = this.mesh(hullK, s, -25.5, -10, 11, 1.1);
    o.rotation.set(0.35, 0.9, 0.5);
    this.spin(level, o, 'y', -0.012);
    this.rocks(s, 23, 60, [0.08, 0.7], vec3(0.13, 0.1, 0.2), vec3(0.55, 0.08, 0.7).mul(1.4));
  }

  private belt(s: Group, level: number): void {
    this.rocks(s, 37, 210, [0.12, 2.5], vec3(0.26, 0.2, 0.155), vec3(0));
    // Mining rig clamped to a captive rock.
    const o = new Group();
    o.position.set(26.8, -9, 5);
    o.rotation.set(0.25, -0.5, -0.2);
    s.add(o);
    const rock = new Mesh(boulder(new Rng(5), 6), (() => {
      const m = new MeshStandardNodeMaterial();
      const n = noise3(positionGeometry.mul(4)).mul(0.6).add(noise3(positionGeometry.mul(11)).mul(0.4));
      m.colorNode = vec3(0.27, 0.2, 0.15).mul(mix(0.35, 1.2, n));
      m.roughness = 0.9;
      m.emissiveNode = vec3(1, 0.36, 0.06).mul(smoothstep(0.74, 0.84, noise3(positionGeometry.mul(3)))).mul(1.6);
      return m;
    })());
    rock.scale.setScalar(4.4);
    o.add(rock);
    const rig = new Kit();
    rig.radial(3, 2.4, (k) => k.box(0.4, 3.4, 0.4, FOIL, { p: [0, 3.6, 0], r: [-0.3, 0, 0] }).box(0.9, 0.3, 0.9, M.gun, { p: [0, 2.2, 0.5] }));
    rig.cyl(2, 2.2, 0.8, M.gun, { p: [0, 5.2, 0] }, 6).cyl(1.2, 1.2, 0.9, FOIL, { p: [0, 5.7, 0] }, 12).cyl(0.35, 0.2, 3.4, M.titanium, { p: [0, 3.6, 0] }, 12);
    rig.radial(6, 1.9, (k) => k.cyl(0.09, 0.09, 0.12, glow(0xffa040, 5), { p: [0, 5.66, 0] }, 8));
    rig.box(0.3, 0.3, 6, M.steel, { p: [0, 6.2, 2.4] }).box(0.7, 0.7, 0.9, M.dark, { p: [0, 5.9, 5] }).cyl(0.03, 0.03, 2.2, M.black, { p: [0, 4.6, 5] }, 5).cyl(0.1, 0.1, 0.1, glow(0xff3020, 6), { p: [0, 6.45, 5.3] }, 8);
    this.mesh(rig, o, 0, -0.4, 0);
    this.spin(level, o, 'y', 0.02);
  }

  private collectors(s: Group, level: number): void {
    // Sun-skimming heliostats angled at the star.
    for (const [x, y, z, k, r] of [[26, -11, -12, 1.2, 0.3], [23.5, -17, 15.5, 1.3, 1.4], [-8, -14, -18.5, 0.9, 2.4]]) {
      const kit = new Kit();
      kit.cyl(0.4, 0.55, 1.2, M.gun, {}, 10).ring(0.9, 0.7, 0.2, M.gold, { p: [0, 0.5, 0] }, 24);
      kit.radial(8, 2.4, (q) => {
        q.plate([[-0.6, -1.4], [0.6, -1.4], [1.1, 1.5], [-1.1, 1.5]], 0.07, surf(0xc89038, 1, 0.12), { p: [0, 0.4, 0], r: [-0.35, 0, 0] }, 0.02);
        q.box(0.1, 0.12, 2.9, M.dark, { p: [0, 0.3, 0], r: [-0.35, 0, 0] });
      });
      kit.cyl(0.2, 0.2, 0.2, glow(0xffd070, 6), { p: [0, 0.75, 0] }, 12);
      const m = this.mesh(kit, s, x, y, z, k);
      m.rotation.set(0.35, r, 0.6);
      this.spin(level, m, 'y', 0.06);
    }
    this.rocks(s, 51, 54, [0.07, 0.55], vec3(0.17, 0.09, 0.06), vec3(1.5, 0.4, 0.06));
  }

  private shards(s: Group, level: number): void {
    // Monoliths of the Overlord's making, falling very slowly.
    const rng = new Rng(77);
    for (let i = 0; i < 7; i++) {
      const k = new Kit();
      k.plate([[-0.5, -2.6], [0.4, -3], [0.7, 0.4], [0.2, 2.8], [-0.4, 2.2], [-0.7, -0.2]], 0.7, surf(0x120e1d, 0.85, 0.16), {}, 0.2);
      k.bar(0.05, 0.02, 3.4, glow(0xff4ad0, 2.4), { p: [0, 0.36, -0.2] });
      for (let j = 0; j < 4; j++) k.bar(0.4, 0.02, 0.05, glow(0xff9a4a, 2), { p: [0.1 * (j % 2 ? 1 : -1), 0.36, -1.4 + j * 0.8] });
      const side = i % 2 ? 1 : -1;
      const m = this.mesh(k, s, side * (ARENA_W / 2 + rng.range(3.5, 8)), rng.range(-16, -5), rng.range(-14, 14), rng.range(0.5, 1.15));
      m.rotation.set(rng.range(-0.8, 0.8), rng.range(0, 6), rng.range(-0.8, 0.8));
      this.spin(level, m, 'x', rng.range(0.02, 0.07) * side);
    }
    this.rocks(s, 91, 90, [0.07, 0.8], vec3(0.1, 0.08, 0.15), vec3(0.9, 0.18, 0.7));
  }

  update(dt: number): void {
    if (this.level < 0) return;
    for (const m of this.movers.get(this.level)!) m.o.rotation[m.axis] += m.v * dt;
  }
}
