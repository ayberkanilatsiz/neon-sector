import { Color, PointLight, Vector3, type Texture } from 'three/webgpu';
import { ESCORT_SCALE, type Difficulty } from '../../../shared/difficulty.ts';
import { lineup } from '../../../shared/levels.ts';
import { BossKind, EnemyKind, Phase, type SimEvent } from '../../../shared/types.ts';
import type { View } from '../game/view.ts';
import { Arena } from './arena.ts';
import { burst, type BossContext, type BossModel } from './bosses/base.ts';
import { createBossModel } from './bosses/index.ts';
import { CameraRig } from './camera.ts';
import type { Engine } from './engine.ts';
import { Effects } from './fx.ts';
import { addRipple, g, MAX_THREATS, ownerColor, threatData } from './globals.ts';
import { LOOKS } from './levels.ts';
import { buildReflections, hullMaterial } from './materials.ts';
import { CpuParticles, Emit, GpuParticles, type ParticleSystem } from './particles.ts';
import type { GfxSettings } from './quality.ts';
import { Props } from './props.ts';
import { Fleet, SHIP_Y } from './ships.ts';
import { Showcase } from './showcase.ts';
import { Sky } from './sky.ts';
import { CELL, wx, wz } from './space.ts';
import { POWER_HEX, Swarm } from './swarm.ts';
import { Trails } from './trails.ts';

const _e = new Emit();
const _c = new Color();
const RED = new Color(1, 0.14, 0.05);
const WHITE = new Color(1, 1, 1);
const _v = new Vector3();
const _at = { x: 0, y: 0 };

/** Turns the view and its events into pictures. Knows nothing about rules or networking. */
export class Stage {
  readonly arena = new Arena();
  readonly hull = hullMaterial(5);
  readonly fleet: Fleet;
  readonly trails = new Trails();
  readonly swarm: Swarm;
  readonly fx: Effects;
  readonly sky = new Sky();
  readonly props: Props;
  readonly showcase: Showcase;
  readonly rig: CameraRig;
  particles: ParticleSystem;
  /** One model per guardian, in the order of `View.bosses`. */
  guardians: BossModel[] = [];
  /** The one whose fall ends the sector. */
  private finale: BossModel | null = null;
  private bossLight = new PointLight(0xffffff, 0, 16, 1.6);
  private reflections = new Map<number, Texture>();
  private level = -1;
  private aberration = 0;
  private flash = new Color(0, 0, 0);
  private slow = 1;
  private lastCapture = { x: 84, y: 48 };
  private pending: { t: number; run: () => void }[] = [];
  private exhaust = 0;
  private clock = 0;

  constructor(readonly engine: Engine, private settings: GfxSettings) {
    const { scene } = engine;
    this.rig = new CameraRig(engine.camera);
    this.fleet = new Fleet(this.hull);
    this.swarm = new Swarm(this.hull);
    this.props = new Props(this.hull);
    this.showcase = new Showcase(this.hull);
    this.fx = new Effects(scene, engine.warpScene);
    this.particles = this.makeParticles();
    scene.add(this.sky.mesh, this.arena.group, this.props.group, this.fleet.group, this.trails.mesh, this.swarm.group, this.bossLight, this.showcase.root);
    this.configure(settings);
  }

  private makeParticles(): ParticleSystem {
    const n = this.settings.particles;
    return this.engine.webgpu ? new GpuParticles(this.engine.scene, n) : new CpuParticles(this.engine.scene, Math.min(4000, n));
  }

  /** Apply graphics settings; rebuilds only what depends on them. */
  configure(s: GfxSettings): void {
    this.settings = s;
    this.engine.configure(s);
    this.sky.configure(s.environment, s.volumetrics);
    this.rig.shakeScale = s.shake;
    if (this.level >= 0) this.props.setLevel(this.level, s.environment > 0);
    this.fleet.setLights(s.shadows > 0 || s.environment > 0);
    const want = this.engine.webgpu ? s.particles : Math.min(4000, s.particles);
    if (this.particles.capacity !== want) {
      this.particles.dispose();
      this.particles = this.makeParticles();
      if (this.level >= 0) this.particles.setAmbience(LOOKS[this.level].dust);
    }
  }

  /** Dress the set for a level. Resolves once every shader it needs is compiled. */
  async setLevel(level: number, difficulty: Difficulty = 0, everything = false): Promise<void> {
    const look = LOOKS[level];
    this.level = level;
    g.accent.value.set(look.accent);
    g.accent2.value.set(look.accent2);
    this.engine.key.color.set(look.key);
    this.engine.key.intensity = look.keyPower * 0.62;
    this.engine.fill.color.set(look.fill);
    this.sky.setLevel(level);
    this.props.setLevel(level, this.settings.environment > 0);
    this.particles.setAmbience(look.dust);
    let env = this.reflections.get(level);
    if (!env) {
      env = buildReflections(this.engine.renderer, new Color(look.accent), new Color(look.accent2));
      this.reflections.set(level, env);
    }
    this.engine.scene.environment = env;
    this.engine.scene.environmentIntensity = 0.7;
    this.arena.territory.reset();
    this.setGuardians(lineup(level, difficulty));
    await this.engine.warmup(everything);
  }

  /**
   * Run every sector through the renderer once, behind the boot screen. One model of each
   * boss stays alive for good, so its pipelines are never dropped and never rebuilt.
   */
  async prime(progress: (done: number) => void): Promise<void> {
    const order = [1, 2, 3, 4, 0];
    for (let i = 0; i < order.length; i++) {
      for (const m of this.guardians) {
        this.engine.scene.remove(m.root);
        this.kept.push(m);
      }
      this.guardians = [];
      await this.setLevel(order[i], 0, true);
      this.sky.update(this.engine.renderer, true);
      this.engine.render();
      progress((i + 1) / order.length);
      await new Promise((r) => setTimeout(r, 0));
    }
  }
  private kept: BossModel[] = [];

  /** Hand the camera to the title screen, or back to the arena. */
  setMenu(on: boolean, seconds = 2): void {
    this.showcase.setOn(on);
    this.menu = on;
    if (on) this.rig.hold(this.showcase.pose(this.engine.camera.aspect), seconds);
  }
  private menu = false;
  /** Set while the match is paused: the scene holds its breath but the camera lives. */
  frozen = false;

  /** Start the approach flight. It always ends on the gameplay pose after `seconds`. */
  intro(seconds: number, final: boolean, view: View): void {
    this.rig.intro(seconds, final, wx(view.bosses[0].x), wz(view.bosses[0].y));
  }
  /** Where a lattice position lands on the page, in CSS pixels. */
  project(cx: number, cy: number, lift: number): { x: number; y: number } {
    _v.set(wx(cx), lift, wz(cy)).project(this.engine.camera);
    _at.x = (_v.x * 0.5 + 0.5) * innerWidth;
    _at.y = (0.5 - _v.y * 0.5) * innerHeight;
    return _at;
  }

  /** Forget everything still in flight from the previous match. */
  clear(): void {
    this.pending.length = 0;
    this.slow = 1;
    this.aberration = 0;
    this.flash.setRGB(0, 0, 0);
    for (const s of this.fleet.ships) s.form = 1;
  }

  /** A new match on the same set: guardians that fell in the last one stand again. */
  recast(): void {
    if (this.guardians.some((m) => m.deathTime >= 0)) this.setGuardians(this.cast);
  }

  private cast: BossKind[] = [];
  private setGuardians(kinds: BossKind[]): void {
    for (const m of this.guardians) m.dispose();
    this.cast = kinds;
    this.finale = null;
    this.guardians = kinds.map((kind, slot) => {
      const ctx: BossContext = {
        hull: this.hull, fx: this.fx, particles: () => this.particles, slot, scale: slot === 0 ? 1 : ESCORT_SCALE,
        shake: (a) => this.shake(a),
        flash: (r, gg, b) => this.flash.setRGB(r, gg, b),
      };
      const m = createBossModel(kind, ctx);
      this.engine.scene.add(m.root);
      return m;
    });
  }

  /**
   * The number of lights is compiled into every shader, so guardians never bring their own.
   * One lamp is theirs and goes to the one that matters most; the others get the lamps of
   * ships nobody flies in this match, or do without.
   */
  private lend(view: View): void {
    const all = this.guardians;
    const lead = this.finale ?? all.find((m) => m.deathTime >= 0 && !m.dead) ?? all.find((m) => !m.dead);
    const idle = this.menu ? [] : this.fleet.idleLights(view);
    let n = 0;
    for (const m of all) m.lamp = m === lead ? this.bossLight : m.dead ? null : idle[n++] ?? null;
  }

  shake(a: number): void {
    if (this.menu) return;
    this.rig.shake(a);
    this.aberration = Math.max(this.aberration, a);
  }

  private later(t: number, run: () => void): void {
    this.pending.push({ t: this.clock + t, run });
  }

  // ------------------------------------------------------------------ events

  onEvent(e: SimEvent, view: View): void {
    const { fx, particles: ps } = this;
    switch (e.t) {
      case 'cutStart': {
        const c = ownerColor[e.p + 1];
        const x = wx(e.x), z = wz(e.y);
        burst(ps, x, z, 90, 7, [c.r, c.g, c.b], 0.45);
        fx.ring(x, 0.2, z, 1.3, 0.35, c, 0.2);
        addRipple(x, z, 0.35);
        break;
      }
      case 'capture':
        this.capture(e, view);
        break;
      case 'spark': {
        const x = wx(e.x), z = wz(e.y);
        burst(ps, x, z, 420, 13, [1, 0.12, 0.04], 0.7);
        burst(ps, x, z, 60, 20, [1, 0.8, 0.7], 0.3);
        fx.ring(x, 0.3, z, 3.2, 0.5, RED, 0.16);
        fx.warp(x, 0.3, z, 3.4, 0.45, 1.3);
        for (let i = 0; i < 5; i++) {
          const a = Math.random() * 6.28, r = 1.4 + Math.random() * 2;
          fx.bolt(x, 0.35, z, x + Math.cos(a) * r, 0.35, z + Math.sin(a) * r, 0.22, RED);
        }
        addRipple(x, z, 0.8);
        this.shake(0.3);
        break;
      }
      case 'death': {
        const c = ownerColor[e.p + 1];
        const x = wx(e.x), z = wz(e.y);
        burst(ps, x, z, 1900, 17, [c.r, c.g, c.b], 1.5);
        burst(ps, x, z, 320, 26, [1, 0.85, 0.7], 0.5);
        burst(ps, x, z, 900, 7, [1, 0.35, 0.1], 1.9, 1);
        fx.debris(x, SHIP_Y, z, 22, 9, 0.24, 2.2);
        fx.ring(x, 0.35, z, 6.5, 0.8, c, 0.1);
        fx.ring(x, 0.4, z, 2.6, 0.35, WHITE, 0.3);
        fx.warp(x, 0.3, z, 7, 0.75, 2);
        addRipple(x, z, 1.3);
        if (e.p === view.self) this.flash.setRGB(c.r * 0.05 + 0.02, c.g * 0.05 + 0.01, c.b * 0.05 + 0.01);
        this.shake(e.p === view.self ? 0.75 : 0.4);
        break;
      }
      case 'respawn': {
        const c = ownerColor[e.p + 1];
        const x = wx(e.x), z = wz(e.y);
        const q = _e.reset();
        q.count = 900;
        q.x = q.x2 = x;
        q.z = q.z2 = z;
        q.y = 0;
        q.y2 = 5;
        q.radius = 1;
        q.v0 = 0.4;
        q.v1 = 2;
        q.r = c.r;
        q.g = c.g;
        q.b = c.b;
        q.life = 0.9;
        q.turbulence = 5;
        ps.emit(q);
        fx.ring(x, 0.2, z, 2.4, 0.8, c, 0.1);
        this.later(0.18, () => fx.ring(x, 0.6, z, 1.9, 0.7, c, 0.08));
        addRipple(x, z, 0.5);
        break;
      }
      case 'shieldHit': {
        const x = wx(e.x), z = wz(e.y);
        this.fleet.ships[e.p].strike(e.ang);
        const q = _e.reset();
        q.count = 70;
        q.x = q.x2 = x + Math.cos(e.ang) * 1.1;
        q.z = q.z2 = z + Math.sin(e.ang) * 1.1;
        q.dx = Math.cos(e.ang);
        q.dy = 0.2;
        q.dz = Math.sin(e.ang);
        q.spread = 0.5;
        q.v0 = 2;
        q.v1 = 9;
        q.r = 0.45;
        q.g = 0.8;
        q.b = 1;
        q.life = 0.45;
        ps.emit(q);
        if (e.p === view.self) this.shake(0.16);
        break;
      }
      case 'enemyDie': {
        const x = wx(e.x), z = wz(e.y);
        const k = e.kind === EnemyKind.Drone ? 1.4 : 1;
        burst(ps, x, z, 460 * k, 14, [1, 0.32, 0.08], 0.85);
        burst(ps, x, z, 90, 22, [1, 0.9, 0.8], 0.28);
        const q = _e.reset();
        q.count = 2;
        q.x = q.x2 = x;
        q.z = q.z2 = z;
        q.y = q.y2 = 0.7;
        q.v0 = q.v1 = 0;
        q.s0 = q.s1 = 3 * k;
        q.r = 1;
        q.g = 0.6;
        q.b = 0.35;
        q.life = 0.16;
        ps.emit(q);
        fx.debris(x, 0.45, z, 11, 8, 0.17, 1.8);
        fx.ring(x, 0.35, z, 2.8 * k, 0.45, _c.setRGB(1, 0.5, 0.22), 0.15);
        fx.warp(x, 0.3, z, 2.6, 0.4, 0.9);
        addRipple(x, z, 0.45);
        this.shake(0.14);
        break;
      }
      case 'enemySpawn':
        if (view.phase === Phase.Play) {
          burst(ps, wx(e.x), wz(e.y), 70, 6, [1, 0.25, 0.08], 0.4);
          fx.ring(wx(e.x), 0.4, wz(e.y), 1.1, 0.4, RED, 0.2);
        }
        break;
      case 'shotDie':
        burst(ps, wx(e.x), wz(e.y), 26, 7, e.kind === 4 ? [0.5, 0.9, 1] : [1, 0.3, 0.1], 0.32);
        break;
      case 'fire':
        if (e.kind !== 3) burst(ps, wx(e.x), wz(e.y), 12, 5, [1, 0.5, 0.25], 0.2);
        break;
      case 'power': {
        const c = _c.set(POWER_HEX[e.kind]);
        const x = wx(e.x), z = wz(e.y);
        burst(ps, x, z, 700, 9, [c.r, c.g, c.b], 1.1, 1);
        fx.ring(x, 0.4, z, 3, 0.7, c.clone(), 0.1);
        if (e.kind === 4) {
          fx.ring(x, 0.4, z, 40, 1.3, c.clone(), 0.05);
          fx.warp(x, 0.4, z, 40, 1.2, 2.2);
          addRipple(x, z, 2);
          this.shake(0.6);
        }
        if (e.kind === 2) {
          fx.ring(x, 0.4, z, 44, 1.6, _c.setRGB(0.6, 0.9, 1).clone(), 0.03);
          addRipple(x, z, 1.4);
        }
        break;
      }
      case 'powerSpawn':
        if (view.phase === Phase.Play) {
          const c = _c.set(POWER_HEX[e.kind]);
          burst(ps, wx(e.x), wz(e.y), 60, 3, [c.r, c.g, c.b], 0.6, 1);
        }
        break;
      case 'bossHit':
        this.guardians[e.i]?.hit();
        burst(ps, wx(e.x), wz(e.y), 110, 10, [1, 0.8, 0.5], 0.4);
        this.shake(0.08);
        break;
      case 'bossPhase':
        fx.ring(wx(e.x), 0.4, wz(e.y), 14, 1, new Color(LOOKS[this.level].boss), 0.08);
        fx.warp(wx(e.x), 0.4, wz(e.y), 14, 0.9, 2);
        addRipple(wx(e.x), wz(e.y), 1.6);
        this.shake(0.5);
        break;
      case 'bossDie':
        this.guardians[e.i]?.kill(e.last);
        if (!e.last) break;
        this.finale = this.guardians[e.i] ?? null;
        if (this.menu) break;
        this.rig.focus(wx(e.x), wz(e.y), 0.2, 1.1);
        this.later(2.9, () => this.rig.hold(this.victoryPose(), 2.6));
        break;
      case 'phase':
        if (e.phase === Phase.Play) this.rig.skip();
        break;
      default:
        break;
    }
  }

  victoryPose(): { pos: Vector3; look: Vector3 } {
    const p = this.rig.game;
    const d = p.pos.y;
    return { pos: new Vector3(0, d * 0.86, d * 0.72), look: new Vector3(0, 0, -1.5) };
  }

  private capture(e: Extract<SimEvent, { t: 'capture' }>, view: View): void {
    const { fx, particles: ps } = this;
    this.lastCapture = { x: e.x, y: e.y };
    const c = ownerColor[e.p + 1];
    this.arena.sync(view.grid, e.x, e.y, false);
    // The line gives up its energy along its whole length at once.
    let total = 0;
    this.trails.runs(e.p, (_a, _b, _c2, _d, l) => (total += l));
    this.trails.runs(e.p, (x0, z0, x1, z1, l) => {
      const q = _e.reset();
      q.count = Math.min(1800, l * 95) * Math.min(1, 40 / Math.max(1, total));
      q.x = x0;
      q.z = z0;
      q.x2 = x1;
      q.z2 = z1;
      q.y = q.y2 = 0.25;
      q.v0 = 0.6;
      q.v1 = 6.5;
      q.flat = 0.7;
      q.r = c.r;
      q.g = c.g;
      q.b = c.b;
      q.life = 0.85;
      q.drag = 2.6;
      q.turbulence = 6;
      ps.emit(q);
    });
    this.trails.collapse(e.p);
    const x = wx(e.x), z = wz(e.y);
    const big = Math.min(1, e.gain * 7);
    addRipple(x, z, 0.7 + big);
    fx.ring(x, 0.25, z, 3 + big * 13, 0.7 + big * 0.5, c, 0.09);
    fx.warp(x, 0.25, z, 4 + big * 13, 0.7 + big * 0.4, 0.7 + big * 1.5);

    // Motes lift off the freshly crystallised surface as the wave passes over it.
    const T = this.arena.territory;
    const n = Math.min(14, Math.ceil(T.freshCount / 60));
    for (let i = 0; i < n; i++) {
      const cell = T.fresh[Math.floor(Math.random() * T.freshCount)];
      const cx = cell % 168, cy = (cell - cx) / 168;
      const delay = Math.min(0.9, Math.hypot(cx - e.x, cy - e.y) * 0.0095);
      const px = wx(cx), pz = wz(cy);
      this.later(delay, () => {
        const q = _e.reset();
        q.count = 130;
        q.x = q.x2 = px;
        q.z = q.z2 = pz;
        q.y = q.y2 = 0.15;
        q.radius = 1.3;
        q.v0 = 0.3;
        q.v1 = 2.4;
        q.gravity = -1.1;
        q.turbulence = 4;
        q.r = c.r;
        q.g = c.g;
        q.b = c.b;
        q.s0 = 0.03;
        q.s1 = 0.08;
        q.life = 1.5;
        this.particles.emit(q);
      });
    }
    this.shake(0.1 + big * 0.45);
  }

  // ------------------------------------------------------------------- frame

  update(view: View, dt: number): void {
    this.clock += dt;
    // Bullet time while the last guardian comes apart; the simulation itself is never slowed.
    const dying = this.finale ? this.finale.deathTime : -1;
    const want = dying > 0.1 && dying < 1.55 && !this.menu ? 0.42 : 1;
    this.slow += (want - this.slow) * Math.min(1, dt * 9);
    const vdt = this.frozen ? 0 : dt * this.slow;
    g.time.value += vdt;
    g.dt.value = vdt;
    const t = g.time.value as number;
    for (let i = this.pending.length - 1; i >= 0; i--) {
      if (this.pending[i].t <= this.clock) this.pending.splice(i, 1)[0].run();
    }

    this.arena.sync(view.grid, this.lastCapture.x, this.lastCapture.y, view.phase === Phase.Intro);
    this.arena.update(vdt);
    this.props.update(vdt);
    this.showcase.update(dt, t, this.particles);
    this.fleet.update(view, vdt, t);
    this.showcase.borrow(this.fleet.idleLights(view));
    this.trails.update(view, vdt);
    this.swarm.update(view, t);
    this.lend(view);
    for (const m of this.guardians) m.update(view, vdt, t, dt);
    this.marks(view, dt);
    this.exhaustAndSparks(view, vdt);
    this.particles.update(this.engine.renderer, vdt);

    this.aberration = Math.max(0, this.aberration - dt * 2.4);
    this.engine.fx.aberration.value = this.aberration * this.aberration * 1.4;
    this.flash.multiplyScalar(this.menu ? 0 : Math.exp(-dt * 7));
    this.engine.fx.flash.value.copy(this.flash);
    this.rig.update(dt, this.clock);
    const cam = this.engine.camera;
    g.parallax.value.set(cam.position.x * 0.03, -cam.position.z * 0.012);
    g.aspect.value = cam.aspect;
  }

  /** Feed the floor shader: hitboxes, special rings, threats and tension. */
  private marks(view: View, dt: number): void {
    const A = this.arena;
    const play = view.phase === Phase.Play;
    let n = 0;
    A.uGuardians.value = this.guardians.length;
    for (let i = 0; i < this.guardians.length; i++) {
      const b = view.bosses[i], body = A.bodies[i];
      const live = b.alive && play;
      body.set(wx(b.x), wz(b.y), b.r * CELL, body.w + ((live ? 1 : 0) - body.w) * Math.min(1, dt * 4));
      let field = 0, warn = 0, heat = 0;
      if (live) {
        if (b.kind === BossKind.Abyss && b.state === 6) field = b.field * CELL;
        if (b.kind === BossKind.Overlord && b.field > 0) field = b.field * CELL;
        if (b.kind === BossKind.Abyss && b.state === 5) {
          warn = b.r * 2.25 * CELL;
          heat = 0.7 + 0.3 * Math.sin(this.clock * 30);
        }
        if (b.kind === BossKind.Overlord && b.state === 9) {
          warn = 40 * CELL;
          heat = 0.32 + 0.2 * Math.sin(this.clock * 24);
        }
        threatData[n++].set(wx(b.x), wz(b.y), b.r * CELL, 0.42);
      }
      A.rings[i].set(field, warn, heat, 0);
    }
    const fz = A.uFreeze.value as number;
    A.uFreeze.value = fz + ((view.freeze > 0 ? 1 : 0) - fz) * Math.min(1, dt * 6);

    if (play) {
      for (const e of view.enemies) {
        if (n >= MAX_THREATS) break;
        if (e.active && e.orbit < 0) threatData[n++].set(wx(e.x), wz(e.y), 0.3, 0.5);
      }
    }
    for (; n < MAX_THREATS; n++) threatData[n].w = 0;
    const self = view.players[view.self];
    const danger = self.spark >= 0 ? 1 : self.alive && !self.cutting && self.shield < 0.2 ? 0.6 : 0;
    g.tension.value += (danger - g.tension.value) * Math.min(1, dt * 6);
  }

  private exhaustAndSparks(view: View, dt: number): void {
    this.exhaust += dt;
    if (this.exhaust < 1 / 60 || dt === 0) return;
    this.exhaust = 0;
    const ps = this.particles;
    for (const p of view.players) {
      if (!p.active || !p.alive) continue;
      const s = this.fleet.ships[p.slot];
      const c = ownerColor[p.slot + 1];
      if (s.form < 0.4) {
        for (let i = 0; i < s.nozzles.length; i++) {
          const o = this.fleet.port(p, i);
          const q = _e.reset();
          q.count = 1 + s.thrust * 7;
          q.x = q.x2 = o.x;
          q.y = q.y2 = o.y;
          q.z = q.z2 = o.z;
          q.dx = Math.sin(s.yaw);
          q.dy = 0;
          q.dz = Math.cos(s.yaw);
          q.spread = 0.13;
          q.v0 = 3;
          q.v1 = 7 + s.thrust * 6;
          q.r = c.r * 0.8;
          q.g = c.g * 0.8;
          q.b = c.b * 0.8;
          q.s0 = 0.03;
          q.s1 = 0.085;
          q.life = 0.32;
          q.drag = 3;
          q.turbulence = 9;
          ps.emit(q);
        }
      } else {
        // Re-forming hull: embers fall inwards.
        burst(ps, wx(p.x), wz(p.y), 10, 2.4, [c.r, c.g, c.b], 0.4, 1);
      }
      if (p.cutting && p.trailLen > 1) {
        // Energy boils off random points of the line.
        const at = { x: 0, z: 0 };
        for (let k = 0; k < 3; k++) {
          if (!this.trails.sample(p.slot, Math.random(), at)) break;
          const q = _e.reset();
          q.count = 3 + Math.min(9, p.trailLen * 0.05);
          q.x = q.x2 = at.x;
          q.z = q.z2 = at.z;
          q.y = q.y2 = 0.26;
          q.v0 = 0.4;
          q.v1 = 2.8;
          q.radius = 0.3;
          q.r = c.r;
          q.g = c.g;
          q.b = c.b;
          q.s0 = 0.025;
          q.s1 = 0.065;
          q.life = 0.7;
          q.turbulence = 8;
          ps.emit(q);
        }
        if (p.spark >= 0 && this.trails.sample(p.slot, Math.min(1, p.spark / p.trailLen), at)) {
          const k = Math.min(1, p.spark / p.trailLen);
          const q = _e.reset();
          q.count = 22 + k * 60;
          q.x = q.x2 = at.x;
          q.z = q.z2 = at.z;
          q.y = q.y2 = 0.3;
          q.v0 = 2;
          q.v1 = 9 + k * 9;
          q.r = 1;
          q.g = 0.2;
          q.b = 0.05;
          q.life = 0.45;
          q.gravity = 6;
          ps.emit(q);
          if (Math.random() < 0.3 + k * 0.4) {
            const a = Math.random() * 6.28, r = 0.7 + Math.random() * (1 + k);
            this.fx.bolt(at.x, 0.32, at.z, at.x + Math.cos(a) * r, 0.32, at.z + Math.sin(a) * r, 0.1, RED);
          }
        }
      }
    }
  }

  resize(w: number, h: number): void {
    this.sky.resize(w, h);
    this.rig.refit();
    if (this.menu) this.rig.hold(this.showcase.pose(this.engine.camera.aspect), 0);
  }

  render(): void {
    this.sky.update(this.engine.renderer);
    this.engine.render();
  }
}
