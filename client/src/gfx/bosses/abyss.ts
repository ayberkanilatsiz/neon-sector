import { Color, Group, Quaternion, SphereGeometry, type Mesh } from 'three/webgpu';
import { BossState } from '../../../../shared/types.ts';
import type { BossView, View } from '../../game/view.ts';
import { g } from '../globals.ts';
import { Kit, M, glow, surf } from '../kit.ts';
import { energyMaterial } from '../materials.ts';
import { noise2, noise3 } from '../noise.ts';
import { CELL } from '../space.ts';
import {
  Fn, abs, cameraPosition, dot, float, length, mix, normalWorld, normalize, positionLocal, positionWorld, pow, sin, smoothstep, vec2, vec3,
} from '../tsl.ts';
import { BossModel, aimQuat, objUniform, plasmaMaterial, type BossContext, type Scatter } from './base.ts';

const TEAL = 0x2dffc8;
const VIOLET = 0xc23dff;
const ARMS = 8;
const JOINTS = 16;
const HIDE = surf(0x0c1a20, 0.45, 0.2);
const SHELL = surf(0x2b3f46, 0.7, 0.3);

/** BOSS 02: a deep-space cephalopod, half grown and half built. */
export class Abyss extends BossModel {
  private head = new Group();
  private petals: Mesh[] = [];
  private sacs: Mesh[] = [];
  private arms: Scatter;
  private bell: Mesh;
  private heading = 0;
  private px = 0;
  private pz = 0;
  private vx = 0;
  private vz = 0;
  private squeeze = 0;
  private curl = 1;
  private reach = 1.75;
  private lift = 0;
  private q = new Quaternion();

  constructor(ctx: BossContext) {
    super(ctx, TEAL);
    this.authored = 1.9;
    this.root.add(this.head);

    const body = new Kit();
    body.dome(0.8, HIDE, { p: [0, 0.3, 0], s: [1, 0.95, 1.16] }, 0.56, 40);
    body.turn([[0.5, 0.05], [0.88, 0.1], [0.95, 0.22], [0.87, 0.36], [0.7, 0.44]], SHELL, {}, 48);
    body.radial(16, 0.89, (k, i) => k.box(0.12, 0.1, 0.16, i % 2 ? M.gun : M.copper, { p: [0, 0.3, 0], r: [0.5, 0, 0] }));
    body.radial(8, 0.82, (k) => k.tube([[-0.16, 0.36, -0.06], [-0.06, 0.52, -0.16], [0.08, 0.5, -0.2], [0.18, 0.36, -0.05]], 0.028, M.black), 0.39);
    this.part(body.build(), this.head);

    // Eyes sit low on the leading edge and never quite agree with each other.
    const eyes = new Kit();
    eyes.mirror((k) => {
      k.at({ p: [0.36, 0.72, -0.72], r: [-0.62, -0.42, 0] }, (q) => {
        q.ring(0.2, 0.13, 0.1, SHELL, {}, 28).cyl(0.14, 0.14, 0.05, surf(0x050505, 0.2, 0.05), { p: [0, 0, 0] }, 24);
        q.plate([[0, -0.125], [0.032, 0], [0, 0.125], [-0.032, 0]], 0.05, glow(0xe8ff5a, 6), { p: [0, 0.035, 0] }, 0.004);
        q.torus(0.115, 0.01, glow(TEAL, 3), { p: [0, 0.035, 0] }, 28, 6);
      });
      for (const [x, y, z, s] of [[0.62, 0.62, -0.52, 0.055], [0.72, 0.56, -0.32, 0.045], [0.16, 0.7, -0.88, 0.04]]) {
        k.cyl(s * 1.5, s * 1.7, 0.05, SHELL, { p: [x, y, z], r: [-0.4, 0, -0.4] }, 12).cyl(s, s, 0.08, glow(0xe8ff5a, 4), { p: [x, y, z], r: [-0.4, 0, -0.4] }, 12);
      }
    });
    this.part(eyes.build(), this.head);

    // Armour petals riding on the mantle; they flare every time it pulses.
    const petal = new Kit();
    petal.plate([[-0.1, 0.3], [0.1, 0.3], [0.2, -0.02], [0.13, -0.34], [0, -0.52], [-0.13, -0.34], [-0.2, -0.02]], 0.07, SHELL, {}, 0.03);
    petal.plate([[-0.05, 0.26], [0.05, 0.26], [0.09, 0], [0, -0.36], [-0.09, 0]], 0.05, M.gun, { p: [0, 0.05, 0] }, 0.02);
    petal.bar(0.02, 0.03, 0.46, glow(TEAL, 3.2), { p: [0, 0.075, 0] });
    for (let i = 0; i < 3; i++) petal.mirror((k) => k.bar(0.085, 0.02, 0.013, glow(TEAL, 2), { p: [0.07, 0.045, 0.1 - i * 0.14], r: [0, 0.6, 0] }));
    const pg = petal.build();
    for (let i = 0; i < 7; i++) {
      const a = ((i + 0.5) / 7) * Math.PI * 2;
      const pivot = new Group();
      pivot.rotation.y = a;
      this.head.add(pivot);
      const m = this.part(pg, pivot);
      m.position.set(0, 0.92, -0.5);
      this.petals.push(m);
    }

    // Nervous system: a translucent mantle whose veins fire outwards from the brain.
    const heat = objUniform('heat', 0);
    const power = objUniform('power', 1);
    const beat = objUniform('beat', 0);
    const nerves = energyMaterial(
      Fn(() => {
        const p = positionLocal;
        const f = pow(float(1).sub(abs(dot(normalWorld, normalize(cameraPosition.sub(positionWorld))))), 2.2);
        const d = length(p.xz).toVar();
        const a = p.z.atan(p.x).add(noise2(p.xz.mul(1.6).add(3)).sub(0.5).mul(1.6)).toVar();
        const trunk = pow(abs(sin(a.mul(4))), 26).mul(smoothstep(0.05, 0.3, d));
        const twig = pow(float(1).sub(abs(noise2(vec2(a.mul(5), d.mul(3.4))).sub(0.5).mul(2))), 13).mul(smoothstep(0.2, 0.6, d));
        const pulse = pow(sin(d.mul(7).sub(g.time.mul(5.2))).mul(0.5).add(0.5), 6);
        const teal = vec3(0.03, 1, 0.55), violet = vec3(0.5, 0.05, 1);
        const c = mix(teal, vec3(1, 0.75, 0.5), heat.mul(0.6));
        return c.mul(trunk.add(twig.mul(0.7)).mul(pulse.mul(1.0).add(0.1).add(beat.mul(0.6))))
          .add(mix(violet, c, 0.35).mul(f.mul(0.5)))
          .add(violet.mul(noise3(p.mul(3).add(g.time.mul(0.4))).mul(0.05)))
          .mul(power);
      })(),
    );
    this.bell = this.core(new SphereGeometry(0.87, 48, 24, 0, Math.PI * 2, 0, Math.PI * 0.55), nerves, this.head);
    this.bell.position.y = 0.3;

    // Brain-core under the glassy crown.
    const brain = this.core(new SphereGeometry(0.26, 32, 20), plasmaMaterial(new Color(0.55, 1, 0.9), new Color(0.05, 0.9, 0.55), 9), this.head);
    brain.position.y = 1.08;
    const collar = new Kit().ring(0.42, 0.3, 0.1, M.gold, { p: [0, 1.04, 0] }, 36);
    collar.radial(6, 0.37, (k) => k.box(0.06, 0.12, 0.1, M.dark, { p: [0, 1.07, 0] }));
    this.part(collar.build(), this.head);

    const sacMat = plasmaMaterial(new Color(1, 0.35, 0.95), new Color(0.42, 0.03, 0.95), 7);
    for (let i = 0; i < ARMS; i++) {
      const m = this.core(new SphereGeometry(0.19, 24, 16), sacMat, this.head);
      this.sacs.push(m);
    }

    const v = new Kit();
    v.cyl(0.135, 0.17, 0.26, HIDE, { r: [Math.PI / 2, 0, 0] }, 10);
    v.plate([[-0.17, 0.13], [0.17, 0.13], [0.14, -0.1], [0, -0.2], [-0.14, -0.1]], 0.07, SHELL, { p: [0, 0.12, 0] }, 0.03);
    v.bar(0.034, 0.04, 0.2, glow(TEAL, 3.4), { p: [0, 0.16, 0] });
    v.mirror((k) => k.plate([[0.12, 0.08], [0.27, 0.02], [0.13, -0.08]], 0.05, M.bone, { p: [0, 0.03, 0], r: [0, 0, -0.2] }, 0.015));
    v.mirror((k) => k.cyl(0.024, 0.024, 0.04, glow(VIOLET, 2.6), { p: [0.1, 0.15, 0.05] }, 8));
    this.arms = this.scatter(v.build(), ARMS * JOINTS);
  }

  animate(b: BossView, _view: View, dt: number, t: number): void {
    const x = this.root.position.x, z = this.root.position.z;
    if (dt > 0) {
      const k = Math.min(1, dt * 9);
      this.vx += ((x - this.px) / dt - this.vx) * k;
      this.vz += ((z - this.pz) / dt - this.vz) * k;
    }
    this.px = x;
    this.pz = z;
    const speed = Math.hypot(this.vx, this.vz);
    if (speed > 0.6) {
      const want = Math.atan2(-this.vx, -this.vz);
      let d = want - this.heading;
      d -= Math.PI * 2 * Math.round(d / (Math.PI * 2));
      this.heading += d * Math.min(1, dt * 3.5);
    }
    this.head.rotation.y = this.heading;
    // Contracts hard as it jets, relaxes as it glides.
    this.squeeze += (Math.min(1, speed / 6) - this.squeeze) * Math.min(1, dt * 8);
    const breathe = Math.sin(t * 1.9) * 0.035;
    const s = this.squeeze;
    const f = this.fold;

    const charging = b.state === BossState.LashCharge, lashing = b.state === BossState.Lash;
    const live = (b.field * CELL) / this.root.scale.x;
    const wantCurl = charging ? 2.7 : lashing ? 0.25 : 1.0 - s * 0.45 + f * 0.7;
    const wantReach = charging ? 1.35 : lashing ? Math.max(1.4, live) : 1.86 - f * 0.1;
    this.curl += (wantCurl - this.curl) * Math.min(1, dt * (lashing ? 15 : 6));
    this.reach = lashing ? wantReach : this.reach + (wantReach - this.reach) * Math.min(1, dt * 7);
    this.lift += ((charging ? 1 : lashing ? 0.25 : 0) - this.lift) * Math.min(1, dt * 8);

    this.head.scale.set(1 - s * 0.1 + breathe, 1 + s * 0.12 - breathe, 1 + s * 0.12 + breathe);
    this.bell.userData.beat = charging ? 1.4 + Math.sin(t * 34) : lashing ? 1.6 : s;
    this.petals.forEach((m, i) => {
      const flare = 0.08 + s * 0.24 + this.lift * 0.3 + Math.sin(t * 2.3 + i * 0.9) * 0.04 - f * 0.1;
      m.rotation.set(-0.55 + flare, 0, 0);
      m.position.z = -0.52 + f * 0.09;
      m.position.y = 0.93 + flare * 0.16;
    });
    this.sacs.forEach((m, i) => {
      const a = ((i + 0.5) / ARMS) * Math.PI * 2;
      const aim = b.state === BossState.Aim ? 0.55 : 0;
      const k = 0.85 + Math.sin(t * 2.6 + i * 1.7) * 0.12 + aim * (0.6 + 0.4 * Math.sin(t * 22 + i)) - f * 0.2;
      m.position.set(Math.sin(a) * 0.92, 0.42 + k * 0.05, Math.cos(a) * 0.92);
      m.scale.setScalar(k);
    });

    // Tentacles: a logarithmic curl that unwinds into a straight whip when it lashes.
    const S = this.arms;
    let n = 0;
    for (let i = 0; i < ARMS; i++) {
      const base = this.heading + (i / ARMS) * Math.PI * 2 + 0.2;
      const own = Math.sin(i * 12.9) * 0.5;
      let ox = 0, oy = 0, oz = 0;
      for (let j = 0; j <= JOINTS; j++) {
        const u = j / JOINTS;
        const wave = Math.sin(t * (lashing ? 9 : 2.1) - u * 6.5 + i * 1.3) * (lashing ? 0.1 : 0.34) * u;
        const a = base + this.curl * u * (0.35 + 0.65 * u) * (1 + own * 0.25) + wave;
        const r = 0.8 + (this.reach - 0.8) * Math.pow(u, 0.85) - Math.max(0, own) * 0.12 * u * (lashing ? 0 : 1);
        // The arms stream out behind while it swims.
        const drag = lashing ? 0 : 0.026 * u * u;
        const x1 = Math.sin(a) * r - this.vx * drag;
        const z1 = Math.cos(a) * r - this.vz * drag;
        const y1 = 0.3 + Math.sin(u * 3.1) * 0.12 + this.lift * u * 0.9 + Math.sin(t * 1.7 + i + u * 4) * 0.05;
        if (j > 0) {
          const dx = x1 - ox, dy = y1 - oy, dz = z1 - oz;
          const l = Math.hypot(dx, dy, dz);
          const w = 1.02 - 0.84 * u;
          S.pos[n].set((ox + x1) / 2, (oy + y1) / 2, (oz + z1) / 2);
          S.quat[n].copy(aimQuat(this.q, dx, dy, dz));
          S.scl[n].set(w, w, Math.max(0.3, (l / 0.21) * 1.05));
          n++;
        }
        ox = x1;
        oy = y1;
        oz = z1;
      }
    }
    S.flush();
  }
}
