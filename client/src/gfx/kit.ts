import {
  BoxGeometry, BufferAttribute, BufferGeometry, CatmullRomCurve3, Color, CylinderGeometry, Euler, LatheGeometry, Matrix4, Quaternion,
  ShapeUtils, SphereGeometry, TorusGeometry, TubeGeometry, Vector2, Vector3,
} from 'three/webgpu';

/** Surface description baked into vertices, so any number of parts merge into one draw. */
export interface Surface {
  c: number;
  metal: number;
  rough: number;
  /** Emissive strength. Above zero the part is a light source of colour `c`. */
  e: number;
}
export const surf = (c: number, metal = 0.92, rough = 0.36, e = 0): Surface => ({ c, metal, rough, e });
export const glow = (c: number, e = 3): Surface => ({ c, metal: 0, rough: 0.5, e });

export const M = {
  titanium: surf(0x5c677b, 0.95, 0.31),
  steel: surf(0x3b4457, 0.95, 0.37),
  gun: surf(0x232a37, 0.92, 0.42),
  dark: surf(0x10141c, 0.9, 0.46),
  black: surf(0x090b10, 0.7, 0.5),
  copper: surf(0xa8603a, 1, 0.34),
  gold: surf(0xb98b45, 1, 0.3),
  bone: surf(0x8a8794, 0.35, 0.46),
};

export interface Place {
  p?: [number, number, number];
  r?: [number, number, number];
  s?: number | [number, number, number];
}

const _m = new Matrix4();
const _q = new Quaternion();
const _e = new Euler();
const _p = new Vector3();
const _s = new Vector3();
export function placeMatrix(at: Place, out = new Matrix4()): Matrix4 {
  _p.set(...(at.p ?? [0, 0, 0]));
  _q.setFromEuler(_e.set(...(at.r ?? [0, 0, 0])));
  if (typeof at.s === 'number') _s.setScalar(at.s);
  else _s.set(...(at.s ?? [1, 1, 1]));
  return out.compose(_p, _q, _s);
}

/** Accumulates machined parts and welds them into a single geometry. */
export class Kit {
  private pos: number[] = [];
  private nor: number[] = [];
  private col: number[] = [];
  private mre: number[] = [];
  private stack: Matrix4[] = [new Matrix4()];

  /** Run `fn` with an extra transform applied to everything it adds. */
  at(place: Place, fn: (k: this) => void): this {
    this.stack.push(new Matrix4().multiplyMatrices(this.top, placeMatrix(place, _m)));
    fn(this);
    this.stack.pop();
    return this;
  }
  /** Run `fn` once as is and once mirrored across X. */
  mirror(fn: (k: this) => void): this {
    fn(this);
    return this.at({ s: [-1, 1, 1] }, fn);
  }
  /** Repeat around the Y axis. */
  radial(n: number, radius: number, fn: (k: this, i: number) => void, offset = 0): this {
    for (let i = 0; i < n; i++) {
      const a = offset + (i / n) * Math.PI * 2;
      this.at({ p: [Math.sin(a) * radius, 0, Math.cos(a) * radius], r: [0, a, 0] }, (k) => fn(k, i));
    }
    return this;
  }
  private get top(): Matrix4 {
    return this.stack[this.stack.length - 1];
  }

  add(geo: BufferGeometry, s: Surface, place: Place = {}): this {
    const m = new Matrix4().multiplyMatrices(this.top, placeMatrix(place, _m));
    const flip = m.determinant() < 0;
    const src = geo.index ? geo.toNonIndexed() : geo;
    if (!src.getAttribute('normal')) src.computeVertexNormals();
    const p = src.getAttribute('position');
    const n = src.getAttribute('normal');
    const nm = new Matrix4().copy(m).invert().transpose();
    const c = new Color(s.c);
    const v = new Vector3();
    for (let i = 0; i < p.count; i += 3) {
      for (let k = 0; k < 3; k++) {
        const j = i + (flip ? 2 - k : k);
        v.fromBufferAttribute(p, j).applyMatrix4(m);
        this.pos.push(v.x, v.y, v.z);
        v.fromBufferAttribute(n, j).transformDirection(nm);
        this.nor.push(v.x, v.y, v.z);
        this.col.push(c.r, c.g, c.b);
        this.mre.push(s.metal, s.rough, s.e);
      }
    }
    return this;
  }

  build(): BufferGeometry {
    const out = new BufferGeometry();
    out.setAttribute('position', new BufferAttribute(new Float32Array(this.pos), 3));
    out.setAttribute('normal', new BufferAttribute(new Float32Array(this.nor), 3));
    out.setAttribute('aCol', new BufferAttribute(new Float32Array(this.col), 3));
    out.setAttribute('aMre', new BufferAttribute(new Float32Array(this.mre), 3));
    out.computeBoundingSphere();
    return out;
  }

  // Shorthands ---------------------------------------------------------------
  plate(pts: number[][], h: number, s: Surface, place: Place = {}, bevel = 0.04): this {
    return this.add(plate(pts, h, bevel), s, place);
  }
  box(w: number, h: number, d: number, s: Surface, place: Place = {}, bevel = Math.min(w, h, d) * 0.22): this {
    const c = Math.min(bevel * 1.4, w * 0.4, d * 0.4);
    const x = w / 2, z = d / 2;
    return this.add(plate([[-x + c, -z], [x - c, -z], [x, -z + c], [x, z - c], [x - c, z], [-x + c, z], [-x, z - c], [-x, -z + c]], h, bevel), s, place);
  }
  bar(w: number, h: number, d: number, s: Surface, place: Place = {}): this {
    return this.add(new BoxGeometry(w, h, d), s, place);
  }
  cyl(r0: number, r1: number, h: number, s: Surface, place: Place = {}, seg = 20): this {
    return this.add(new CylinderGeometry(r0, r1, h, seg), s, place);
  }
  /** Turned ring around Y with chamfered edges. */
  ring(outer: number, inner: number, h: number, s: Surface, place: Place = {}, seg = 40): this {
    const c = Math.min((outer - inner) * 0.3, h * 0.35);
    const y = h / 2;
    return this.add(lathe([[inner, -y], [outer - c, -y], [outer, -y + c], [outer, y - c], [outer - c, y], [inner + c, y], [inner, y - c], [inner, -y]], seg), s, place);
  }
  /** Partial ring segment: armour that hugs a circle. */
  arc(outer: number, inner: number, h: number, a0: number, a1: number, s: Surface, place: Place = {}, seg = 10, bevel = 0.04): this {
    const pts: number[][] = [];
    for (let i = 0; i <= seg; i++) {
      const a = a0 + ((a1 - a0) * i) / seg;
      pts.push([Math.sin(a) * outer, Math.cos(a) * outer]);
    }
    for (let i = seg; i >= 0; i--) {
      const a = a0 + ((a1 - a0) * i) / seg;
      pts.push([Math.sin(a) * inner, Math.cos(a) * inner]);
    }
    return this.add(plate(pts, h, bevel), s, place);
  }
  torus(r: number, t: number, s: Surface, place: Place = {}, seg = 40, ts = 8): this {
    return this.add(new TorusGeometry(r, t, ts, seg).rotateX(Math.PI / 2), s, place);
  }
  dome(r: number, s: Surface, place: Place = {}, cut = 0.5, seg = 24): this {
    return this.add(new SphereGeometry(r, seg, Math.max(4, Math.round(seg * 0.5)), 0, Math.PI * 2, 0, Math.PI * cut), s, place);
  }
  tube(path: number[][], r: number, s: Surface, place: Place = {}, seg = 24, rs = 7): this {
    const curve = new CatmullRomCurve3(path.map((q) => new Vector3(q[0], q[1], q[2])), false, 'catmullrom', 0.35);
    return this.add(new TubeGeometry(curve, seg, r, rs, false), s, place);
  }
  /** Turned part from a radius/height profile. */
  turn(profile: number[][], s: Surface, place: Place = {}, seg = 32): this {
    return this.add(lathe(profile, seg), s, place);
  }
}

function lathe(profile: number[][], seg: number): BufferGeometry {
  // Hard edges between profile segments: machined, not melted.
  const parts: BufferGeometry[] = [];
  for (let i = 0; i + 1 < profile.length; i++) {
    parts.push(new LatheGeometry([new Vector2(profile[i][0], profile[i][1]), new Vector2(profile[i + 1][0], profile[i + 1][1])], seg).toNonIndexed());
  }
  const n = parts.reduce((a, p) => a + p.getAttribute('position').count, 0);
  const pos = new Float32Array(n * 3);
  const nor = new Float32Array(n * 3);
  let o = 0;
  for (const p of parts) {
    pos.set(p.getAttribute('position').array as Float32Array, o);
    nor.set(p.getAttribute('normal').array as Float32Array, o);
    o += p.getAttribute('position').count * 3;
  }
  const out = new BufferGeometry();
  out.setAttribute('position', new BufferAttribute(pos, 3));
  out.setAttribute('normal', new BufferAttribute(nor, 3));
  return out;
}

/**
 * Armour plate: an XZ outline extruded along Y with a chamfer on both faces. The chamfer
 * is what catches light from the reflection environment and sells the scale.
 */
export function plate(outline: number[][], h: number, bevel: number): BufferGeometry {
  let pts = outline.map((q) => new Vector2(q[0], q[1]));
  if (ShapeUtils.area(pts) < 0) pts = pts.reverse();
  const n = pts.length;
  const inset: Vector2[] = [];
  for (let i = 0; i < n; i++) {
    const a = pts[(i + n - 1) % n], b = pts[i], c = pts[(i + 1) % n];
    const e0 = new Vector2(b.x - a.x, b.y - a.y).normalize();
    const e1 = new Vector2(c.x - b.x, c.y - b.y).normalize();
    // inward normals of a counter-clockwise outline
    const nx = -(e0.y + e1.y), ny = e0.x + e1.x;
    const l = Math.hypot(nx, ny) || 1;
    const cosHalf = Math.max(0.45, l / 2);
    inset.push(new Vector2(b.x + (nx / l) * (bevel / cosHalf), b.y + (ny / l) * (bevel / cosHalf)));
  }
  const y = h / 2;
  const yb = Math.max(0, y - bevel);
  const v: number[] = [];
  const quad = (a: Vector2, ay: number, b: Vector2, by: number, c: Vector2, cy: number, d: Vector2, dy: number) => {
    v.push(a.x, ay, a.y, c.x, cy, c.y, b.x, by, b.y, a.x, ay, a.y, d.x, dy, d.y, c.x, cy, c.y);
  };
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    quad(pts[i], -yb, pts[j], -yb, pts[j], yb, pts[i], yb);
    quad(pts[i], yb, pts[j], yb, inset[j], y, inset[i], y);
    quad(inset[i], -y, inset[j], -y, pts[j], -yb, pts[i], -yb);
  }
  for (const [a, b, c] of ShapeUtils.triangulateShape(inset, [])) {
    v.push(inset[a].x, y, inset[a].y, inset[c].x, y, inset[c].y, inset[b].x, y, inset[b].y);
    v.push(inset[a].x, -y, inset[a].y, inset[b].x, -y, inset[b].y, inset[c].x, -y, inset[c].y);
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(new Float32Array(v), 3));
  geo.computeVertexNormals();
  return geo;
}
