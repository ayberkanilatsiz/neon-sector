import {
  AdditiveBlending, BufferGeometry, Color, InstancedBufferAttribute, Mesh, MeshStandardNodeMaterial, NodeMaterial, PlaneGeometry, type Scene,
} from 'three/webgpu';
import { g } from './globals.ts';
import { Kit, M } from './kit.ts';
import { energyMaterial, hullMaterial } from './materials.ts';
import { noise2 } from './noise.ts';
import {
  Fn, type N, abs, attribute, cos, cross, dot, exp, float, floor, length, max, mix, normalLocal, normalize, positionGeometry, positionLocal, pow,
  sat, sin, smoothstep, step, transformNormalToView, varying, vec2, vec3, vec4,
} from './tsl.ts';

type Instanced = Mesh & { count: number };

/** A fixed pool of instances written in place; old entries are simply overwritten. */
class Pool {
  readonly a: InstancedBufferAttribute[];
  private head = 0;
  readonly size: number;
  constructor(size: number, rows: number, geo: BufferGeometry) {
    this.size = size;
    this.a = Array.from({ length: rows }, (_, i) => {
      const at = new InstancedBufferAttribute(new Float32Array(size * 4), 4);
      geo.setAttribute('i' + i, at);
      return at;
    });
    for (let i = 0; i < size; i++) this.a[0].array[i * 4 + 3] = -1000;
  }
  write(...rows: [number, number, number, number][]): void {
    const o = this.head * 4;
    this.head = (this.head + 1) % this.size;
    rows.forEach((r, i) => {
      this.a[i].array.set(r, o);
      this.a[i].needsUpdate = true;
    });
  }
}

const instanced = (geo: BufferGeometry, mat: NodeMaterial, count: number, order: number): Instanced => {
  const m = new Mesh(geo, mat) as unknown as Instanced;
  m.count = count;
  m.frustumCulled = false;
  m.renderOrder = order;
  return m;
};

const flat = () => new PlaneGeometry(2, 2).rotateX(-Math.PI / 2) as BufferGeometry;

/** Shockwaves, refraction, lightning and tumbling wreckage. All motion is closed-form in shaders. */
export class Effects {
  private rings: Pool;
  private warps: Pool;
  private bolts: Pool;
  private shards: Pool;

  constructor(scene: Scene, warpScene: Scene) {
    // --- expanding energy rings
    const rg = flat();
    this.rings = new Pool(48, 3, rg);
    {
      const a: N = attribute('i0', 'vec4'), b: N = attribute('i1', 'vec4'), c: N = attribute('i2', 'vec4');
      const age = g.time.sub(a.w).div(max(c.x, 0.01));
      const on = step(0, age).mul(step(age, 1));
      const ease = float(1).sub(pow(age.oneMinus().max(0), 3));
      const rad = b.w.mul(ease);
      const m = energyMaterial(
        Fn(() => {
          const q: N = varying(positionGeometry.xz.mul(1.15));
          const k = varying(age), col = varying(b.rgb), th = varying(c.y);
          const d = length(q);
          const ang = q.y.atan(q.x);
          const n = noise2(vec2(ang.mul(5), k.mul(6))).sub(0.5).mul(0.05);
          const w = th.mul(k.oneMinus().mul(0.8).add(0.2));
          const e = abs(d.sub(1).add(n));
          const edge = exp(pow(e.div(w), 2).negate());
          // A thin wake behind the front, the same width in the world whatever the radius.
          const fill = exp(d.sub(1).mul(varying(rad)).mul(1.1)).mul(step(d, 1)).mul(0.14);
          return mix(col, vec3(1), edge.mul(0.3).mul(k.oneMinus())).mul(edge.mul(1.5).add(fill)).mul(pow(k.oneMinus(), 1.6));
        })(),
      );
      m.positionNode = vec3(a.x, a.y, a.z).add(vec3(positionGeometry.x, 0, positionGeometry.z).mul(rad.mul(1.15)).mul(on));
      scene.add(instanced(rg, m, 48, 14));
    }

    // --- the same waves as screen-space refraction
    const wg = flat();
    this.warps = new Pool(24, 2, wg);
    {
      const a: N = attribute('i0', 'vec4'), b: N = attribute('i1', 'vec4');
      const age = g.time.sub(a.w).div(max(b.y, 0.01));
      const on = step(0, age).mul(step(age, 1));
      const ease = float(1).sub(pow(age.oneMinus().max(0), 2.4));
      const m = new NodeMaterial();
      const q: N = varying(positionGeometry.xz.mul(1.3)), k = varying(age), amp = varying(b.z), mode = varying(b.w);
      const d = length(q);
      const n = q.div(max(d, 0.001));
      const ring = sin(sat(d.sub(0.62).div(0.42)).mul(6.283)).mul(smoothstep(1.06, 0.9, d)).mul(smoothstep(0.58, 0.7, d));
      const pinch = exp(d.mul(d).mul(-3.5)).mul(d).mul(3).mul(-1);
      const s = mix(ring, pinch, mode).mul(amp).mul(k.oneMinus()).mul(mix(1, smoothstep(0, 0.2, k), mode));
      m.fragmentNode = vec4(n.x.mul(s).mul(0.02), n.y.mul(s).mul(0.03), 0, 1);
      m.positionNode = vec3(a.x, a.y, a.z).add(vec3(positionGeometry.x, 0, positionGeometry.z).mul(mix(b.x.mul(ease), b.x, b.w).mul(1.3)).mul(on));
      m.transparent = true;
      m.blending = AdditiveBlending;
      m.depthTest = m.depthWrite = false;
      warpScene.add(instanced(wg, m, 24, 0));
    }

    // --- lightning
    const bg = new PlaneGeometry(1, 1).rotateX(-Math.PI / 2) as BufferGeometry;
    this.bolts = new Pool(64, 3, bg);
    {
      const a: N = attribute('i0', 'vec4'), b: N = attribute('i1', 'vec4'), c: N = attribute('i2', 'vec4');
      const d = b.xyz.sub(a.xyz);
      const len = max(length(d), 0.01);
      const dir = d.div(len);
      const nrm = normalize(vec3(dir.z.negate(), 0, dir.x).add(vec3(0.0001, 0, 0)));
      const wide = len.mul(0.32).clamp(0.4, 2.2);
      const age = g.time.sub(a.w).div(max(b.w, 0.01));
      const on = step(0, age).mul(step(age, 1));
      const u = positionGeometry.x.add(0.5);
      const m = energyMaterial(
        Fn(() => {
          const x: N = varying(u), y: N = varying(positionGeometry.z.mul(wide).mul(2)), l = varying(len), k = varying(age), col = varying(c.rgb), sd = varying(c.w);
          const w = varying(wide);
          const pin = smoothstep(0, 0.12, x).mul(smoothstep(1, 0.88, x));
          const tick = floor(g.time.mul(26)).mul(3.17).add(sd.mul(17));
          const path = (f: number, o: number) => noise2(vec2(x.mul(l).mul(f), tick.add(o))).sub(0.5);
          const y0 = path(1.4, 0).mul(1.5).add(path(5.5, 31).mul(0.42)).mul(w).mul(pin);
          const y1 = y0.add(path(2.6, 57).mul(w).mul(pin));
          const main = exp(abs(y.sub(y0)).mul(-30)).mul(2.6).add(exp(abs(y.sub(y0)).mul(-7)).mul(0.5));
          const fork = exp(abs(y.sub(y1)).mul(-38)).mul(1.1).mul(step(0.45, noise2(vec2(x.mul(5), tick.add(80)))));
          const v = main.add(fork).mul(k.oneMinus()).mul(step(0.18, noise2(vec2(tick, 3))));
          return mix(col, vec3(1), sat(main.mul(0.28))).mul(v).mul(1.5);
        })(),
      );
      m.positionNode = a.xyz.add(d.mul(u).mul(on)).add(nrm.mul(positionGeometry.z.mul(wide).mul(2)).mul(on));
      scene.add(instanced(bg, m, 64, 15));
    }

    // --- wreckage: real metal, ballistic paths, cooling edges
    const kit = new Kit();
    kit.plate([[-0.5, -0.3], [0.2, -0.45], [0.55, 0.1], [0.1, 0.5], [-0.35, 0.3]], 0.16, M.titanium, {}, 0.05);
    kit.box(0.22, 0.2, 0.5, M.gun, { p: [0.1, 0.12, 0], r: [0.2, 0.7, 0.1] });
    const sg = kit.build();
    this.shards = new Pool(420, 3, sg);
    {
      const a: N = attribute('i0', 'vec4'), b: N = attribute('i1', 'vec4'), c: N = attribute('i2', 'vec4');
      const m = hullMaterial(3) as MeshStandardNodeMaterial;
      const age = g.time.sub(a.w);
      const life = c.w;
      const on = step(0, age).mul(step(age, life));
      const axis = normalize(c.xyz.add(vec3(0.001, 0.002, 0.003)));
      const spin = age.mul(length(c.xyz));
      const rot = (v: N): N => v.mul(cos(spin)).add(cross(axis, v).mul(sin(spin))).add(axis.mul(dot(axis, v)).mul(cos(spin).oneMinus()));
      // Drag-limited throw: distance = v (1 - e^-kt) / k, with weak gravity towards the deck.
      const travel = float(1).sub(exp(age.mul(-1.3))).div(1.3);
      const at = a.xyz.add(b.xyz.mul(travel)).sub(vec3(0, age.mul(age).mul(1.9), 0));
      const shrink = smoothstep(life, life.mul(0.72), age);
      const local = rot(positionLocal.mul(vec3(1, 0.8, 1)).mul(b.w).mul(shrink));
      m.positionNode = vec3(at.x, max(at.y, 0.12), at.z).add(local).mul(on);
      m.normalNode = transformNormalToView(rot(normalLocal));
      const cool = varying(exp(age.mul(-2.1)));
      m.emissiveNode = mix(vec3(1, 0.13, 0.02), vec3(1, 0.75, 0.4), cool).mul(cool).mul(1.7);
      const mesh = instanced(sg, m, 420, 0);
      mesh.castShadow = false;
      scene.add(mesh);
    }
  }

  ring(x: number, y: number, z: number, radius: number, dur: number, color: Color, thickness = 0.12): void {
    this.rings.write([x, y, z, g.time.value], [color.r, color.g, color.b, radius], [dur, thickness, 0, 0]);
  }
  /** Refracting wave. `pinch` pulls the image inwards instead: a collapsing core. */
  warp(x: number, y: number, z: number, radius: number, dur: number, strength: number, pinch = false): void {
    this.warps.write([x, y, z, g.time.value], [radius, dur, strength, pinch ? 1 : 0]);
  }
  bolt(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, dur: number, color: Color): void {
    this.bolts.write([x0, y0, z0, g.time.value], [x1, y1, z1, dur], [color.r, color.g, color.b, Math.random()]);
  }
  debris(x: number, y: number, z: number, count: number, speed: number, size: number, life: number): void {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = speed * (0.25 + Math.random() * 0.9);
      const s = size * (0.35 + Math.random() * 0.9);
      // Small pieces tumble faster than big ones.
      const w = (3 + Math.random() * 9) / Math.sqrt(s / size + 0.2);
      const u = Math.random() * 2 - 1, q = Math.sqrt(1 - u * u), b = Math.random() * 6.28;
      this.shards.write(
        [x + Math.cos(a) * size, y, z + Math.sin(a) * size, g.time.value],
        [Math.cos(a) * v, 1.5 + Math.random() * speed * 0.45, Math.sin(a) * v, s],
        [q * Math.cos(b) * w, u * w, q * Math.sin(b) * w, life * (0.6 + Math.random() * 0.6)],
      );
    }
  }
}
