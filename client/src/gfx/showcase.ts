import { AdditiveBlending, Color, Group, Mesh, MeshBasicNodeMaterial, PlaneGeometry, Vector3, type MeshStandardNodeMaterial, type PointLight } from 'three/webgpu';
import { g } from './globals.ts';
import { Kit, M, glow } from './kit.ts';
import { Emit, type ParticleSystem } from './particles.ts';
import { ShipModel } from './ships.ts';
import { PLAYER_HEX } from './space.ts';
import { type N, abs, atan, float, fract, length, sat, smoothstep, uniform, uv, vec4 } from './tsl.ts';

const _e = new Emit();
const AT = new Vector3(5.9, 13.4, 33);

/** The hangar platform on the title screen: one large ship, slowly turning. */
export class Showcase {
  readonly root = new Group();
  private ships: ShipModel[] = [];
  private deck: Mesh;
  private color = uniform(new Color(PLAYER_HEX[0])) as N;
  private want = new Color(PLAYER_HEX[0]);
  private lit = 0;
  private slot = 0;
  private spin = 0.7;
  private show = 0;
  private on = false;
  private emit = 0;

  constructor(hull: MeshStandardNodeMaterial) {
    for (let i = 0; i < 4; i++) {
      const s = new ShipModel(i, hull);
      s.root.scale.setScalar(2.35);
      s.root.traverse((o) => (o.castShadow = false));
      s.form = 1;
      s.root.visible = false;
      this.ships.push(s);
      this.root.add(s.root);
    }
    const k = new Kit();
    k.ring(3.5, 2.95, 0.16, M.dark, { p: [0, -1.75, 0] }, 72);
    k.ring(2.95, 2.86, 0.1, glow(0xffffff, 0.7), { p: [0, -1.72, 0] }, 72);
    k.ring(4.35, 4.22, 0.07, M.titanium, { p: [0, -1.95, 0] }, 90);
    k.radial(12, 3.86, (q, i) => q.box(0.16, 0.09, i % 3 ? 0.5 : 0.8, i % 3 ? M.gun : M.titanium, { p: [0, -1.84, 0] }));
    k.radial(3, 3.2, (q) => q.box(1.15, 0.26, 0.42, M.steel, { p: [0, -1.76, 0] }).box(0.7, 0.05, 0.06, glow(0xffffff, 1.4), { p: [0, -1.6, 0] }), 0.5);
    this.deck = new Mesh(k.build(), hull);
    this.deck.userData = { glow: 1, dissolve: 0, flash: 0, heat: 0 };
    this.root.add(this.deck);

    // Scanner light rising off the platform.
    const m = new MeshBasicNodeMaterial() as MeshBasicNodeMaterial & { emissiveNode: N };
    const p = uv().sub(0.5).mul(2);
    const r = length(p), a = atan(p.y, p.x).div(6.2831853);
    const ticks = smoothstep(0.42, 0.5, abs(fract(a.mul(72)).sub(0.5))).mul(smoothstep(0.02, 0.005, abs(r.sub(0.72))));
    const sweep = smoothstep(0.25, 0, fract(a.sub(g.time.mul(0.07)))).mul(smoothstep(0.8, 0.2, r)).mul(0.1);
    const pulse = smoothstep(0.03, 0, abs(r.sub(fract(g.time.mul(0.16)).mul(0.8)))).mul(float(1).sub(fract(g.time.mul(0.16)))).mul(0.3);
    const base = smoothstep(0.82, 0, r).mul(0.05);
    m.colorNode = vec4(0, 0, 0, 1);
    m.emissiveNode = this.color.mul(sat(ticks.mul(0.6).add(sweep).add(pulse).add(base)));
    m.transparent = true;
    m.depthWrite = false;
    m.blending = AdditiveBlending;
    const pad = new Mesh(new PlaneGeometry(8.1, 8.1).rotateX(-Math.PI / 2), m);
    pad.position.y = -1.7;
    this.root.add(pad);

    this.root.position.copy(AT);
    this.root.visible = false;
  }

  /** Camera pose that puts the ship right of centre with the platform far below. */
  pose(aspect: number): { pos: Vector3; look: Vector3 } {
    // Narrow screens get the ship centred in the upper half instead.
    const n = Math.min(1, Math.max(0, (1.45 - aspect) / 0.75));
    const x = AT.x * (0.2 + n * 0.8), y = AT.y - 1 + n * 0.4;
    const d = 25.5 + n * 19;
    return { pos: new Vector3(x - 2.6 * (1 - n), AT.y + 4.4, AT.z + d), look: new Vector3(x, y, AT.z) };
  }

  select(slot: number): void {
    if (slot === this.slot) return;
    this.slot = slot;
    this.want.set(PLAYER_HEX[slot]);
    this.show = 0;
  }
  setOn(on: boolean): void {
    if (on && !this.on) this.show = 0;
    this.on = on;
  }

  update(dt: number, t: number, particles: ParticleSystem): void {
    if (!this.on && !this.ships.some((s) => s.root.visible)) {
      this.root.visible = false;
      return;
    }
    this.root.visible = true;
    this.show += dt;
    this.spin += dt * 0.32;
    (this.color.value as Color).lerp(this.want, Math.min(1, dt * 5));
    this.lit += ((this.on ? 1 : 0) - this.lit) * Math.min(1, dt * 3);
    this.deck.rotation.y -= dt * 0.05;
    for (const s of this.ships) {
      const mine = this.on && s.slot === this.slot && this.show > 0.28;
      s.form = Math.max(0, Math.min(1, s.form + (mine ? -dt * 1.1 : dt * 3.6)));
      s.root.visible = s.form < 1;
      if (!s.root.visible) continue;
      s.root.rotation.set(0.1 + Math.sin(t * 0.5) * 0.05, this.spin, Math.sin(t * 0.37) * 0.07);
      s.root.position.y = Math.sin(t * 0.8) * 0.12;
      s.animate(dt, t, { facing: 1, moving: true, cutting: Math.sin(t * 0.45) > 0, shield: 1, shieldUp: false, boost: false, danger: 0 });
      s.dim(0.5);
      if (s.form > 0.05) this.embers(dt, particles, 1);
    }
    if (this.on) this.embers(dt, particles, 0.12);
  }

  /**
   * Light the hero ship with lamps nobody in the match is using. The number of lights in the
   * scene is baked into every material's shader, so the hangar must never bring its own:
   * that would rebuild all of them each time the title screen opens or closes.
   */
  borrow(idle: PointLight[]): void {
    if (!this.root.visible) return;
    const [rim, key] = idle;
    if (rim) {
      rim.color.copy(this.color.value as Color);
      rim.position.set(AT.x + 2.2, AT.y + 0.4, AT.z - 3.6);
      rim.distance = 16;
      rim.decay = 1.4;
      rim.intensity = 34 * this.lit;
    }
    if (key) {
      key.color.setHex(0xe6efff);
      key.position.set(AT.x - 6, AT.y + 8, AT.z + 8);
      key.distance = 30;
      key.decay = 1.2;
      key.intensity = 150 * this.lit;
    }
  }

  private embers(dt: number, ps: ParticleSystem, k: number): void {
    this.emit += dt * k;
    if (this.emit < 1 / 50) return;
    this.emit = 0;
    const c = this.color.value as Color;
    const q = _e.reset();
    q.count = 26;
    q.x = q.x2 = AT.x;
    q.y = q.y2 = AT.y - 1.6;
    q.z = q.z2 = AT.z;
    q.radius = 3;
    q.v0 = 0.2;
    q.v1 = 1.3;
    q.gravity = -0.9;
    q.turbulence = 2;
    q.s0 = 0.02;
    q.s1 = 0.055;
    q.life = 3;
    q.r = c.r;
    q.g = c.g;
    q.b = c.b;
    ps.emit(q);
  }
}
