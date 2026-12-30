import { Color, CylinderGeometry, Group, Quaternion, SphereGeometry, Vector3, type Mesh } from 'three/webgpu';
import { MAX_SEGMENTS } from '../../../../shared/constants.ts';
import { segmentRadius } from '../../../../shared/bosses.ts';
import { BossState } from '../../../../shared/types.ts';
import type { BossView, View } from '../../game/view.ts';
import { g } from '../globals.ts';
import { Kit, M, glow, surf } from '../kit.ts';
import { energyMaterial } from '../materials.ts';
import { noise2 } from '../noise.ts';
import { Emit } from '../particles.ts';
import { CELL, wx, wz } from '../space.ts';
import { Fn, abs, float, pow, sin, smoothstep, uv, vec2, vec3 } from '../tsl.ts';
import { BossModel, Scatter, aimQuat, objUniform, plasmaMaterial, type BossContext } from './base.ts';

const GOLD = 0xffb52a;
const SCALE = surf(0x7a3a16, 0.95, 0.3);
const SCALE2 = surf(0x4a1f12, 0.95, 0.36);
const HORN = surf(0xc9b48a, 0.5, 0.36);
/** Radius the vertebra is modelled at. */
const SEG_R = 0.675;
const _e = new Emit();
const _z = new Vector3(0, 0, 1);

/** BOSS 04: a segmented star dragon. Forward is -Z in model space. */
export class Serpent extends BossModel {
  private head = new Group();
  private jaws: Mesh[] = [];
  private mane: { m: Mesh; a: number }[] = [];
  private segs: Scatter;
  private links: Scatter;
  private throat: Mesh;
  private gape = 0;
  private q = new Quaternion();

  constructor(ctx: BossContext) {
    super(ctx, GOLD);
    this.authored = 1.2;
    this.root.add(this.head);
    this.head.position.y = 0.62;

    const k = new Kit();
    // Skull: a long armoured wedge with stepped brow plates.
    k.plate([[-0.14, -1.22], [0.14, -1.22], [0.3, -0.86], [0.42, -0.36], [0.56, 0.02], [0.5, 0.5], [0.26, 0.78], [-0.26, 0.78], [-0.5, 0.5], [-0.56, 0.02], [-0.42, -0.36], [-0.3, -0.86]], 0.36, SCALE2, {}, 0.12);
    k.plate([[-0.07, -1.16], [0.07, -1.16], [0.17, -0.6], [0.2, -0.1], [0.12, 0.5], [0, 0.74], [-0.12, 0.5], [-0.2, -0.1], [-0.17, -0.6]], 0.14, SCALE, { p: [0, 0.23, 0], r: [0.04, 0, 0] }, 0.05);
    k.bar(0.026, 0.03, 0.9, glow(GOLD, 3.4), { p: [0, 0.315, -0.2], r: [0.04, 0, 0] });
    k.mirror((q) => {
      q.plate([[0.2, -0.5], [0.4, -0.3], [0.54, 0.06], [0.42, 0.34], [0.24, 0.1]], 0.12, SCALE, { p: [0, 0.22, 0], r: [0, 0, -0.2] }, 0.04);
      q.plate([[0.2, 0.2], [0.42, 0.4], [0.34, 0.68], [0.16, 0.7]], 0.1, SCALE, { p: [0, 0.22, 0], r: [-0.1, 0, -0.16] }, 0.035);
      // Eyes: narrow, angry, set under the brow.
      q.plate([[0.2, -0.5], [0.33, -0.3], [0.36, -0.2], [0.25, -0.34]], 0.08, glow(0xfff0b8, 8), { p: [0.03, 0.2, -0.02] }, 0.01);
      q.cyl(0.025, 0.02, 0.06, glow(0xff7a1f, 4), { p: [0.07, 0.17, -1.1] }, 8);
      // Horns sweep back and out.
      q.tube([[0.26, 0.24, 0.16], [0.46, 0.34, 0.52], [0.56, 0.36, 0.92], [0.5, 0.3, 1.24]], 0.062, HORN, {}, 16, 7);
      q.tube([[0.44, 0.14, 0.12], [0.68, 0.18, 0.34], [0.8, 0.16, 0.66]], 0.042, HORN, {}, 12, 7);
      q.plate([[0.5, 0.08], [0.76, 0.0], [0.6, 0.26]], 0.08, SCALE, { p: [0, 0.08, 0] }, 0.02).plate([[0.48, 0.32], [0.74, 0.34], [0.5, 0.52]], 0.08, SCALE, { p: [0, 0.06, 0] }, 0.02);
      for (let i = 0; i < 5; i++) q.plate([[0.0, 0.05], [0.09, 0.0], [0.0, -0.07]], 0.05, M.gold, { p: [0.19 + i * 0.055, 0.2, -0.98 + i * 0.16] }, 0.01);
    });
    this.part(k.build(), this.head);

    // The lower jaw splits sideways, so the threat is legible from above.
    const jaw = new Kit();
    jaw.cyl(0.09, 0.09, 0.26, M.gold, {}, 12);
    jaw.plate([[-0.07, 0.1], [0.1, 0.05], [0.14, -0.4], [0.02, -0.96], [-0.08, -0.7], [-0.04, -0.3]], 0.14, SCALE2, {}, 0.045);
    jaw.plate([[-0.02, 0], [0.07, 0], [0.08, -0.36], [0.02, -0.66]], 0.05, SCALE, { p: [0, 0.09, 0] }, 0.02);
    for (let i = 0; i < 4; i++) jaw.plate([[-0.06, -0.3 - i * 0.14], [-0.05, -0.4 - i * 0.14], [-0.2, -0.4 - i * 0.14]], 0.05, HORN, { p: [0, 0.02, 0] }, 0.01);
    const jg = jaw.build();
    for (const s of [1, -1]) {
      const p = new Group();
      p.scale.x = s;
      p.position.set(s * 0.33, -0.1, -0.2);
      this.head.add(p);
      this.jaws.push(this.part(jg, p));
    }
    this.throat = this.core(new SphereGeometry(0.2, 24, 16), plasmaMaterial(new Color(1, 0.9, 0.6), new Color(1, 0.3, 0.04), 8), this.head);
    this.throat.position.set(0, -0.04, -0.62);

    const fin = new Kit().plate([[-0.06, 0], [0.06, 0], [0.1, 0.34], [0, 0.72], [-0.1, 0.34]], 0.045, SCALE, {}, 0.015).bar(0.02, 0.02, 0.5, glow(0xff6a1f, 3), { p: [0, 0.03, 0.28] });
    const fg = fin.build();
    for (let i = 0; i < 7; i++) {
      const a = (i / 6 - 0.5) * 2.1;
      const p = new Group();
      p.position.set(Math.sin(a) * 0.36, 0.12 + 0.12 * Math.cos(a), 0.5 + Math.cos(a) * 0.16);
      p.rotation.y = a;
      this.head.add(p);
      this.mane.push({ m: this.part(fg, p), a });
    }

    // One vertebra: collar, three rows of overlapping scales, spine, side fins.
    const v = new Kit();
    v.cyl(0.42, 0.46, 0.72, SCALE2, { r: [Math.PI / 2, 0, 0], s: [1, 1, 0.8] }, 14);
    v.ring(0.47, 0.36, 0.1, M.gold, { p: [0, 0, 0.33], r: [Math.PI / 2, 0, 0], s: [1, 1, 0.8] }, 20);
    for (let r = 0; r < 3; r++) {
      const z = 0.26 - r * 0.24;
      v.mirror((q) => {
        q.plate([[0.0, -0.17], [0.2, -0.13], [0.25, 0.06], [0.12, 0.2], [0.0, 0.16]], 0.06, SCALE, { p: [0.02, 0.36, z], r: [0.17, 0, -0.18] }, 0.022);
        q.plate([[-0.13, -0.15], [0.12, -0.12], [0.15, 0.06], [0.02, 0.18], [-0.13, 0.1]], 0.06, r % 2 ? SCALE : SCALE2, { p: [0.36, 0.24, z], r: [0.17, 0, -0.72] }, 0.022);
      });
    }
    v.mirror((q) => {
      q.plate([[0.42, 0.18], [0.67, 0.3], [0.56, 0.02], [0.5, -0.24], [0.4, -0.2]], 0.05, SCALE, { p: [0, 0.02, 0] }, 0.018);
      q.bar(0.02, 0.03, 0.3, glow(0xff6a1f, 3), { p: [0.49, 0.06, 0.0], r: [0, -0.16, 0] });
    });
    v.plate([[-0.05, -0.3], [0.05, -0.3], [0.07, 0.1], [0, 0.42], [-0.07, 0.1]], 0.1, HORN, { p: [0, 0.44, 0], r: [0.1, 0, 0] }, 0.03);
    v.bar(0.024, 0.03, 0.5, glow(GOLD, 3.6), { p: [0, 0.505, 0], r: [0.1, 0, 0] });
    this.segs = this.scatter(v.build(), MAX_SEGMENTS);
    this.segs.mesh.userData.wave = 1;

    // Plasma that holds the vertebrae together.
    const beam = new CylinderGeometry(0.17, 0.17, 1, 10, 1, true).rotateX(Math.PI / 2);
    const heat = objUniform('heat', 0);
    this.links = new Scatter(beam, energyMaterial(Fn(() => {
      const u = uv();
      const n = noise2(vec2(u.x.mul(7), u.y.mul(2).sub(g.time.mul(5))));
      const arc = pow(float(1).sub(abs(n.sub(0.5).mul(2))), 8);
      return vec3(1, 0.5, 0.1).mul(arc.mul(1.5).add(smoothstep(0.2, 0.9, sin(u.y.mul(3.14))).mul(0.2)).add(0.16)).mul(heat.mul(0.6).add(1));
    })(), { side: 'double' }), MAX_SEGMENTS);
    this.links.mesh.renderOrder = 8;
    this.root.add(this.links.mesh);
  }

  animate(b: BossView, _view: View, dt: number, t: number): void {
    const S = this.root.scale.x;
    const breath = b.state === BossState.Breath, aim = b.state === BossState.Aim;
    this.head.rotation.set(Math.sin(t * 2) * 0.05 + (aim ? 0.14 : 0), -b.a - Math.PI / 2, Math.sin(t * 1.6) * 0.08, 'YXZ');
    const want = breath ? 1 : aim ? 0.45 + Math.sin(t * 30) * 0.08 : 0.06 + Math.max(0, Math.sin(t * 1.1)) * 0.1;
    this.gape += (want - this.gape) * Math.min(1, dt * 11);
    for (const j of this.jaws) j.rotation.y = -this.gape * 0.62;
    this.throat.scale.setScalar(0.35 + this.gape * 1.0 + (breath ? Math.sin(t * 60) * 0.1 : 0));
    this.throat.userData.power *= 0.3 + this.gape * 1.6;
    for (const { m, a } of this.mane) {
      const flare = 0.15 + this.gape * 0.5 + Math.sin(t * 3 + a * 2) * 0.08;
      m.rotation.set(-flare, 0, 0);
      m.scale.setScalar(1 - this.fold * 0.25);
    }

    // The nose of the head sits at the hit circle's front; the first vertebra tucks under the mane.
    const L = this.links, V = this.segs;
    const X = this.root.position.x, Z = this.root.position.z;
    let px = -Math.cos(b.a) * 0.42, py = 0.5, pz = -Math.sin(b.a) * 0.42;
    for (let i = 0; i < MAX_SEGMENTS; i++) {
      if (i >= b.segs) {
        L.scl[i].setScalar(0.0001);
        V.scl[i].setScalar(0.0001);
        continue;
      }
      const x = (wx(b.segX[i]) - X) / S, z = (wz(b.segY[i]) - Z) / S;
      const y = 0.52 + Math.sin(t * 3 - i * 0.62) * 0.07;
      const dx = px - x, dy = py - y, dz = pz - z;
      const l = Math.max(0.01, Math.hypot(dx, dy, dz));
      const r = (segmentRadius(i, b.segs) * this.ctx.scale * CELL) / SEG_R / S;
      V.pos[i].set(x, y, z);
      aimQuat(V.quat[i], dx, dy, dz).multiply(this.q.setFromAxisAngle(_z, Math.sin(t * 2.2 - i * 0.5) * 0.12));
      V.scl[i].set(r, r, Math.max(r, (0.82 * this.ctx.scale) / S) * (1 - this.heat * 0.12));
      L.pos[i].set((x + px) / 2, (y + py) / 2, (z + pz) / 2);
      L.quat[i].copy(aimQuat(this.q, dx, dy, dz));
      L.scl[i].set(r * 1.15, r * 1.15, l * 0.6);
      px = x;
      py = y;
      pz = z;
    }
    L.flush();
    V.flush();
    L.mesh.userData.heat = this.heat;

    if (breath && dt > 0) {
      const e = _e.reset();
      e.count = 46 * this.ctx.scale;
      const c = Math.cos(b.a), s = Math.sin(b.a);
      e.x = e.x2 = X + c * b.r * CELL * 0.8;
      e.z = e.z2 = Z + s * b.r * CELL * 0.8;
      e.y = e.y2 = 0.55;
      e.dx = c;
      e.dz = s;
      e.spread = 0.2;
      e.v0 = 5;
      e.v1 = 12;
      e.r = 1;
      e.g = 0.42;
      e.b = 0.1;
      e.s0 = 0.05;
      e.s1 = 0.16;
      e.life = 0.75;
      e.drag = 1.2;
      e.turbulence = 9;
      this.ctx.particles().emit(e);
    }
  }

  override kill(last?: boolean): void {
    this.links.mesh.visible = false;
    super.kill(last);
  }

  override dispose(): void {
    super.dispose();
    this.links.mesh.geometry.dispose();
    this.links.mesh.dispose();
  }
}
