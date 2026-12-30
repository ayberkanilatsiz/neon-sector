import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AdaptiveQuality } from '../client/src/gfx/quality.ts';

/** Feed `seconds` of steady frame times and collect what the controller asked for. */
function run(q: AdaptiveQuality, ms: number, seconds: number, limit = 0, gpuBound = false, script = 0): string[] {
  const out: string[] = [];
  for (let i = 0; i < (seconds * 1000) / ms; i++) {
    const act = q.sample(gpuBound ? Math.max(8, ms * q.scale * q.scale) : ms, limit, script);
    if (act) out.push(act);
  }
  return out;
}

test('steady 60 fps changes nothing', () => {
  const q = new AdaptiveQuality();
  assert.deepEqual(run(q, 16.7, 60), []);
  assert.equal(q.scale, 1);
});

test('a struggling machine loses resolution first, then the preset', () => {
  const q = new AdaptiveQuality();
  const acts = run(q, 70, 60, 0, true);
  assert.equal(acts[0], 'scale');
  assert.ok(acts.includes('preset'));
  assert.ok(acts.indexOf('preset') > acts.indexOf('scale') + 1);
});

test('resolution comes back slowly once there is headroom', () => {
  const q = new AdaptiveQuality();
  run(q, 30, 4);
  const low = q.scale;
  assert.ok(low < 1);
  assert.deepEqual(run(q, 8, 3), [], 'no quick bounce');
  run(q, 8, 60);
  assert.ok(q.scale > low);
});

test('a 30 fps limit is not mistaken for a slow machine, nor is one long stall', () => {
  const q = new AdaptiveQuality();
  assert.deepEqual(run(q, 33.4, 30, 30), []);
  assert.equal(q.sample(900, 0), null);
  assert.equal(q.scale, 1);
});

test('a browser that caps pages at 30 fps keeps full quality', () => {
  const q = new AdaptiveQuality();
  const acts = run(q, 33.3, 60, 0, false, 3);
  assert.ok(!acts.includes('preset'));
  assert.equal(q.scale, 1);
  assert.deepEqual(run(q, 33.3, 60, 0, false, 3), [], 'settled for good');
});

test('a slow processor at 30 fps still gets a lighter preset', () => {
  const q = new AdaptiveQuality();
  assert.ok(run(q, 33.3, 40, 0, false, 24).includes('preset'));
});
