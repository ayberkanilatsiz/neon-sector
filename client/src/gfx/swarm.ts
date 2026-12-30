import {
  CanvasTexture, Color, DynamicDrawUsage, Group, InstancedBufferAttribute, InstancedMesh, Matrix4, Mesh, PlaneGeometry, Quaternion, Vector3, Vector4,
  Euler, type BufferGeometry, type MeshStandardNodeMaterial,
} from 'three/webgpu';
import { MAX_ENEMIES, MAX_POWERUPS, MAX_SHOTS } from '../../../shared/constants.ts';
import { EnemyKind } from '../../../shared/types.ts';
import type { View } from '../game/view.ts';
import { g, ownerColors } from './globals.ts';
import { Kit, M, glow } from './kit.ts';
import { energyMaterial, hullMaterial } from './materials.ts';
import { noise2 } from './noise.ts';
import { wx, wz } from './space.ts';
import {
  Fn, type N, abs, attribute, exp, float, floor, fract, int, length, mix, positionGeometry, pow, select, sin, smoothstep, step, texture, uniformArray,
  varying, vec2, vec3,
} from './tsl.ts';

const HOT = 0xff3a1c;

/** Each hunter is two counter-rotating assemblies with its own silhouette. */
function hunters(): [BufferGeometry, BufferGeometry][] {
  const shardA = new Kit();
  shardA.cyl(0.13, 0.17, 0.2, M.gun, {}, 6).cyl(0.085, 0.085, 0.24, glow(0xffd0b0, 5), {}, 6);
  shardA.radial(3, 0.16, (k) => {
    k.plate([[-0.09, -0.04], [0.1, -0.05], [0.2, 0.16], [0.13, 0.36], [0.02, 0.22]], 0.08, M.titanium, {}, 0.025);
    k.bar(0.02, 0.03, 0.2, glow(HOT, 4), { p: [0.12, 0.045, 0.13], r: [0, 0.3, 0] });
  });
  const shardB = new Kit().ring(0.27, 0.225, 0.07, M.steel, {}, 6);
  shardB.radial(6, 0.26, (k) => k.plate([[-0.05, 0], [0.05, 0], [0, 0.13]], 0.05, M.dark, {}, 0.015)).torus(0.25, 0.012, glow(HOT, 3), { p: [0, 0.045, 0] }, 6, 5);

  const seekerA = new Kit();
  seekerA.plate([[0, -0.52], [0.09, -0.2], [0.15, 0.12], [0.08, 0.32], [-0.08, 0.32], [-0.15, 0.12], [-0.09, -0.2]], 0.16, M.dark, {}, 0.045);
  seekerA.plate([[0, -0.4], [0.05, -0.18], [0.06, 0.06], [-0.06, 0.06], [-0.05, -0.18]], 0.1, M.titanium, { p: [0, 0.09, 0] }, 0.03);
  seekerA.mirror((k) => {
    k.plate([[0.1, -0.02], [0.4, -0.3], [0.44, -0.16], [0.3, 0.16], [0.14, 0.2]], 0.05, M.steel, { p: [0, 0.01, 0] }, 0.018);
    k.bar(0.018, 0.03, 0.34, glow(HOT, 4), { p: [0.28, 0.04, -0.1], r: [0, -0.82, 0] });
    k.cyl(0.028, 0.028, 0.06, glow(0xffe0c8, 6), { p: [0.05, 0.12, -0.2] }, 8);
  });
  const seekerB = new Kit().cyl(0.05, 0.05, 0.06, glow(HOT, 6), { p: [0, 0.1, 0.18] }, 12).torus(0.075, 0.014, M.gold, { p: [0, 0.12, 0.18] }, 16, 5);

  const weaverA = new Kit();
  weaverA.torus(0.17, 0.045, M.steel, {}, 22, 8);
  weaverA.mirror((k) => {
    k.arc(0.42, 0.33, 0.07, 0.35, 2.3, M.titanium, {}, 12, 0.02);
    k.arc(0.36, 0.345, 0.09, 0.5, 2.15, glow(0xff2f6a, 3.4), {}, 12, 0.004);
    k.bar(0.2, 0.05, 0.05, M.gun, { p: [0.26, 0, 0] });
  });
  const weaverB = new Kit().dome(0.1, glow(0xff7aa0, 3), {}, 1, 14);
  weaverB.radial(4, 0.15, (k) => k.box(0.05, 0.08, 0.1, M.dark));

  const droneA = new Kit();
  droneA.cyl(0.2, 0.25, 0.16, M.gun, {}, 8).ring(0.4, 0.31, 0.12, M.titanium, {}, 8).cyl(0.1, 0.1, 0.2, glow(0xff5ad0, 5), {}, 12);
  droneA.radial(4, 0.36, (k) => k.plate([[-0.08, -0.05], [0.08, -0.05], [0.04, 0.24], [-0.04, 0.24]], 0.09, M.steel, {}, 0.025).bar(0.02, 0.03, 0.18, glow(HOT, 4), { p: [0, 0.055, 0.1] }));
  const droneB = new Kit().ring(0.29, 0.25, 0.07, M.gold, {}, 24);
  droneB.radial(3, 0.27, (k) => k.box(0.12, 0.1, 0.07, M.dark));
  return [
    [shardA.build(), shardB.build()],
    [seekerA.build(), seekerB.build()],
    [weaverA.build(), weaverB.build()],
    [droneA.build(), droneB.build()],
  ];
}

export const POWER_HEX = [0x35ff9a, 0x4ab8ff, 0xbfefff, 0xffd23a, 0xff5aa8, 0xffffff];

/** Line-drawn glyphs for the canister holograms and the HUD. */
export function drawPowerGlyph(c: CanvasRenderingContext2D, kind: number, s: number): void {
  c.lineWidth = s * 0.075;
  c.lineJoin = 'miter';
  c.lineCap = 'butt';
  const L = (...p: number[]) => {
    c.beginPath();
    c.moveTo(p[0] * s, p[1] * s);
    for (let i = 2; i < p.length; i += 2) c.lineTo(p[i] * s, p[i + 1] * s);
    c.stroke();
  };
  if (kind === 0) {
    for (const o of [-0.2, 0.02, 0.24]) L(-0.24, o + 0.12, 0, o - 0.12, 0.24, o + 0.12);
  } else if (kind === 1) L(0, -0.32, 0.27, -0.2, 0.24, 0.1, 0, 0.33, -0.24, 0.1, -0.27, -0.2, 0, -0.32, 0.1, -0.27);
  else if (kind === 2) {
    for (let i = 0; i < 3; i++) {
      const a = (i * Math.PI) / 3 + Math.PI / 6;
      L(-Math.cos(a) * 0.33, -Math.sin(a) * 0.33, Math.cos(a) * 0.33, Math.sin(a) * 0.33);
    }
    L(-0.12, -0.2, 0.12, -0.2, 0.23, 0, 0.12, 0.2, -0.12, 0.2, -0.23, 0, -0.12, -0.2);
  } else if (kind === 3) {
    L(0, 0.34, 0, -0.34);
    L(-0.16, -0.12, 0, -0.34, 0.16, -0.12);
    L(-0.2, 0.18, -0.2, 0.34);
    L(0.2, 0.18, 0.2, 0.34);
  } else if (kind === 4) {
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4, r = i % 2 ? 0.24 : 0.36;
      L(Math.cos(a) * 0.12, Math.sin(a) * 0.12, Math.cos(a) * r, Math.sin(a) * r);
    }
  } else L(0, -0.34, 0.1, 0.02, 0.3, 0.24, 0.08, 0.18, 0, 0.28, -0.08, 0.18, -0.3, 0.24, -0.1, 0.02, 0, -0.34, 0.05, -0.16);
}

function glyphAtlas(): CanvasTexture {
  const S = 128;
  const cv = document.createElement('canvas');
  cv.width = S * 6;
  cv.height = S;
  const c = cv.getContext('2d')!;
  c.strokeStyle = '#fff';
  for (let k = 0; k < 6; k++) {
    c.save();
    c.translate(S * (k + 0.5), S / 2);
    drawPowerGlyph(c, k, S * 0.95);
    c.restore();
  }
  const t = new CanvasTexture(cv);
  t.generateMipmaps = false;
  return t;
}

/** Everything small and dangerous (or useful): hunters, projectiles and canisters. */
export class Swarm {
  readonly group = new Group();
  private bodies: InstancedMesh[] = [];
  private rings: InstancedMesh[] = [];
  private shots: Mesh & { count: number };
  private sA = new InstancedBufferAttribute(new Float32Array(MAX_SHOTS * 4), 4);
  private sB = new InstancedBufferAttribute(new Float32Array(MAX_SHOTS * 2), 2);
  private cans: InstancedMesh;
  private hoops: InstancedMesh;
  private icons: Mesh & { count: number };
  private pA = new InstancedBufferAttribute(new Float32Array(MAX_POWERUPS * 4), 4);
  private kindA = new InstancedBufferAttribute(new Float32Array(MAX_POWERUPS), 1);
  private kindB = new InstancedBufferAttribute(new Float32Array(MAX_POWERUPS), 1);
  private born = new Map<number, number>();
  private m = new Matrix4();
  private q = new Quaternion();
  private e = new Euler();
  private p = new Vector3();
  private s = new Vector3();

  constructor(hull: MeshStandardNodeMaterial) {
    for (const [a, b] of hunters()) {
      for (const [geo, list] of [[a, this.bodies], [b, this.rings]] as const) {
        const im = new InstancedMesh(geo, hull, MAX_ENEMIES);
        im.instanceMatrix.setUsage(DynamicDrawUsage);
        im.count = 0;
        im.frustumCulled = false;
        im.castShadow = true;
        im.userData = { glow: 1 };
        list.push(im);
        this.group.add(im);
      }
    }

    const sg = new PlaneGeometry(2, 2).rotateX(-Math.PI / 2) as BufferGeometry;
    this.sA.setUsage(DynamicDrawUsage);
    this.sB.setUsage(DynamicDrawUsage);
    sg.setAttribute('iA', this.sA);
    sg.setAttribute('iB', this.sB);
    const A: N = attribute('iA', 'vec4');
    const B: N = attribute('iB', 'vec2');
    const vk = varying(B.x), vo = varying(B.y);
    const dir = A.zw;
    const side = vec2(dir.y.negate(), dir.x);
    const L = select(B.x.lessThan(0.5), float(0.62), select(B.x.lessThan(1.5), float(0.42), select(B.x.lessThan(2.5), float(0.62), select(B.x.lessThan(3.5), float(0.72), float(1.0)))));
    const q: N = varying(positionGeometry.xz);
    const sm = energyMaterial(
      Fn(() => {
        const t = g.time;
        const d = length(q);
        // 0 bolt: a dart with a tail. 1 orb: a caged star. 2 shell: molten slug. 3 flame. 4 lance.
        const tail = smoothstep(-1, 0.55, q.x).mul(smoothstep(0.95, 0.7, q.x));
        const bolt = exp(abs(q.y).mul(float(9).sub(q.x.mul(3))).negate()).mul(tail);
        const boltC = vec3(1, 0.17, 0.05).mul(bolt.mul(2.6)).add(vec3(1, 0.85, 0.7).mul(exp(length(q.sub(vec2(0.45, 0)).mul(vec2(3.2, 11))).negate().mul(1.4)).mul(4)));
        const ang = q.y.atan(q.x);
        const orbRing = exp(pow(d.sub(0.6).mul(9), 2).negate()).mul(sin(ang.mul(3).add(t.mul(9))).mul(0.4).add(0.7));
        const orbC = vec3(1, 0.12, 0.42).mul(orbRing.mul(2.2).add(exp(d.mul(-4)).mul(1.7))).add(vec3(1, 0.8, 0.92).mul(exp(d.mul(-11)).mul(5)));
        const n = noise2(q.mul(2.6).add(vec2(t.mul(-6), vo.mul(9))));
        const shellD = length(q.sub(vec2(0.3, 0)));
        const shellC = vec3(1, 0.3, 0.05).mul(exp(shellD.mul(-3.6)).mul(2.4)).add(vec3(1, 0.88, 0.6).mul(smoothstep(0.26, 0.12, shellD).mul(2.6)))
          .add(vec3(1, 0.2, 0.03).mul(smoothstep(-1, 0.3, q.x).mul(smoothstep(0.42, 0, abs(q.y))).mul(step(q.x, 0.3)).mul(n).mul(1.6)));
        const fl = smoothstep(1, 0.1, d.add(n.sub(0.5).mul(0.9)));
        const flameC = mix(vec3(1, 0.18, 0.02), vec3(1, 0.75, 0.3), fl).mul(fl.mul(2.4));
        const lance = exp(abs(q.y).mul(-22)).mul(smoothstep(-1, 0.3, q.x)).mul(smoothstep(1, 0.86, q.x));
        const pc = ownerColors.element(int(vo.add(1.5))).rgb;
        const lanceC = mix(pc, vec3(1), exp(abs(q.y).mul(-46))).mul(lance.mul(4));
        return select(vk.lessThan(0.5), boltC, select(vk.lessThan(1.5), orbC, select(vk.lessThan(2.5), shellC, select(vk.lessThan(3.5), flameC, lanceC))));
      })(),
    );
    const wide = select(B.x.lessThan(0.5), float(0.42), select(B.x.greaterThan(3.5), float(0.32), L));
    const off = dir.mul(positionGeometry.x.mul(L)).add(side.mul(positionGeometry.z.mul(wide)));
    sm.positionNode = vec3(A.x.add(off.x), 0.36, A.y.add(off.y));
    this.shots = new Mesh(sg, sm) as unknown as Mesh & { count: number };
    this.shots.count = 0;
    this.shots.frustumCulled = false;
    this.shots.renderOrder = 13;
    this.group.add(this.shots);

    // Canisters: machined cage, coloured cell, and a hologram naming what is inside.
    const can = new Kit();
    can.cyl(0.16, 0.16, 0.2, glow(0xffffff, 1), {}, 12);
    for (const y of [-0.13, 0.13]) can.ring(0.25, 0.13, 0.08, M.titanium, { p: [0, y, 0] }, 6);
    can.radial(6, 0.2, (k) => k.box(0.045, 0.26, 0.05, M.gun));
    can.ring(0.12, 0.06, 0.06, M.steel, { p: [0, 0.18, 0] }, 12);
    const hoop = new Kit();
    hoop.arc(0.44, 0.4, 0.04, 0.2, 1.7, M.steel, {}, 10, 0.012).arc(0.44, 0.4, 0.04, 0.2 + Math.PI, 1.7 + Math.PI, M.steel, {}, 10, 0.012);
    hoop.arc(0.425, 0.415, 0.05, 0.3, 1.6, glow(0xffffff, 1), {}, 10, 0.002).arc(0.425, 0.415, 0.05, 0.3 + Math.PI, 1.6 + Math.PI, glow(0xffffff, 1), {}, 10, 0.002);
    const pal: N = uniformArray(POWER_HEX.map((h) => new Color(h)).map((c) => new Vector4(c.r, c.g, c.b, 1)));
    const canMat = () => {
      const m = hullMaterial(6);
      const mre: N = attribute('aMre', 'vec3');
      const k: N = varying(attribute('aKind', 'float'));
      m.emissiveNode = pal.element(int(k.add(0.5))).rgb.mul(step(0.001, mre.z)).mul(sin(g.time.mul(3.4)).mul(0.45).add(1.9));
      return m;
    };
    const cg = can.build(), hg = hoop.build();
    cg.setAttribute('aKind', this.kindA);
    hg.setAttribute('aKind', this.kindB);
    this.cans = new InstancedMesh(cg, canMat(), MAX_POWERUPS);
    this.hoops = new InstancedMesh(hg, canMat(), MAX_POWERUPS);
    for (const m of [this.cans, this.hoops]) {
      m.count = 0;
      m.frustumCulled = false;
      m.castShadow = true;
      this.group.add(m);
    }
    const ig = new PlaneGeometry(1, 1).rotateX(-Math.PI / 2) as BufferGeometry;
    ig.setAttribute('iA', this.pA);
    const I: N = attribute('iA', 'vec4');
    const iq: N = varying(positionGeometry.xz.add(0.5));
    const ik = varying(I.z);
    const glyph = texture(glyphAtlas(), vec2(iq.x.add(floor(ik.add(0.5))).div(6), iq.y.oneMinus())).a;
    const holo = glyph.mul(fract(iq.y.mul(22).sub(g.time.mul(2))).mul(0.35).add(0.75));
    const im = energyMaterial(pal.element(int(ik.add(0.5))).rgb.mul(holo.mul(2.4)));
    im.positionNode = vec3(I.x.add(positionGeometry.x.mul(1.05)), 0.95, I.y.add(positionGeometry.z.mul(1.05)).sub(0.78));
    this.icons = new Mesh(ig, im) as unknown as Mesh & { count: number };
    this.icons.count = 0;
    this.icons.frustumCulled = false;
    this.icons.renderOrder = 16;
    this.group.add(this.icons);
  }

  private place(im: InstancedMesh, i: number, x: number, y: number, z: number, rx: number, ry: number, rz: number, s: number): void {
    this.q.setFromEuler(this.e.set(rx, ry, rz, 'YXZ'));
    im.setMatrixAt(i, this.m.compose(this.p.set(x, y, z), this.q, this.s.setScalar(s)));
  }

  update(view: View, t: number): void {
    const n = [0, 0, 0, 0];
    const cold = view.freeze > 0;
    for (const e of view.enemies) {
      if (!e.active) continue;
      if (!this.born.has(e.id)) this.born.set(e.id, t);
      const age = t - this.born.get(e.id)!;
      const s = 1.12 * Math.min(1, age * 2.6);
      const i = n[e.kind]++;
      const x = wx(e.x), z = wz(e.y);
      const T = cold ? 0 : t + e.id;
      const y = 0.4 + Math.sin(T * 3) * 0.05;
      const head = -e.a - Math.PI / 2;
      if (e.kind === EnemyKind.Shard) {
        this.place(this.bodies[0], i, x, y, z, 0.12, T * 6, 0, s);
        this.place(this.rings[0], i, x, y, z, 0.3 * Math.sin(T * 2), -T * 3, 0.25, s);
      } else if (e.kind === EnemyKind.Seeker) {
        this.place(this.bodies[1], i, x, y, z, 0, head, Math.sin(T * 5) * 0.18, s);
        this.place(this.rings[1], i, x, y, z, 0, head, 0, s);
      } else if (e.kind === EnemyKind.Weaver) {
        this.place(this.bodies[2], i, x, y, z, Math.sin(T * 4) * 0.35, T * 3.4, Math.cos(T * 4) * 0.35, s);
        this.place(this.rings[2], i, x, y, z, T * 5, 0, T * 4, s);
      } else {
        this.place(this.bodies[3], i, x, y + (e.orbit >= 0 ? 0.3 : 0), z, 0, T * 1.6, 0, s * 1.1);
        this.place(this.rings[3], i, x, y + (e.orbit >= 0 ? 0.3 : 0), z, 0.5 * Math.sin(T * 1.7), -T * 5, 0.4, s * 1.1);
      }
    }
    if (this.born.size > 200) this.born.clear();
    for (let k = 0; k < 4; k++) {
      this.bodies[k].count = this.rings[k].count = n[k];
      this.bodies[k].instanceMatrix.needsUpdate = this.rings[k].instanceMatrix.needsUpdate = true;
      this.bodies[k].userData.glow = this.rings[k].userData.glow = cold ? 0.2 : 1;
    }

    let sn = 0;
    for (const s of view.shots) {
      if (!s.active) continue;
      const l = Math.hypot(s.vx, s.vy) || 1;
      this.sA.array.set([wx(s.x), wz(s.y), s.vx / l, s.vy / l], sn * 4);
      this.sB.array[sn * 2] = s.kind;
      this.sB.array[sn * 2 + 1] = s.owner >= 0 ? s.owner : (s.id % 17) / 17;
      sn++;
    }
    this.shots.count = sn;
    this.shots.visible = sn > 0;
    this.sA.needsUpdate = this.sB.needsUpdate = true;

    let pn = 0;
    for (const w of view.powers) {
      if (!w.active) continue;
      const x = wx(w.x), z = wz(w.y);
      if (!this.born.has(w.id)) this.born.set(w.id, t);
      const s = Math.min(1, (t - this.born.get(w.id)!) * 2.2) * 1.1;
      this.place(this.cans, pn, x, 0.42 + Math.sin(t * 2 + w.id) * 0.06, z, 0.42, t * 0.9 + w.id, 0, s);
      this.place(this.hoops, pn, x, 0.42, z, Math.sin(t + w.id) * 0.3, -t * 1.7, Math.cos(t * 0.8) * 0.3, s);
      this.kindA.array[pn] = this.kindB.array[pn] = w.kind;
      this.pA.array.set([x, z, w.kind, 0], pn * 4);
      pn++;
    }
    this.cans.count = this.hoops.count = pn;
    this.icons.count = pn;
    this.icons.visible = pn > 0;
    this.cans.instanceMatrix.needsUpdate = this.hoops.instanceMatrix.needsUpdate = true;
    this.kindA.needsUpdate = this.kindB.needsUpdate = this.pA.needsUpdate = true;
  }
}
