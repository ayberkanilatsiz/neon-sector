import {
  CylinderGeometry, DataTexture, FloatType, Group, HalfFloatType, DataUtils, InstancedBufferAttribute, InstancedMesh,
  LinearFilter, Matrix4, Mesh, MeshStandardNodeMaterial, NearestFilter, PlaneGeometry, Quaternion, RGBAFormat, Vector3, Vector4,
  type Object3D,
} from 'three/webgpu';
import { EMPTY, GRID_H, GRID_N, GRID_W } from '../../../shared/constants.ts';
import { MAX_GUARDIANS } from '../../../shared/difficulty.ts';
import { idx, type Grid } from '../../../shared/grid.ts';
import { MAX_RIPPLES, MAX_THREATS, g, ownerColors, ripples, shipLights, threats } from './globals.ts';
import { Kit, M, glow, surf } from './kit.ts';
import { hullMaterial } from './materials.ts';
import { cell4, noise2, noise3 } from './noise.ts';
import { ARENA_H, ARENA_W, CELL, wx, wz } from './space.ts';
import {
  Fn, If, Loop, type N, abs, attribute, band, mrt, dot, exp, float, floor, fract, fwidth, int, length, max, min, mix, mod, normalLocal,
  positionLocal, positionWorld, pow, sat, select, sin, smoothstep, step, texture, uniform, uniformArray, varying, vec2, vec3, vec4, transformNormalToView,
} from './tsl.ts';

const HEX = 0.235;
const HX = Math.sqrt(3) * HEX;
const HY = 3 * HEX;
const APOTHEM = (Math.sqrt(3) / 2) * HEX;

/** Pointy-top hex lattice: xy = vector from the cell centre, z = distance to the edge. */
const hexCell = (p: N): N => {
  const s = vec2(HX, HY);
  const a = mod(p, s).sub(s.mul(0.5));
  const b = mod(p.add(s.mul(0.5)), s).sub(s.mul(0.5));
  const v = select(dot(a, a).lessThan(dot(b, b)), a, b);
  const q = abs(v);
  return vec3(v, float(APOTHEM).sub(max(q.x, q.x.mul(0.5).add(q.y.mul(Math.sqrt(3) / 2)))));
};

/**
 * Mirrors the authoritative grid into two textures: exact ownership with the moment each
 * cell was won, and a signed distance to the front line (positive over hostile space).
 */
export class Territory {
  readonly owned = new DataTexture(new Float32Array(GRID_N * 4), GRID_W, GRID_H, RGBAFormat, FloatType);
  readonly field = new DataTexture(new Uint16Array(GRID_N * 4), GRID_W, GRID_H, RGBAFormat, HalfFloatType);
  readonly seen = new Uint8Array(GRID_N);
  private inner = new Float32Array(GRID_N);
  version = -1;
  /** Cells that changed hands in the last sync, and how many are valid. */
  readonly fresh = new Int32Array(GRID_N);
  freshCount = 0;

  constructor() {
    this.owned.minFilter = this.owned.magFilter = NearestFilter;
    this.field.minFilter = this.field.magFilter = LinearFilter;
    this.owned.generateMipmaps = this.field.generateMipmaps = false;
  }

  /** Forget everything, e.g. for a new level. */
  reset(): void {
    this.seen.fill(255);
    this.version = -1;
  }

  /** Copy changes from the grid. New cells light up in a wave leaving (ox, oy). */
  sync(grid: Grid, now: number, ox: number, oy: number, instant: boolean): void {
    const own = this.owned.image.data as Float32Array;
    const fld = this.field.image.data as Uint16Array;
    const { owner, dist } = grid;
    this.freshCount = 0;
    for (let i = 0; i < GRID_N; i++) {
      const o = owner[i];
      if (o === this.seen[i]) continue;
      if (o !== EMPTY) this.fresh[this.freshCount++] = i;
      const x = i % GRID_W;
      const y = (i - x) / GRID_W;
      this.seen[i] = o;
      own[i * 4] = o;
      own[i * 4 + 1] = instant || o === EMPTY ? -100 : now + Math.min(0.9, Math.hypot(x - ox, y - oy) * 0.0095);
    }
    // Inside distance: same chamfer pass, inverted.
    const d = this.inner;
    for (let i = 0; i < GRID_N; i++) d[i] = owner[i] === EMPTY ? 0 : 1e4;
    for (let y = 0; y < GRID_H; y++) {
      for (let x = 0; x < GRID_W; x++) {
        const i = idx(x, y);
        let v = d[i];
        if (x > 0) v = Math.min(v, d[i - 1] + 1);
        if (y > 0) v = Math.min(v, d[i - GRID_W] + 1);
        if (x > 0 && y > 0) v = Math.min(v, d[i - GRID_W - 1] + 1.414);
        if (x < GRID_W - 1 && y > 0) v = Math.min(v, d[i - GRID_W + 1] + 1.414);
        d[i] = v;
      }
    }
    for (let y = GRID_H - 1; y >= 0; y--) {
      for (let x = GRID_W - 1; x >= 0; x--) {
        const i = idx(x, y);
        let v = d[i];
        if (x < GRID_W - 1) v = Math.min(v, d[i + 1] + 1);
        if (y < GRID_H - 1) v = Math.min(v, d[i + GRID_W] + 1);
        if (x < GRID_W - 1 && y < GRID_H - 1) v = Math.min(v, d[i + GRID_W + 1] + 1.414);
        if (x > 0 && y < GRID_H - 1) v = Math.min(v, d[i + GRID_W - 1] + 1.414);
        d[i] = v;
        const s = owner[i] === EMPTY ? dist[i] - 0.5 : -(Math.min(v, 200) - 0.5);
        fld[i * 4] = DataUtils.toHalfFloat(s);
      }
    }
    this.owned.needsUpdate = true;
    this.field.needsUpdate = true;
    this.version = grid.version;
  }
}

const gridUV = (p: N): N => p.div(vec2(ARENA_W, ARENA_H)).add(0.5);

export class Arena {
  readonly group = new Group();
  readonly territory = new Territory();
  readonly hexes: Mesh;
  private rails: InstancedMesh;
  private joints: InstancedMesh;
  private railOwner: InstancedBufferAttribute;
  private jointOwner: InstancedBufferAttribute;
  private spinners: { o: Object3D; v: number }[] = [];
  /** Boss hitbox (x, z, radius, visible) and special-attack rings (field, telegraph, heat, unused). */
  /** Per guardian: x, z, hitbox radius, visibility, and field radius, warning radius, warning heat. */
  readonly bodies = Array.from({ length: MAX_GUARDIANS }, () => new Vector4());
  readonly rings = Array.from({ length: MAX_GUARDIANS }, () => new Vector4());
  readonly uGuardians: N = uniform(1, 'int');
  private uBodies: N = uniformArray(this.bodies);
  private uRings: N = uniformArray(this.rings);
  readonly uFreeze: N = uniform(0);
  /** Whole-structure power level: 0 dark, 1 running. Used by the level intro. */
  readonly uPower: N = uniform(1);

  constructor() {
    const hull = hullMaterial(1.4);
    this.buildFoundation(hull);
    this.buildFrame(hull);
    this.group.add(this.buildFloor());
    this.hexes = this.buildHexes();
    this.group.add(this.hexes);

    const railGeo = new Kit()
      .plate([[-0.5, -0.15], [0.5, -0.15], [0.5, 0.15], [-0.5, 0.15]], 0.1, M.gun, { p: [0, 0.05, 0] }, 0.02)
      .plate([[-0.5, -0.095], [0.5, -0.095], [0.5, 0.095], [-0.5, 0.095]], 0.1, M.titanium, { p: [0, 0.11, 0] }, 0.03)
      .bar(1, 0.03, 0.05, glow(0xffffff, 1), { p: [0, 0.158, 0] })
      .build();
    const jointGeo = new Kit()
      .cyl(0.2, 0.24, 0.12, M.gun, { p: [0, 0.06, 0] }, 8)
      .cyl(0.13, 0.17, 0.12, M.titanium, { p: [0, 0.14, 0] }, 8)
      .cyl(0.065, 0.065, 0.05, glow(0xffffff, 1), { p: [0, 0.21, 0] }, 8)
      .build();
    this.rails = new InstancedMesh(railGeo, this.railMaterial(), 1400);
    this.joints = new InstancedMesh(jointGeo, this.railMaterial(), 1400);
    this.railOwner = new InstancedBufferAttribute(new Float32Array(1400), 1);
    this.jointOwner = new InstancedBufferAttribute(new Float32Array(1400), 1);
    railGeo.setAttribute('aOwner', this.railOwner);
    jointGeo.setAttribute('aOwner', this.jointOwner);
    for (const m of [this.rails, this.joints]) {
      m.frustumCulled = false;
      m.receiveShadow = true;
      m.count = 0;
      this.group.add(m);
    }
  }

  private railMaterial(): MeshStandardNodeMaterial {
    const m = hullMaterial(3);
    const mre: N = attribute('aMre', 'vec3');
    const own: N = varying(attribute('aOwner', 'float'));
    const p = positionWorld.xz;
    m.emissiveNode = Fn(() => {
      const c = ownerColors.element(int(own.add(0.5))).rgb.toVar();
      const neutral = step(4.5, own);
      const pulse = pow(sin(p.x.add(p.y).mul(0.55).sub(g.time.mul(2.4))).mul(0.5).add(0.5), 6);
      const near = float(0).toVar();
      Loop(MAX_THREATS, ({ i }: N) => {
        const t = threats.element(i);
        near.addAssign(exp(max(length(p.sub(t.xy)).sub(t.z), 0).mul(-1.15)).mul(t.w));
      });
      const alarm = sat(near).mul(sin(g.time.mul(16)).mul(0.3).add(0.7));
      const base = mix(c.mul(3.1), vec3(0.42, 0.7, 1).mul(1.7), neutral);
      return mix(base.mul(pulse.mul(1.1).add(0.55)), vec3(1, 0.2, 0.04).mul(4.5), alarm).mul(step(0.001, mre.z)).mul(this.uPower);
    })();
    return m;
  }

  /** The energy surface: one quad that draws hostile glass and captured bedplate alike. */
  private buildFloor(): Mesh {
    const m = new MeshStandardNodeMaterial();
    m.transparent = true;
    m.depthWrite = true;
    const T = this.territory;

    const shade = Fn(() => {
      const p = positionWorld.xz.toVar();
      const uvg = gridUV(p);
      const own = texture(T.owned, uvg).level(0).toVar();
      const isOwned = step(0.5, own.x).toVar();
      const sd = texture(T.field, uvg).level(0).x.toVar();
      const t = g.time;

      // Travelling ripples bend the lattice and brighten it as they pass.
      const bend = vec2(0).toVar();
      const crest = float(0).toVar();
      Loop(MAX_RIPPLES, ({ i }: N) => {
        const r = ripples.element(i);
        const age = t.sub(r.z);
        const d = p.sub(r.xy);
        const l = max(length(d), 0.001);
        const w = exp(pow(l.sub(age.mul(17)).mul(0.95), 2).negate()).mul(exp(age.mul(-2.1))).mul(r.w).mul(step(0, age));
        bend.addAssign(d.div(l).mul(w.mul(0.34)));
        crest.addAssign(w);
      });
      const q = p.sub(bend).toVar();

      const hx = hexCell(q).toVar();
      const px = fwidth(q.x).mul(1.1);
      const line = smoothstep(px.add(0.012), px.mul(0.2), hx.z).toVar();
      const big = fract(q.div(CELL * 12).add(0.5)).sub(0.5).abs().mul(CELL * 12);
      const major = smoothstep(px.add(0.02), 0.004, min(big.x, big.y));
      const cid = cell4(floor(q.sub(hx.xy).mul(9.7)));

      // --- hostile glass
      const flow = smoothstep(0.58, 0.9, noise3(vec3(q.mul(0.34), t.mul(0.22))));
      const flow2 = smoothstep(0.62, 0.95, noise3(vec3(q.yx.mul(0.8).add(31), t.mul(0.4))));
      const scan = exp(abs(fract(t.mul(0.085)).mul(1.5).sub(0.25).sub(uvg.y)).mul(-34));
      const inter = sin(length(q.sub(vec2(9, -30))).mul(26)).mul(sin(length(q.sub(vec2(-14, 34))).mul(25))).mul(0.5).add(0.5);
      const lattice = line.mul(flow.mul(0.5).add(flow2.mul(0.28)).add(0.055)).add(major.mul(0.09)).toVar();
      const accent = g.accent;
      const glass = accent.mul(lattice.mul(0.62)).toVar();
      glass.addAssign(accent.mul(scan.mul(line.mul(0.8).add(0.05))));
      glass.addAssign(mix(accent, g.accent2, inter).mul(0.0055));
      glass.addAssign(g.accent2.mul(crest.mul(line.mul(2.2).add(0.2))));
      // Random cells blink as if computing something.
      glass.addAssign(g.accent2.mul(step(0.985, cid.x)).mul(pow(sin(t.mul(cid.y.mul(2).add(1)).add(cid.z.mul(20))).mul(0.5).add(0.5), 8)).mul(smoothstep(0, 0.07, hx.z)).mul(0.34));

      // Ships pour light into the lattice around them.
      Loop(4, ({ i }: N) => {
        const s = shipLights.element(i);
        const d = length(p.sub(s.xy));
        const c = ownerColors.element(i.add(1)).rgb;
        glass.addAssign(c.mul(exp(d.mul(-1.15))).mul(s.z).mul(line.mul(1.7).add(0.16)));
      });
      const heatSum = float(0).toVar();
      Loop(MAX_THREATS, ({ i }: N) => {
        const s = threats.element(i);
        const d = max(length(p.sub(s.xy)).sub(s.z), 0);
        heatSum.addAssign(exp(d.mul(-1.5)).mul(s.w));
      });
      glass.addAssign(vec3(1, 0.16, 0.05).mul(heatSum.mul(line.mul(1.2).add(0.05))));

      // Barrier glow leaning in from the front line.
      const front = exp(max(sd, 0).mul(-0.62)).mul(0.7).add(exp(max(sd, 0).mul(-0.16)).mul(0.2)).mul(sin(t.mul(2.2).add(p.x.add(p.y).mul(0.7))).mul(0.16).add(0.84));
      glass.addAssign(mix(accent, vec3(0.75, 0.9, 1), 0.35).mul(front.mul(0.19)));

      // Exact hitboxes: what you see on the floor is what kills you. Only pixels close to a
      // guardian do the work, so more of them cost next to nothing.
      Loop({ start: int(0), end: this.uGuardians, type: 'int' }, ({ i }: N) => {
        const B = this.uBodies.element(i).toVar(), Q = this.uRings.element(i).toVar();
        const bp = p.sub(B.xy).toVar();
        const bd = length(bp).toVar();
        If(bd.lessThan(max(B.z, max(Q.x, Q.y)).add(px).add(0.6)), () => {
          const ang = bp.y.atan(bp.x).toVar();
          const dash = smoothstep(0.32, 0.4, abs(fract(ang.mul(24 / 6.28318).add(t.mul(0.5))).sub(0.5)));
          const edge = band(bd, B.z, px.add(0.035)).mul(dash.mul(0.65).add(0.35));
          glass.addAssign(vec3(1, 0.22, 0.06).mul(edge.mul(1.9).add(smoothstep(B.z, B.z.mul(0.35), bd).mul(0.10)).mul(B.w)));
          const fieldLine = band(bd, Q.x, float(0.2)).add(band(bd, Q.x.sub(0.35), float(0.5)).mul(0.3)).mul(step(0.01, Q.x));
          const crack = noise2(vec2(ang.mul(9), t.mul(7))).mul(0.8).add(0.5);
          glass.addAssign(vec3(1, 0.24, 0.5).mul(fieldLine.mul(crack).mul(3.4)));
          const warn = step(bd, Q.y).mul(band(fract(bd.mul(1.1).sub(t.mul(1.7))), float(0.5), float(0.2)).mul(0.5).add(0.16)).add(band(bd, Q.y, float(0.06)).mul(1.6));
          glass.addAssign(vec3(1, 0.2, 0.05).mul(warn.mul(Q.z)));
        });
      });
      glass.assign(mix(glass, vec3(dot(glass, vec3(0.33))).mul(vec3(0.5, 0.9, 1.5)), this.uFreeze.mul(0.8)));

      // --- captured bedplate
      const c = ownerColors.element(int(own.x.add(0.5))).rgb.toVar();
      const age = t.sub(own.y).toVar();
      const lit = sat(age.mul(3)).toVar();
      const flash = exp(max(age, 0).mul(-3.2)).mul(step(0, age));
      const wait = step(age, 0);
      const seam = line.mul(0.5).add(smoothstep(0.075, 0.0, hx.z).mul(0.06));
      const bed = c.mul(seam.mul(0.42).add(0.028)).mul(lit).toVar();
      bed.addAssign(c.mul(wait).mul(line.mul(0.75).add(0.05)));
      bed.addAssign(mix(c, vec3(1), 0.15).mul(flash).mul(0.17));

      const em = mix(glass, bed, isOwned).mul(this.uPower);
      return vec4(em, isOwned);
    });
    const res: N = shade().toVar();
    const isOwned = res.w;
    const ownC = ownerColors.element(int(texture(T.owned, gridUV(positionWorld.xz)).level(0).x.add(0.5))).rgb;
    m.colorNode = mix(vec3(0.004, 0.006, 0.013), ownC.mul(0.12).add(vec3(0.012, 0.014, 0.02)), isOwned);
    m.opacityNode = mix(float(0.945), 1, isOwned);
    m.emissiveNode = res.xyz;
    m.roughnessNode = mix(float(0.9), 0.42, isOwned);
    m.metalnessNode = mix(float(0), 0.75, isOwned);
    // The lattice covers the whole screen; at full strength its bloom would fog the arena.
    m.mrtNode = mrt({ emissive: vec4(res.xyz.mul(0.3), 1) });
    m.envMapIntensity = 0.14;

    const mesh = new Mesh(new PlaneGeometry(ARENA_W, ARENA_H).rotateX(-Math.PI / 2), m);
    mesh.receiveShadow = true;
    mesh.renderOrder = 1;
    return mesh;
  }

  /** Thousands of crystal cells in one draw; each reads its own fate from the territory. */
  private buildHexes(): Mesh {
    const nx = Math.floor(ARENA_W / HX) + 2;
    const ny = Math.floor(ARENA_H / HY) + 2;
    const at: number[] = [];
    for (let j = -Math.ceil(ny / 2); j <= Math.ceil(ny / 2); j++) {
      for (let i = -Math.ceil(nx / 2); i <= Math.ceil(nx / 2); i++) {
        for (const o of [0, 0.5]) {
          const x = (i + o) * HX;
          const z = (j + o) * HY;
          if (Math.abs(x) < ARENA_W / 2 - HEX && Math.abs(z) < ARENA_H / 2 - HEX) at.push(x, z);
        }
      }
    }
    // A chamfered prism without its unseen underside.
    const cap = new CylinderGeometry(APOTHEM * 0.86, HEX * 0.93, 0.3, 6, 1, false);
    cap.translate(0, 0.85, 0);
    const body = new CylinderGeometry(HEX * 0.93, HEX * 0.93, 0.7, 6, 1, true);
    body.translate(0, 0.35, 0);
    const kit = new Kit().add(cap, surf(0xffffff)).add(body, surf(0xffffff));
    const geo = kit.build();
    geo.computeVertexNormals();
    geo.deleteAttribute('aCol');
    geo.deleteAttribute('aMre');
    geo.setAttribute('aAt', new InstancedBufferAttribute(new Float32Array(at), 2));

    const T = this.territory;
    const m = new MeshStandardNodeMaterial();
    const c0: N = attribute('aAt', 'vec2');
    const uvc = gridUV(c0);
    const own: N = texture(T.owned, uvc).level(0);
    const sd: N = texture(T.field, uvc).level(0).x;
    // Only cells that fit completely inside captured ground may rise, so the crystal
    // field can never spill over the front line.
    const inside = step(sd, -1.45).mul(step(0.5, own.x)).mul(step(own.x, 4.5));
    const age = g.time.sub(own.y);
    const rnd = cell4(c0.mul(7.3).add(50));
    const k = sat(age.mul(2.1).sub(rnd.x.mul(0.35)));
    const back = k.sub(1);
    const pop = back.mul(back).mul(back.mul(2.70158).add(1.70158)).add(1);
    const depth = smoothstep(1.4, 5, sd.negate());
    const swell = sin(g.time.mul(1.3).add(c0.x.mul(0.6)).add(c0.y.mul(0.9))).mul(0.018);
    const h = max(pop.mul(rnd.y.mul(0.1).add(0.075).add(depth.mul(rnd.z).mul(0.07)).add(swell)), 0).mul(inside);
    const grow = smoothstep(0, 0.35, k).mul(inside);
    m.positionNode = vec3(c0.x.add(positionLocal.x.mul(grow)), positionLocal.y.mul(h).sub(inside.oneMinus().mul(0.5)), c0.y.add(positionLocal.z.mul(grow)));

    const vOwn = varying(own.x);
    const vAge = varying(age.sub(rnd.x.mul(0.16)));
    const vRnd = varying(rnd);
    const vH = varying(positionLocal.y);
    const vC = varying(c0);
    const c = ownerColors.element(int(vOwn.add(0.5))).rgb;
    m.colorNode = mix(vec3(0.05, 0.058, 0.075), c, 0.2).mul(vRnd.w.mul(0.5).add(0.7));
    m.metalnessNode = float(0.88);
    m.roughnessNode = vRnd.z.mul(0.22).add(0.26);
    m.normalNode = transformNormalToView(normalLocal.add(vRnd.xyz.sub(0.5).mul(0.11)).normalize());
    const flash = exp(max(vAge, 0).mul(-3.6)).mul(step(0, vAge));
    const wave = pow(sin(vC.x.mul(0.35).sub(vC.y.mul(0.22)).add(g.time.mul(0.8))).mul(0.5).add(0.5), 10);
    const rimLight = smoothstep(0.62, 0.72, vH).mul(smoothstep(0.98, 0.8, vH));
    const spark = step(0.965, vRnd.x).mul(pow(sin(g.time.mul(vRnd.y.mul(1.8).add(0.5)).add(vRnd.z.mul(40))).mul(0.5).add(0.5), 6));
    m.emissiveNode = c.mul(rimLight.mul(0.34).add(wave.mul(0.12)).add(spark.mul(0.75)).add(0.018))
      .add(mix(c, vec3(1), 0.25).mul(flash.mul(0.26)))
      .mul(this.uPower);
    m.envMapIntensity = 0.85;

    const mesh = new Mesh(geo, m) as Mesh & { count: number };
    mesh.count = at.length / 2;
    mesh.frustumCulled = false;
    mesh.receiveShadow = true;
    return mesh;
  }

  /** Truss, armour and plumbing under the glass. */
  private buildFoundation(hull: MeshStandardNodeMaterial): void {
    const k = new Kit();
    const beamX = [-18, -12, -6, 0, 6, 12, 18];
    const beamZ = [-9, -3, 3, 9];
    for (const x of beamX) {
      k.box(0.7, 0.8, ARENA_H + 1, M.gun, { p: [x, -1.3, 0] }, 0.1);
      k.box(0.34, 0.3, ARENA_H, M.steel, { p: [x, -0.82, 0] }, 0.06);
      k.bar(0.07, 0.04, ARENA_H - 1, glow(0x3f8dff, 0.55), { p: [x + 0.26, -0.88, 0] });
    }
    for (const z of beamZ) {
      k.box(ARENA_W + 1, 0.55, 0.5, M.dark, { p: [0, -1.65, z] }, 0.08);
      k.bar(ARENA_W, 0.1, 0.1, M.copper, { p: [0, -1.3, z + 0.42] });
      k.bar(ARENA_W, 0.1, 0.1, M.steel, { p: [0, -1.34, z + 0.58] });
    }
    // Bays: some armoured, some open to space, chosen so no two neighbours match.
    for (let i = 0; i + 1 < beamX.length; i++) {
      for (let j = 0; j <= beamZ.length; j++) {
        const x = (beamX[i] + beamX[i + 1]) / 2;
        const z0 = j === 0 ? -ARENA_H / 2 : beamZ[j - 1];
        const z1 = j === beamZ.length ? ARENA_H / 2 : beamZ[j];
        const z = (z0 + z1) / 2;
        const w = 4.6, d = z1 - z0 - 1;
        const kind = (i * 5 + j * 3) % 7;
        if (kind === 0 || kind === 4) {
          k.box(w, 0.2, d, M.dark, { p: [x, -1.75, z] }, 0.08);
          k.box(w * 0.7, 0.12, d * 0.3, M.gun, { p: [x, -1.6, z - d * 0.2] }, 0.05);
          for (let v = 0; v < 6; v++) k.bar(0.16, 0.1, d * 0.34, M.steel, { p: [x - 1.4 + v * 0.55, -1.58, z + d * 0.22] });
        } else if (kind === 2) {
          k.at({ p: [x, -2, z] }, (q) => {
            q.ring(1.6, 1.25, 0.5, M.steel, {}, 48).ring(1.18, 1.02, 0.32, M.copper, {}, 48).torus(1.4, 0.05, glow(0x3f9dff, 1.4), { p: [0, 0.27, 0] }, 48, 6);
          });
          const fan = new Kit().cyl(0.26, 0.34, 0.5, M.titanium, {}, 16).cyl(0.13, 0.13, 0.56, glow(0x5fd0ff, 1.8), {}, 12);
          fan.radial(9, 0.62, (q) => q.plate([[-0.15, -0.36], [0.2, -0.3], [0.13, 0.38], [-0.08, 0.36]], 0.05, M.steel, { r: [0, 0, 0.5] }, 0.015));
          const mesh = new Mesh(fan.build(), hull);
          mesh.position.set(x, -2, z);
          this.group.add(mesh);
          this.spinners.push({ o: mesh, v: (i + j) % 2 ? 1.4 : -1.1 });
        } else if (kind === 5) {
          k.tube([[x - 2.2, -1.5, z - 1], [x - 0.8, -1.4, z - 0.6], [x + 0.4, -1.5, z + 0.8], [x + 2.2, -1.5, z + 0.7]], 0.09, M.copper);
          k.tube([[x - 2.2, -1.6, z - 0.6], [x - 0.6, -1.5, z - 0.1], [x + 0.6, -1.6, z + 1.2], [x + 2.2, -1.5, z + 1.2]], 0.06, M.black);
          k.box(1.3, 0.5, 1, M.gun, { p: [x, -1.8, z] }).box(0.8, 0.14, 0.12, glow(0xff8a3a, 1.2), { p: [x, -1.52, z + 0.2] });
        }
      }
    }
    const mesh = new Mesh(k.build(), hull);
    this.group.add(mesh);
  }

  /** The raised perimeter: armoured modules, corner towers, docking clamps and running lights. */
  private buildFrame(hull: MeshStandardNodeMaterial): void {
    // Module spans 3 units along X; the arena lies towards -Z.
    const variants = [0, 1, 2].map((v) => {
      const k = new Kit();
      k.box(2.96, 0.9, 1.5, M.gun, { p: [0, -0.5, 0.85] }, 0.12);
      k.plate([[-1.46, 0.16], [1.46, 0.16], [1.46, 0.98], [1.1, 1.42], [-1.1, 1.42], [-1.46, 0.98]], 0.26, M.titanium, { p: [0, 0.1, 0] }, 0.07);
      k.plate([[-1.44, 0.02], [1.44, 0.02], [1.44, 0.14], [-1.44, 0.14]], 0.2, M.steel, { p: [0, 0.07, 0] }, 0.03);
      k.bar(2.7, 0.03, 0.05, glow(0x7fc4ff, 1.1), { p: [0, 0.24, 0.27] });
      if (v === 0) {
        k.plate([[-0.9, 0.42], [0.9, 0.42], [0.7, 1.1], [-0.7, 1.1]], 0.14, M.dark, { p: [0, 0.27, 0] }, 0.04);
        for (let i = 0; i < 7; i++) k.bar(0.1, 0.08, 0.5, M.steel, { p: [-0.6 + i * 0.2, 0.36, 0.76] });
      } else if (v === 1) {
        k.mirror((q) => q.plate([[0.18, 0.4], [1.2, 0.4], [1.2, 0.86], [0.86, 1.2], [0.18, 1.2]], 0.16, M.steel, { p: [0, 0.27, 0] }, 0.05));
        k.cyl(0.11, 0.11, 2.8, M.copper, { p: [0, 0.3, 1.5], r: [0, 0, Math.PI / 2] }, 10);
        k.bar(0.1, 0.05, 0.7, glow(0xff8a3a, 1.6), { p: [0, 0.27, 0.8] });
      } else {
        k.cyl(0.42, 0.5, 0.22, M.dark, { p: [0, 0.3, 0.8] }, 24).ring(0.36, 0.24, 0.14, M.gold, { p: [0, 0.42, 0.8] }, 24);
        k.cyl(0.17, 0.17, 0.1, glow(0x7fd8ff, 2), { p: [0, 0.42, 0.8] }, 16);
        k.mirror((q) => q.box(0.42, 0.2, 0.62, M.gun, { p: [0.98, 0.3, 0.78] }).bar(0.3, 0.03, 0.05, M.titanium, { p: [0.98, 0.42, 0.66] }).bar(0.3, 0.03, 0.05, M.titanium, { p: [0.98, 0.42, 0.9] }));
      }
      k.box(0.5, 1.8, 0.4, M.dark, { p: [-1, -1.6, 1.1] }).tube([[-0.2, -0.8, 1.6], [0.1, -1.8, 1.8], [0.9, -2.5, 1.5]], 0.07, M.black, {}, 12, 6);
      return k.build();
    });
    const lists: Matrix4[][] = [[], [], []];
    const lamps: number[] = [];
    const put = (n: number, half: number, rot: number, off: number) => {
      for (let i = 0; i < n; i++) {
        const u = (i - (n - 1) / 2) * 3;
        const m = new Matrix4().makeRotationY(rot).multiply(new Matrix4().makeTranslation(u, 0, half));
        lists[(i * 2 + off) % 3].push(m);
        for (const du of [-1.48, 0]) {
          const v = new Vector3(u + du, 0.27, half + 0.08).applyMatrix4(new Matrix4().makeRotationY(rot));
          lamps.push(v.x, v.y, v.z);
        }
      }
    };
    put(14, ARENA_H / 2, 0, 0);
    put(14, ARENA_H / 2, Math.PI, 1);
    put(8, ARENA_W / 2, Math.PI / 2, 2);
    put(8, ARENA_W / 2, -Math.PI / 2, 0);
    variants.forEach((geo, v) => {
      const im = new InstancedMesh(geo, hull, lists[v].length);
      lists[v].forEach((m, i) => im.setMatrixAt(i, m));
      im.receiveShadow = true;
      im.frustumCulled = false;
      this.group.add(im);
    });

    const tower = new Kit();
    tower.plate([[-0.1, 0.9], [0.9, -0.1], [1.75, 0.1], [2, 0.9], [2, 1.6], [1.6, 2], [0.9, 2], [0.1, 1.75]], 0.5, M.titanium, { p: [-0.35, 0.05, -0.35] }, 0.1);
    tower.cyl(0.95, 1.05, 1.5, M.gun, { p: [0.7, -0.8, 0.7] }, 8);
    tower.cyl(0.62, 0.72, 0.36, M.dark, { p: [0.7, 0.45, 0.7] }, 8).ring(0.58, 0.42, 0.16, M.gold, { p: [0.7, 0.68, 0.7] }, 32);
    tower.torus(0.36, 0.04, glow(0x8fd4ff, 2.6), { p: [0.7, 0.74, 0.7] }, 32, 6);
    tower.at({ p: [0.7, 0.3, 0.7] }, (k) => k.radial(4, 0.86, (q) => q.box(0.26, 0.2, 0.34, M.steel), 0.4));
    const towers = new InstancedMesh(tower.build(), hull, 4);
    const corner = new Kit().cyl(0.2, 0.3, 0.34, M.titanium, {}, 8).cyl(0.12, 0.12, 0.42, glow(0xcfeaff, 3), {}, 8);
    corner.radial(3, 0.28, (q) => q.box(0.14, 0.2, 0.3, M.steel));
    [[1, 1, 0], [1, -1, 1], [-1, -1, 2], [-1, 1, 3]].forEach(([sx, sz, r], i) => {
      const m = new Matrix4().makeRotationY((r * Math.PI) / 2);
      m.setPosition((sx * ARENA_W) / 2, 0, (sz * ARENA_H) / 2);
      towers.setMatrixAt(i, m);
      const top = new Mesh(corner.build(), hull);
      top.position.set(sx * (ARENA_W / 2 + 0.7), 0.95, sz * (ARENA_H / 2 + 0.7));
      this.group.add(top);
      this.spinners.push({ o: top, v: i % 2 ? 1.2 : -1.2 });
    });
    towers.receiveShadow = true;
    towers.frustumCulled = false;
    this.group.add(towers);

    // Running lights chase around the rim.
    const lampGeo = new Kit().cyl(0.055, 0.07, 0.07, glow(0xffffff, 1), {}, 8).build();
    lampGeo.setAttribute('aSeq', new InstancedBufferAttribute(new Float32Array(lamps.length / 3).map((_, i) => i), 1));
    const lm = hullMaterial(1);
    const seq: N = varying(attribute('aSeq', 'float'));
    const chase = pow(sin(seq.mul(0.42).sub(g.time.mul(3.2))).mul(0.5).add(0.5), 12);
    lm.emissiveNode = mix(vec3(0.25, 0.55, 1), vec3(1, 0.25, 0.06), g.tension).mul(chase.mul(5).add(0.25)).mul(this.uPower);
    const lampMesh = new InstancedMesh(lampGeo, lm, lamps.length / 3);
    for (let i = 0; i < lamps.length / 3; i++) lampMesh.setMatrixAt(i, new Matrix4().makeTranslation(lamps[i * 3], lamps[i * 3 + 1], lamps[i * 3 + 2]));
    lampMesh.frustumCulled = false;
    this.group.add(lampMesh);
  }

  /** Rebuild the raised rail that traces the front line. */
  private layRails(grid: Grid): void {
    const { owner } = grid;
    const solid = (x: number, y: number) => x < 0 || y < 0 || x >= GRID_W || y >= GRID_H || owner[idx(x, y)] !== EMPTY;
    let n = 0;
    let jn = 0;
    const q0 = new Quaternion();
    const q1 = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.PI / 2);
    const m = new Matrix4();
    const pos = new Vector3();
    const scl = new Vector3(1, 1, 1);
    const cap = this.railOwner.count;
    const joint = (x: number, y: number) => {
      if (jn >= cap) return;
      const cx = Math.min(GRID_W - 1, Math.max(0, x)), cy = Math.min(GRID_H - 1, Math.max(0, y));
      this.joints.setMatrixAt(jn, m.compose(pos.set(wx(cx), 0, wz(cy)), q0, scl.set(1, 1, 1)));
      this.jointOwner.array[jn++] = owner[idx(cx, cy)];
    };
    // Horizontal runs: solid row `y`, hostile row `y + s`.
    for (const s of [1, -1]) {
      for (let y = 0; y < GRID_H; y++) {
        if (y + s < 0 || y + s >= GRID_H) continue;
        let x = 0;
        while (x < GRID_W) {
          if (!(solid(x, y) && !solid(x, y + s))) {
            x++;
            continue;
          }
          const x0 = x;
          const o = owner[idx(x, y)];
          while (x < GRID_W && solid(x, y) && !solid(x, y + s) && owner[idx(x, y)] === o) x++;
          // Reach into concave corners, stop on the centre of convex ones.
          const a = solid(x0 - 1, y + s) ? x0 - 1 : x0;
          const b = solid(x, y + s) ? x : x - 1;
          if (n < cap) {
            const len = Math.max(1, b - a) * CELL;
            this.rails.setMatrixAt(n, m.compose(pos.set((wx(a) + wx(b)) / 2, 0, wz(y)), q0, scl.set(len, 1, 1)));
            this.railOwner.array[n++] = o;
          }
          joint(a, y);
          joint(b, y);
        }
      }
      for (let x = 0; x < GRID_W; x++) {
        if (x + s < 0 || x + s >= GRID_W) continue;
        let y = 0;
        while (y < GRID_H) {
          if (!(solid(x, y) && !solid(x + s, y))) {
            y++;
            continue;
          }
          const y0 = y;
          const o = owner[idx(x, y)];
          while (y < GRID_H && solid(x, y) && !solid(x + s, y) && owner[idx(x, y)] === o) y++;
          const a = solid(x + s, y0 - 1) ? y0 - 1 : y0;
          const b = solid(x + s, y) ? y : y - 1;
          if (n < cap) {
            const len = Math.max(1, b - a) * CELL;
            this.rails.setMatrixAt(n, m.compose(pos.set(wx(x), 0, (wz(a) + wz(b)) / 2), q1, scl.set(len, 1, 1)));
            this.railOwner.array[n++] = o;
          }
        }
      }
    }
    this.rails.count = n;
    this.joints.count = jn;
    this.rails.instanceMatrix.needsUpdate = true;
    this.joints.instanceMatrix.needsUpdate = true;
    this.railOwner.needsUpdate = true;
    this.jointOwner.needsUpdate = true;
  }

  /** Follow the logical grid. (ox, oy) is where the latest capture closed, in cells. */
  sync(grid: Grid, ox: number, oy: number, instant: boolean): boolean {
    if (grid.version === this.territory.version) return false;
    this.territory.sync(grid, g.time.value, ox, oy, instant);
    this.layRails(grid);
    return true;
  }

  update(dt: number): void {
    for (const s of this.spinners) s.o.rotation.y += s.v * dt;
  }
}
