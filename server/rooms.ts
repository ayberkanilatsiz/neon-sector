import { randomBytes, randomInt } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import type { Server, Socket } from 'socket.io';
import { MAX_PLAYERS, TICKS, TICK_RATE } from '../shared/constants.ts';
import { asDifficulty, type Difficulty } from '../shared/difficulty.ts';
import {
  PROTOCOL, SNAP_EVERY, cleanName, encodeSnapshot,
  type ClientEvents, type JoinReply, type Lobby, type NetMode, type ServerEvents,
} from '../shared/net.ts';
import { Phase, unpackInput, type SimEvent } from '../shared/types.ts';
import { World } from '../shared/world.ts';

type Io = Server<ClientEvents, ServerEvents>;
type Sock = Socket<ClientEvents, ServerEvents>;

interface Member {
  slot: number;
  name: string;
  token: string;
  ready: boolean;
  socket: Sock | null;
  /** When the connection dropped; the seat is held for a while. */
  lostAt: number;
  queue: number[];
  ack: number;
  /** Inputs deliberately kept in reserve. Grows when the line jitters, shrinks when calm. */
  slack: number;
  filling: boolean;
  calm: number;
  last: number;
}

const MAX_ROOMS = 200;
const HOLD_MS = 12_000;
const COUNTDOWN_MS = 3_000;
const MAX_SLACK = 7;
const SURPLUS = 5;
const CALM_TICKS = 900;
const QUEUE_HARD = 60;
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const MS = 1000 / TICK_RATE;

class Room {
  members: Member[] = [];
  state: Lobby['state'] = 'lobby';
  world: World | null = null;
  private startAt = 0;
  private nextTick = 0;
  private sentVersion = -1;
  private pending: SimEvent[] = [];
  private inputs = { a: 0, b: 0, cut: false };
  private rate = { t: 0, n: 0, v: TICK_RATE };

  constructor(readonly io: Io, readonly code: string, readonly mode: NetMode, readonly open: boolean, public difficulty: Difficulty) {}

  get tickRate(): number {
    return this.rate.v;
  }
  get full(): boolean {
    return this.members.length >= MAX_PLAYERS;
  }

  lobby(): Lobby {
    return {
      code: this.code, mode: this.mode, difficulty: this.difficulty, open: this.open, state: this.state,
      startsIn: this.state === 'starting' ? Math.max(0, this.startAt - performance.now()) : 0,
      players: this.members.map((m, i) => ({ slot: m.slot, name: m.name, ready: m.ready, host: i === 0, online: m.socket !== null })),
    };
  }
  announce(): void {
    this.io.to(this.code).emit('lobby', this.lobby());
  }

  add(socket: Sock, name: string): Member {
    let slot = 0;
    while (this.members.some((m) => m.slot === slot)) slot++;
    const m: Member = { slot, name, token: randomBytes(12).toString('hex'), ready: false, socket, lostAt: 0, queue: [], ack: 0, slack: 1, filling: true, calm: 0, last: 0 };
    this.members.push(m);
    void socket.join(this.code);
    this.review();
    return m;
  }

  remove(m: Member): void {
    this.members = this.members.filter((o) => o !== m);
    void m.socket?.leave(this.code);
    this.world?.drop(m.slot);
    if (this.members.length === 0) this.world = null;
    this.review();
  }

  pick(m: Member, slot: number): void {
    if (this.state !== 'lobby' || !Number.isInteger(slot) || slot < 0 || slot >= MAX_PLAYERS) return;
    if (this.members.some((o) => o.slot === slot)) return;
    m.slot = slot;
    m.socket?.emit('slot', slot);
    this.announce();
  }

  /** The host picks the difficulty. Whoever was ready agreed to something else, so ask again. */
  setDifficulty(m: Member, d: Difficulty): void {
    if (this.state === 'playing' || m !== this.members[0] || d === this.difficulty) return;
    this.difficulty = d;
    for (const o of this.members) o.ready = false;
    this.review();
  }

  /** Everyone ready, two or more aboard: start counting. Anything else stops the count. */
  review(): void {
    if (this.state !== 'playing') {
      const go = this.members.length >= 2 && this.members.every((m) => m.ready && m.socket);
      if (go && this.state === 'lobby') {
        this.state = 'starting';
        this.startAt = performance.now() + COUNTDOWN_MS;
      } else if (!go) this.state = 'lobby';
    }
    this.announce();
  }

  private launch(now: number): void {
    this.state = 'playing';
    this.world = new World({ mode: this.mode, difficulty: this.difficulty, seed: randomInt(1, 2 ** 31), players: this.members.map((m) => ({ slot: m.slot, name: m.name })), level: this.mode === 'versus' ? randomInt(0, 5) : 0 });
    this.nextTick = now;
    this.sentVersion = -1;
    this.pending = [];
    this.rate = { t: now, n: 0, v: TICK_RATE };
    for (const m of this.members) {
      m.queue.length = 0;
      m.ack = 0;
      m.slack = 1;
      m.filling = true;
      m.last = 0;
      m.ready = false;
      m.socket?.emit('start', { level: this.world.level, slot: m.slot, difficulty: this.difficulty });
    }
    this.announce();
  }

  receive(m: Member, seq: number, inputs: number[]): void {
    if (!this.world || !Number.isInteger(seq) || !Array.isArray(inputs) || inputs.length > 30) return;
    // TCP keeps batches in order, so a gap can only mean a stale match: ignore it.
    const expect = (m.ack + m.queue.length + 1) & 65535;
    if (seq !== expect) return;
    for (const v of inputs) if (Number.isInteger(v)) m.queue.push(v & 127);
    // A client that sends faster than real time gains nothing: the surplus is skipped.
    while (m.queue.length > QUEUE_HARD) {
      m.last = m.queue.shift()!;
      m.ack = (m.ack + 1) & 65535;
    }
  }

  private feed(m: Member): void {
    const take = () => {
      m.last = m.queue.shift()!;
      m.ack = (m.ack + 1) & 65535;
    };
    // Far behind: skip one so the ship does not answer late for the rest of the match.
    if (m.queue.length > m.slack + SURPLUS) take();
    if (m.filling && m.queue.length > m.slack) m.filling = false;
    if (m.queue.length > 0 && !m.filling) {
      take();
      if (++m.calm > CALM_TICKS) {
        m.calm = 0;
        m.slack = Math.max(1, m.slack - 1);
      }
    } else {
      // Ran dry: hold the last intent while a slightly deeper reserve builds up.
      if (!m.filling) {
        m.filling = true;
        m.slack = Math.min(MAX_SLACK, m.slack + 1);
      }
      if (++m.calm > 20 && m.queue.length === 0) m.last = 0;
    }
    if (!m.socket) m.last = 0;
    const i = unpackInput(m.last, this.inputs);
    this.world!.setInput(m.slot, i.a, i.b, i.cut);
  }

  update(now: number): void {
    for (const m of [...this.members]) if (!m.socket && now - m.lostAt > HOLD_MS) this.remove(m);
    if (this.state === 'starting' && now >= this.startAt) this.launch(now);
    const w = this.world;
    if (!w || this.state !== 'playing') return;
    let n = 0;
    while (this.nextTick <= now && n++ < 6) {
      this.nextTick += MS;
      this.rate.n++;
      for (const m of this.members) this.feed(m);
      w.step();
      for (const e of w.events) this.pending.push(e);
      w.events.length = 0;
      if (w.tick % SNAP_EVERY === 0) this.broadcast(w);
      if ((w.phase === Phase.Over && w.phaseT > TICKS.over) || (w.phase === Phase.Victory && w.phaseT > TICKS.over)) {
        this.broadcast(w);
        this.world = null;
        this.state = 'lobby';
        this.review();
        return;
      }
    }
    // After a long stall, carry on from now instead of fast-forwarding.
    if (this.nextTick < now - 250) this.nextTick = now;
    if (now - this.rate.t >= 1000) {
      this.rate.v = (this.rate.n * 1000) / (now - this.rate.t);
      this.rate.n = 0;
      this.rate.t = now;
    }
  }

  private broadcast(w: World): void {
    const acks = [0, 0, 0, 0];
    for (const m of this.members) acks[m.slot] = m.ack;
    const fresh = w.grid.version !== this.sentVersion;
    this.sentVersion = w.grid.version;
    this.io.to(this.code).emit('s', encodeSnapshot(w, acks, fresh), this.pending);
    this.pending = [];
  }

  /** The next snapshot will carry the full map again, for someone who just came back. */
  refresh(): void {
    this.sentVersion = -1;
  }
}

/** Owns every room and the clock that drives them. */
export function hostRooms(io: Io): { stop(): void; rooms: Map<string, Room> } {
  const rooms = new Map<string, Room>();

  const open = (mode: NetMode, pub: boolean, difficulty: Difficulty): Room | null => {
    if (rooms.size >= MAX_ROOMS) return null;
    let code = '';
    do code = Array.from({ length: 4 }, () => LETTERS[randomInt(LETTERS.length)]).join('');
    while (rooms.has(code));
    const r = new Room(io, code, mode, pub, difficulty);
    rooms.set(code, r);
    return r;
  };
  const isMode = (m: unknown): m is NetMode => m === 'coop' || m === 'versus';

  io.on('connection', (socket: Sock) => {
    let room: Room | null = null;
    let me: Member | null = null;
    const leave = () => {
      if (room && me) room.remove(me);
      room = me = null;
    };
    const seat = (r: Room, name: unknown, cb: (r: JoinReply) => void) => {
      leave();
      room = r;
      me = r.add(socket, cleanName(name));
      cb({ ok: true, slot: me.slot, token: me.token, lobby: r.lobby() });
    };
    const stale = (q: { v?: number } | undefined) => q?.v !== PROTOCOL;

    socket.on('create', (q, cb) => {
      if (typeof cb !== 'function') return;
      if (stale(q) || !isMode(q.mode)) return cb({ ok: false, error: 'VERSION MISMATCH - RELOAD THE PAGE' });
      const r = open(q.mode, false, asDifficulty(q.difficulty));
      if (!r) return cb({ ok: false, error: 'SERVER IS FULL' });
      seat(r, q.name, cb);
    });
    socket.on('join', (q, cb) => {
      if (typeof cb !== 'function') return;
      if (stale(q)) return cb({ ok: false, error: 'VERSION MISMATCH - RELOAD THE PAGE' });
      const r = rooms.get(String(q.code ?? '').toUpperCase().slice(0, 4));
      if (!r) return cb({ ok: false, error: 'NO ROOM WITH THAT CODE' });
      if (r.state === 'playing') return cb({ ok: false, error: 'MATCH ALREADY RUNNING' });
      if (r.full) return cb({ ok: false, error: 'ROOM IS FULL' });
      seat(r, q.name, cb);
    });
    socket.on('quick', (q, cb) => {
      if (typeof cb !== 'function') return;
      if (stale(q) || !isMode(q.mode)) return cb({ ok: false, error: 'VERSION MISMATCH - RELOAD THE PAGE' });
      // The fullest open room at the wanted difficulty, or the fullest one at all: company comes first.
      const want = asDifficulty(q.difficulty);
      const rank = (c: Room) => c.members.length + (c.difficulty === want ? MAX_PLAYERS : 0);
      let r: Room | null = null;
      for (const c of rooms.values()) if (c.open && c.mode === q.mode && c.state !== 'playing' && !c.full && (!r || rank(c) > rank(r))) r = c;
      r ??= open(q.mode, true, want);
      if (!r) return cb({ ok: false, error: 'SERVER IS FULL' });
      seat(r, q.name, cb);
    });
    socket.on('resume', (q, cb) => {
      if (typeof cb !== 'function') return;
      const r = rooms.get(String(q?.code ?? ''));
      const m = r?.members.find((o) => o.token === q.token && o.socket === null);
      if (!r || !m) return cb({ ok: false, error: 'CONNECTION LOST' });
      leave();
      room = r;
      me = m;
      m.socket = socket;
      m.queue.length = 0;
      m.ack = 0;
      m.filling = true;
      void socket.join(r.code);
      r.refresh();
      r.announce();
      cb({ ok: true, slot: m.slot, token: m.token, lobby: r.lobby() });
    });
    socket.on('ready', (v) => {
      if (!room || !me) return;
      me.ready = v === true;
      room.review();
    });
    socket.on('ship', (slot) => {
      if (room && me) room.pick(me, slot);
    });
    socket.on('difficulty', (d) => {
      if (room && me) room.setDifficulty(me, asDifficulty(d));
    });
    socket.on('leave', leave);
    socket.on('i', (seq, inputs) => {
      if (room && me) room.receive(me, seq, inputs);
    });
    socket.on('p', (cb) => {
      if (typeof cb === 'function') cb(Math.round(room?.tickRate ?? TICK_RATE));
    });
    socket.on('disconnect', () => {
      if (!room || !me) return;
      if (room.state === 'playing') {
        me.socket = null;
        me.lostAt = performance.now();
        room.announce();
      } else leave();
      room = me = null;
    });
  });

  const timer = setInterval(() => {
    const now = performance.now();
    for (const [code, r] of rooms) {
      r.update(now);
      if (r.members.length === 0) rooms.delete(code);
    }
  }, 5);
  return { stop: () => clearInterval(timer), rooms };
}
