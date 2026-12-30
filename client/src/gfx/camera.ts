import { PerspectiveCamera, Vector3 } from 'three/webgpu';
import { ARENA_H, ARENA_W } from './space.ts';

interface Key {
  t: number;
  pos: Vector3;
  look: Vector3;
}
const TILT = (10 * Math.PI) / 180;
const FRAME = 1.95;

/**
 * The gameplay pose is solved so the whole arena is always framed, whatever the aspect
 * ratio. Cinematics are splines that always end on that pose; shake is added on top and
 * never feeds back into the pose itself.
 */
export class CameraRig {
  readonly game = { pos: new Vector3(), look: new Vector3() };
  private pos = new Vector3(0, 40, 30);
  private look = new Vector3();
  private keys: Key[] | null = null;
  private t = 0;
  private trauma = 0;
  shakeScale = 1;
  private anchor: { pos: Vector3; look: Vector3 } | null = null;
  private easeIn = 1;
  private from = { pos: new Vector3(), look: new Vector3() };
  private hud = { top: 0.1, bottom: 0.09 };

  constructor(readonly cam: PerspectiveCamera) {}

  /** Fit the arena between the HUD strips. Margins are fractions of the screen height. */
  frame(top: number, bottom: number): void {
    this.hud = { top, bottom };
    const c = new PerspectiveCamera(this.cam.fov, this.cam.aspect, 1, 400);
    const x = ARENA_W / 2 + FRAME, z = ARENA_H / 2 + FRAME;
    // The far rim stands proud of the floor, so it is measured at its top edge.
    const pts = [new Vector3(-x, 0.9, -z), new Vector3(x, 0.9, -z), new Vector3(-x, 0, z), new Vector3(x, 0, z)];
    const yTop = 1 - top * 2, yBot = -1 + bottom * 2;
    let dist = 60, off = 0;
    const v = new Vector3();
    for (let i = 0; i < 24; i++) {
      c.position.set(0, Math.cos(TILT) * dist, Math.sin(TILT) * dist + off);
      c.lookAt(0, 0, off);
      c.updateMatrixWorld();
      let mx = 0, hi = -9, lo = 9;
      for (const p of pts) {
        v.copy(p).project(c);
        mx = Math.max(mx, Math.abs(v.x));
        hi = Math.max(hi, v.y);
        lo = Math.min(lo, v.y);
      }
      const k = Math.max(mx / 0.985, (hi - lo) / (yTop - yBot));
      dist *= k;
      // Centre vertically inside the usable band.
      off += ((yTop + yBot) / 2 - (hi + lo) / 2) * dist * Math.tan((this.cam.fov * Math.PI) / 360) * 0.9;
    }
    this.game.pos.set(0, Math.cos(TILT) * dist, Math.sin(TILT) * dist + off);
    this.game.look.set(0, 0, off);
  }

  refit(): void {
    this.frame(this.hud.top, this.hud.bottom);
  }

  shake(amount: number): void {
    this.trauma = Math.min(1, this.trauma + amount);
  }

  /** Hold a fixed pose (menus, victory). `null` returns to gameplay framing. */
  hold(pose: { pos: Vector3; look: Vector3 } | null, seconds = 1.6): void {
    this.keys = null;
    this.anchor = pose;
    this.from.pos.copy(this.pos);
    this.from.look.copy(this.look);
    this.easeIn = seconds > 0 ? 0 : 1;
    this.rate = seconds > 0 ? 1 / seconds : 1;
  }
  private rate = 1;

  get cinematic(): boolean {
    return this.keys !== null;
  }

  /** Sweep over the platform, meet the boss, settle into the gameplay view. */
  intro(seconds: number, final: boolean, bx: number, bz: number): void {
    const k: Key[] = [{ t: 0, pos: this.pos.clone(), look: this.look.clone() }];
    const p = (t: number, x: number, y: number, z: number, lx: number, ly: number, lz: number) => k.push({ t: t * seconds, pos: new Vector3(x, y, z), look: new Vector3(lx, ly, lz) });
    if (final) {
      p(0.2, -34, 26, 34, 4, -2, -8);
      p(0.42, 20, 9, 22, 2, 1, 0);
      p(0.62, bx + 5.5, 4.2, bz + 7.5, bx, 1.2, bz);
      p(0.78, bx - 3.5, 6.8, bz + 8, bx, 0.8, bz);
    } else {
      p(0.24, -26, 13, 25, -4, 0, 2);
      p(0.5, bx - 5, 5.5, bz + 8.5, bx, 0.8, bz);
      p(0.72, bx + 3.2, 6.8, bz + 8, bx, 0.6, bz);
    }
    k.push({ t: seconds, pos: this.game.pos, look: this.game.look });
    this.keys = k;
    this.t = 0;
    this.anchor = null;
  }

  /** Cut the cinematic short; the camera glides home instead of snapping. */
  skip(): void {
    if (this.keys) this.hold(null, 0.55);
  }

  /** Lean towards something briefly, e.g. a dying boss. */
  focus(x: number, z: number, amount: number, seconds: number): void {
    const pos = this.game.pos.clone().lerp(new Vector3(x, 0, z), amount);
    pos.z += amount * 9;
    const look = this.game.look.clone().lerp(new Vector3(x, 0, z), Math.min(1, amount * 2));
    this.hold({ pos, look }, seconds);
  }

  update(dt: number, t: number): void {
    if (this.keys) {
      this.t += dt;
      const k = this.keys;
      if (this.t >= k[k.length - 1].t) {
        this.keys = null;
        this.easeIn = 1;
      } else {
        let i = 0;
        while (i + 2 < k.length && k[i + 1].t <= this.t) i++;
        const a = k[Math.max(0, i - 1)], b = k[i], c = k[i + 1], d = k[Math.min(k.length - 1, i + 2)];
        const u = (this.t - b.t) / (c.t - b.t);
        // Ease only the ends so the flight itself never stalls between keys.
        const last = i + 2 >= k.length;
        const e = i === 0 ? u * u * (1.6 - 0.6 * u) : last ? 1 - Math.pow(1 - u, 2.4) : u;
        spline(this.pos, a.pos, b.pos, c.pos, d.pos, e);
        // In portrait the gameplay pose is so high that the curve would swing below the floor first.
        this.pos.y = Math.max(this.pos.y, Math.min(b.pos.y, c.pos.y) - 0.6);
        spline(this.look, a.look, b.look, c.look, d.look, e);
      }
    }
    if (!this.keys) {
      const goal = this.anchor ?? this.game;
      this.easeIn = Math.min(1, this.easeIn + dt * this.rate);
      const e = this.easeIn < 0.5 ? 4 * this.easeIn ** 3 : 1 - Math.pow(-2 * this.easeIn + 2, 3) / 2;
      this.pos.lerpVectors(this.from.pos, goal.pos, e);
      this.look.lerpVectors(this.from.look, goal.look, e);
    }
    this.cam.position.copy(this.pos);
    this.trauma = Math.max(0, this.trauma - dt * 1.7);
    this.cam.lookAt(this.look);
    if (this.trauma > 0 && this.shakeScale > 0) {
      const s = this.trauma * this.trauma * this.shakeScale;
      this.cam.position.x += Math.sin(t * 47) * s * 0.34;
      this.cam.position.z += Math.sin(t * 53 + 2) * s * 0.34;
      this.cam.rotation.z += Math.sin(t * 41 + 1) * s * 0.0045;
    }
    this.cam.updateMatrixWorld();
  }
}

function spline(out: Vector3, a: Vector3, b: Vector3, c: Vector3, d: Vector3, t: number): void {
  const t2 = t * t, t3 = t2 * t;
  const f = (p: number, q: number, r: number, s: number) => 0.5 * (2 * q + (r - p) * t + (2 * p - 5 * q + 4 * r - s) * t2 + (3 * q - p - 3 * r + s) * t3);
  out.set(f(a.x, b.x, c.x, d.x), f(a.y, b.y, c.y, d.y), f(a.z, b.z, c.z, d.z));
}
