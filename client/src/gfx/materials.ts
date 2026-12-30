import {
  AdditiveBlending, BackSide, Color, CustomBlending, DoubleSide, MaxEquation, Mesh, MeshBasicMaterial, MeshBasicNodeMaterial,
  MeshStandardNodeMaterial, OneFactor, PMREMGenerator, PlaneGeometry, Scene, SphereGeometry, type Object3D, type Texture, type WebGPURenderer,
} from 'three/webgpu';
import { g } from './globals.ts';
import { cell4, noise3 } from './noise.ts';
import {
  type N, abs, attribute, float, fract, instanceIndex, mix, normalGeometry, normalLocal, normalize, positionGeometry, pow, sat, select, sin, smoothstep, step,
  transformNormalToView, uniform, varying, vec2, vec3, vec4, Discard, Fn,
} from './tsl.ts';

/** Per-object knobs read from `object.userData`; one material serves every machine. */
const knob = (name: string, fallback: number): N =>
  uniform(fallback).onObjectUpdate(({ object }: { object: Object3D }) => (object.userData[name] as number | undefined) ?? fallback);

/**
 * The hull shader: vertex-baked metal with procedural panel lines, per-panel wear and
 * tiny per-panel normal tilt, so flat plates break up reflections like real machined armour.
 *
 * userData knobs: glow (emissive multiplier), heat (0-1 towards white-orange failure),
 * dissolve (0-1), flash (0-1 white hit flash), wave (0-1: light runs along the copies of an
 * instanced part).
 */
export function hullMaterial(panel = 5): MeshStandardNodeMaterial {
  const m = new MeshStandardNodeMaterial();
  const col: N = attribute('aCol', 'vec3');
  const mre: N = attribute('aMre', 'vec3');
  const lit = step(0.001, mre.z);
  // Raw geometry space, so the pattern rides along with instanced and animated parts.
  const p: N = positionGeometry;
  const an = abs(normalGeometry);

  const uvp = select(an.y.greaterThan(an.x.max(an.z)), p.xz, select(an.x.greaterThan(an.z), p.zy, p.xy)).mul(panel);
  const row = uvp.y.floor();
  const q = vec2(uvp.x.add(cell4(vec2(row, 3)).x.mul(0.7)), uvp.y);
  const id: N = cell4(q.floor().add(vec2(11, 5)));
  const f = fract(q);
  const edge = f.min(f.oneMinus());
  const groove = smoothstep(0.0, 0.055, edge.x.min(edge.y));
  const wear = noise3(p.mul(panel * 4.3));

  const beat = pow(sin(g.time.mul(5).sub(float(instanceIndex).mul(0.7))).mul(0.5).add(0.5), 4);
  const glowK = knob('glow', 1).mul(varying(mix(1, beat.mul(0.8).add(0.65), knob('wave', 0))));
  const heat = knob('heat', 0);
  const flash = knob('flash', 0);
  const dissolve = knob('dissolve', 0);
  const n3 = noise3(p.mul(7).add(vec3(0, g.time.mul(0.4), 0)));

  m.colorNode = Fn(() => {
    // Burn away along a noise front.
    Discard(n3.lessThan(dissolve.mul(1.02).sub(0.01)));
    const base = col.mul(id.x.mul(0.34).add(0.8)).mul(mix(0.42, 1, groove)).mul(wear.mul(0.16).add(0.9));
    return vec4(mix(base, col.mul(0.15), lit), 1);
  })();
  m.metalnessNode = mre.x;
  m.roughnessNode = sat(mre.y.add(id.y.sub(0.5).mul(0.2)).add(wear.sub(0.5).mul(0.16)).add(groove.oneMinus().mul(0.25)));
  m.normalNode = transformNormalToView(normalize(normalLocal.add(id.yzw.sub(0.5).mul(0.075).mul(lit.oneMinus()))));
  const crack = smoothstep(0.62, 0.9, noise3(p.mul(5).add(g.time.mul(0.9)))).mul(heat).mul(lit.oneMinus());
  const rim = smoothstep(0.1, 0, n3.sub(dissolve)).mul(step(0.001, dissolve));
  const hot = mix(col, vec3(1, 0.75, 0.5), heat.mul(0.55));
  m.emissiveNode = hot.mul(mre.z).mul(glowK)
    .add(vec3(1, 0.32, 0.06).mul(crack.mul(3.2)))
    .add(vec3(0.35, 0.8, 1).mul(rim.mul(5)))
    .add(vec3(1).mul(flash.mul(2)));
  return m;
}

/** Unlit energy. `value` is linear HDR light; everything it emits feeds bloom. */
export function energyMaterial(value: N, opts: { max?: boolean; depthTest?: boolean; side?: 'double' | 'back' } = {}): MeshBasicNodeMaterial & { emissiveNode: N } {
  const m = new MeshBasicNodeMaterial() as MeshBasicNodeMaterial & { emissiveNode: N };
  m.colorNode = vec4(0, 0, 0, 1);
  m.emissiveNode = value;
  m.transparent = true;
  m.depthWrite = false;
  m.depthTest = opts.depthTest ?? true;
  if (opts.max) {
    // Overlapping pieces of the same beam merge instead of doubling up.
    m.blending = CustomBlending;
    m.blendEquation = MaxEquation;
    m.blendSrc = OneFactor;
    m.blendDst = OneFactor;
  } else m.blending = AdditiveBlending;
  if (opts.side === 'double') m.side = DoubleSide;
  if (opts.side === 'back') m.side = BackSide;
  return m;
}

/** A dark studio of coloured strip lights, prefiltered into the reflections on all metal. */
export function buildReflections(renderer: WebGPURenderer, accent: Color, accent2: Color): Texture {
  const s = new Scene();
  const shell = new MeshBasicMaterial({ color: 0x05070d, side: BackSide });
  s.add(new Mesh(new SphereGeometry(50, 24, 12), shell));
  const strip = (c: Color | number, k: number, w: number, h: number, x: number, y: number, z: number) => {
    const m = new Mesh(new PlaneGeometry(w, h), new MeshBasicMaterial({ color: new Color(c).multiplyScalar(k), side: DoubleSide }));
    m.position.set(x, y, z);
    m.lookAt(0, 0, 0);
    s.add(m);
  };
  strip(0xdfeaff, 7, 26, 3.2, 0, 30, -16);
  strip(0xdfeaff, 3.2, 3, 20, -22, 26, 4);
  strip(accent, 7, 3.5, 26, 30, 14, 0);
  strip(accent2, 6, 26, 2.6, 6, 20, 26);
  strip(accent, 3.5, 20, 3, -28, 6, 16);
  strip(0xffffff, 10, 3, 3, 10, 34, 6);
  strip(0x1b2f58, 2.4, 60, 60, 0, -40, 0);
  const gen = new PMREMGenerator(renderer);
  const rt = gen.fromScene(s, 0.02);
  s.traverse((o) => {
    const mesh = o as Mesh;
    mesh.geometry?.dispose();
    (mesh.material as MeshBasicMaterial | undefined)?.dispose();
  });
  gen.dispose();
  return rt.texture;
}
