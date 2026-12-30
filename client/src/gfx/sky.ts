import { HalfFloatType, LinearFilter, Mesh, MeshBasicNodeMaterial, NodeMaterial, PlaneGeometry, QuadMesh, RenderTarget, type WebGPURenderer } from 'three/webgpu';
import { g } from './globals.ts';
import { cell4, fbm2, fbm3, noise2, noise3 } from './noise.ts';
import {
  Break, Fn, If, Loop, type N, abs, atan, cos, dot, exp, float, fract, fwidth, length, max, min, mix, normalize, positionGeometry, pow, sat,
  screenUV, sin, smoothstep, sqrt, step, texture, vec2, vec3, vec4,
} from './tsl.ts';

/** Screen position with y up, centred, height spanning -1..1. */
const view = (): N => vec2(screenUV.x.sub(0.5).mul(2).mul(g.aspect), float(0.5).sub(screenUV.y).mul(2));

const rotY = (v: N, a: N): N => vec3(v.x.mul(cos(a)).add(v.z.mul(sin(a))), v.y, v.z.mul(cos(a)).sub(v.x.mul(sin(a))));
const rotX = (v: N, a: N): N => vec3(v.x, v.y.mul(cos(a)).sub(v.z.mul(sin(a))), v.y.mul(sin(a)).add(v.z.mul(cos(a))));

/** Sphere seen head-on: xyz normal in the first three components, r^2 in w. */
const ball = (p: N, c: N, r: number): N => {
  const d = p.sub(c).div(r);
  const r2 = dot(d, d);
  return vec4(d, sqrt(max(r2.oneMinus(), 0)), r2);
};

const dustLane = (p: N, c1: N, c2: N, k: number): N => {
  const w = fbm2(p.mul(1.3).add(vec2(g.time.mul(0.004), 3)), 4);
  const n = fbm2(p.mul(2.1).add(w.mul(2.2)), 5);
  const lane = exp(abs(p.y.add(p.x.mul(0.45)).add(w.sub(0.5).mul(0.9))).mul(-1.7));
  return mix(c1, c2, n).mul(n.mul(n)).mul(lane).mul(k);
};

/** Level 1: a blue ocean world, mostly in night, with a scattering limb and city lights. */
function orbital(): N {
  return Fn(() => {
    const p = view().add(g.parallax.mul(0.02)).toVar();
    const col = vec3(0.004, 0.007, 0.016).add(dustLane(p, vec3(0.05, 0.09, 0.22), vec3(0.2, 0.24, 0.42), 0.5)).toVar();
    const c = vec2(0.95, -1.62);
    const R = 1.9;
    const s = ball(p, c, R).toVar();
    const light = normalize(vec3(-0.78, 0.52, 0.22));
    const rim = length(p.sub(c)).div(R);
    const day = sat(dot(normalize(vec3(p.sub(c), 0.35)), light).mul(1.4).add(0.25));
    // Air glow outside the disc: exponential falloff, coloured by path length.
    col.addAssign(mix(vec3(0.05, 0.22, 0.9), vec3(0.35, 0.72, 1), exp(rim.sub(1).mul(-26))).mul(exp(max(rim.sub(1), 0).mul(-15))).mul(day).mul(0.62));
    If(s.w.lessThan(1), () => {
      const n = s.xyz;
      const q = rotY(rotX(n, float(0.42)), g.time.mul(0.012)).toVar();
      const h = fbm3(q.mul(2.3).add(4.2), 5).toVar();
      const land = smoothstep(0.5, 0.56, h);
      const swirl = fbm3(q.mul(3.1).add(vec3(g.time.mul(0.01), 0, 7)), 3);
      const cloud = smoothstep(0.48, 0.78, fbm3(q.mul(vec3(3.2, 6.4, 3.2)).add(swirl.mul(1.9)), 5));
      const nl = dot(n, light);
      const lit = smoothstep(-0.12, 0.55, nl);
      const sea = mix(vec3(0.006, 0.035, 0.12), vec3(0.015, 0.14, 0.3), smoothstep(0.35, 0.5, h));
      const ground = mix(vec3(0.05, 0.09, 0.08), vec3(0.2, 0.17, 0.13), smoothstep(0.55, 0.72, h));
      const surface = mix(sea, ground, land).toVar();
      const spec = pow(sat(dot(normalize(light.add(vec3(0, 0, 1))), n)), 60).mul(land.oneMinus()).mul(0.5);
      surface.assign(mix(surface, vec3(0.62, 0.7, 0.82), cloud.mul(0.85)));
      const dusk = smoothstep(-0.1, 0.06, nl).mul(smoothstep(0.3, 0.05, nl));
      const night = smoothstep(0.02, -0.2, nl);
      const grid = noise3(q.mul(46));
      const city = smoothstep(0.7, 0.95, grid).mul(smoothstep(0.5, 0.62, noise3(q.mul(9)))).mul(land).mul(cloud.oneMinus()).mul(night);
      const fres = pow(s.z.oneMinus(), 2.6);
      const out = surface.mul(lit).mul(0.42).add(spec.mul(lit))
        .add(vec3(1, 0.42, 0.16).mul(dusk).mul(0.09))
        .add(vec3(1, 0.62, 0.26).mul(city).mul(0.85))
        .add(vec3(0.12, 0.42, 1).mul(fres).mul(sat(nl.add(0.35))).mul(0.95));
      const edge = smoothstep(1, 0.985, s.w);
      col.assign(mix(col, out, edge));
    });
    return vec4(col, 1);
  })();
}

/** Level 2: a slab of gas, ray-marched front to back with its own light sources. */
function nebula(steps: number): N {
  return Fn(() => {
    const p = view().toVar();
    const col = vec3(0).toVar();
    const trans = float(1).toVar();
    const dir = normalize(vec3(p.mul(0.62), 1));
    const jitter = cell4(screenUV.mul(vec2(911, 577))).x.mul(0.55);
    Loop(steps, ({ i }: N) => {
      const d = float(i).add(jitter).mul(2.6 / steps).add(0.7);
      const q = dir.mul(d).add(vec3(g.time.mul(0.008), g.time.mul(0.004), 0)).add(vec3(g.parallax.mul(0.05), 0));
      const warp = noise3(q.mul(1.7)).sub(0.5).mul(1.1);
      const n = fbm3(q.mul(1.9).add(warp), 4);
      const dens = smoothstep(0.44, 0.78, n).mul(2.1);
      // Two embedded young stars light the gas from inside.
      const l1 = exp(length(q.sub(vec3(-0.9, 0.5, 1.7))).mul(-2.1));
      const l2 = exp(length(q.sub(vec3(1.25, -0.55, 2.1))).mul(-1.9));
      const hue = noise3(q.mul(0.9).add(9));
      const gas = mix(vec3(0.2, 0.05, 0.62), vec3(0.78, 0.09, 0.5), hue).mul(0.32)
        .add(vec3(1, 0.35, 0.82).mul(l1.mul(1.8)))
        .add(vec3(0.2, 0.55, 1).mul(l2.mul(1.7)));
      const a = sat(dens.mul(2.6 / steps).mul(1.5));
      col.addAssign(gas.mul(a).mul(trans));
      trans.mulAssign(a.oneMinus());
      If(trans.lessThan(0.03), () => Break());
    });
    const back = vec3(0.012, 0.006, 0.03).add(dustLane(p, vec3(0.1, 0.05, 0.3), vec3(0.35, 0.15, 0.5), 0.4));
    return vec4(col.mul(0.5).add(back.mul(trans)), 1);
  })();
}

/** Level 3: warm dust, a ringed giant and the haze that hides the mining rigs. */
function belt(): N {
  return Fn(() => {
    const p = view().add(g.parallax.mul(0.02)).toVar();
    const col = vec3(0.007, 0.007, 0.01).add(dustLane(p, vec3(0.16, 0.08, 0.04), vec3(0.34, 0.24, 0.17), 0.62)).toVar();
    const c = vec2(-1.28, 0.62);
    const R = 0.62;
    const light = normalize(vec3(0.72, 0.42, 0.55));
    const s = ball(p, c, R).toVar();
    // Rings live on a tilted plane; solve for the plane point under this pixel.
    const d = p.sub(c);
    const ca = Math.cos(-0.42), sa = Math.sin(-0.42);
    const e = vec2(d.x.mul(ca).sub(d.y.mul(sa)), d.x.mul(sa).add(d.y.mul(ca)));
    const rr = length(vec2(e.x, e.y.mul(3.4))).div(R);
    const bands = noise2(vec2(rr.mul(42), 4)).mul(0.6).add(noise2(vec2(rr.mul(130), 9)).mul(0.4));
    const gap = smoothstep(0.02, 0.045, abs(rr.sub(1.86)));
    const ring = smoothstep(1.32, 1.42, rr).mul(smoothstep(2.35, 2.2, rr)).mul(bands.mul(0.75).add(0.2)).mul(gap).toVar();
    const shade = smoothstep(0.9, 1.15, length(d.add(vec2(0.42, 0.24))).div(R));
    const ringCol = mix(vec3(0.42, 0.31, 0.22), vec3(0.62, 0.55, 0.47), bands).mul(ring).mul(shade.mul(0.85).add(0.1));
    const behind = step(0, e.y);
    col.addAssign(ringCol.mul(behind).mul(0.62));
    If(s.w.lessThan(1), () => {
      const n = s.xyz;
      const t = vec3(n.x.mul(ca).sub(n.y.mul(sa)), n.x.mul(sa).add(n.y.mul(ca)), n.z);
      const flow = noise3(vec3(t.x.mul(3).add(g.time.mul(0.02)), t.y.mul(9), t.z.mul(3))).sub(0.5).mul(0.12);
      const lat = t.y.add(flow);
      const stripes = noise2(vec2(lat.mul(11), 2)).mul(0.65).add(noise2(vec2(lat.mul(31), 7)).mul(0.35));
      const base = mix(vec3(0.34, 0.17, 0.09), vec3(0.72, 0.56, 0.38), stripes);
      const lit = smoothstep(-0.08, 0.8, dot(n, light));
      const fres = pow(s.z.oneMinus(), 3);
      col.assign(mix(col, base.mul(lit).mul(0.5).add(vec3(0.9, 0.55, 0.3).mul(fres).mul(lit).mul(0.3)), smoothstep(1, 0.97, s.w)));
    });
    col.addAssign(ringCol.mul(behind.oneMinus()).mul(0.62));
    return vec4(col, 1);
  })();
}

/** Level 4: a giant star filling one side, with granulation, prominences and streaming corona. */
function solar(oct: number): N {
  return Fn(() => {
    const p = view().toVar();
    const c = vec2(-1.55, -1.25);
    const R = 1.42;
    const d = p.sub(c).toVar();
    const r = length(d).div(R).toVar();
    const a = atan(d.y, d.x);
    const t = g.time;
    const col = vec3(0.016, 0.006, 0.004).toVar();
    // Corona: polar noise streaming outwards.
    const ray = noise2(vec2(a.mul(9), r.mul(1.5).sub(t.mul(0.12)))).mul(0.6).add(noise2(vec2(a.mul(27), r.mul(3).sub(t.mul(0.24)))).mul(0.4));
    const fall = exp(max(r.sub(1), 0).mul(-2.9));
    col.addAssign(mix(vec3(0.9, 0.18, 0.03), vec3(1, 0.55, 0.16), fall).mul(fall).mul(ray.mul(0.75).add(0.35)).mul(0.62));
    // Prominences: loops of plasma pinned to the limb.
    const wob = fbm2(vec2(a.mul(5).add(t.mul(0.03)), r.mul(4).sub(t.mul(0.09))), oct);
    const lick = smoothstep(0.5, 0.86, wob).mul(smoothstep(1.34, 1.0, r)).mul(step(0.985, r));
    col.addAssign(vec3(1.5, 0.42, 0.08).mul(lick).mul(1.3));
    If(r.lessThan(1), () => {
      const z = sqrt(max(r.mul(r).oneMinus(), 0));
      const n = vec3(d.div(R), z);
      const q = rotY(n, t.mul(0.01)).toVar();
      const warp = fbm3(q.mul(3.2).add(t.mul(0.03)), 3);
      const cells = fbm3(q.mul(9).add(warp.mul(3)).add(vec3(0, t.mul(0.05), 0)), oct).toVar();
      const veins = smoothstep(0.42, 0.62, cells);
      const spots = smoothstep(0.7, 0.8, noise3(q.mul(3.6).add(2)));
      const heat = mix(vec3(0.62, 0.09, 0.012), vec3(1.5, 0.62, 0.15), veins).toVar();
      heat.assign(mix(heat, vec3(0.1, 0.012, 0.004), spots.mul(0.8)));
      const limb = pow(z.oneMinus(), 2).mul(0.9);
      col.assign(mix(col, heat.mul(0.46).add(vec3(1.4, 0.5, 0.12).mul(limb)), smoothstep(1, 0.992, r)));
    });
    // Drifting plasma sheets in front.
    const sheet = fbm2(p.mul(vec2(1.4, 3)).add(vec2(t.mul(-0.05), t.mul(0.012))).add(ray.mul(0.4)), 4);
    col.addAssign(vec3(0.85, 0.2, 0.05).mul(smoothstep(0.52, 0.86, sheet)).mul(0.13));
    return vec4(col, 1);
  })();
}

/** Level 5: light bent around a singularity, integrated per pixel through a glowing disk. */
function blackHole(steps: number): N {
  return Fn(() => {
    const p = view().toVar();
    const t = g.time;
    const c = vec2(1.0, 0.6);
    const tilt = float(1.17);
    const roll = -0.38;
    const q0 = p.sub(c);
    const q = vec2(q0.x.mul(Math.cos(roll)).sub(q0.y.mul(Math.sin(roll))), q0.x.mul(Math.sin(roll)).add(q0.y.mul(Math.cos(roll))));
    const pos = rotX(vec3(0, 0, -11), tilt.sub(Math.PI / 2)).toVar();
    const vel = rotX(normalize(vec3(q.mul(0.5), 1)), tilt.sub(Math.PI / 2)).toVar();
    const col = vec3(0).toVar();
    const trans = float(1).toVar();
    const hv = vec3(pos.y.mul(vel.z).sub(pos.z.mul(vel.y)), pos.z.mul(vel.x).sub(pos.x.mul(vel.z)), pos.x.mul(vel.y).sub(pos.y.mul(vel.x)));
    const h2 = dot(hv, hv);
    Loop(steps, () => {
      const r2 = dot(pos, pos).toVar();
      const r = sqrt(r2);
      const h = min(max(r.sub(0.8).mul(0.2), 0.05), 0.75);
      const before = pos.y.toVar();
      vel.addAssign(pos.mul(h2.mul(-1.5).div(r2.mul(r2).mul(r))).mul(h));
      pos.addAssign(vel.mul(h));
      If(r.lessThan(0.98), () => {
        trans.assign(0);
        Break();
      });
      If(before.mul(pos.y).lessThan(0), () => {
        // Step back to the exact point where the ray pierced the disk plane.
        const hit = pos.sub(vel.mul(h).mul(pos.y.div(pos.y.sub(before)))).toVar();
        const rd = length(hit.xz).toVar();
        const ang = atan(hit.z, hit.x);
        // Inner gas laps the outer gas. Two staggered phases keep the shear from winding up forever.
        const gasAt = (phase: N) => {
          const a = ang.add(phase.sub(0.5).mul(26).div(pow(max(rd, 0.5), 1.5)));
          return noise3(vec3(cos(a).mul(2.6), sin(a).mul(2.6), rd.mul(3.1))).mul(0.55).add(noise3(vec3(cos(a).mul(6.5), sin(a).mul(6.5), rd.mul(8.5))).mul(0.45));
        };
        const ph = fract(t.div(24));
        const swirl = mix(gasAt(fract(ph.add(0.5))), gasAt(ph), abs(ph.mul(2).sub(1)).oneMinus());
        const body = smoothstep(2.0, 2.7, rd).mul(smoothstep(8.2, 3.6, rd));
        const dens = sat(body.mul(swirl.mul(1.5).add(0.12)));
        // Doppler beaming: the side turning towards us burns brighter and bluer.
        const beam = float(1).add(dot(normalize(vec3(hit.z.negate(), 0, hit.x)), normalize(vel)).mul(-0.62));
        const temp = smoothstep(7, 2.1, rd);
        const glowC = mix(vec3(0.85, 0.13, 0.02), vec3(1, 0.72, 0.42), temp).mul(pow(beam, 3)).mul(temp.mul(1.7).add(0.24));
        col.addAssign(glowC.mul(dens).mul(trans));
        trans.mulAssign(dens.mul(0.78).oneMinus());
      });
      If(r.greaterThan(16).or(trans.lessThan(0.02)), () => Break());
    });
    // The bent ray samples a starfield and faint violet gas behind the hole.
    const sky = normalize(vel);
    const suv = vec2(atan(sky.z, sky.x).mul(8), sky.y.mul(14));
    const st = cell4(suv.mul(9));
    const sp = length(fract(suv.mul(9)).sub(st.yz.mul(0.6).add(0.2)));
    const star = smoothstep(0.14, 0, sp).mul(step(0.86, st.x)).mul(st.w);
    const gas = fbm3(sky.mul(2.4).add(5), 4);
    const back = vec3(0.10, 0.05, 0.24).mul(gas.mul(gas)).mul(0.5).add(vec3(0.8, 0.86, 1).mul(star).mul(0.7));
    return vec4(col.mul(0.5).add(back.mul(trans)), 1);
  })();
}

const SKIES = [orbital, () => nebula(20), belt, () => solar(4), () => blackHole(54)];
const SKIES_FAST = [orbital, () => nebula(7), belt, () => solar(3), () => blackHole(30)];

/**
 * The backdrop. The costly part renders to a small target; stars and the occasional
 * meteor are added at full resolution so they stay needle-sharp.
 */
export class Sky {
  readonly mesh: Mesh;
  private target = new RenderTarget(16, 16, { type: HalfFloatType, depthBuffer: false });
  private quad: QuadMesh;
  private materials = new Map<string, NodeMaterial>();
  private frame = 0;
  private fast = false;
  private level = -1;
  scale = 0.4;
  private w = 1;
  private h = 1;

  constructor() {
    this.target.texture.minFilter = this.target.texture.magFilter = LinearFilter;
    this.target.texture.generateMipmaps = false;
    this.quad = new QuadMesh(new NodeMaterial());

    const m = new MeshBasicNodeMaterial() as MeshBasicNodeMaterial & { emissiveNode: N };
    m.vertexNode = vec4(positionGeometry.xy.mul(2), 1, 1);
    const base = texture(this.target.texture, screenUV).rgb;
    m.colorNode = Fn(() => {
      const p = view();
      const col = base.toVar();
      const dim = smoothstep(0.35, 0.05, max(base.r, max(base.g, base.b)));
      for (let i = 0; i < 3; i++) {
        const k = [7, 13, 24][i];
        const q = p.add(g.parallax.mul([0.05, 0.03, 0.015][i])).mul(k).add(i * 37.3);
        const id = cell4(q);
        const at = id.yz.mul(0.8).add(0.1);
        const d = length(fract(q).sub(at));
        const px = fwidth(q.x);
        const tw = sin(g.time.mul(id.w.mul(3).add(0.6)).add(id.x.mul(40))).mul(0.3).add(0.7);
        const on = step([0.86, 0.8, 0.72][i], id.x);
        const size = px.mul(id.w.mul(id.w).mul(0.95).add(0.5));
        const tint = mix(vec3(0.6, 0.76, 1), vec3(1, 0.86, 0.68), id.z);
        col.addAssign(tint.mul(smoothstep(size.mul(1.6), 0, d)).mul(on).mul(tw).mul(id.w.mul(id.w).mul(0.95).add(0.1)).mul(dim));
      }
      // One meteor every few seconds on a random chord.
      const slot = g.time.div(6.5);
      const rnd = cell4(vec2(slot.floor(), 91));
      const life = fract(slot).mul(6.5);
      const dir = normalize(vec2(rnd.x.mul(1.6).sub(0.8), rnd.y.mul(-0.7).sub(0.25)));
      const head = vec2(rnd.z.sub(0.5).mul(3.4), rnd.w.mul(0.9).add(0.3)).add(dir.mul(life.mul(2.6)));
      const rel = p.sub(head);
      const along = dot(rel, dir.negate());
      const off = abs(rel.x.mul(dir.y).sub(rel.y.mul(dir.x)));
      const tail = smoothstep(0.5, 0, along).mul(step(0, along)).mul(smoothstep(0.0045, 0, off)).mul(smoothstep(0.75, 0.2, life));
      col.addAssign(vec3(0.75, 0.9, 1).mul(tail).mul(dim.mul(1.3)));
      return vec4(col, 1);
    })();
    m.emissiveNode = max(base.sub(0.55), 0).mul(0.42);
    m.depthTest = false;
    m.depthWrite = false;
    this.mesh = new Mesh(new PlaneGeometry(1, 1), m);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -1000;
  }

  configure(quality: 0 | 1 | 2, volumetrics: boolean): void {
    this.scale = [0.25, 0.42, 0.6][quality];
    this.fast = quality === 0 || !volumetrics;
    this.resize(this.w, this.h);
    if (this.level >= 0) this.setLevel(this.level);
  }

  resize(w: number, h: number): void {
    this.w = w;
    this.h = h;
    this.target.setSize(Math.max(8, Math.round(w * this.scale)), Math.max(8, Math.round(h * this.scale)));
  }

  setLevel(level: number): void {
    this.level = level;
    const key = `${level}:${this.fast}`;
    let m = this.materials.get(key);
    if (!m) {
      m = new NodeMaterial();
      m.fragmentNode = (this.fast ? SKIES_FAST : SKIES)[level]();
      m.depthTest = m.depthWrite = false;
      this.materials.set(key, m);
    }
    this.quad.material = m;
    this.frame = 0;
  }

  /** Slow-moving scenery does not need 120 updates a second. */
  update(renderer: WebGPURenderer, force = false): void {
    if (this.level < 0 || (this.frame++ % 2 !== 0 && !force)) return;
    const prev = renderer.getRenderTarget();
    const mrt = renderer.getMRT();
    renderer.setMRT(null);
    renderer.setRenderTarget(this.target);
    this.quad.render(renderer);
    renderer.setRenderTarget(prev);
    renderer.setMRT(mrt);
  }
}
