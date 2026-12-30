import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Autopilot } from '../shared/bot.ts';
import { CAPTURABLE, EMPTY, GRID_H, GRID_N, GRID_W, SPARK_SPEED } from '../shared/constants.ts';
import { decodeOwners, encodeOwners, idx } from '../shared/grid.ts';
import { LEVELS } from '../shared/levels.ts';
import { Rng, datan2, dcos, dsin } from '../shared/math.ts';
import { Dir, Phase, PowerKind, type Mode, type SimEvent } from '../shared/types.ts';
import { World } from '../shared/world.ts';

function make(mode: Mode = 'single', n = 1, level = 0, seed = 7): World {
  const w = new World({ mode, seed, level, players: Array.from({ length: n }, (_, slot) => ({ slot, name: 'P' + slot })) });
  while (w.phase === Phase.Intro) w.step();
  return w;
}
/** A world with every hostile thing parked out of the way. */
function calm(mode: Mode = 'single', n = 1): World {
  const w = make(mode, n);
  for (const e of w.enemies) e.active = false;
  for (const p of w.powers) p.active = false;
  w.freeze = 1e9;
  w.boss.x = 84;
  w.boss.y = 20;
  w.events.length = 0;
  return w;
}
function hold(w: World, slot: number, d: number, cells: number, cut = true): void {
  const p = w.players[slot];
  let left = cells;
  let guard = 0;
  while (left > 0 && guard++ < 4000) {
    const x = p.cx, y = p.cy;
    w.setInput(slot, d, 0, cut);
    w.step();
    left -= Math.abs(p.cx - x) + Math.abs(p.cy - y);
  }
  // Leftover movement commits the ship to one more cell; drop it so distances stay exact.
  if (p.alive) p.dir = p.prog = 0;
  w.setInput(slot, 0, 0, false);
  assert.ok(guard < 4000, `ship stuck going ${d} at ${p.cx},${p.cy}`);
}
const types = (w: World) => w.events.map((e: SimEvent) => e.t);

test('trig approximations are accurate enough for gameplay', () => {
  for (let a = -20; a < 20; a += 0.0137) {
    assert.ok(Math.abs(dsin(a) - Math.sin(a)) < 1e-5);
    assert.ok(Math.abs(dcos(a) - Math.cos(a)) < 1e-5);
    assert.ok(Math.abs(datan2(Math.sin(a), Math.cos(a)) - Math.atan2(Math.sin(a), Math.cos(a))) < 5e-3);
  }
});

test('the ship cannot leave the border without cutting', () => {
  const w = calm();
  for (let i = 0; i < 60; i++) {
    w.setInput(0, Dir.Up, 0, false);
    w.step();
  }
  assert.equal(w.players[0].cy, GRID_H - 1);
  assert.equal(w.players[0].cutting, false);
});

test('closing a cut captures exactly the enclosed cells and not the boss side', () => {
  const w = calm();
  const p = w.players[0];
  const x0 = p.cx;
  hold(w, 0, Dir.Up, 10);
  hold(w, 0, Dir.Right, 20);
  assert.equal(p.cutting, true);
  hold(w, 0, Dir.Down, 10);
  assert.equal(p.cutting, false);
  // 21 columns wide (both walls included) by 10 rows, all of it now ours.
  assert.equal(p.cells, 21 * 10);
  assert.equal(w.grid.filled, 210);
  assert.ok(Math.abs(w.pct - 210 / CAPTURABLE) < 1e-12);
  for (let y = GRID_H - 11; y < GRID_H - 1; y++) for (let x = x0; x <= x0 + 20; x++) assert.equal(w.grid.owner[idx(x, y)], 1);
  assert.equal(w.grid.owner[idx(x0 - 1, GRID_H - 2)], EMPTY);
  assert.equal(w.grid.trail.some((v) => v !== 0), false);
  assert.ok(types(w).includes('capture'));
});

test('the side holding the boss is never the one captured', () => {
  const w = calm();
  hold(w, 0, Dir.Up, 30);
  w.boss.x = 90;
  w.boss.y = 85; // now inside the smaller loop about to be closed
  hold(w, 0, Dir.Right, 30);
  hold(w, 0, Dir.Down, 30);
  assert.equal(w.grid.owner[idx(90, 85)], EMPTY);
  assert.ok(w.pct > 0.9);
});

test('retracing the trail reels it in and cancels cleanly', () => {
  const w = calm();
  hold(w, 0, Dir.Up, 5);
  assert.equal(w.players[0].trail.length, 5);
  hold(w, 0, Dir.Down, 5);
  assert.equal(w.players[0].cutting, false);
  assert.equal(w.grid.filled, 0);
  assert.equal(w.grid.trail.some((v) => v !== 0), false);
  assert.ok(types(w).includes('cutCancel'));
});

test('the ship cannot cross its own trail', () => {
  const w = calm();
  hold(w, 0, Dir.Up, 12);
  hold(w, 0, Dir.Right, 6);
  hold(w, 0, Dir.Down, 6);
  const p = w.players[0];
  for (let i = 0; i < 60; i++) {
    w.setInput(0, Dir.Left, 0, true);
    w.step();
  }
  assert.equal(p.cx, w.players[0].ox + 1);
  assert.equal(p.cutting, true);
});

test('a touched trail sends a spark along the path that kills an idle ship', () => {
  const w = calm();
  hold(w, 0, Dir.Up, 40);
  const p = w.players[0];
  const len = p.trail.length;
  w.hazard(p.ox, GRID_H - 3, 1);
  assert.ok(p.spark >= 0);
  const from = p.spark;
  let ticks = 0;
  while (p.alive && ticks < 600) {
    w.step();
    ticks++;
  }
  assert.equal(p.alive, false);
  assert.ok(Math.abs(ticks - ((len - 1 - from) / SPARK_SPEED) * 60) <= 2);
  assert.equal(p.lives, 2);
  assert.equal(w.grid.filled, 0);
});

test('closing the cut outruns the spark', () => {
  const w = calm();
  hold(w, 0, Dir.Up, 12);
  hold(w, 0, Dir.Right, 12);
  w.hazard(w.players[0].ox, GRID_H - 3, 1);
  assert.ok(w.players[0].spark >= 0);
  hold(w, 0, Dir.Down, 12);
  assert.equal(w.players[0].alive, true);
  assert.equal(w.players[0].spark, -1);
  assert.ok(w.pct > 0);
});

test('the shield protects on the border until it runs dry', () => {
  const w = calm();
  const p = w.players[0];
  p.invuln = 0;
  w.hazard(p.cx, p.cy - 2, 2);
  assert.equal(p.alive, true);
  assert.ok(p.shield < 1);
  p.shield = 0;
  w.hazard(p.cx, p.cy - 2, 2);
  assert.equal(p.alive, false);
});

test('sealing in minions and canisters destroys and collects them', () => {
  const w = calm();
  const p = w.players[0];
  hold(w, 0, Dir.Up, 12);
  w.spawnEnemy(0, p.ox + 6, GRID_H - 6, 0);
  Object.assign(w.powers[0], { active: true, kind: PowerKind.Life, x: p.ox + 10, y: GRID_H - 5 });
  hold(w, 0, Dir.Right, 16);
  hold(w, 0, Dir.Down, 12);
  assert.equal(w.enemies.some((e) => e.active), false);
  assert.equal(p.lives, 4);
});

test('reaching the target destroys the boss and advances the level', () => {
  const w = calm();
  hold(w, 0, Dir.Left, GRID_W >> 1, false);
  hold(w, 0, Dir.Up, 60, false);
  hold(w, 0, Dir.Right, GRID_W - 1); // slices the arena in two; the boss is in the upper part
  w.boss.y = 10;
  hold(w, 0, Dir.Up, 20, false);
  assert.ok(w.pct > 0.6 && w.phase === Phase.Play);
  hold(w, 0, Dir.Left, GRID_W - 1);
  assert.equal(w.phase, Phase.Clear);
  assert.equal(w.boss.alive, false);
  for (let i = 0; i < 400; i++) w.step();
  assert.equal(w.level, 1);
  assert.equal(w.grid.filled, 0);
});

test('versus: enclosing a rival destroys them and counts a kill', () => {
  const w = calm('versus', 2);
  const [a, b] = w.players;
  b.cx = a.cx + 10;
  b.cy = GRID_H - 1;
  hold(w, 1, Dir.Up, 4);
  hold(w, 0, Dir.Up, 12);
  hold(w, 0, Dir.Right, 20);
  hold(w, 0, Dir.Down, 12);
  assert.equal(b.alive, false);
  assert.equal(a.kills, 1);
  assert.equal(w.grid.trail.some((v) => v !== 0), false);
});

test('co-op: enclosing a teammate is harmless', () => {
  const w = calm('coop', 2);
  const [a, b] = w.players;
  b.cx = a.cx + 10;
  b.cy = GRID_H - 1;
  hold(w, 1, Dir.Up, 4);
  hold(w, 0, Dir.Up, 12);
  hold(w, 0, Dir.Right, 20);
  hold(w, 0, Dir.Down, 12);
  assert.equal(b.alive, true);
  assert.equal(b.cutting, false);
  hold(w, 1, Dir.Down, 4, false); // can walk out of the sealed area again
});

test('versus: ramming a rival trail ignites it', () => {
  const w = calm('versus', 2);
  const [a, b] = w.players;
  hold(w, 0, Dir.Up, 20);
  b.cx = a.ox - 6;
  b.cy = GRID_H - 1;
  hold(w, 1, Dir.Up, 6);
  for (let i = 0; i < 40 && a.spark < 0; i++) {
    w.setInput(1, Dir.Right, 0, true);
    w.step();
  }
  assert.ok(a.spark >= 0);
  assert.equal(b.alive, true);
});

test('ownership maps survive the wire format', () => {
  const rng = new Rng(3);
  const src = Uint8Array.from({ length: GRID_N }, () => rng.int(6));
  const dst = new Uint8Array(GRID_N);
  decodeOwners(encodeOwners(src), dst);
  assert.deepEqual(dst, src);
});

for (const [mode, n] of [['single', 1], ['coop', 4], ['versus', 4]] as [Mode, number][]) {
  for (let level = 0; level < LEVELS.length; level++) {
    test(`${mode} on ${LEVELS[level].bossName}: invariants hold and replays are identical`, () => {
      const run = () => {
        const w = make(mode, n, level, 1000 + level);
        const rng = new Rng(99 + level);
        const bots = w.players.slice(0, n).map((p) => new Autopilot(p.slot, () => rng.next()));
        const reach = new Uint8Array(GRID_N);
        let caps = 0;
        for (let t = 0; t < 60 * 90 && w.phase === Phase.Play; t++) {
          bots.forEach((b, i) => b.drive(w, w.players[i].input));
          w.step();
          for (const e of w.events) if (e.t === 'capture') caps++;
          w.events.length = 0;
          if (t % 40 === 0 && w.phase === Phase.Play) {
            // Hostile space is always one connected region that contains the boss.
            const g = w.grid;
            assert.equal(g.ownerAt(w.boss.x, w.boss.y), EMPTY);
            const n = g.flood(idx(Math.round(w.boss.x), Math.round(w.boss.y)), reach);
            assert.equal(n, CAPTURABLE - g.filled);
            for (const p of w.players) {
              if (p.active && p.alive && !p.cutting) assert.notEqual(g.owner[idx(p.cx, p.cy)], EMPTY);
            }
            for (const e of w.enemies) if (e.active && e.orbit < 0) assert.equal(g.ownerAt(e.x, e.y), EMPTY);
          }
        }
        return { hash: w.hash(), caps, pct: w.pct, lives: w.players[0].lives, phase: w.phase };
      };
      const a = run();
      assert.ok(a.caps > 0, 'autopilot never captured anything');
      assert.deepEqual(a, run());
    });
  }
}
