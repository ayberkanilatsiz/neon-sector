import { DT, EMPTY, MAX_SEGMENTS, TICK_RATE } from './constants.ts';
import { moverX, moverY } from './grid.ts';
import { TAU, clamp, datan2, dcos, dsin, turnTowards } from './math.ts';
import { BossKind, BossState, EnemyKind, ShotKind, type Boss, type PlayerState } from './types.ts';
import type { World } from './world.ts';

const RADIUS = [10, 10.6, 11, 5.4, 11.4];
const ESCORT_BEAM = 44;
const sec = (s: number) => Math.round(s * TICK_RATE);

export function createBoss(kind: BossKind, slot: number, x: number, y: number, scale = 1): Boss {
  const r = RADIUS[kind] * scale;
  const b: Boss = {
    kind, slot, scale, alive: true, x, y, vx: 0, vy: 0, a: 0, r, r0: r,
    state: BossState.Drift, st: 0, left: sec(2.5), phase: 0, cd: 0, next: 0, beamA: 0, beamLen: 0, beamDir: 1,
    field: 0, stun: 0, target: -1, segX: [], segY: [], segs: 0,
  };
  if (kind === BossKind.Serpent) {
    b.segs = 12;
    for (let i = 0; i < MAX_SEGMENTS; i++) {
      b.segX.push(x - i * 0.5);
      b.segY.push(y);
    }
  }
  return b;
}

/** Collision radius of a full-size Serpent body segment; the renderer sizes its plates from this. */
export const segmentRadius = (i: number, n: number) => 2.7 - 1.5 * (i / Math.max(1, n));

function enter(w: World, b: Boss, state: BossState, seconds: number): void {
  b.state = state;
  b.st = 0;
  b.left = Math.max(1, sec(seconds));
  w.events.push({ t: 'boss', i: b.slot, state, x: b.x, y: b.y });
}

const aimAt = (b: Boss, p: PlayerState) => datan2(moverY(p) - b.y, moverX(p) - b.x);

export function updateBosses(w: World): void {
  for (const b of w.bosses) if (b.alive) updateBoss(w, b);
  if (w.bosses.length > 1) spread(w);
}

/** Enough of the others are busy attacking for this one to hold back. */
function crowded(w: World, b: Boss): boolean {
  let n = 0;
  for (const o of w.bosses) if (o !== b && o.alive && o.state !== BossState.Drift) n++;
  return n >= w.rules.attackers;
}

/** Guardians that drift into each other slide apart instead of merging into one shape. */
function spread(w: World): void {
  const all = w.bosses;
  for (let i = 0; i < all.length; i++) {
    for (let j = i + 1; j < all.length; j++) {
      const a = all[i], b = all[j];
      if (!a.alive || !b.alive) continue;
      const dx = b.x - a.x, dy = b.y - a.y;
      const d = Math.sqrt(dx * dx + dy * dy);
      const over = (a.r + b.r) * 1.1 - d;
      if (over <= 0) continue;
      const push = Math.min(0.24, over * 0.08) / Math.max(d, 0.01);
      nudge(w, a, -dx * push, -dy * push);
      nudge(w, b, dx * push, dy * push);
    }
  }
}
function nudge(w: World, b: Boss, x: number, y: number): void {
  if (w.grid.ownerAt(b.x + x, b.y + y) !== EMPTY) return;
  b.x += x;
  b.y += y;
}

function updateBoss(w: World, b: Boss): void {
  b.st++;
  b.left--;
  if (b.left <= 0 && b.state === BossState.Drift && crowded(w, b)) b.left = sec(0.25);
  if (b.stun > 0) b.stun--;

  // Shrinking territory folds the armour inwards; the hitbox follows exactly.
  const fit = clamp(w.grid.maxDist * 0.72, 2.2, 99);
  const want = Math.min(b.r0 * (1 - 0.38 * w.progress), fit);
  b.r += (want - b.r) * 0.04;

  switch (b.kind) {
    case BossKind.Sentinel: sentinel(w, b); break;
    case BossKind.Abyss: abyss(w, b); break;
    case BossKind.Colossus: colossus(w, b); break;
    case BossKind.Serpent: serpent(w, b); break;
    case BossKind.Overlord: overlord(w, b); break;
  }

  let r = b.r;
  if (b.kind === BossKind.Abyss && b.state === BossState.Lash) r = b.field;
  w.hazard(b.x, b.y, r);
}

const anger = (w: World) => w.pace * (1 + 0.45 * w.progress);

/** Smooth wandering: hold a cruising speed and let the heading drift. */
function cruise(w: World, b: Boss, speed: number, wander: number): void {
  if (b.stun > 0) speed *= 0.3;
  let a = datan2(b.vy, b.vx);
  if (b.vx === 0 && b.vy === 0) a = w.rng.range(0, TAU);
  a += w.rng.range(-wander, wander) * DT * 8;
  const v = Math.sqrt(b.vx * b.vx + b.vy * b.vy);
  const nv = v + clamp(speed - v, -40 * DT, 40 * DT);
  b.vx = dcos(a) * nv;
  b.vy = dsin(a) * nv;
  w.moveBody(b, b.r * 0.8);
}

function brake(w: World, b: Boss): void {
  b.vx *= 0.93;
  b.vy *= 0.93;
  w.moveBody(b, b.r * 0.8);
}

/** Walk a beam from the boss until it meets solid ground, burning whatever it crosses. An escort's fades out sooner. */
function castBeam(w: World, b: Boss, angle: number, hurt: boolean): number {
  const dx = dcos(angle);
  const dy = dsin(angle);
  const far = b.slot === 0 ? 220 : ESCORT_BEAM;
  let d = b.r * 0.6;
  while (d < far) {
    const x = b.x + dx * d;
    const y = b.y + dy * d;
    if (w.grid.ownerAt(x, y) !== EMPTY) break;
    if (hurt) w.hazard(x, y, 0.8);
    d += 1;
  }
  return d;
}

function sentinel(w: World, b: Boss): void {
  const k = anger(w);
  b.a += (0.4 + 0.5 * w.progress) * DT;
  switch (b.state) {
    case BossState.Drift:
      cruise(w, b, 9.5 * k, 1);
      if (b.left <= 0) {
        b.next++;
        const p = w.prey(b.x, b.y, false);
        if (!p) return enter(w, b, BossState.Drift, 1);
        if (b.next % 3 === 0) {
          b.beamDir = w.rng.sign();
          b.beamA = aimAt(b, p) - b.beamDir * 0.95;
          enter(w, b, BossState.BeamCharge, 1.1);
        } else enter(w, b, BossState.Aim, 0.55);
      }
      break;
    case BossState.Aim:
      brake(w, b);
      if (b.left <= 0) {
        b.cd = 0;
        enter(w, b, BossState.Fire, 0.75);
      }
      break;
    case BossState.Fire: {
      brake(w, b);
      if (b.st % 11 === 1) {
        const p = w.prey(b.x, b.y, false);
        if (p) {
          const a = aimAt(b, p);
          w.fire(ShotKind.Bolt, b.x + dcos(a) * b.r, b.y + dsin(a) * b.r, a, 25 * w.pace);
        }
      }
      if (b.left <= 0) enter(w, b, BossState.Drift, w.rng.range(2, 3.4) / k);
      break;
    }
    case BossState.BeamCharge:
      brake(w, b);
      b.beamLen = castBeam(w, b, b.beamA, false);
      if (b.left <= 0) enter(w, b, BossState.Beam, 2.2);
      break;
    case BossState.Beam:
      brake(w, b);
      b.beamA += b.beamDir * 0.86 * DT * Math.min(1.35, k);
      b.beamLen = castBeam(w, b, b.beamA, true);
      if (b.left <= 0) {
        b.beamLen = 0;
        enter(w, b, BossState.Drift, w.rng.range(2.4, 3.6) / k);
      }
      break;
  }
}

function abyss(w: World, b: Boss): void {
  const k = anger(w);
  b.a += 0.25 * DT;
  // Squid propulsion: a hard contraction followed by a long glide.
  const jet = () => {
    if (b.cd-- <= 0) {
      const p = w.prey(b.x, b.y, true);
      const a = p && w.rng.next() < 0.65 ? aimAt(b, p) + w.rng.range(-0.5, 0.5) : w.rng.range(0, TAU);
      const v = 27 * k * (b.stun > 0 ? 0.3 : 1);
      b.vx = dcos(a) * v;
      b.vy = dsin(a) * v;
      b.cd = sec(1.35 / Math.min(1.5, k));
    }
    b.vx *= 0.972;
    b.vy *= 0.972;
    w.moveBody(b, b.r * 0.8);
  };
  switch (b.state) {
    case BossState.Drift: {
      jet();
      const near = w.prey(b.x, b.y, true);
      const close = near && (moverX(near) - b.x) ** 2 + (moverY(near) - b.y) ** 2 < (b.r * 3) ** 2;
      if (b.left <= 0 || (close && b.st > sec(1.4))) enter(w, b, close || w.rng.next() < 0.45 ? BossState.LashCharge : BossState.Aim, close ? 0.85 : 0.7);
      break;
    }
    case BossState.LashCharge:
      brake(w, b);
      b.field = b.r;
      if (b.left <= 0) enter(w, b, BossState.Lash, 1.1);
      break;
    case BossState.Lash: {
      brake(w, b);
      // Tentacles reach out, hold, and fold back. `field` is the live kill radius.
      const t = b.st / sec(1.1);
      const f = t < 0.25 ? t / 0.25 : t < 0.65 ? 1 : 1 - (t - 0.65) / 0.35;
      b.field = b.r * (1 + 1.25 * clamp(f, 0, 1));
      if (b.left <= 0) {
        b.field = 0;
        enter(w, b, BossState.Drift, w.rng.range(2.2, 3.6) / k);
      }
      break;
    }
    case BossState.Aim:
      brake(w, b);
      if (b.left <= 0) {
        const n = 11 + b.next % 4;
        b.next++;
        const o = w.rng.range(0, TAU);
        for (let i = 0; i < n; i++) {
          const a = o + (i / n) * TAU;
          w.fire(ShotKind.Orb, b.x + dcos(a) * b.r, b.y + dsin(a) * b.r, a, 18 * w.pace);
        }
        enter(w, b, BossState.Drift, w.rng.range(2.4, 3.8) / k);
      }
      break;
  }
}

function colossus(w: World, b: Boss): void {
  const k = anger(w);
  switch (b.state) {
    case BossState.Drift: {
      // Crabs walk sideways: strafe along one axis, swap axis now and then.
      if (b.st === 1 || b.cd-- <= 0) {
        const alongX = w.rng.next() < 0.62;
        const s = w.rng.sign() * 12.5 * k * (b.stun > 0 ? 0.3 : 1);
        b.vx = alongX ? s : s * 0.25;
        b.vy = alongX ? s * 0.18 : s;
        b.cd = sec(w.rng.range(1, 2));
      }
      w.moveBody(b, b.r * 0.85);
      const p = w.prey(b.x, b.y, false);
      if (p) b.a = turnTowards(b.a, aimAt(b, p), 1.6 * DT);
      if (b.left <= 0) {
        b.next++;
        const out = w.prey(b.x, b.y, true);
        if (out && b.next % 2 === 0) {
          b.target = out.slot;
          b.beamA = aimAt(b, out);
          enter(w, b, BossState.DashCharge, 0.9);
        } else enter(w, b, BossState.Aim, 0.6);
      }
      break;
    }
    case BossState.Aim:
      brake(w, b);
      if (b.left <= 0) enter(w, b, BossState.Fire, 1.3);
      break;
    case BossState.Fire: {
      brake(w, b);
      const p = w.prey(b.x, b.y, false);
      if (p) b.a = turnTowards(b.a, aimAt(b, p), 2 * DT);
      if (p && b.st % 19 === 1) {
        // Alternate shoulders; the muzzle offsets match the model's cannons.
        const side = b.st % 38 === 1 ? 1 : -1;
        const mx = b.x + dcos(b.a) * b.r * 0.55 - dsin(b.a) * b.r * 0.62 * side;
        const my = b.y + dsin(b.a) * b.r * 0.55 + dcos(b.a) * b.r * 0.62 * side;
        w.fire(ShotKind.Shell, mx, my, datan2(moverY(p) - my, moverX(p) - mx), 19 * w.pace);
      }
      if (b.left <= 0) enter(w, b, BossState.Drift, w.rng.range(2, 3.2) / k);
      break;
    }
    case BossState.DashCharge: {
      brake(w, b);
      const p = w.players[b.target];
      if (p?.alive && b.left > 15) b.beamA = turnTowards(b.beamA, aimAt(b, p), 2.4 * DT);
      b.a = turnTowards(b.a, b.beamA, 4 * DT);
      if (b.left <= 0) {
        b.vx = dcos(b.beamA) * 46;
        b.vy = dsin(b.beamA) * 46;
        enter(w, b, BossState.Dash, 1.4);
      }
      break;
    }
    case BossState.Dash:
      if (w.moveBody(b, b.r * 0.7) || b.left <= 0) {
        b.vx *= 0.15;
        b.vy *= 0.15;
        for (let i = 0; i < 10; i++) {
          const a = b.a + (i / 10) * TAU;
          w.fire(ShotKind.Orb, b.x + dcos(a) * b.r, b.y + dsin(a) * b.r, a, 15 * w.pace);
        }
        enter(w, b, BossState.Drift, w.rng.range(2.4, 3.4) / k);
      }
      break;
  }
}

function serpent(w: World, b: Boss): void {
  const k = anger(w);
  let speed = 17 * k * (b.stun > 0 ? 0.35 : 1);
  let turn = 1.7;
  const prey = w.prey(b.x, b.y, true);
  switch (b.state) {
    case BossState.Drift:
      if (b.cd-- <= 0) {
        b.beamA = w.rng.range(0, TAU);
        b.cd = sec(w.rng.range(0.8, 1.8));
      }
      if (prey && b.next % 2 === 1) b.beamA = aimAt(b, prey);
      if (b.left <= 0) {
        b.next++;
        const p = w.prey(b.x, b.y, false);
        if (p) {
          b.target = p.slot;
          enter(w, b, BossState.Aim, 0.75);
        } else enter(w, b, BossState.Drift, 1);
      }
      break;
    case BossState.Aim: {
      const p = w.players[b.target];
      if (p) b.beamA = aimAt(b, p);
      speed *= 0.5;
      turn = 3.4;
      if (b.left <= 0) enter(w, b, BossState.Breath, 1.25);
      break;
    }
    case BossState.Breath: {
      const p = w.players[b.target];
      if (p) b.beamA = aimAt(b, p);
      speed *= 0.4;
      turn = 0.8;
      if (b.st % 4 === 0) {
        const a = b.a + w.rng.range(-0.24, 0.24);
        w.fire(ShotKind.Flame, b.x + dcos(b.a) * b.r, b.y + dsin(b.a) * b.r, a, w.rng.range(27, 35));
      }
      if (b.left <= 0) enter(w, b, BossState.Drift, w.rng.range(2.6, 4.2) / k);
      break;
    }
  }
  b.a = turnTowards(b.a, b.beamA, turn * DT);
  b.vx = dcos(b.a) * speed;
  b.vy = dsin(b.a) * speed;
  if (w.moveBody(b, b.r * 0.8)) {
    b.a = datan2(b.vy, b.vx);
    b.beamA = b.a;
    b.cd = sec(0.7);
  }

  // Body: each segment is dragged by the one ahead and never leaves hostile space.
  b.segs = Math.max(5, Math.round(12 * (1 - 0.5 * w.progress)));
  let px = b.x;
  let py = b.y;
  for (let i = 0; i < b.segs; i++) {
    const gap = (i === 0 ? 4.4 : 3.7) * b.scale;
    const dx = b.segX[i] - px;
    const dy = b.segY[i] - py;
    const d = Math.sqrt(dx * dx + dy * dy);
    if (d > gap) {
      b.segX[i] = px + (dx / d) * gap;
      b.segY[i] = py + (dy / d) * gap;
    }
    if (w.grid.ownerAt(b.segX[i], b.segY[i]) !== EMPTY) {
      b.segX[i] = px;
      b.segY[i] = py;
    }
    px = b.segX[i];
    py = b.segY[i];
    w.hazard(px, py, segmentRadius(i, b.segs) * b.scale);
  }
  for (let i = b.segs; i < MAX_SEGMENTS; i++) {
    b.segX[i] = px;
    b.segY[i] = py;
  }
}

function overlord(w: World, b: Boss): void {
  const k = anger(w);
  b.a += (0.7 + 0.5 * b.phase) * DT;
  const phase = w.progress < 0.36 ? 0 : w.progress < 0.7 ? 1 : 2;
  if (phase > b.phase && b.state !== BossState.Transform) {
    b.phase = phase;
    b.field = 0;
    enter(w, b, BossState.Transform, 1.6);
    w.events.push({ t: 'bossPhase', i: b.slot, phase, x: b.x, y: b.y });
    return;
  }

  // The expanding field runs independently so it can overlap other attacks.
  if (b.field > 0) {
    b.field += 17 * w.pace * DT;
    const n = Math.ceil(b.field * 4.2);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU;
      const x = b.x + dcos(a) * b.field;
      const y = b.y + dsin(a) * b.field;
      if (w.grid.ownerAt(x, y) === EMPTY) w.hazard(x, y, 0.8);
    }
    if (b.field > 40) b.field = 0;
  }

  switch (b.state) {
    case BossState.Transform:
      brake(w, b);
      if (b.left <= 0) {
        for (const e of w.enemies) {
          if (!e.active || e.orbit < 0) continue;
          w.release(e);
          w.settle(e);
        }
        enter(w, b, BossState.Drift, 1);
      }
      break;
    case BossState.Drift:
      cruise(w, b, (b.phase === 2 ? 12 : 8) * k, 0.8);
      if (b.left <= 0) {
        b.next++;
        const pick = b.next % 3;
        if (b.phase === 0) enter(w, b, pick === 2 ? BossState.Aim : BossState.Fire, pick === 2 ? 0.6 : 1.2);
        else if (pick === 0) enter(w, b, BossState.FieldCharge, 1.2);
        else if (pick === 1) enter(w, b, BossState.Fire, b.phase === 2 ? 2.2 : 1.5);
        else if (b.phase === 2) {
          const p = w.prey(b.x, b.y, false);
          b.beamA = p ? aimAt(b, p) : 0;
          enter(w, b, BossState.DashCharge, 0.8);
        } else {
          w.spawnEnemy(EnemyKind.Drone, b.x, b.y, w.rng.range(0, TAU));
          enter(w, b, BossState.Aim, 0.6);
        }
      }
      break;
    case BossState.Aim:
      brake(w, b);
      if (b.left <= 0) {
        const n = 12;
        for (let i = 0; i < n; i++) {
          const a = b.a + (i / n) * TAU;
          w.fire(ShotKind.Orb, b.x + dcos(a) * b.r, b.y + dsin(a) * b.r, a, 14 * w.pace);
        }
        enter(w, b, BossState.Drift, w.rng.range(2, 3) / k);
      }
      break;
    case BossState.Fire: {
      brake(w, b);
      const rate = b.phase === 2 ? 6 : 9;
      if (b.st % rate === 0) {
        const arms = b.phase === 0 ? 2 : 3;
        for (let i = 0; i < arms; i++) {
          const a = b.st * 0.085 + (i / arms) * TAU;
          w.fire(ShotKind.Bolt, b.x + dcos(a) * b.r, b.y + dsin(a) * b.r, a, 21 * w.pace);
        }
      }
      if (b.left <= 0) enter(w, b, BossState.Drift, w.rng.range(1.8, 2.8) / k);
      break;
    }
    case BossState.FieldCharge:
      brake(w, b);
      if (b.left <= 0) {
        b.field = b.r;
        enter(w, b, BossState.Drift, w.rng.range(2.2, 3) / k);
      }
      break;
    case BossState.DashCharge:
      brake(w, b);
      if (b.left <= 0) {
        b.vx = dcos(b.beamA) * 42;
        b.vy = dsin(b.beamA) * 42;
        enter(w, b, BossState.Dash, 1.1);
      }
      break;
    case BossState.Dash:
      if (w.moveBody(b, b.r * 0.75) || b.left <= 0) {
        b.vx *= 0.2;
        b.vy *= 0.2;
        enter(w, b, BossState.Drift, w.rng.range(1.6, 2.4) / k);
      }
      break;
  }
}
