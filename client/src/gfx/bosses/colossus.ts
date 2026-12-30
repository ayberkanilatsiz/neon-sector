import { Color, Euler, Group, Mesh, PlaneGeometry, SphereGeometry, Vector3, type BufferGeometry } from 'three/webgpu';
import { BossState } from '../../../../shared/types.ts';
import type { BossView, View } from '../../game/view.ts';
import { g } from '../globals.ts';
import { Kit, M, glow, surf } from '../kit.ts';
import { energyMaterial } from '../materials.ts';
import { Fn, type N, abs, float, smoothstep, uniform, uv, vec3 } from '../tsl.ts';
import { BossModel, aimQuat, plasmaMaterial, type BossContext, type Scatter } from './base.ts';

const AMBER = 0xff8a1f;
const PLATE = surf(0x6b4a30, 0.85, 0.36);
const PLATE2 = surf(0x3c3430, 0.9, 0.4);

interface Leg {
  side: number;
  hip: Vector3;
  /** Rest position of the foot relative to the body, and where it stands now (world). */
  rest: Vector3;
  foot: Vector3;
  from: Vector3;
  to: Vector3;
  step: number;
}

const _e = new Euler();

/** BOSS 03: a walking siege crab. Forward is -Z in model space. */
export class Colossus extends BossModel {
  private body = new Group();
  private legs: Leg[] = [];
  private arms: { root: Group; fore: Group; jaw: Mesh; side: number }[] = [];
  private guns: { yaw: Group; barrel: Mesh; side: number; kick: number }[] = [];
  /** Everything that comes in sixes is one draw call per kind. */
  private femurs: Scatter;
  private tibias: Scatter;
  private rods: Scatter;
  private flaps: Scatter;
  private lane: Mesh;
  private uLane = { on: uniform(0) as N, len: uniform(1) as N };
  private yaw = 0;
  private lastShot = 0;
  private open = 0;
  private raise = 0;
  private v = new Vector3();
  private k = new Vector3();

  constructor(ctx: BossContext) {
    super(ctx, AMBER);
    this.authored = 2.05;
    this.root.add(this.body);

    // Carapace: overlapping shells that step up towards the reactor.
    const c = new Kit();
    c.plate([[-0.7, -0.86], [0.7, -0.86], [1.2, -0.5], [1.36, 0.02], [1.14, 0.56], [0.62, 0.92], [-0.62, 0.92], [-1.14, 0.56], [-1.36, 0.02], [-1.2, -0.5]], 0.42, PLATE2, { p: [0, 0.55, 0] }, 0.13);
    c.mirror((k) => {
      k.plate([[0.16, -0.84], [0.68, -0.8], [1.08, -0.46], [0.86, -0.3], [0.5, -0.5], [0.16, -0.52]], 0.2, PLATE, { p: [0, 0.8, 0], r: [0.08, 0, -0.1] }, 0.06);
      k.plate([[0.92, -0.32], [1.16, -0.4], [1.3, 0.02], [1.08, 0.5], [0.86, 0.34], [0.98, 0.02]], 0.2, PLATE, { p: [0, 0.76, 0], r: [0, 0, -0.14] }, 0.06);
      k.plate([[0.14, 0.52], [0.52, 0.5], [0.82, 0.34], [1.02, 0.52], [0.58, 0.86], [0.14, 0.88]], 0.2, PLATE, { p: [0, 0.8, 0], r: [-0.08, 0, -0.08] }, 0.06);
      k.bar(0.42, 0.03, 0.03, glow(AMBER, 3.4), { p: [0.62, 0.95, -0.62], r: [0, -0.62, 0] });
      k.bar(0.4, 0.03, 0.03, glow(AMBER, 2.4), { p: [1.09, 0.9, 0.22], r: [0, 1.1, 0] });
      // Spines along the rim.
      for (const [x, z, r] of [[1.34, -0.24, 1.2], [1.38, 0.2, 1.65], [1.12, 0.66, 2.3]]) k.plate([[-0.09, 0], [0.09, 0], [0, -0.32]], 0.12, M.titanium, { p: [x, 0.62, z], r: [0, -r, 0] }, 0.03);
      k.tube([[0.3, 0.86, -0.42], [0.52, 1.0, -0.3], [0.6, 0.98, 0.05], [0.42, 0.92, 0.34]], 0.045, M.copper).tube([[0.36, 0.86, -0.36], [0.62, 0.95, -0.24], [0.7, 0.92, 0.08], [0.5, 0.88, 0.38]], 0.03, M.black);
      for (let i = 0; i < 4; i++) k.cyl(0.035, 0.035, 0.05, M.gold, { p: [0.28 + i * 0.13, 0.92, 0.74 - i * 0.05] }, 6);
    });
    // Face: sunken eye slits under a brow, and grinding mandibles.
    c.plate([[-0.46, -0.98], [0.46, -0.98], [0.62, -0.72], [-0.62, -0.72]], 0.26, PLATE, { p: [0, 0.66, 0], r: [0.12, 0, 0] }, 0.07);
    c.mirror((k) => {
      k.plate([[0.1, -1.0], [0.36, -0.92], [0.4, -0.84], [0.12, -0.9]], 0.06, glow(0xffd08a, 6), { p: [0, 0.78, 0] }, 0.01);
      k.plate([[0.06, -0.96], [0.22, -1.0], [0.18, -1.24], [0.08, -1.14]], 0.12, M.titanium, { p: [0, 0.5, 0], r: [0.1, 0.1, 0] }, 0.03);
    });
    c.ring(0.5, 0.36, 0.26, M.gun, { p: [0, 0.96, 0.08] }, 8).ring(0.4, 0.35, 0.1, M.gold, { p: [0, 1.09, 0.08] }, 32);
    this.part(c.build(), this.body);

    const core = this.core(new SphereGeometry(0.33, 32, 20), plasmaMaterial(new Color(1, 0.85, 0.5), new Color(1, 0.28, 0.03), 8), this.body);
    core.position.set(0, 1.0, 0.08);

    // Blast doors around the reactor: they lift as the machine overheats.
    const flap = new Kit().plate([[-0.19, 0.02], [0.19, 0.02], [0.12, 0.33], [-0.12, 0.33]], 0.07, PLATE, {}, 0.025).bar(0.16, 0.02, 0.02, glow(AMBER, 3), { p: [0, 0.045, 0.2] });
    this.flaps = this.scatter(flap.build(), 6, this.body);
    this.flaps.pos.forEach((p, i) => p.set(Math.sin((i / 6) * Math.PI * 2) * 0.42, 1.12, 0.08 + Math.cos((i / 6) * Math.PI * 2) * 0.42));

    // Legs. Bones point down -Z so they can simply be aimed at their next joint.
    const femur = new Kit()
      .plate([[-0.13, 0.52], [0.13, 0.52], [0.18, 0.1], [0.12, -0.5], [-0.12, -0.5], [-0.18, 0.1]], 0.2, PLATE, { p: [0, 0.04, 0] }, 0.05)
      .cyl(0.13, 0.13, 0.3, M.gun, { p: [0, 0, 0.5], r: [0, 0, Math.PI / 2] }, 14).cyl(0.12, 0.12, 0.3, M.gun, { p: [0, 0, -0.5], r: [0, 0, Math.PI / 2] }, 14)
      .bar(0.03, 0.03, 0.5, glow(AMBER, 2.2), { p: [0, 0.15, 0] })
      .mirror((k) => k.cyl(0.03, 0.03, 0.7, M.titanium, { p: [0.15, 0.09, 0], r: [Math.PI / 2, 0, 0] }, 8).cyl(0.048, 0.048, 0.34, M.steel, { p: [0.15, 0.09, 0.16], r: [Math.PI / 2, 0, 0] }, 8));
    const tibia = new Kit()
      .plate([[-0.12, 0.5], [0.12, 0.5], [0.13, 0.2], [0.03, -0.56], [-0.03, -0.56], [-0.13, 0.2]], 0.16, PLATE2, {}, 0.045)
      .plate([[-0.07, 0.42], [0.07, 0.42], [0.06, 0], [-0.06, 0]], 0.06, PLATE, { p: [0, 0.1, 0] }, 0.02)
      .cyl(0.02, 0.05, 0.2, M.titanium, { p: [0, 0, -0.56], r: [Math.PI / 2, 0, 0] }, 8);
    const rod = new Kit().cyl(0.032, 0.032, 1, M.titanium, { r: [Math.PI / 2, 0, 0] }, 8).cyl(0.055, 0.055, 0.5, M.steel, { p: [0, 0, 0.24], r: [Math.PI / 2, 0, 0] }, 10);
    this.femurs = this.scatter(femur.build(), 6);
    this.tibias = this.scatter(tibia.build(), 6);
    this.rods = this.scatter(rod.build(), 6);
    for (const side of [1, -1]) {
      for (let i = 0; i < 3; i++) {
        const z = -0.12 + i * 0.44;
        this.legs.push({
          side, hip: new Vector3(side * 1.02, 0.55, z * 0.9), rest: new Vector3(side * (1.92 - Math.abs(i - 1) * 0.12), 0.04, z * 1.9 - 0.18),
          foot: new Vector3(1e6, 0, 0), from: new Vector3(), to: new Vector3(), step: 1,
        });
      }
    }

    // Claws: shoulder, forearm, and a pincer with one moving jaw.
    const upper = new Kit().cyl(0.2, 0.2, 0.34, M.gun, {}, 16).plate([[-0.13, 0.05], [0.13, 0.05], [0.16, -0.5], [-0.16, -0.5]], 0.24, PLATE, { p: [0, 0.02, 0] }, 0.06).cyl(0.17, 0.17, 0.36, M.gun, { p: [0, 0, -0.56] }, 16).bar(0.04, 0.03, 0.34, glow(AMBER, 2.4), { p: [0, 0.15, -0.26] });
    const palm = new Kit()
      .plate([[-0.18, 0.08], [0.2, 0.08], [0.32, -0.26], [0.26, -0.62], [0.1, -0.7], [-0.16, -0.5], [-0.24, -0.2]], 0.32, PLATE, {}, 0.09)
      .plate([[0.12, -0.6], [0.28, -0.56], [0.24, -0.98], [0.06, -1.2], [0.1, -0.86]], 0.2, M.titanium, {}, 0.05)
      .plate([[-0.08, -0.06], [0.12, -0.06], [0.16, -0.36], [-0.06, -0.36]], 0.08, PLATE2, { p: [0, 0.18, 0] }, 0.03)
      .bar(0.03, 0.03, 0.4, glow(AMBER, 3), { p: [0.24, 0.13, -0.38], r: [0, 0.1, 0] });
    for (let i = 0; i < 4; i++) palm.plate([[0.05, -0.76 - i * 0.1], [0.12, -0.72 - i * 0.1], [0.12, -0.8 - i * 0.1]], 0.1, M.bone, {}, 0.01);
    const jaw = new Kit()
      .cyl(0.1, 0.1, 0.36, M.gold, {}, 12)
      .plate([[-0.1, 0.02], [0.06, 0.02], [0.04, -0.3], [0.14, -0.62], [-0.08, -0.46], [-0.16, -0.2]], 0.2, M.titanium, {}, 0.05)
      .bar(0.02, 0.03, 0.26, glow(AMBER, 2.6), { p: [-0.05, 0.11, -0.2], r: [0, -0.1, 0] });
    const [ug, pg, jg] = [upper.build(), palm.build(), jaw.build()];
    for (const side of [1, -1]) {
      const root = new Group();
      root.position.set(side * 0.82, 0.62, -0.62);
      root.scale.x = side;
      const fore = new Group();
      fore.position.set(0, 0, -0.56);
      this.body.add(root);
      root.add(fore);
      this.part(ug, root);
      this.part(pg, fore);
      const j = this.part(jg, fore);
      j.position.set(-0.13, 0, -0.5);
      this.arms.push({ root, fore, jaw: j, side });
    }

    // Shoulder cannons. The simulation fires from (0.55 r forward, 0.62 r out).
    const base = new Kit().cyl(0.22, 0.27, 0.2, M.gun, {}, 16).box(0.34, 0.26, 0.42, PLATE, { p: [0, 0.2, 0.06] }, 0.06).cyl(0.06, 0.06, 0.4, M.gold, { p: [0, 0.2, 0], r: [0, 0, Math.PI / 2] }, 10);
    const barrel = new Kit()
      .cyl(0.09, 0.11, 0.7, M.gun, { p: [0, 0.2, -0.42], r: [Math.PI / 2, 0, 0] }, 14).ring(0.14, 0.07, 0.16, M.titanium, { p: [0, 0.2, -0.8], r: [Math.PI / 2, 0, 0] }, 20)
      .torus(0.1, 0.02, glow(AMBER, 4), { p: [0, 0.2, -0.89], r: [Math.PI / 2, 0, 0] }, 20, 6);
    for (let i = 0; i < 3; i++) barrel.ring(0.13, 0.09, 0.035, M.copper, { p: [0, 0.2, -0.28 - i * 0.13], r: [Math.PI / 2, 0, 0] }, 16);
    const [bg, rg] = [base.build(), barrel.build()];
    for (const side of [1, -1]) {
      const yaw = new Group();
      yaw.position.set(side * 1.27, 0.9, -0.28);
      this.body.add(yaw);
      this.part(bg, yaw);
      this.guns.push({ yaw, barrel: this.part(rg, yaw), side, kick: 0 });
    }

    // Charge lane painted on the floor before the dash.
    const { on, len } = this.uLane;
    this.lane = new Mesh(new PlaneGeometry(1, 1).rotateX(-Math.PI / 2).translate(0, 0, -0.5) as BufferGeometry, energyMaterial(Fn(() => {
      const u = uv();
      const s = u.y.mul(len);
      const x = abs(u.x.sub(0.5)).mul(2);
      const chev = smoothstep(0.42, 0.5, abs(s.mul(0.7).add(x.mul(0.6)).sub(g.time.mul(3.4)).fract().sub(0.5)));
      const edge = smoothstep(0.93, 0.98, x);
      return vec3(1, 0.2, 0.03).mul(chev.mul(0.5).add(edge.mul(1.6)).add(0.05)).mul(float(1).sub(u.y).mul(0.8).add(0.2)).mul(on);
    })()));
    this.lane.position.y = 0.12;
    this.lane.renderOrder = 6;
    this.lane.visible = false;
    this.root.add(this.lane);
  }

  animate(b: BossView, view: View, dt: number, t: number): void {
    this.yaw = -b.a - Math.PI / 2;
    const f = this.fold;
    const dash = b.state === BossState.Dash, wind = b.state === BossState.DashCharge;
    const fire = b.state === BossState.Fire, aim = b.state === BossState.Aim;
    const S = this.root.scale.x;

    // Gait: a foot lifts when the body has walked away from it and its neighbours stand firm.
    const cos = Math.cos(this.yaw), sin = Math.sin(this.yaw);
    const X = this.root.position.x, Z = this.root.position.z;
    let sway = 0;
    this.legs.forEach((l, i) => {
      const rx = l.rest.x * (1 - f * 0.12), rz = l.rest.z;
      const hx = X + (rx * cos + rz * sin) * S, hz = Z + (-rx * sin + rz * cos) * S;
      if (l.foot.x > 1e5) l.foot.set(hx, 0, hz);
      const d = Math.hypot(hx - l.foot.x, hz - l.foot.z);
      if (l.step >= 1) {
        const a = this.legs[(i + 1) % 6], c = this.legs[(i + 5) % 6];
        const free = a.step >= 1 && c.step >= 1;
        if ((d > 0.42 * S && free) || d > 1.0 * S) {
          l.step = 0;
          l.from.copy(l.foot);
        }
      }
      if (l.step < 1) {
        // Aim past the rest position so the foot lands ahead of the body.
        const nx = (hx - l.from.x) * 1.35, nz = (hz - l.from.z) * 1.35;
        l.step = Math.min(1, l.step + dt * (dash ? 15 : 7.5));
        const e = l.step * l.step * (3 - 2 * l.step);
        l.foot.set(l.from.x + nx * e, Math.sin(l.step * Math.PI) * 0.42 * S, l.from.z + nz * e);
      }
      sway += l.side * l.foot.y;
      // Back to root space.
      const fx = (l.foot.x - X) / S, fz = (l.foot.z - Z) / S, fy = l.foot.y / S + 0.04;
      const hipX = l.hip.x * cos + l.hip.z * sin, hipZ = -l.hip.x * sin + l.hip.z * cos, hipY = l.hip.y;
      // Two-bone IK in the vertical plane through hip and foot.
      const dx = fx - hipX, dy = fy - hipY, dz = fz - hipZ;
      const flat = Math.max(0.05, Math.hypot(dx, dz));
      const D = Math.min(1.98, Math.hypot(flat, dy));
      const A = 1.0, B = 1.0;
      const ang = Math.acos(Math.max(-1, Math.min(1, (A * A + D * D - B * B) / (2 * A * D)))) + Math.atan2(dy, flat);
      const kr = Math.cos(ang) * A, ky = Math.sin(ang) * A;
      const knee = this.k.set(hipX + (dx / flat) * kr, hipY + ky, hipZ + (dz / flat) * kr);
      this.femurs.pos[i].set((hipX + knee.x) / 2, (hipY + knee.y) / 2, (hipZ + knee.z) / 2);
      aimQuat(this.femurs.quat[i], knee.x - hipX, knee.y - hipY, knee.z - hipZ);
      this.tibias.pos[i].set((fx + knee.x) / 2, (fy + knee.y) / 2, (fz + knee.z) / 2);
      aimQuat(this.tibias.quat[i], fx - knee.x, fy - knee.y, fz - knee.z);
      // Hydraulic rod from the hull to a third of the way down the shin.
      const v = this.v.set(knee.x + (fx - knee.x) * 0.34 - hipX * 0.92, knee.y + (fy - knee.y) * 0.34 - 0.36, knee.z + (fz - knee.z) * 0.34 - hipZ * 0.92);
      const len = v.length();
      this.rods.pos[i].set(hipX * 0.92 + v.x / 2, 0.36 + v.y / 2, hipZ * 0.92 + v.z / 2);
      this.rods.scl[i].z = len;
      aimQuat(this.rods.quat[i], v.x, v.y, v.z);
    });
    this.femurs.flush();
    this.tibias.flush();
    this.rods.flush();
    this.body.rotation.y = this.yaw;
    this.body.rotation.z = Math.max(-0.1, Math.min(0.1, sway * 0.12));
    this.body.rotation.x = wind ? -0.1 : dash ? 0.12 : Math.sin(t * 2.2) * 0.015;
    this.body.position.y = Math.sin(t * 3.1) * 0.025 + (wind ? -0.08 + Math.sin(t * 50) * 0.012 : 0);

    // Claws rear back before the charge and slam forward with it.
    this.raise += ((wind ? 1 : dash ? -0.6 : 0) - this.raise) * Math.min(1, dt * 9);
    const wantOpen = wind ? 1 : dash ? 0 : fire || aim ? 0.15 : 0.35 + 0.35 * Math.max(0, Math.sin(t * 2.6)) ** 6;
    this.open += (wantOpen - this.open) * Math.min(1, dt * 13);
    for (const a of this.arms) {
      const idle = Math.sin(t * 1.5 + a.side) * 0.06;
      a.root.rotation.set(this.raise * 0.5, a.side * (-0.62 - this.raise * 0.4 + idle + f * 0.12), 0);
      a.fore.rotation.set(this.raise * 0.35, a.side * (0.95 + this.raise * 0.25 - idle + f * 0.1), 0);
      a.jaw.rotation.y = 0.1 + this.open * 0.75;
    }

    // Cannons track their own target and recoil on every shell.
    if (fire && b.st - this.lastShot > 18) {
      const slot = Math.floor(b.st / 19);
      this.guns[slot % 2].kick = 1;
      this.lastShot = slot * 19;
    }
    if (!fire) this.lastShot = -99;
    let want = 0;
    const p = view.players[view.self];
    if (p.active && p.alive) {
      want = Math.atan2(-(p.x - b.x), -(p.y - b.y)) - this.yaw;
      want -= Math.PI * 2 * Math.round(want / (Math.PI * 2));
      want = Math.max(-0.7, Math.min(0.7, want));
    }
    for (const q of this.guns) {
      q.yaw.rotation.y += (want * (fire || aim ? 0.25 : 0.8) - q.yaw.rotation.y) * Math.min(1, dt * 6);
      q.kick *= Math.exp(-dt * 11);
      q.barrel.position.z = q.kick * 0.22;
      q.barrel.userData.glow *= 0.6 + (aim ? 1.6 : 0) + q.kick * 4;
    }
    this.flaps.quat.forEach((q, i) => q.setFromEuler(_e.set(-0.12 - this.heat * 1.1 - Math.max(0, Math.sin(t * 3 + i)) * 0.1 * (1 + this.heat * 2), (i / 6) * Math.PI * 2 + Math.PI, 0, 'YXZ')));
    this.flaps.flush();

    this.lane.visible = wind;
    if (wind) {
      const len = 34 / S;
      this.lane.rotation.y = -b.beamA - Math.PI / 2;
      this.lane.scale.set((b.r * 0.25 * 1.5) / S, 1, len);
      this.uLane.len.value = 34;
      this.uLane.on.value = 0.6 + 0.4 * Math.sin(t * 26);
    }
  }

  override kill(last?: boolean): void {
    this.lane.visible = false;
    super.kill(last);
  }
}
