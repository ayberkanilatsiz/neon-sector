import {
  BufferAttribute, BufferGeometry, Color, Group, Mesh, MeshStandardNodeMaterial, PointLight, SphereGeometry, Vector3, type Object3D,
} from 'three/webgpu';
import { Phase } from '../../../shared/types.ts';
import type { PlayerView, View } from '../game/view.ts';
import { g, ownerColor, shipData } from './globals.ts';
import { Kit, M, glow, surf, type Surface } from './kit.ts';
import { energyMaterial } from './materials.ts';
import { noise2, noise3 } from './noise.ts';
import { PLAYER_HEX, wx, wz } from './space.ts';
import {
  type N, abs, cameraPosition, dot, exp, float, fract, max, mix, normalLocal, normalWorld, normalize, positionLocal, positionWorld, pow, sat,
  sin, smoothstep, uniform, uv, vec2, vec3,
} from './tsl.ts';

/** Nozzle positions decide where flames and exhaust particles leave the hull. */
interface Blueprint {
  hull: BufferGeometry;
  wing: BufferGeometry;
  wingAt: [number, number, number];
  rotor: BufferGeometry;
  rotorAt: [number, number, number][];
  floats?: BufferGeometry;
  nozzles: [number, number, number, number][];
}

const glass = surf(0x0a1420, 0.6, 0.08);
const navR = glow(0xff2a2a, 4);
const navG = glow(0x3aff6a, 4);
const lamp = glow(0xeaf6ff, 5);

function engine(k: Kit, x: number, y: number, z: number, r: number, len: number, shell: Surface, light: Surface): void {
  k.at({ p: [x, y, z], r: [Math.PI / 2, 0, 0] }, (q) => {
    q.cyl(r, r * 0.86, len, shell, {}, 18);
    q.ring(r * 1.14, r * 0.92, len * 0.16, M.titanium, { p: [0, len * 0.12, 0] }, 24);
    q.ring(r * 1.1, r * 0.92, len * 0.1, M.steel, { p: [0, -len * 0.2, 0] }, 24);
    q.turn([[r * 0.7, len * 0.46], [r * 1.06, len * 0.5], [r * 0.92, len * 0.7], [r * 0.74, len * 0.7], [r * 0.6, len * 0.5]], M.gun, {}, 24);
    q.cyl(r * 0.66, r * 0.66, 0.02, light, { p: [0, len * 0.56, 0] }, 18);
    for (let i = 0; i < 4; i++) q.bar(0.02, len * 0.5, 0.02, M.black, { p: [Math.sin(i * 1.57 + 0.78) * r, -len * 0.05, Math.cos(i * 1.57 + 0.78) * r] });
  });
}

/** CYAN: a long needle with razor wings swept far back. */
function interceptor(c: number): Blueprint {
  const E = glow(c, 3.4);
  const k = new Kit();
  k.plate([[0, -1.62], [0.1, -1.2], [0.2, -0.5], [0.27, 0.2], [0.24, 0.9], [-0.24, 0.9], [-0.27, 0.2], [-0.2, -0.5], [-0.1, -1.2]], 0.26, M.titanium, { p: [0, 0.06, 0] }, 0.07);
  k.plate([[0, -1.3], [0.3, -0.4], [0.5, 0.35], [0.46, 0.95], [-0.46, 0.95], [-0.5, 0.35], [-0.3, -0.4]], 0.2, M.dark, { p: [0, -0.08, 0] }, 0.05);
  k.mirror((q) => {
    q.plate([[0.13, -0.78], [0.24, -0.62], [0.42, 0.02], [0.34, 0.1], [0.2, -0.1]], 0.1, M.steel, { p: [0, 0.14, 0] }, 0.03);
    q.plate([[0.25, 0.12], [0.44, 0.1], [0.5, 0.62], [0.27, 0.72]], 0.12, M.titanium, { p: [0, 0.12, 0] }, 0.035);
    q.bar(0.025, 0.03, 0.92, E, { p: [0.225, 0.17, -0.3], r: [0, -0.17, 0] });
    q.bar(0.18, 0.03, 0.03, E, { p: [0.36, 0.2, 0.3] }).bar(0.18, 0.03, 0.03, E, { p: [0.37, 0.2, 0.4] });
    q.box(0.09, 0.08, 0.2, M.gun, { p: [0.36, 0.2, 0.55] });
    engine(q, 0.36, -0.02, 0.86, 0.17, 0.72, M.gun, glow(c, 6));
    q.cyl(0.018, 0.018, 0.5, M.steel, { p: [0.17, -0.02, -1.0], r: [Math.PI / 2, 0, 0] }, 6);
  });
  k.dome(0.16, glass, { p: [0, 0.14, -0.55], s: [0.85, 0.75, 2.1] });
  k.bar(0.012, 0.02, 0.6, E, { p: [0, 0.265, -0.55] });
  k.cyl(0.025, 0.05, 0.08, lamp, { p: [0, 0.05, -1.56], r: [Math.PI / 2, 0, 0] }, 8);
  k.ring(0.23, 0.16, 0.12, M.gold, { p: [0, 0.2, 0.34] }, 32).cyl(0.15, 0.15, 0.06, glow(c, 1.6), { p: [0, 0.18, 0.34] }, 24);
  k.plate([[-0.05, 0.62], [0.05, 0.62], [0.07, 1.12], [-0.07, 1.12]], 0.22, M.steel, { p: [0, 0.18, 0] }, 0.03);

  const w = new Kit();
  w.plate([[0, -0.42], [0.42, 0.02], [1.18, 0.86], [1.24, 1.2], [1.1, 1.16], [0.62, 0.72], [0, 0.6]], 0.07, M.titanium, {}, 0.025);
  w.plate([[0.05, -0.12], [0.4, 0.2], [0.86, 0.72], [0.56, 0.6], [0.05, 0.46]], 0.06, M.dark, { p: [0, 0.055, 0] }, 0.02);
  w.bar(0.03, 0.035, 1.36, E, { p: [0.62, 0.035, 0.2], r: [0, -0.73, 0] });
  w.bar(0.3, 0.02, 0.02, E, { p: [0.28, 0.095, 0.28] }).bar(0.24, 0.02, 0.02, E, { p: [0.31, 0.095, 0.36] });
  w.plate([[1.12, 0.72], [1.24, 0.86], [1.27, 1.34], [1.19, 1.34]], 0.2, M.steel, { p: [0, 0.03, 0] }, 0.02);
  w.cyl(0.028, 0.028, 0.06, navR, { p: [1.23, 0.1, 0.82] }, 8);
  return { hull: k.build(), wing: w.build(), wingAt: [0.3, 0, 0.05], rotor: rotor(c, 0.14, 3), rotorAt: [[0, 0.25, 0.34]], nozzles: [[-0.36, -0.02, 1.32, 0.17], [0.36, -0.02, 1.32, 0.17]] };
}

/** MAGENTA: two crescent hulls flying in formation around nothing, bridged by plasma. */
function phantom(c: number): Blueprint {
  const E = glow(c, 3.2);
  const k = new Kit();
  k.mirror((q) => {
    q.plate([[0.16, -1.28], [0.3, -1.0], [0.5, -0.3], [0.54, 0.4], [0.4, 1.0], [0.26, 0.86], [0.24, 0.3], [0.2, -0.4]], 0.24, M.steel, { p: [0, 0.04, 0] }, 0.06);
    q.plate([[0.24, -0.88], [0.42, -0.3], [0.46, 0.2], [0.34, 0.24], [0.27, -0.3]], 0.1, M.titanium, { p: [0, 0.19, 0] }, 0.035);
    q.ring(0.17, 0.115, 0.13, M.gold, { p: [0.38, 0.17, 0.48] }, 28).cyl(0.11, 0.11, 0.07, glow(c, 1.8), { p: [0.38, 0.17, 0.48] }, 20);
    q.bar(0.022, 0.03, 0.95, E, { p: [0.235, 0.12, -0.35], r: [0, -0.06, 0] });
    engine(q, 0.36, 0, 0.92, 0.13, 0.5, M.gun, glow(c, 6));
    q.bar(0.2, 0.05, 0.05, M.gun, { p: [0.14, 0, -0.2] }).bar(0.2, 0.05, 0.05, M.gun, { p: [0.14, 0, 0.62] });
    q.cyl(0.02, 0.02, 0.05, lamp, { p: [0.17, 0.08, -1.2] }, 8);
  });
  k.plate([[0, -0.72], [0.09, -0.5], [0.11, 0.02], [0, 0.22], [-0.11, 0.02], [-0.09, -0.5]], 0.2, M.titanium, { p: [0, 0.1, 0] }, 0.05);
  k.dome(0.08, glass, { p: [0, 0.18, -0.3], s: [0.8, 0.8, 2] });
  k.bar(0.03, 0.03, 0.6, glow(c, 5), { p: [0, 0.02, 0.5] });

  const w = new Kit();
  // Forward-swept scythe.
  w.plate([[0, -0.1], [0.35, -0.34], [0.92, -0.92], [1.02, -0.9], [0.86, -0.3], [0.5, 0.24], [0, 0.44]], 0.07, M.dark, {}, 0.025);
  w.plate([[0.1, -0.05], [0.4, -0.27], [0.82, -0.7], [0.68, -0.25], [0.4, 0.12]], 0.05, M.steel, { p: [0, 0.055, 0] }, 0.02);
  w.bar(0.028, 0.03, 1.1, E, { p: [0.72, 0.045, -0.3], r: [0, 0.42, 0] });
  w.cyl(0.026, 0.026, 0.06, navR, { p: [0.95, 0.06, -0.86] }, 8);

  const f = new Kit();
  // Shards that hover free of the hull.
  f.mirror((q) => {
    q.plate([[0.98, 0.1], [1.22, -0.2], [1.24, 0.3], [1.04, 0.52]], 0.08, M.titanium, {}, 0.025).bar(0.015, 0.03, 0.34, E, { p: [1.1, 0.05, 0.14], r: [0, 0.1, 0] });
    q.plate([[0.66, 0.52], [0.9, 0.42], [0.84, 0.9], [0.68, 0.98]], 0.07, M.steel, {}, 0.02);
    q.plate([[0.12, -1.62], [0.2, -1.52], [0.2, -1.3], [0.12, -1.38]], 0.06, M.titanium, {}, 0.015);
  });
  return {
    hull: k.build(), wing: w.build(), wingAt: [0.48, 0, 0], rotor: rotor(c, 0.1, 4), rotorAt: [[-0.38, 0.24, 0.48], [0.38, 0.24, 0.48]],
    floats: f.build(), nozzles: [[-0.36, 0, 1.24, 0.13], [0.36, 0, 1.24, 0.13]],
  };
}

/** GREEN: a faceted arrowhead with three thrusters and working stabilisers. */
function viper(c: number): Blueprint {
  const E = glow(c, 2.8);
  const k = new Kit();
  k.plate([[0, -1.5], [0.24, -0.86], [0.56, 0.0], [0.66, 0.74], [0.42, 1.04], [-0.42, 1.04], [-0.66, 0.74], [-0.56, 0.0], [-0.24, -0.86]], 0.22, M.dark, { p: [0, -0.04, 0] }, 0.06);
  k.plate([[0, -1.36], [0.14, -0.86], [0.19, -0.3], [0, -0.14], [-0.19, -0.3], [-0.14, -0.86]], 0.22, M.titanium, { p: [0, 0.1, 0] }, 0.07);
  k.mirror((q) => {
    q.plate([[0.22, -0.66], [0.42, -0.14], [0.36, 0.1], [0.23, -0.12]], 0.14, M.steel, { p: [0, 0.12, 0], r: [0, 0, -0.1] }, 0.045);
    q.plate([[0.36, 0.2], [0.55, 0.04], [0.62, 0.6], [0.4, 0.82]], 0.15, M.titanium, { p: [0, 0.12, 0], r: [0, 0, -0.08] }, 0.05);
    q.bar(0.024, 0.03, 0.86, E, { p: [0.33, 0.12, -0.42], r: [0, -0.36, 0] });
    q.bar(0.03, 0.03, 0.3, E, { p: [0.34, 0.16, 0.46] });
    q.plate([[0.1, 0.62], [0.26, 0.62], [0.3, 1.12], [0.16, 1.12]], 0.12, M.gun, { p: [0, 0.14, 0] }, 0.03);
    engine(q, 0.42, 0, 0.98, 0.135, 0.5, M.gun, glow(c, 5));
    q.cyl(0.022, 0.022, 0.62, M.steel, { p: [0.29, -0.02, -0.92], r: [Math.PI / 2, 0, 0] }, 6).cyl(0.034, 0.034, 0.12, M.gun, { p: [0.29, -0.02, -1.2], r: [Math.PI / 2, 0, 0] }, 8);
  });
  engine(k, 0, 0.05, 1.02, 0.175, 0.62, M.gun, glow(c, 6));
  k.dome(0.13, glass, { p: [0, 0.17, -0.74], s: [0.8, 0.8, 2.2] });
  k.ring(0.22, 0.15, 0.13, M.gold, { p: [0, 0.17, 0.26] }, 6).cyl(0.14, 0.14, 0.06, glow(c, 1.5), { p: [0, 0.17, 0.26] }, 6);
  k.cyl(0.02, 0.045, 0.08, lamp, { p: [0, 0.04, -1.44], r: [Math.PI / 2, 0, 0] }, 8);

  const w = new Kit();
  w.plate([[0, -0.12], [0.36, 0.0], [0.72, 0.42], [0.78, 0.96], [0.62, 0.86], [0.34, 0.56], [0, 0.6]], 0.1, M.steel, {}, 0.035);
  w.plate([[0.08, 0.06], [0.34, 0.12], [0.58, 0.44], [0.32, 0.42], [0.08, 0.44]], 0.07, M.titanium, { p: [0, 0.07, 0] }, 0.025);
  w.plate([[0.5, -0.36], [0.66, -0.5], [0.72, 0.34], [0.58, 0.3]], 0.05, M.dark, { p: [0, -0.02, 0] }, 0.02);
  w.bar(0.026, 0.03, 0.56, E, { p: [0.55, 0.06, 0.2], r: [0, -0.7, 0] });
  w.bar(0.02, 0.24, 0.4, M.titanium, { p: [0.73, 0.1, 0.72], r: [0, 0, 0.3] });
  w.cyl(0.026, 0.026, 0.06, navG, { p: [0.69, 0.02, -0.4] }, 8);
  return { hull: k.build(), wing: w.build(), wingAt: [0.54, -0.01, 0.14], rotor: rotor(c, 0.13, 6), rotorAt: [[0, 0.24, 0.26]], nozzles: [[-0.42, 0, 1.3, 0.135], [0, 0.05, 1.42, 0.175], [0.42, 0, 1.3, 0.135]] };
}

/** ORANGE: a dockyard tug that grew armour; everything is built around the reactor. */
function titan(c: number): Blueprint {
  const E = glow(c, 3);
  const k = new Kit();
  k.box(1.0, 0.3, 1.7, M.gun, { p: [0, -0.02, 0.1] }, 0.09);
  k.plate([[-0.34, -1.12], [0.34, -1.12], [0.56, -0.8], [0.56, -0.42], [-0.56, -0.42], [-0.56, -0.8]], 0.3, M.titanium, { p: [0, 0.04, 0] }, 0.08);
  k.plate([[-0.2, -1.3], [0.2, -1.3], [0.27, -1.1], [-0.27, -1.1]], 0.18, M.steel, { p: [0, 0, 0] }, 0.04);
  k.mirror((q) => {
    q.box(0.26, 0.34, 1.34, M.titanium, { p: [0.62, 0, 0.18] }, 0.08);
    q.box(0.14, 0.1, 0.5, M.dark, { p: [0.62, 0.2, -0.12] }).bar(0.05, 0.03, 0.42, E, { p: [0.62, 0.26, -0.12] });
    for (let i = 0; i < 4; i++) q.bar(0.22, 0.03, 0.05, M.black, { p: [0.62, 0.18, 0.36 + i * 0.1] });
    q.cyl(0.045, 0.045, 1.0, M.copper, { p: [0.43, 0.17, 0.3], r: [Math.PI / 2, 0, 0] }, 8);
    q.box(0.2, 0.14, 0.24, M.steel, { p: [0.3, 0.22, -0.72] }).cyl(0.03, 0.03, 0.02, lamp, { p: [0.3, 0.0, -1.125], r: [Math.PI / 2, 0, 0] }, 8);
    engine(q, 0.36, 0.02, 1.08, 0.2, 0.5, M.gun, glow(c, 5));
  });
  k.ring(0.5, 0.36, 0.26, M.titanium, { p: [0, 0.2, 0.14] }, 40).ring(0.35, 0.29, 0.2, M.gold, { p: [0, 0.2, 0.14] }, 40);
  k.cyl(0.28, 0.28, 0.05, glow(c, 1.1), { p: [0, 0.14, 0.14] }, 32);
  k.at({ p: [0, 0.34, 0.14] }, (q) => q.radial(8, 0.43, (b) => b.cyl(0.028, 0.028, 0.04, M.gun, {}, 6)));
  k.dome(0.13, glass, { p: [0, 0.19, -0.66], s: [1.5, 0.7, 1.1] });
  k.bar(0.34, 0.025, 0.02, E, { p: [0, 0.2, -0.88] });

  const w = new Kit();
  w.plate([[0, -0.62], [0.3, -0.5], [0.46, -0.1], [0.46, 0.56], [0.28, 0.8], [0, 0.8]], 0.2, M.steel, {}, 0.06);
  w.plate([[0.05, -0.4], [0.24, -0.32], [0.33, -0.04], [0.33, 0.4], [0.05, 0.5]], 0.09, M.dark, { p: [0, 0.13, 0] }, 0.03);
  w.bar(0.03, 0.03, 0.64, E, { p: [0.4, 0.1, 0.22] });
  w.cyl(0.09, 0.09, 0.7, M.gun, { p: [0.5, -0.04, 0.16], r: [Math.PI / 2, 0, 0] }, 12).ring(0.12, 0.08, 0.1, M.titanium, { p: [0.5, -0.04, -0.12], r: [Math.PI / 2, 0, 0] }, 16);
  w.cyl(0.026, 0.026, 0.05, navR, { p: [0.36, 0.13, -0.4] }, 8);
  return { hull: k.build(), wing: w.build(), wingAt: [0.74, -0.01, 0.1], rotor: rotor(c, 0.27, 5), rotorAt: [[0, 0.24, 0.14]], nozzles: [[-0.36, 0.02, 1.42, 0.2], [0.36, 0.02, 1.42, 0.2]] };
}

function rotor(c: number, r: number, n: number): BufferGeometry {
  const k = new Kit();
  k.cyl(r * 0.3, r * 0.4, r * 0.5, glow(0xffffff, 3.4), {}, 12);
  k.radial(n, r * 0.62, (q) => q.plate([[-r * 0.16, -r * 0.32], [r * 0.22, -r * 0.24], [r * 0.12, r * 0.34], [-r * 0.08, r * 0.3]], r * 0.2, M.titanium, {}, r * 0.05));
  k.torus(r * 0.98, r * 0.06, glow(c, 4), {}, 28, 5);
  return k.build();
}

const BUILDERS = [interceptor, phantom, viper, titan];

/** Flat quads trailing each nozzle; the shader does the rest. */
function flameGeometry(nozzles: Blueprint['nozzles']): BufferGeometry {
  const pos: number[] = [];
  const tex: number[] = [];
  for (const [x, y, z, r] of nozzles) {
    const w = r * 1.7, l = r * 11;
    const v = [[-w, 0, 0, 0], [w, 0, 1, 0], [w, l, 1, 1], [-w, 0, 0, 0], [w, l, 1, 1], [-w, l, 0, 1]];
    for (const [dx, dz, u, t] of v) {
      pos.push(x + dx, y, z + dz);
      tex.push(u, t);
    }
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  geo.setAttribute('uv', new BufferAttribute(new Float32Array(tex), 2));
  geo.setAttribute('normal', new BufferAttribute(new Float32Array(pos.length).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  return geo;
}

const objUniform = (name: string, fallback: number): N =>
  uniform(fallback).onObjectUpdate(({ object }: { object: Object3D }) => (object.userData[name] as number | undefined) ?? fallback);

const HEADING = [0, 0, -Math.PI / 2, Math.PI, Math.PI / 2];
export const SHIP_Y = 0.46;
export const SHIP_SCALE = 1.2;

export class ShipModel {
  readonly root = new Group();
  private body = new Group();
  private wingL: Mesh;
  private wingR: Mesh;
  private rotors: Mesh[] = [];
  private floats: Mesh | null = null;
  private flames: Mesh;
  private shield: Mesh;
  private meshes: Mesh[] = [];
  readonly nozzles: Blueprint['nozzles'];
  yaw = 0;
  private bank = 0;
  private pitch = 0;
  thrust = 0;
  private burst = 0;
  private spread = 0;
  private lastFacing = 1;
  form = 0;
  private shieldOn = 0;

  constructor(readonly slot: number, hullMat: MeshStandardNodeMaterial) {
    const hex = PLAYER_HEX[slot];
    const col = new Color(hex);
    const cv = vec3(col.r, col.g, col.b);
    const b = BUILDERS[slot](hex);
    this.nozzles = b.nozzles;
    const part = (geo: BufferGeometry, x = 0, y = 0, z = 0) => {
      const m = new Mesh(geo, hullMat);
      m.position.set(x, y, z);
      m.castShadow = true;
      m.receiveShadow = false;
      m.userData = { glow: 1, dissolve: 0, flash: 0, heat: 0 };
      this.meshes.push(m);
      this.body.add(m);
      return m;
    };
    part(b.hull);
    this.wingR = part(b.wing, ...b.wingAt);
    this.wingL = part(b.wing, -b.wingAt[0], b.wingAt[1], b.wingAt[2]);
    this.wingL.scale.x = -1;
    for (const at of b.rotorAt) this.rotors.push(part(b.rotor, ...at));
    if (b.floats) this.floats = part(b.floats);

    // Exhaust: a turbulent cone with shock diamonds, squeezed by the throttle.
    const power = objUniform('power', 0);
    const u = uv();
    const x = u.x.sub(0.5).mul(2);
    const len = u.y.div(max(power, 0.02));
    const n = noise2(vec2(u.x.mul(5), u.y.mul(9).sub(g.time.mul(22)))).sub(0.5);
    const width = float(0.62).sub(len.mul(0.42)).add(n.mul(0.25));
    const body = smoothstep(width, width.mul(0.1), abs(x)).mul(smoothstep(1, 0.25, len));
    const core = smoothstep(width.mul(0.55), 0, abs(x)).mul(smoothstep(0.62, 0, len));
    const diamonds = pow(sin(u.y.mul(46).sub(g.time.mul(9))).mul(0.5).add(0.5), 3).mul(core);
    const fm = energyMaterial(cv.mul(body.mul(1.5)).add(vec3(1).mul(core.mul(1.8).add(diamonds.mul(1.6)))).mul(sat(power.mul(3))), { side: 'double' });
    this.flames = new Mesh(flameGeometry(b.nozzles), fm);
    this.flames.userData.power = 0;
    this.body.add(this.flames);

    // Shield: Fresnel shell, hex weave, and ripples that start where it was struck.
    const on = objUniform('on', 0);
    const charge = objUniform('charge', 1);
    const hitAge = objUniform('hitAge', 9);
    const hx = objUniform('hx', 0);
    const hz = objUniform('hz', 1);
    const vdir = normalize(cameraPosition.sub(positionWorld));
    const fres = pow(float(1).sub(abs(dot(normalWorld, vdir))), 2.4);
    const pl = positionLocal;
    const weave = smoothstep(0.42, 0.5, abs(fract(pl.x.mul(4).add(pl.z.mul(2.3))).sub(0.5)))
      .max(smoothstep(0.42, 0.5, abs(fract(pl.x.mul(4).sub(pl.z.mul(2.3))).sub(0.5))))
      .max(smoothstep(0.44, 0.5, abs(fract(pl.z.mul(4.6)).sub(0.5))));
    const hitD = float(1).sub(dot(normalize(normalLocal), normalize(vec3(hx, 0.25, hz))));
    const ripple = exp(pow(hitD.sub(hitAge.mul(2.6)).mul(7), 2).negate()).mul(exp(hitAge.mul(-3.2)));
    const impact = exp(hitD.mul(-6)).mul(exp(hitAge.mul(-6)));
    const flick = noise3(vec3(pl.xz.mul(3), g.time.mul(1.4))).mul(0.5).add(0.6);
    const low = mix(vec3(1, 0.18, 0.06), mix(cv, vec3(0.8, 0.95, 1), 0.3), smoothstep(0.12, 0.35, charge));
    const sm = energyMaterial(low.mul(fres.mul(0.62).add(weave.mul(fres).mul(0.55)).mul(flick).mul(on).add(ripple.mul(2.4)).add(impact.mul(3.4))));
    this.shield = new Mesh(new SphereGeometry(1, 40, 20, 0, Math.PI * 2, 0, Math.PI * 0.55), sm);
    this.shield.scale.set(1.42, 0.72, 1.72);
    this.shield.position.set(0, -0.12, 0.05);
    this.shield.userData = { on: 0, charge: 1, hitAge: 9, hx: 0, hz: 1 };
    this.body.add(this.shield);
    this.root.add(this.body);
    this.root.scale.setScalar(SHIP_SCALE);
  }

  strike(ang: number): void {
    // World angle of the hit, brought into ship space.
    const a = ang + this.yaw;
    Object.assign(this.shield.userData, { hitAge: 0, hx: Math.cos(a), hz: Math.sin(a) });
  }

  /** Drive every animated part. `k` holds the state this frame. */
  animate(dt: number, t: number, k: { facing: number; moving: boolean; cutting: boolean; shield: number; shieldUp: boolean; boost: boolean; danger: number }): void {
    const want = HEADING[k.facing] ?? 0;
    let d = want - this.yaw;
    d -= Math.PI * 2 * Math.round(d / (Math.PI * 2));
    const turn = d * Math.min(1, dt * 17);
    this.yaw += turn;
    if (k.facing !== this.lastFacing) {
      this.lastFacing = k.facing;
      this.burst = 1;
    }
    this.burst *= Math.exp(-dt * 5);
    const rate = turn / Math.max(dt, 1e-4);
    this.bank += (Math.max(-0.7, Math.min(0.7, rate * 0.06)) - this.bank) * Math.min(1, dt * 12);
    const thrust = k.moving ? (k.boost ? 1 : 0.68) + (k.cutting ? 0.16 : 0) : 0.16;
    this.thrust += (thrust - this.thrust) * Math.min(1, dt * 9);
    this.pitch += ((k.moving ? 0.07 : 0) - this.pitch) * Math.min(1, dt * 7);
    this.spread += ((k.cutting ? 1 : 0) - this.spread) * Math.min(1, dt * 7);

    this.body.rotation.set(this.pitch, this.yaw, this.bank, 'YXZ');
    this.body.position.y = Math.sin(t * 2.3 + this.slot) * 0.025;
    // Wings tuck in on the border and spread for a cut.
    const flap = Math.sin(t * 7 + this.slot) * 0.012;
    const sweep = (1 - this.spread) * 0.24;
    this.wingR.rotation.set(0, -sweep, 0.05 + flap + this.bank * 0.25);
    this.wingL.rotation.set(0, sweep, -0.05 - flap + this.bank * 0.25);
    this.rotors.forEach((r, i) => (r.rotation.y += dt * (5 + this.thrust * 15) * (i % 2 ? -1 : 1)));
    if (this.floats) {
      this.floats.position.set(Math.sin(t * 1.9) * 0.03, Math.sin(t * 2.7) * 0.05, Math.cos(t * 1.4) * 0.03);
      this.floats.scale.setScalar(1 + this.spread * 0.08 + Math.sin(t * 3.1) * 0.012);
    }
    this.flames.userData.power = Math.min(1.15, this.thrust * 0.62 + this.burst * 0.42) * (1 - this.form);

    const s = this.shield.userData;
    this.shieldOn += ((k.shieldUp ? 1 : 0) - this.shieldOn) * Math.min(1, dt * 9);
    s.on = this.shieldOn * (k.shield < 0.2 ? 0.55 + 0.45 * Math.sin(t * 18) : 1) * (1 - this.form);
    s.charge = k.shield;
    s.hitAge += dt;
    this.shield.visible = this.shieldOn > 0.01 || s.hitAge < 1.5;

    for (const m of this.meshes) {
      m.userData.dissolve = this.form;
      m.userData.glow = 0.62 + this.thrust * 0.6 + this.burst * 0.8;
      m.userData.heat = k.danger;
    }
  }

  /** Scale the emissive parts, for close-up views where they would wash the hull out. */
  dim(k: number): void {
    for (const m of this.meshes) m.userData.glow *= k;
  }

  setVisible(v: boolean): void {
    this.root.visible = v;
  }
}

const LAMP_REACH = 7.5;
const LAMP_DECAY = 1.7;

/** All ships in a match, following the view. */
export class Fleet {
  readonly group = new Group();
  readonly ships: ShipModel[] = [];
  private lights: PointLight[] = [];
  private dead = [false, false, false, false];
  readonly nozzle = new Vector3();

  constructor(hull: MeshStandardNodeMaterial) {
    for (let i = 0; i < 4; i++) {
      const s = new ShipModel(i, hull);
      this.ships.push(s);
      this.group.add(s.root);
      const l = new PointLight(ownerColor[i + 1], 0, LAMP_REACH, LAMP_DECAY);
      this.lights.push(l);
      this.group.add(l);
    }
  }

  setLights(on: boolean): void {
    for (const l of this.lights) {
      if (on && !l.parent) this.group.add(l);
      if (!on) l.removeFromParent();
    }
  }

  /** Ship lamps without a pilot in this match. */
  idleLights(view: View): PointLight[] {
    this.idle.length = 0;
    for (const p of view.players) if (!p.active) this.idle.push(this.lights[p.slot]);
    return this.idle;
  }
  private idle: PointLight[] = [];

  update(view: View, dt: number, t: number): void {
    for (const p of view.players) {
      const s = this.ships[p.slot];
      const show = p.active && !p.out && (p.alive || s.form < 1);
      if (!p.active || (p.out && !p.alive) || !p.alive) {
        s.form = 1;
        this.dead[p.slot] = true;
      } else {
        // Materialise after a respawn: the hull knits itself back together.
        s.form = Math.max(0, s.form - dt * 1.25);
        this.dead[p.slot] = false;
      }
      s.setVisible(show && p.alive);
      const x = wx(p.x), z = wz(p.y);
      s.root.position.set(x, SHIP_Y, z);
      const danger = p.spark >= 0 && p.trailLen > 0 ? Math.min(1, p.spark / p.trailLen) : 0;
      s.animate(dt, t, {
        facing: p.facing, moving: p.moving && p.alive, cutting: p.cutting, shield: p.shield,
        shieldUp: p.alive && !p.cutting && p.shield > 0 && view.phase <= Phase.Play, boost: p.speedT > 0, danger: danger * 0.7,
      });
      const lit = p.alive ? 0.75 + s.thrust * 0.6 : 0;
      const lamp = this.lights[p.slot];
      lamp.color.copy(ownerColor[p.slot + 1]);
      lamp.position.set(x, 1.25, z);
      lamp.distance = LAMP_REACH;
      lamp.decay = LAMP_DECAY;
      lamp.intensity = p.active ? lit * 7 : 0;
      shipData[p.slot].set(x, z, lit * (p.cutting ? 0.95 : 0.6), 0);
    }
  }

  /** World position of an exhaust port, for particles. */
  port(p: PlayerView, i: number): Vector3 {
    const s = this.ships[p.slot];
    const [x, y, z] = s.nozzles[i % s.nozzles.length];
    const c = Math.cos(s.yaw), n = Math.sin(s.yaw);
    return this.nozzle.set(wx(p.x) + (x * c + z * n) * SHIP_SCALE, SHIP_Y + y * SHIP_SCALE, wz(p.y) + (-x * n + z * c) * SHIP_SCALE);
  }
}
