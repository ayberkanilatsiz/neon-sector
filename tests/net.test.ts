import assert from 'node:assert/strict';
import { createServer, type Server as Http } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { Server } from 'socket.io';
import { Link, NetSession } from '../client/src/game/net.ts';
import { hostRooms } from '../server/rooms.ts';
import { DT, TICKS } from '../shared/constants.ts';
import { DIFFICULTIES, type Difficulty } from '../shared/difficulty.ts';
import { moverX, moverY } from '../shared/grid.ts';
import { decodeSnapshot, encodeSnapshot, expandCorners } from '../shared/net.ts';
import { Phase, type Input, type SimEvent } from '../shared/types.ts';
import { World } from '../shared/world.ts';
import { Autopilot } from '../shared/bot.ts';

Object.assign(globalThis, { window: globalThis });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (f: () => boolean, ms: number, what: string) => {
  const t = performance.now();
  while (!f()) {
    if (performance.now() - t > ms) assert.fail(`timed out waiting for ${what}`);
    await sleep(5);
  }
};

let http: Http, io: Server, host: ReturnType<typeof hostRooms>, url = '';
const links: Link[] = [];
const clients: Client[] = [];
const connect = () => {
  const l = new Link(url);
  links.push(l);
  return l;
};
before(async () => {
  http = createServer();
  io = new Server(http);
  host = hostRooms(io);
  await new Promise<void>((r) => http.listen(0, r));
  url = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
});
after(() => {
  for (const c of clients) c.stop();
  for (const l of links) l.close();
  host.stop();
  void io.close();
});

/** A headless player: a link, a session and an input it holds. */
class Client {
  link = connect();
  session: NetSession | null = null;
  input: Input = { a: 0, b: 0, cut: false };
  events: SimEvent[] = [];
  worst = 0;
  private timer: NodeJS.Timeout;
  private last = performance.now();
  constructor(latency = 0) {
    clients.push(this);
    this.link.onStart = (q) => {
      this.session = new NetSession(this.link, this.link.lobby!.mode, q.slot, q.level, q.difficulty, this.link.lobby!.players);
      if (latency) {
        const into = this.link.onSnapshot;
        this.link.onSnapshot = (d, e) => void setTimeout(() => into(d, e), latency / 2);
      }
    };
    if (latency) {
      const emit = this.link.socket.emit.bind(this.link.socket) as (...a: unknown[]) => unknown;
      (this.link.socket as { emit: unknown }).emit = (...a: unknown[]) => (a[0] === 'i' ? void setTimeout(() => emit(...a), latency / 2) : emit(...a));
    }
    this.timer = setInterval(() => {
      const now = performance.now(), dt = (now - this.last) / 1000;
      this.last = now;
      this.session?.update(dt, this.input);
      this.session?.drain((e) => this.events.push(e));
      const off = (this.session as unknown as { off: { x: number; y: number } } | null)?.off;
      if (off) this.worst = Math.max(this.worst, Math.abs(off.x) + Math.abs(off.y));
    }, 1000 * DT);
  }
  stop(): void {
    clearInterval(this.timer);
    this.link.leave();
  }
}

/** Launch a two-player match and empty the arena of anything that could interfere. */
async function match(mode: 'coop' | 'versus', latency: number, difficulty: Difficulty = 0) {
  const a = new Client(latency), b = new Client();
  const lobby = await a.link.create(mode, difficulty, 'ALPHA');
  await b.link.join(lobby.code.toLowerCase(), 'BETA');
  a.link.ready(true);
  b.link.ready(true);
  await until(() => !!a.session && !!b.session, 5000, 'launch');
  const room = host.rooms.get(lobby.code)!;
  const w = room.world!;
  w.phaseT = w.introTicks - 20;
  for (const e of w.enemies) e.active = false;
  Object.assign(w, { reinforceT: 1e9 });
  w.boss.x = 150;
  w.boss.y = 20;
  w.boss.stun = 1e9;
  w.boss.left = 1e9;
  await until(() => a.session!.view.phase === Phase.Play && b.session!.view.phase === Phase.Play, 3000, 'play');
  return { a, b, w, room };
}

test('snapshot survives the wire', () => {
  const w = new World({ mode: 'coop', difficulty: 2, seed: 9, level: 3, players: [{ slot: 0, name: 'A' }, { slot: 2, name: 'B' }] });
  w.skip();
  let r = 1;
  const rand = () => (r = (r * 16807) % 2147483647) / 2147483647;
  const pilots = [0, 2].map((slot) => ({ slot, bot: new Autopilot(slot, rand) }));
  let cuts = 0;
  for (let i = 0; i < 1500; i++) {
    for (const p of pilots) p.bot.drive(w, w.players[p.slot].input);
    w.step();
    if (i % 25) continue;
    const s = decodeSnapshot(encodeSnapshot(w, [7, 0, 65535, 0], true));
    assert.equal(s.tick, w.tick);
    for (const q of s.players) {
      const p = w.players[q.slot];
      assert.deepEqual([q.cx, q.cy, q.dir, q.cutting, q.lives, q.score, q.ack], [p.cx, p.cy, p.dir, p.cutting, p.lives, p.score, q.slot ? 65535 : 7]);
      assert.ok(Math.abs(q.prog - p.prog) < 1e-4);
      if (p.cutting) {
        cuts++;
        assert.deepEqual(expandCorners(q.corners, []), p.trail);
      }
    }
    assert.equal(s.enemies.length, w.enemies.filter((e) => e.active).length);
    assert.equal(s.bosses.length, 3);
    s.bosses.forEach((b, k) => {
      const o = w.bosses[k];
      assert.deepEqual([b.kind, b.alive, b.state, b.segs, b.segX.length], [o.kind, o.alive, o.state, o.segs, o.segs]);
      assert.ok(Math.abs(b.x - o.x) < 0.01 && Math.abs(b.y - o.y) < 0.01 && Math.abs(b.r0 - o.r0) < 0.01);
    });
  }
  assert.ok(cuts > 5, 'the run exercised open trails');
});

test('a lobby refuses what it should', async () => {
  const a = connect(), b = connect();
  await assert.rejects(a.join('ZZZZ', 'X'), /NO ROOM/);
  const l = await a.create('versus', 0, '<b>HACKER NAME THAT IS LONG</b>');
  assert.equal(l.players[0].name, 'bHACKER NAME');
  await b.join(l.code, '');
  assert.equal(b.lobby!.players[1].name, 'PILOT');
  b.pick(0);
  b.pick(3);
  await until(() => b.slot === 3, 1000, 'ship change');
  for (let i = 0; i < 2; i++) await connect().join(l.code, 'C' + i);
  await assert.rejects(connect().join(l.code, 'E'), /FULL/);
});

test('the host picks the difficulty, and everyone plays it', async () => {
  const a = new Client(), b = new Client();
  const lobby = await a.link.create('coop', 1, 'ALPHA');
  await b.link.join(lobby.code, 'BETA');
  assert.equal(b.link.lobby!.difficulty, 1);
  b.link.setDifficulty(0); // a guest has no say
  a.link.ready(true);
  await until(() => b.link.lobby!.players[0].ready, 1000, 'ready');
  assert.equal(b.link.lobby!.difficulty, 1);
  a.link.setDifficulty(9 as Difficulty);
  await until(() => b.link.lobby!.difficulty === 0, 1000, 'nonsense falls back to Easy');
  assert.equal(b.link.lobby!.players[0].ready, false); // nobody starts something they did not agree to
  a.link.setDifficulty(2);
  a.link.ready(true);
  b.link.ready(true);
  await until(() => !!a.session && !!b.session, 5000, 'launch');
  const w = host.rooms.get(lobby.code)!.world!;
  assert.equal(w.bosses.length, DIFFICULTIES[2].guardians);
  assert.equal(b.session!.view.difficulty, 2);
  w.phaseT = w.introTicks - 20;
  await until(() => b.session!.view.phase === Phase.Play, 3000, 'play');
  const v = b.session!.view;
  assert.deepEqual(v.bosses.map((o) => o.active && o.alive), [true, true, true]);
  for (const o of w.bosses) assert.ok(Math.hypot(v.bosses[o.slot].x - o.x, v.bosses[o.slot].y - o.y) < 4, `guardian ${o.slot} is where the server has it`);
  a.stop();
  b.stop();
});

test('co-op: predicted ship, shared territory, 120 ms of latency', async () => {
  const { a, b, w } = await match('coop', 120);
  // A sweeps out a rectangle on the bottom edge.
  a.input = { a: 1, b: 0, cut: true };
  await until(() => a.session!.view.players[0].trailLen > 12, 3000, 'cut');
  a.input = { a: 4, b: 0, cut: true };
  await sleep(700);
  const lead = moverX(w.players[0]) - a.session!.view.players[0].x;
  assert.ok(lead > 1 && lead < 9, `the local ship leads the server by the latency (${lead.toFixed(2)} cells)`);
  a.input = { a: 3, b: 0, cut: true };
  await until(() => w.players[0].cells > 0, 3000, 'capture on the server');
  a.input = { a: 0, b: 0, cut: false };
  await sleep(500);
  for (const c of [a, b]) {
    assert.deepEqual(c.session!.view.grid.owner, w.grid.owner, 'maps agree');
    assert.equal(c.events.filter((e) => e.t === 'capture').length, 1);
    assert.equal(c.events.filter((e) => e.t === 'cutStart').length, 1);
  }
  const me = a.session!.view.players[0], seen = b.session!.view.players[0], real = w.players[0];
  assert.ok(Math.hypot(me.x - moverX(real), me.y - moverY(real)) < 0.05, 'prediction settles on the truth');
  assert.ok(Math.hypot(seen.x - moverX(real), seen.y - moverY(real)) < 0.05, 'remote view settles on the truth');
  assert.ok(a.worst < 1.6, `prediction error stayed small (${a.worst.toFixed(2)} cells)`);
  a.stop();
  b.stop();
});

test('versus: leaving hands over the win and the room reopens', async () => {
  const { a, b, room } = await match('versus', 0);
  b.input = { a: 3, b: 0, cut: true };
  await until(() => b.session!.view.players[1].trailLen > 8, 3000, 'cut');
  b.input = { a: 2, b: 0, cut: true };
  await sleep(350);
  assert.ok(a.session!.view.players[1].trailLen > 10, 'rival trail is visible');
  b.input = { a: 1, b: 0, cut: true };
  await until(() => a.session!.view.players[1].cells > 0, 2000, 'rival capture');
  a.stop();
  await until(() => b.session!.view.phase === Phase.Over, 2000, 'match over');
  assert.equal(b.session!.view.winner, 1);
  room.world!.phaseT = TICKS.over - 30;
  await until(() => room.state === 'lobby', 3000, 'room to reopen');
  b.stop();
});

test('a dropped connection gets its seat back', async () => {
  const { a, b, w } = await match('coop', 0);
  a.link.socket.io.engine.close();
  await until(() => !a.link.connected, 1000, 'drop');
  await until(() => a.link.connected, 5000, 'reconnect');
  await sleep(300);
  a.input = { a: 2, b: 0, cut: false };
  const x = moverX(w.players[0]);
  await sleep(500);
  assert.ok(moverX(w.players[0]) > x + 5, 'inputs count again');
  assert.ok(w.players[0].active);
  a.stop();
  b.stop();
});
