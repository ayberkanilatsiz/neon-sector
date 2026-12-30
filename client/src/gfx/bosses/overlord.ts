import { Color, Group, SphereGeometry, type Mesh } from 'three/webgpu';
import { BossState } from '../../../../shared/types.ts';
import type { BossView, View } from '../../game/view.ts';
import { g } from '../globals.ts';
import { Kit, M, glow, surf } from '../kit.ts';
import { energyMaterial } from '../materials.ts';
import { noise3 } from '../noise.ts';
import {
  Fn, abs, cameraPosition, dot, float, mix, normalWorld, normalize, positionLocal, positionWorld, pow, sin, vec3,
} from '../tsl.ts';
import { BossModel, objUniform, plasmaMaterial, type BossContext } from './base.ts';

const MAGENTA = 0xff3ad0;
const OBSIDIAN = surf(0x14101f, 0.85, 0.18);
const INGOT = surf(0x3a3054, 0.95, 0.26);
const PETALS = 6;

/** BOSS 05: a reactor that was never meant to be opened. It opens in three stages. */
export class Overlord extends BossModel {
  private petals: { hinge: Mesh; tip: Mesh; a: number }[] = [];
  private rings: Group[] = [];
  private crown = new Group();
  private frame: Group = new Group();
  private emitters: Mesh;
  private star: Mesh;
  private veil: Mesh;
  private open = 0.1;
  private spinRate = 1;
  private boltT = 0;

  constructor(ctx: BossContext) {
    super(ctx, MAGENTA);
    this.authored = 2.1;

    // Undercarriage: three scythe arms, each ending in a plasma emitter.
    const f = new Kit();
    f.turn([[0.3, -0.05], [0.95, 0.0], [1.02, 0.14], [0.9, 0.26], [0.55, 0.34]], OBSIDIAN, {}, 6);
    f.radial(3, 0, (k) => {
      k.plate([[-0.22, 0.8], [0.26, 0.8], [0.5, 1.2], [0.42, 1.62], [0.1, 1.96], [0.2, 1.56], [0.08, 1.24]], 0.26, OBSIDIAN, { p: [0, 0.18, 0] }, 0.07);
      k.plate([[0.0, 0.86], [0.2, 0.86], [0.38, 1.22], [0.32, 1.5], [0.24, 1.26]], 0.08, INGOT, { p: [0, 0.34, 0] }, 0.025);
      k.arc(1.32, 1.28, 0.04, 0.06, 0.36, glow(MAGENTA, 3.4), { p: [0, 0.4, 0] }, 8, 0.006);
      k.tube([[-0.1, 0.2, 0.7], [-0.3, 0.3, 1.05], [-0.2, 0.26, 1.4], [0.1, 0.2, 1.7]], 0.04, M.gold);
    });
    f.radial(3, 0, (k) => {
      k.plate([[-0.16, 0.8], [0.16, 0.8], [0.1, 1.34], [0, 1.52], [-0.1, 1.34]], 0.18, INGOT, { p: [0, 0.14, 0] }, 0.05);
      k.bar(0.03, 0.03, 0.5, glow(0xff9a4a, 2.6), { p: [0, 0.25, 1.08] });
    }, Math.PI / 3);
    this.root.add(this.frame);
    this.part(f.build(), this.frame);
    const em = new Kit();
    em.radial(3, 0, (k) => k.cyl(0.1, 0.13, 0.2, M.gold, { p: [0.12, 0.28, 1.84] }, 12).cyl(0.07, 0.07, 0.26, glow(MAGENTA, 6), { p: [0.12, 0.3, 1.84] }, 12));
    this.emitters = this.part(em.build(), this.frame);

    // Orbital rings: broken, inscribed, each on its own axis.
    const mk = (R: number, w: number, gaps: number, s: typeof OBSIDIAN, c: number) => {
      const k = new Kit();
      for (let i = 0; i < gaps; i++) {
        const a = (i / gaps) * Math.PI * 2, span = (Math.PI * 2) / gaps;
        k.arc(R, R - w, 0.14, a + span * 0.05, a + span * 0.86, s, {}, 16, 0.04);
        k.arc(R - w * 0.36, R - w * 0.52, 0.04, a + span * 0.12, a + span * 0.78, glow(c, 3), { p: [0, 0.075, 0] }, 14, 0.005);
        k.arc(R - w * 0.36, R - w * 0.52, 0.04, a + span * 0.12, a + span * 0.78, glow(c, 3), { p: [0, -0.075, 0] }, 14, 0.005);
        k.at({ r: [0, a + span * 0.955, 0] }, (q) => q.plate([[-0.06, -w * 0.9], [0.06, -w * 0.9], [0.04, 0.1], [0, 0.2], [-0.04, 0.1]], 0.2, M.gold, { p: [0, 0, R - 0.06] }, 0.03));
      }
      return k.build();
    };
    for (const [R, w, n, s, c, y] of [[1.98, 0.17, 5, INGOT, MAGENTA, 0.62], [1.62, 0.14, 4, OBSIDIAN, 0xff9a4a, 0.7], [1.28, 0.12, 3, INGOT, MAGENTA, 0.8]] as const) {
      const grp = new Group();
      grp.position.y = y;
      this.part(mk(R, w, n, s, c), grp);
      this.root.add(grp);
      this.rings.push(grp);
    }

    // The star, its containment veil, and the petals that keep both in.
    this.root.add(this.crown);
    this.crown.position.y = 0.55;
    this.star = this.core(new SphereGeometry(0.52, 40, 24), plasmaMaterial(new Color(1, 0.75, 0.95), new Color(0.75, 0.04, 0.75), 5), this.crown);
    this.star.position.y = 0.2;
    const power = objUniform('power', 1);
    const heat = objUniform('heat', 0);
    this.veil = this.core(new SphereGeometry(0.78, 40, 24), energyMaterial(Fn(() => {
      const p = positionLocal;
      const fr = pow(float(1).sub(abs(dot(normalWorld, normalize(cameraPosition.sub(positionWorld))))), 3);
      const n = noise3(p.mul(3.2).add(vec3(0, g.time.mul(-0.8), 0)));
      const band = pow(sin(p.y.mul(22).add(n.mul(9)).sub(g.time.mul(3))).mul(0.5).add(0.5), 10);
      return mix(vec3(0.6, 0.1, 1), vec3(1, 0.5, 0.3), heat).mul(fr.mul(1.5).add(band.mul(0.4))).mul(power);
    })()), this.crown);
    this.veil.position.y = 0.2;

    const lower = new Kit()
      .plate([[-0.3, 0], [0.3, 0], [0.42, 0.36], [0.34, 0.72], [-0.34, 0.72], [-0.42, 0.36]], 0.12, OBSIDIAN, {}, 0.045)
      .plate([[-0.18, 0.08], [0.18, 0.08], [0.25, 0.38], [0.18, 0.64], [-0.18, 0.64], [-0.25, 0.38]], 0.06, INGOT, { p: [0, 0.07, 0] }, 0.02)
      .bar(0.03, 0.03, 0.48, glow(MAGENTA, 3.4), { p: [0, 0.11, 0.36] })
      .cyl(0.07, 0.07, 0.5, M.gold, { r: [0, 0, Math.PI / 2] }, 12)
      .mirror((k) => k.bar(0.02, 0.03, 0.3, glow(0xff9a4a, 2.4), { p: [0.3, 0.065, 0.42], r: [0, -0.1, 0] }));
    const upper = new Kit()
      .plate([[-0.33, 0], [0.33, 0], [0.24, 0.4], [0.06, 0.82], [0, 0.95], [-0.06, 0.82], [-0.24, 0.4]], 0.1, OBSIDIAN, {}, 0.04)
      .plate([[-0.14, 0.05], [0.14, 0.05], [0.09, 0.4], [0, 0.7], [-0.09, 0.4]], 0.05, INGOT, { p: [0, 0.06, 0] }, 0.018)
      .bar(0.024, 0.03, 0.54, glow(MAGENTA, 4), { p: [0, 0.09, 0.34] })
      .cyl(0.05, 0.05, 0.56, M.gold, { r: [0, 0, Math.PI / 2] }, 10);
    const [lg, ug] = [lower.build(), upper.build()];
    for (let i = 0; i < PETALS; i++) {
      const a = (i / PETALS) * Math.PI * 2;
      const root = new Group();
      root.position.set(Math.sin(a) * 0.62, 0, Math.cos(a) * 0.62);
      root.rotation.y = a;
      this.crown.add(root);
      const hinge = this.part(lg, root);
      const tip = this.part(ug, hinge);
      tip.position.set(0, 0, 0.72);
      this.petals.push({ hinge, tip, a });
    }
  }

  animate(b: BossView, _view: View, dt: number, t: number): void {
    const morph = b.state === BossState.Transform;
    const charge = b.state === BossState.FieldCharge || b.state === BossState.DashCharge;
    const firing = b.state === BossState.Fire, dash = b.state === BossState.Dash;
    const f = this.fold;

    // Stage 1 a sealed bud, stage 2 half open, stage 3 splayed with the star bare.
    const stage = [0.04, 0.5, 0.94][b.phase] ?? 0.94;
    const want = morph ? 0.5 + 0.5 * Math.sin(b.st * 0.13) : charge ? Math.max(0, stage - 0.35) : dash ? 0.2 : stage + Math.sin(t * 1.7) * 0.035;
    this.open += (want - this.open) * Math.min(1, dt * (morph ? 9 : 4));
    this.petals.forEach((p, i) => {
      const o = Math.max(0, Math.min(1.1, this.open + Math.sin(t * 2.3 + i * 1.05) * 0.03));
      p.hinge.rotation.x = -1.35 + o * 1.28;
      p.tip.rotation.x = -1.02 + o * 0.98;
    });
    this.crown.rotation.y -= dt * (0.25 + b.phase * 0.25 + (morph ? 3 : 0));
    this.crown.position.y = 0.55 + Math.sin(t * 1.3) * 0.04 - this.open * 0.1;

    this.frame.rotation.y = -b.a;
    this.emitters.userData.glow *= firing ? 1.4 + Math.sin(t * 40) * 0.5 : charge ? 0.3 : 0.6;

    const spin = (morph ? 7 : charge ? 4 : 1) + b.phase * 0.9;
    this.spinRate += (spin - this.spinRate) * Math.min(1, dt * 4);
    this.rings.forEach((r, i) => {
      const s = i % 2 ? -1 : 1;
      r.children[0].rotation.y += dt * this.spinRate * (0.35 + i * 0.22) * s;
      // The further it opens, the wilder the gimbals swing; charging pulls them flat.
      const w = (charge ? 0.05 : 0.16 + b.phase * 0.24 + (morph ? 0.5 : 0)) * (1 - f * 0.25);
      const k = Math.min(1, dt * 4);
      r.rotation.x += (Math.sin(t * (0.7 + b.phase * 0.3) + i * 2.1) * w - r.rotation.x) * k;
      r.rotation.z += (Math.cos(t * (0.6 + b.phase * 0.25) + i * 1.4) * w - r.rotation.z) * k;
      const size = (charge ? 0.8 : 1) - f * 0.1;
      r.scale.setScalar(r.scale.x + (size - r.scale.x) * Math.min(1, dt * 6));
    });

    const pulse = morph ? 1.25 + Math.sin(t * 30) * 0.12 : charge ? 1 + b.st * 0.004 : 1 + Math.sin(t * 2.6) * 0.03;
    this.star.scale.setScalar((0.82 + b.phase * 0.12) * pulse);
    this.veil.scale.setScalar((0.95 + b.phase * 0.06) * pulse);
    this.star.userData.power *= 0.75 + b.phase * 0.18 + (morph || charge ? 0.8 : 0);

    // Containment leaks: arcs jump from the star to its own rings.
    this.boltT -= dt;
    if (this.boltT <= 0 && dt > 0 && (morph || b.phase > 0)) {
      this.boltT = morph ? 0.05 : 0.5 / b.phase;
      const a = Math.random() * 6.28, R = this.authored * this.root.scale.x;
      const { x, z } = this.root.position;
      this.ctx.fx.bolt(x + Math.cos(a) * 0.4, 1, z + Math.sin(a) * 0.4, x + Math.cos(a + 0.4) * R * 0.92, 0.8, z + Math.sin(a + 0.4) * R * 0.92, 0.12, this.color);
    }
    if (morph && dt > 0) this.ctx.shake(dt * 1.9);
  }
}
