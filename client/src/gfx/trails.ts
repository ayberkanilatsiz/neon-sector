import { BufferGeometry, DynamicDrawUsage, InstancedBufferAttribute, Mesh, PlaneGeometry } from 'three/webgpu';
import { MAX_TRAIL_POINTS, type View } from '../game/view.ts';
import { g, ownerColors } from './globals.ts';
import { energyMaterial } from './materials.ts';
import { noise2 } from './noise.ts';
import { CELL, wx, wz } from './space.ts';
import { Fn, type N, abs, attribute, clamp, exp, float, floor, int, length, max, mix, positionGeometry, pow, sat, sin, smoothstep, step, varying, vec2, vec3 } from './tsl.ts';

const CAP = MAX_TRAIL_POINTS * 4 * 2;
const REACH = 1.25;

/**
 * Plasma cutting lines. Every straight run is one instanced quad evaluating a capsule
 * distance field; pieces are merged with MAX blending so corners never double up.
 * One draw call covers all players plus the collapsing ghosts of finished cuts.
 */
export class Trails {
  readonly mesh: Mesh & { count: number };
  private seg = new InstancedBufferAttribute(new Float32Array(CAP * 4), 4);
  /** start length, owner, spark position (or -1), life of a ghost (1 = live). */
  private info = new InstancedBufferAttribute(new Float32Array(CAP * 4), 4);
  /** total length, danger, unused, unused */
  private more = new InstancedBufferAttribute(new Float32Array(CAP * 2), 2);
  private n = 0;
  private ghosts = Array.from({ length: 8 }, () => ({ pts: new Float32Array(MAX_TRAIL_POINTS * 2), n: 0, owner: 1, life: 0, len: 0 }));
  private last = Array.from({ length: 4 }, () => ({ pts: new Float32Array(MAX_TRAIL_POINTS * 2), n: 0, len: 0 }));

  constructor() {
    const geo = new PlaneGeometry(1, 1).rotateX(-Math.PI / 2) as BufferGeometry;
    this.seg.setUsage(DynamicDrawUsage);
    this.info.setUsage(DynamicDrawUsage);
    this.more.setUsage(DynamicDrawUsage);
    geo.setAttribute('aSeg', this.seg);
    geo.setAttribute('aInfo', this.info);
    geo.setAttribute('aMore', this.more);

    const seg: N = attribute('aSeg', 'vec4');
    const info: N = varying(attribute('aInfo', 'vec4'));
    const more: N = varying(attribute('aMore', 'vec2'));
    const d = seg.zw.sub(seg.xy);
    const len = max(length(d), 0.0001);
    const dir = d.div(len);
    const nrm = vec2(dir.y.negate(), dir.x);
    const along = positionGeometry.x.add(0.5).mul(len.add(REACH * 2)).sub(REACH);
    const across = positionGeometry.z.mul(REACH * 2);
    const at = seg.xy.add(dir.mul(along)).add(nrm.mul(across));
    const vAlong = varying(along);
    const vAcross = varying(across);
    const vLen = varying(len);

    const value = Fn(() => {
      const t = g.time;
      const c = ownerColors.element(int(info.y.add(0.5))).rgb.toVar();
      const over = max(max(vAlong.negate(), vAlong.sub(vLen)), 0);
      const d = length(vec2(over, vAcross)).toVar();
      const s = info.x.add(clamp(vAlong, 0, vLen)).toVar();
      const life = info.w;
      const live = step(0.999, life);
      const toShip = more.x.sub(s);

      // Electromagnetic jitter of the plasma body.
      const wob = noise2(vec2(s.mul(3.4).sub(t.mul(5)), t.mul(7))).sub(0.5).mul(0.11);
      const db = length(vec2(over, vAcross.add(wob)));
      const pulse = pow(sin(s.mul(1.7).sub(t.mul(11))).mul(0.5).add(0.5), 5);
      const core = exp(pow(d.div(0.03), 2).negate());
      const body = exp(db.mul(-9.5)).mul(noise2(vec2(s.mul(8).sub(t.mul(14)), vAcross.mul(13).add(t.mul(3)))).mul(0.9).add(0.55));

      // Two arcs that jump to a new path several times a second.
      const arcs = float(0).toVar();
      for (let i = 0; i < 2; i++) {
        const tick = floor(t.mul(15 + i * 6)).mul(7.31);
        const off = noise2(vec2(s.mul(3.1).add(i * 40), tick)).sub(0.5).mul(0.95).add(noise2(vec2(s.mul(11), tick.add(5))).sub(0.5).mul(0.26));
        const on = smoothstep(0.5, 0.72, noise2(vec2(s.mul(0.75).sub(t.mul(3.4 + i * 2)), 13.7 * (i + 1))));
        arcs.addAssign(smoothstep(0.03, 0, abs(vAcross.sub(off))).mul(on).mul(step(over, 0.01)));
      }
      const halo = exp(d.mul(-2.5)).mul(0.26).mul(sin(t.mul(5).add(s)).mul(0.2).add(0.85));

      // Danger creeps through the whole line as the spark closes in.
      const danger = more.y;
      const hot = mix(c, vec3(1, 0.07, 0.02), sat(danger.mul(1.25)).mul(step(0, info.z)));
      const out = hot.mul(body.mul(1.5).add(halo.mul(0.8)).add(pulse.mul(body).mul(1.4))).toVar();
      out.addAssign(mix(vec3(1), hot, 0.18).mul(core.mul(2.6)));
      out.addAssign(mix(hot, vec3(1), 0.45).mul(arcs.mul(2.1)));
      out.addAssign(hot.mul(exp(toShip.mul(-1.6)).mul(exp(d.mul(-4))).mul(1.2)));

      // The spark: a white-red knot dragging a burnt, flickering wake.
      const ds = s.sub(info.z);
      const has = step(0, info.z).mul(live);
      const wake = has.mul(smoothstep(0.1, -0.1, ds));
      const crackle = noise2(vec2(s.mul(6), t.mul(26)));
      out.assign(mix(out, vec3(1, 0.1, 0.02).mul(body.mul(crackle).mul(1.7).add(core.mul(crackle).mul(1.5))), wake.mul(0.92)));
      const knot = exp(length(vec2(ds.mul(0.8), vAcross)).mul(-5.2)).mul(has);
      const burst = smoothstep(0.045, 0, abs(vAcross.sub(noise2(vec2(ds.mul(5), floor(t.mul(30)).mul(3.3))).sub(0.5).mul(1.5)))).mul(exp(abs(ds).mul(-2.4))).mul(has);
      out.addAssign(vec3(1, 0.24, 0.07).mul(knot.mul(6).mul(danger.mul(0.9).add(0.7))));
      out.addAssign(vec3(1, 0.8, 0.7).mul(exp(length(vec2(ds, vAcross)).mul(-14)).mul(has).mul(9)));
      out.addAssign(vec3(1, 0.5, 0.35).mul(burst.mul(3.5)));

      // Ghost of a completed cut: collapses to a white wire, then is gone.
      const wire = exp(pow(d.div(life.mul(0.12).add(0.012)), 2).negate()).mul(life);
      const ghost = mix(c, vec3(1), 0.7).mul(wire.mul(6)).add(c.mul(exp(d.mul(-2)).mul(life).mul(0.8)));
      return mix(ghost, out, live);
    });
    const m = energyMaterial(value(), { max: true });
    m.positionNode = vec3(at.x, 0.24, at.y);
    this.mesh = new Mesh(geo, m) as unknown as Mesh & { count: number };
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 12;
    this.mesh.count = 0;
  }

  /** A cut closed: let its line collapse into the new border. */
  collapse(slot: number): void {
    const src = this.last[slot];
    if (src.n < 2) return;
    let g0 = this.ghosts[0];
    for (const q of this.ghosts) if (q.life < g0.life) g0 = q;
    g0.pts.set(src.pts.subarray(0, src.n * 2));
    g0.n = src.n;
    g0.owner = slot + 1;
    g0.life = 0.998;
    g0.len = src.len;
    src.n = 0;
  }

  /** Visit the straight runs of the most recent trail of a slot, in world space. */
  runs(slot: number, visit: (x0: number, z0: number, x1: number, z1: number, length: number) => void): void {
    const src = this.last[slot];
    for (let i = 0; i + 1 < src.n; i++) {
      const x0 = wx(src.pts[i * 2]), z0 = wz(src.pts[i * 2 + 1]), x1 = wx(src.pts[i * 2 + 2]), z1 = wz(src.pts[i * 2 + 3]);
      visit(x0, z0, x1, z1, Math.hypot(x1 - x0, z1 - z0));
    }
  }

  /** Point along the most recent trail of a slot, `f` in 0..1, in world space. */
  sample(slot: number, f: number, out: { x: number; z: number }): boolean {
    const src = this.last[slot];
    if (src.n < 2) return false;
    let left = f * src.len;
    for (let i = 0; i + 1 < src.n; i++) {
      const ax = src.pts[i * 2], ay = src.pts[i * 2 + 1], bx = src.pts[i * 2 + 2], by = src.pts[i * 2 + 3];
      const l = Math.abs(bx - ax) + Math.abs(by - ay);
      if (left <= l || i + 2 === src.n) {
        const k = l > 0 ? Math.min(1, left / l) : 0;
        out.x = wx(ax + (bx - ax) * k);
        out.z = wz(ay + (by - ay) * k);
        return true;
      }
      left -= l;
    }
    return false;
  }

  private push(pts: Float32Array, count: number, owner: number, spark: number, life: number, total: number, danger: number): void {
    let s = 0;
    for (let i = 0; i + 1 < count && this.n < CAP; i++) {
      const ax = pts[i * 2], ay = pts[i * 2 + 1], bx = pts[i * 2 + 2], by = pts[i * 2 + 3];
      const l = Math.hypot(bx - ax, by - ay) * CELL;
      const o = this.n * 4;
      const sg = this.seg.array, inf = this.info.array;
      sg[o] = wx(ax);
      sg[o + 1] = wz(ay);
      sg[o + 2] = wx(bx);
      sg[o + 3] = wz(by);
      inf[o] = s;
      inf[o + 1] = owner;
      inf[o + 2] = spark;
      inf[o + 3] = life;
      this.more.array[this.n * 2] = total * CELL;
      this.more.array[this.n * 2 + 1] = danger;
      s += l;
      this.n++;
    }
  }

  update(view: View, dt: number): void {
    this.n = 0;
    for (const p of view.players) {
      if (!p.active || !p.alive || !p.cutting || p.trailN < 2) continue;
      const danger = p.spark >= 0 ? Math.min(1, p.spark / Math.max(1, p.trailLen)) : 0;
      this.push(p.trail, p.trailN, p.slot + 1, p.spark >= 0 ? p.spark * CELL : -1, 1, p.trailLen, danger);
      const l = this.last[p.slot];
      l.pts.set(p.trail.subarray(0, p.trailN * 2));
      l.n = p.trailN;
      l.len = p.trailLen;
    }
    for (const q of this.ghosts) {
      if (q.life <= 0) continue;
      q.life -= dt * 2.6;
      if (q.life > 0) this.push(q.pts, q.n, q.owner, -1, q.life, q.len, 0);
    }
    this.mesh.count = this.n;
    this.mesh.visible = this.n > 0;
    if (this.n > 0) {
      for (const [a, k] of [[this.seg, 4], [this.info, 4], [this.more, 2]] as const) {
        a.clearUpdateRanges();
        a.addUpdateRange(0, this.n * k);
        a.needsUpdate = true;
      }
    }
  }
}
