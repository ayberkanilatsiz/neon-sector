import { Euler, Group, Mesh, PlaneGeometry, SphereGeometry, Vector3, type BufferGeometry } from 'three/webgpu';
import { BossState } from '../../../../shared/types.ts';
import type { BossView, View } from '../../game/view.ts';
import { g } from '../globals.ts';
import { Kit, M, glow, surf } from '../kit.ts';
import { energyMaterial } from '../materials.ts';
import { noise2 } from '../noise.ts';
import { CELL } from '../space.ts';
import { Fn, type N, abs, exp, float, length, mix, positionLocal, pow, sat, sin, smoothstep, step, uniform, uv, vec2, vec3 } from '../tsl.ts';
import { BossModel, objUniform, type BossContext, type Scatter } from './base.ts';

const RED = 0xff3b20;
const BLADES = 9;
const _y = new Vector3(0, 1, 0);
const _r = new Euler();

/** BOSS 01: a mechanical eye in three gimballed armour rings. */
export class Sentinel extends BossModel {
  private rings: Group[] = [];
  private eye = new Group();
  private blades: Scatter;
  /** Two alloys, one draw call each. */
  private shards: Scatter[] = [];
  private frags: { of: Scatter; i: number; a: number; r: number; y: number; s: number }[] = [];
  private iris: Mesh;
  private beam: Mesh;
  private uBeam = { on: uniform(0) as N, warn: uniform(0) as N, len: uniform(1) as N };
  private lookX = 0;
  private lookZ = 0;
  private open = 0.5;

  constructor(ctx: BossContext) {
    super(ctx, RED);
    // Outer ring: four heavy armour arcs with exposed machinery between them.
    const r0 = new Kit();
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2;
      r0.arc(1.72, 1.42, 0.3, a + 0.13, a + 1.2, M.titanium, {}, 14, 0.06);
      r0.arc(1.64, 1.5, 0.12, a + 0.26, a + 1.06, M.dark, { p: [0, 0.18, 0] }, 12, 0.03);
      r0.arc(1.585, 1.555, 0.06, a + 0.34, a + 0.98, glow(RED, 3), { p: [0, 0.225, 0] }, 12, 0.004);
      r0.arc(1.58, 1.48, 0.16, a + 1.2, a + 1.7, M.gun, {}, 6, 0.03);
      r0.at({ r: [0, a + 1.45, 0] }, (k) => {
        k.cyl(0.1, 0.1, 0.34, M.copper, { p: [0, 0, 1.55] }, 12).cyl(0.05, 0.05, 0.38, glow(0xffb08a, 4), { p: [0, 0, 1.55] }, 10);
        k.box(0.1, 0.12, 0.26, M.steel, { p: [0.16, 0.05, 1.5] }).box(0.1, 0.12, 0.26, M.steel, { p: [-0.16, 0.05, 1.5] });
      });
      for (let j = 0; j < 5; j++) r0.at({ r: [0, a + 0.3 + j * 0.18, 0] }, (k) => k.cyl(0.022, 0.022, 0.05, M.black, { p: [0, 0.16, 1.68] }, 6));
    }
    // Middle ring: six vanes, thin and fast.
    const r1 = new Kit().ring(1.26, 1.16, 0.16, M.steel, {}, 64).torus(1.21, 0.018, glow(RED, 2.6), { p: [0, 0.09, 0] }, 64, 6);
    r1.radial(6, 1.22, (k) => {
      k.plate([[-0.17, -0.12], [0.17, -0.12], [0.1, 0.15], [-0.1, 0.15]], 0.24, M.gun, {}, 0.04);
      k.plate([[-0.09, -0.08], [0.09, -0.08], [0.05, 0.1], [-0.05, 0.1]], 0.08, M.gold, { p: [0, 0.14, 0] }, 0.02);
    });
    // Inner ring: the lens barrel with its actuators.
    const r2 = new Kit().ring(1.0, 0.84, 0.34, M.gun, {}, 48).ring(0.98, 0.9, 0.1, M.titanium, { p: [0, 0.2, 0] }, 48);
    r2.radial(12, 0.94, (k, i) => k.box(0.1, 0.12, 0.16, i % 3 ? M.dark : M.gold, { p: [0, 0.22, 0] }));
    r2.radial(3, 0.99, (k) => k.cyl(0.03, 0.03, 0.42, M.steel, { p: [0, 0.05, 0.06] }, 8));
    for (const [k, y] of [[r0, 0.5], [r1, 0.62], [r2, 0.72]] as const) {
      const grp = new Group();
      grp.position.y = y;
      this.part(k.build(), grp);
      this.root.add(grp);
      this.rings.push(grp);
    }
    const spars = new Kit().cyl(0.5, 0.86, 0.5, M.dark, { p: [0, 0.36, 0] }, 24);
    spars.radial(4, 0.9, (k) => k.box(0.1, 0.1, 1.1, M.steel, { p: [0, 0.32, 0.12] }).tube([[0.1, 0.3, -0.3], [0.17, 0.42, 0.1], [0.12, 0.34, 0.6]], 0.03, M.copper), 0.78);
    this.part(spars.build());

    // Eyeball and iris.
    this.eye.position.y = 0.72;
    this.root.add(this.eye);
    const ball = new Kit().dome(0.82, surf(0x07090d, 0.5, 0.07), {}, 0.5, 40);
    this.part(ball.build(), this.eye);
    const heat = objUniform('heat', 0);
    const power = objUniform('power', 1);
    const pupil = objUniform('pupil', 0.25);
    const irisMat = energyMaterial(
      Fn(() => {
        const q = positionLocal.xz;
        const d = length(q).toVar();
        const a = q.y.atan(q.x);
        const fib = noise2(vec2(a.mul(13), d.mul(4).sub(g.time.mul(0.35)))).mul(0.65).add(noise2(vec2(a.mul(31), d.mul(9))).mul(0.55));
        const body = smoothstep(0.64, 0.5, d).mul(smoothstep(pupil, pupil.add(0.07), d));
        const rim = exp(pow(d.sub(0.585).mul(30), 2).negate());
        const inner = exp(pow(d.sub(pupil.add(0.05)).mul(26), 2).negate());
        const ticks = smoothstep(0.78, 0.92, sin(a.mul(48))).mul(smoothstep(0.62, 0.64, d)).mul(smoothstep(0.7, 0.68, d));
        const c = mix(vec3(1, 0.06, 0.02), vec3(1, 0.5, 0.12), smoothstep(0.55, 0.2, d));
        const glint = exp(length(q.sub(vec2(-0.19, -0.23))).mul(-26));
        return mix(c, vec3(1, 0.85, 0.7), heat.mul(0.5)).mul(body.mul(fib.mul(fib)).mul(1.15).add(rim.mul(1.3)).add(inner.mul(1.1)).add(ticks.mul(0.9))).mul(power).add(vec3(0.75, 0.9, 1).mul(glint.mul(1.2)));
      })(),
    );
    this.iris = this.core(new SphereGeometry(0.835, 48, 20, 0, Math.PI * 2, 0, Math.PI * 0.32), irisMat, this.eye);

    // Aperture: overlapping leaves that pivot like a camera shutter.
    const leaf = new Kit();
    leaf.plate([[0, -0.12], [0.3, -0.16], [0.52, 0.06], [0.46, 0.26], [0.14, 0.18]], 0.035, M.steel, {}, 0.012);
    leaf.plate([[0.06, -0.08], [0.28, -0.11], [0.42, 0.05], [0.16, 0.08]], 0.02, M.dark, { p: [0, 0.025, 0] }, 0.006);
    this.blades = this.scatter(leaf.build(), BLADES, this.eye);
    this.blades.mesh.castShadow = false;
    this.blades.pos.forEach((p, i) => p.set(Math.cos((i / BLADES) * Math.PI * 2) * 0.72, 0.42 + (i % 3) * 0.012, Math.sin((i / BLADES) * Math.PI * 2) * 0.72));

    // Loose armour held in formation by the field.
    for (const alloy of [M.steel, M.titanium]) {
      const s = 0.17;
      const k = new Kit().plate([[-s, -s * 0.8], [s * 0.7, -s], [s * 1.2, s * 0.2], [0, s * 1.1], [-s * 1.1, s * 0.4]], 0.1, alloy, {}, 0.03);
      k.bar(s * 0.9, 0.03, 0.02, glow(RED, 3.5), { p: [0, 0.055, 0] });
      this.shards.push(this.scatter(k.build(), alloy === M.steel ? 5 : 4));
    }
    for (let i = 0; i < 9; i++) {
      const of = this.shards[i % 2], size = (0.12 + (i % 3) * 0.05) / 0.17;
      of.scl[i >> 1].set(size, 1, size);
      this.frags.push({ of, i: i >> 1, a: (i / 9) * 6.28, r: 1.36 + (i % 2) * 0.24, y: 0.95 + (i % 3) * 0.12, s: i % 2 ? 0.7 : -0.5 });
    }

    this.beam = new Mesh(new PlaneGeometry(1, 1).rotateX(-Math.PI / 2).translate(0.5, 0, 0) as BufferGeometry, this.beamMaterial());
    this.beam.position.y = 0.4;
    this.beam.renderOrder = 13;
    this.beam.frustumCulled = false;
    this.beam.visible = false;
    this.root.add(this.beam);
  }

  private beamMaterial() {
    const { on, warn, len } = this.uBeam;
    return energyMaterial(
      Fn(() => {
        const u = uv();
        const y = u.y.sub(0.5).mul(2);
        const x = u.x.mul(len);
        const t = g.time;
        const n = noise2(vec2(x.mul(2.2).sub(t.mul(30)), y.mul(3))).sub(0.5);
        const w = y.add(n.mul(0.12));
        const core = exp(pow(w.mul(11), 2).negate()).mul(4.6);
        const sheath = exp(abs(w).mul(-5)).mul(noise2(vec2(x.mul(5).sub(t.mul(44)), y.mul(6))).mul(0.9).add(0.5)).mul(2);
        const coil = smoothstep(0.1, 0, abs(y.sub(sin(x.mul(3.4).sub(t.mul(36))).mul(0.34)))).mul(1.1);
        const fade = smoothstep(1, 0.8, abs(y));
        const live = vec3(1, 0.86, 0.72).mul(core).add(vec3(1, 0.13, 0.04).mul(sheath.add(coil))).mul(fade).mul(on);
        const dashes = step(0.5, x.mul(1.2).sub(t.mul(5)).fract());
        const aim = vec3(1, 0.1, 0.03).mul(exp(pow(y.mul(34), 2).negate()).mul(dashes.mul(1.6).add(0.7))).mul(warn);
        const tip = exp(length(vec2(len.sub(x), y.mul(0.8))).mul(-3)).mul(on).mul(5);
        return live.add(aim).add(vec3(1, 0.5, 0.25).mul(tip).mul(sat(float(1).sub(abs(y)))));
      })(),
    );
  }

  animate(b: BossView, view: View, dt: number, t: number): void {
    const f = this.fold;
    const charging = b.state === BossState.BeamCharge, firing = b.state === BossState.Beam, aiming = b.state === BossState.Aim || b.state === BossState.Fire;
    const spin = 1 + f * 1.5 + (charging ? 2.4 : 0) + (firing ? 3 : 0);
    // Rings tumble gently while calm and lock flat to brace for the beam.
    const lock = charging || firing ? 0 : 1;
    const [a, c, d] = this.rings;
    a.rotation.y += dt * 0.5 * spin;
    c.rotation.y -= dt * 1.1 * spin;
    d.rotation.y += dt * 0.3;
    const wob = lock * (0.24 - f * 0.08);
    a.rotation.x += (Math.sin(t * 0.7) * wob - a.rotation.x) * Math.min(1, dt * 5);
    a.rotation.z += (Math.cos(t * 0.6) * wob - a.rotation.z) * Math.min(1, dt * 5);
    c.rotation.x += (Math.sin(t * 1.1 + 2) * wob * 1.5 - c.rotation.x) * Math.min(1, dt * 5);
    c.rotation.z += (Math.cos(t * 0.9 + 1) * wob * 1.5 - c.rotation.z) * Math.min(1, dt * 5);
    a.scale.setScalar(1 - f * 0.12);
    c.scale.setScalar(1 - f * 0.08);

    // The eye follows the ship it wants to kill.
    let tx = 0, tz = 0;
    if (charging || firing) {
      tx = Math.cos(b.beamA);
      tz = Math.sin(b.beamA);
    } else {
      let best = 1e9;
      for (const p of view.players) {
        if (!p.active || !p.alive) continue;
        const dx = p.x - b.x, dy = p.y - b.y, l = Math.hypot(dx, dy);
        const w = l - (p.cutting ? 60 : 0);
        if (w < best) {
          best = w;
          tx = dx / Math.max(l, 1);
          tz = dy / Math.max(l, 1);
        }
      }
    }
    this.lookX += (tx - this.lookX) * Math.min(1, dt * 7);
    this.lookZ += (tz - this.lookZ) * Math.min(1, dt * 7);
    this.eye.rotation.set(this.lookZ * 0.5, 0, -this.lookX * 0.5);

    const want = charging ? 0.04 + 0.1 * Math.abs(Math.sin(t * 24)) : firing ? 1 : aiming ? 0.8 : 0.52 + Math.sin(t * 0.9) * 0.1;
    this.open += (want - this.open) * Math.min(1, dt * 9);
    this.blades.quat.forEach((q, i) => q.setFromAxisAngle(_y, Math.PI - (i / BLADES) * Math.PI * 2 - 0.95 + this.open * 1.25));
    this.blades.flush();
    this.iris.userData.pupil = 0.13 + (1 - this.open) * 0.16 + this.heat * 0.05 * Math.sin(t * 13);
    this.iris.userData.power *= firing ? 2.2 : charging ? 0.6 + 1.4 * (1 - b.left / 66) : 1;

    this.frags.forEach((q, i) => {
      q.a += dt * q.s * spin;
      const r = q.r * (1 - f * 0.22);
      q.of.pos[q.i].set(Math.cos(q.a) * r, q.y + Math.sin(t * 1.4 + i) * 0.06, Math.sin(q.a) * r);
      q.of.quat[q.i].setFromEuler(_r.set(Math.sin(t * 0.8 + i) * 0.4, -q.a + t * 0.3, Math.cos(t * 0.7 + i) * 0.4));
    });
    for (const s of this.shards) s.flush();

    this.beam.visible = charging || firing;
    if (this.beam.visible) {
      const k = this.root.scale.x;
      const len = (b.beamLen * CELL) / k;
      this.beam.rotation.y = -b.beamA;
      this.beam.scale.set(len, 1, (firing ? 1.15 : 0.9) / k);
      this.uBeam.len.value = b.beamLen * CELL;
      this.uBeam.on.value = firing ? Math.min(1, b.st / 6) * Math.min(1, b.left / 8) : 0;
      this.uBeam.warn.value = charging ? 0.5 + 0.5 * Math.sin(t * 30) : 0;
    }
  }

  override kill(last?: boolean): void {
    this.beam.visible = false;
    super.kill(last);
  }
}
