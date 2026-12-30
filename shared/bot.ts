import { EMPTY, GRID_H, GRID_W, PLAYER_RADIUS, PLAYER_SPEED } from './constants.ts';
import { idx } from './grid.ts';
import { BossKind, BossState, DX, DY, type Input } from './types.ts';
import type { World } from './world.ts';

interface Leg { d: number; n: number }

/**
 * A reasonable pilot: plans rectangular cuts, looks a second ahead for anything that
 * might cross them and bails out early. Flies the match behind the title screen and
 * stands in for a human when difficulty is measured.
 */
export class Autopilot {
  private plan: Leg[] = [];
  private lx = -1;
  private ly = -1;
  private stuck = 0;
  private wait = 0;
  private slot: number;
  private rand: () => number;
  constructor(slot: number, rand: () => number) {
    this.slot = slot;
    this.rand = rand;
  }

  /** Free space around a point `t` seconds from now, judging by current headings. */
  private room(w: World, x: number, y: number, t: number): number {
    if (w.freeze > 0) {
      const left = w.freeze / 60;
      t = Math.max(0, t - left);
    }
    let r = 99;
    for (const b of w.bosses) {
      if (!b.alive) continue;
      const slow = b.state === BossState.Drift || b.state === BossState.Dash ? 1 : 0.3;
      r = Math.min(r, Math.hypot(b.x + b.vx * t * slow - x, b.y + b.vy * t * slow - y) - b.r - t * 2.5);
      for (let i = 0; i < b.segs; i++) r = Math.min(r, Math.hypot(b.segX[i] - x, b.segY[i] - y) - 4 - t * 4);
      if (b.state === BossState.BeamCharge || b.state === BossState.Beam) {
        const c = Math.cos(b.beamA), s = Math.sin(b.beamA);
        const along = (x - b.x) * c + (y - b.y) * s;
        if (along > 0) r = Math.min(r, Math.abs((y - b.y) * c - (x - b.x) * s) - 5);
      }
      if (b.kind === BossKind.Abyss && (b.state === BossState.LashCharge || b.state === BossState.Lash)) r = Math.min(r, Math.hypot(b.x - x, b.y - y) - b.r * 2.4);
    }
    for (const e of w.enemies) if (e.active) r = Math.min(r, Math.hypot(e.x + e.vx * t - x, e.y + e.vy * t - y) - e.r - t * 1.5);
    for (const s of w.shots) if (s.active && s.owner < 0) r = Math.min(r, Math.hypot(s.x + s.vx * t - x, s.y + s.vy * t - y) - s.r);
    return r - PLAYER_RADIUS;
  }

  /** Fly a plan in the mind's eye. Returns the tightest squeeze and how far it got. */
  private rehearse(w: World, legs: Leg[], limit: number): { room: number; cells: number; closed: boolean } {
    const p = w.players[this.slot], g = w.grid;
    let x = p.cx, y = p.cy, n = 0, room = 99;
    const px: number[] = [], py: number[] = [];
    for (const l of legs) {
      for (let k = 0; k < l.n; k++) {
        x += DX[l.d];
        y += DY[l.d];
        if (x < 0 || y < 0 || x >= GRID_W || y >= GRID_H || g.trail[idx(x, y)]) return { room: -9, cells: n, closed: false };
        n++;
        const solid = g.owner[idx(x, y)] !== EMPTY;
        if (n % 4 === 0 || solid) {
          const t = n / PLAYER_SPEED;
          if (t < limit) room = Math.min(room, this.room(w, x, y, t));
          px.push(x);
          py.push(y);
          // Whatever has been drawn so far must survive as well.
          if (n % 12 === 0 && t < limit) for (let i = 0; i < px.length - 2; i += 2) room = Math.min(room, this.room(w, px[i], py[i], t) + 1);
        }
        if (solid) return { room, cells: n, closed: true };
      }
    }
    return { room, cells: n, closed: false };
  }

  drive(w: World, out: Input): void {
    const p = w.players[this.slot];
    out.a = 0;
    out.b = 0;
    out.cut = false;
    if (!p.alive) {
      this.plan.length = 0;
      return;
    }
    const moved = p.cx !== this.lx || p.cy !== this.ly;
    if (moved && this.plan.length) {
      this.plan[0].n -= Math.abs(p.cx - this.lx) + Math.abs(p.cy - this.ly);
      if (this.plan[0].n <= 0) this.plan.shift();
    }
    this.stuck = moved ? 0 : this.stuck + 1;
    this.lx = p.cx;
    this.ly = p.cy;
    if (this.stuck > 20) {
      this.plan.length = 0;
      this.stuck = 0;
    }

    const g = w.grid;
    if (p.cutting) {
      if (moved) {
        const cur = this.plan.length ? this.rehearse(w, this.plan, 1.1) : { room: -9, cells: 0, closed: false };
        if (cur.room < 0.6 || !cur.closed || p.spark >= 0) {
          // Trouble ahead, or already burning: compare the straight ways out.
          let best = cur.closed ? cur.room - (p.spark >= 0 ? cur.cells * 0.4 : 0) : -50;
          for (let d = 1; d <= 4; d++) {
            const legs = [{ d, n: 200 }];
            const r = this.rehearse(w, legs, 1.1);
            const score = r.room - r.cells * (p.spark >= 0 ? 0.4 : 0.03);
            if (r.closed && score > best + 0.5) {
              best = score;
              this.plan = legs;
            }
          }
          if (!this.plan.length) this.plan.push({ d: 1 + Math.floor(this.rand() * 4), n: 8 });
        }
      }
      out.a = this.plan[0]?.d ?? p.facing;
      out.cut = true;
      return;
    }

    if (this.wait > 0) this.wait--;
    if (moved && this.wait === 0) {
      // Look for ground worth taking from here.
      let best: Leg[] | null = null, value = 0;
      for (let d = 1; d <= 4; d++) {
        const x = p.cx + DX[d], y = p.cy + DY[d];
        if (x < 0 || y < 0 || x >= GRID_W || y >= GRID_H || g.owner[idx(x, y)] !== EMPTY) continue;
        for (let k = 0; k < 5; k++) {
          const s = d % 2 === 1 ? (this.rand() < 0.5 ? 2 : 4) : this.rand() < 0.5 ? 1 : 3;
          const depth = 5 + Math.floor(this.rand() * 26), width = 8 + Math.floor(this.rand() * 34);
          const legs = this.rand() < 0.15 ? [{ d, n: 200 }] : [{ d, n: depth }, { d: s, n: width }, { d: ((d + 1) % 4) + 1, n: 200 }];
          const r = this.rehearse(w, legs, 2.4);
          if (!r.closed || r.room < 2.5) continue;
          const v = Math.min(depth, r.cells / 3) * width * (0.6 + Math.min(1, r.room / 9));
          if (v > value) {
            value = v;
            best = legs;
          }
        }
      }
      this.wait = 10;
      if (best && value > 60 + this.rand() * 160) this.plan = best;
    }
    if (!this.plan.length && g.border[idx(p.cx, p.cy)] === 0) {
      // Left behind the front line by a big capture: head for the closest border.
      const c = g.nearest(p.cx, p.cy, (i) => g.border[i] === 1);
      if (c >= 0) {
        const tx = c % GRID_W, dx = tx - p.cx, dy = (c - tx) / GRID_W - p.cy;
        const h = Math.abs(dx) > Math.abs(dy);
        this.plan.push(h ? { d: dx > 0 ? 2 : 4, n: Math.abs(dx) } : { d: dy > 0 ? 3 : 1, n: Math.max(1, Math.abs(dy)) });
      }
    }
    if (!this.plan.length) {
      const walk: number[] = [];
      for (let d = 1; d <= 4; d++) {
        const x = p.cx + DX[d], y = p.cy + DY[d];
        if (x >= 0 && y >= 0 && x < GRID_W && y < GRID_H && g.owner[idx(x, y)] !== EMPTY && g.border[idx(x, y)]) walk.push(d);
      }
      // Keep going the same way unless there is a reason not to.
      const on = walk.filter((d) => d !== ((p.facing + 1) % 4) + 1);
      const from = on.length ? on : walk;
      if (from.length) this.plan.push({ d: from[Math.floor(this.rand() * from.length)], n: 6 + Math.floor(this.rand() * 20) });
    }
    if (this.plan.length) {
      out.a = this.plan[0].d;
      const x = p.cx + DX[out.a], y = p.cy + DY[out.a];
      out.cut = x >= 0 && y >= 0 && x < GRID_W && y < GRID_H && g.owner[idx(x, y)] === EMPTY;
      if (out.cut && this.plan.length === 1 && this.plan[0].n < 60) {
        // Ran off the end of a border walk: that is not a planned cut.
        this.plan.length = 0;
        out.a = 0;
        out.cut = false;
      }
    }
  }
}
