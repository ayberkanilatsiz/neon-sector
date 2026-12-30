import { CAPTURABLE, SHIELD_SECONDS, TICK_RATE } from '../../../shared/constants.ts';
import { DIFFICULTIES, MAX_GUARDIANS } from '../../../shared/difficulty.ts';
import { LEVELS, guardianName, lineup } from '../../../shared/levels.ts';
import { POWER_NAMES, Phase, PowerKind, type SimEvent } from '../../../shared/types.ts';
import { chief, type View } from '../game/view.ts';
import { PLAYER_CSS } from '../gfx/space.ts';
import { clock, css, h, num, put, two } from './dom.ts';
import { powerIcon, shipIcon } from './glyphs.ts';

export interface HudInfo { ping: number; online: boolean; touch: boolean; taught: boolean }
type Project = (cx: number, cy: number, lift: number) => { x: number; y: number };

const POWER_CSS = ['#ffd23f', '#5ad8ff', '#a9ecff', '#ff5d5d', '#ff9a3a', '#8dff6a'];
const TIMED: [PowerKind, 'speedT' | 'laserT' | 'freeze', number][] = [[PowerKind.Speed, 'speedT', 12], [PowerKind.Laser, 'laserT', 10], [PowerKind.Freeze, 'freeze', 5]];

/** Everything drawn over the match. Plain DOM, so it stays sharp at any render scale. */
export class Hud {
  readonly root: HTMLElement;
  private lives = h('div', { class: 'lives' });
  private score = h('div', { class: 'points' });
  private pct = h('b');
  private goal = h('span');
  private fill = h('i', { class: 'fill' });
  private mark = h('i', { class: 'mark' });
  private shares: HTMLElement[] = [];
  private timer = h('div', { class: 'timer' });
  private bossName = h('span', { class: 'boss-name' });
  /** One stretch of the bar per guardian. */
  private bossBars: { el: HTMLElement; fill: HTMLElement }[] = [];
  private boss: HTMLElement;
  private shield: HTMLElement;
  private shieldFill = h('i', { class: 'fill' });
  private shieldSec = h('b');
  private powers: { el: HTMLElement; ring: HTMLElement }[] = [];
  private board: { el: HTMLElement; name: HTMLElement; pct: HTMLElement; lives: HTMLElement; slot: number }[] = [];
  private boardEl = h('div', { class: 'board' });
  private ping = h('div', { class: 'ping' });
  private tags: HTMLElement[] = [];
  private title = h('div', { class: 'announce' });
  private hint = h('p', { class: 'hint' });
  private skip = h('p', { class: 'skip' });
  private popups: { el: HTMLElement; t: number }[] = [];
  private nextPopup = 0;
  private shownPct = 0;
  private shownScore = 0;
  private lifeSlot = -1;
  private stage = '';

  constructor(parent: HTMLElement, private project: Project) {
    for (let i = 0; i < 4; i++) this.shares.push(h('i', { class: 'share', style: `background:${PLAYER_CSS[i]}` }));
    const bar = h('div', { class: 'bar land' }, this.fill, ...this.shares, this.mark);
    for (let i = 0; i < MAX_GUARDIANS; i++) {
      const fill = h('i', { class: 'fill' });
      this.bossBars.push({ el: h('div', { class: 'bar' }, fill), fill });
    }
    this.boss = h('div', { class: 'boss' }, this.bossName, h('div', { class: 'boss-bars' }, ...this.bossBars.map((b) => b.el)));
    this.shield = h('div', { class: 'shield' }, h('span', null, 'SHIELD'), h('div', { class: 'bar' }, this.shieldFill), this.shieldSec);
    const tray = h('div', { class: 'tray' });
    for (const [kind] of TIMED) {
      const ring = h('i', { class: 'fill' });
      const el = h('div', { class: 'power', style: `--c:${POWER_CSS[kind]}` }, powerIcon(kind), h('div', { class: 'bar' }, ring));
      el.hidden = true;
      this.powers.push({ el, ring });
      tray.append(el);
    }
    for (let i = 0; i < 4; i++) {
      const name = h('span', { class: 'who' }), pct = h('b'), lives = h('span', { class: 'pips' });
      const el = h('div', { class: 'rank' }, h('i', { class: 'tick' }), name, pct, lives);
      this.board.push({ el, name, pct, lives, slot: -1 });
      this.boardEl.append(el);
      const tag = h('div', { class: 'tag', style: `--c:${PLAYER_CSS[i]}` });
      tag.hidden = true;
      this.tags.push(tag);
    }
    for (let i = 0; i < 6; i++) this.popups.push({ el: h('div', { class: 'popup' }), t: 0 });
    this.root = h('div', { class: 'hud' },
      ...this.tags, ...this.popups.map((p) => p.el),
      h('header', null, h('div', { class: 'left' }, this.lives, this.score),
        h('div', { class: 'mid-top' }, h('div', { class: 'land-num' }, this.pct, this.goal, this.timer), bar), this.boss),
      h('footer', null, h('div', { class: 'left' }, this.shield, tray), this.boardEl, this.ping),
      this.title, this.hint, this.skip);
    this.root.hidden = true;
    parent.append(this.root);
  }

  /** Reset for a new match. */
  begin(v: View): void {
    this.shownPct = 0;
    this.shownScore = v.players[v.self].score;
    this.lifeSlot = -1;
    this.stage = '';
    this.title.replaceChildren();
    this.root.className = `hud ${v.mode}`;
    this.root.style.setProperty('--me', PLAYER_CSS[v.self]);
    for (const p of this.popups) p.el.className = 'popup';
  }

  onEvent(e: SimEvent, v: View): void {
    if (e.t === 'capture' && e.cells > 0 && e.gain > 0.0004) {
      this.popup(e.x, e.y, `+${(e.gain * 100).toFixed(1)}%`, PLAYER_CSS[e.p], e.gain > 0.08);
    } else if (e.t === 'bossDie' && e.bonus) this.popup(e.x, e.y, `${guardianName(v.bosses[e.i].kind)} DOWN +${num(e.bonus)}`, PLAYER_CSS[e.p], true);
    else if (e.t === 'power') this.popup(e.x, e.y, POWER_NAMES[e.kind], POWER_CSS[e.kind], false);
    else if (e.t === 'enemyDie' && e.p === v.self) this.popup(e.x, e.y, '+500', '#ffffff', false);
    else if (e.t === 'death' && v.mode === 'versus' && e.by === v.self && e.p !== v.self) this.popup(e.x, e.y, '+1500', PLAYER_CSS[v.self], true);
  }

  private popup(cx: number, cy: number, text: string, color: string, big: boolean): void {
    const p = this.popups[this.nextPopup];
    this.nextPopup = (this.nextPopup + 1) % this.popups.length;
    const at = this.project(Math.max(12, Math.min(155, cx)), Math.max(8, Math.min(90, cy)), 1);
    p.el.textContent = text;
    p.el.style.cssText = `--c:${color};left:${at.x}px;top:${at.y}px`;
    p.el.className = 'popup';
    void p.el.offsetWidth;
    p.el.className = `popup go${big ? ' big' : ''}`;
  }

  private announce(key: string, over: string, main: string, sub: string, cls = ''): void {
    if (this.stage === key) return;
    this.stage = key;
    if (!main) {
      this.title.className = 'announce out';
      return;
    }
    this.title.replaceChildren(h('span', { class: 'over' }, over), h('strong', null, main), h('i'), h('span', { class: 'sub' }, sub));
    this.title.className = 'announce';
    void this.title.offsetWidth;
    this.title.className = `announce in ${cls}`;
  }

  private announceFor(v: View): void {
    const L = LEVELS[v.level];
    const s = v.phaseT / TICK_RATE;
    const k = `${v.level}`;
    if (v.phase === Phase.Intro) {
      const versus = v.mode === 'versus';
      const cut = v.mode === 'single' && v.level === LEVELS.length - 1 ? 3.1 : 2.1;
      if (s < cut) this.announce(k + 'a', `SECTOR ${two(v.level + 1)}${v.difficulty ? ` / ${DIFFICULTIES[v.difficulty].name}` : ''}`, L.name, versus ? 'MOST TERRITORY WINS' : `SECURE ${Math.round(L.target * 100)}%`);
      else if (s < cut + 1.9) this.announce(k + 'b', v.difficulty ? `${DIFFICULTIES[v.difficulty].guardians} GUARDIANS` : 'GUARDIAN', L.bossName, company(v), 'foe');
      else this.announce(k + 'c', '', '', '');
    } else if (v.phase === Phase.Play) {
      if (s < 1.1) this.announce(k + 'go', '', 'BREACH', '', 'go');
      else this.announce(k + 'x', '', '', '');
    } else if (v.phase === Phase.Clear) {
      if (s > 2.9 && s < 5.6) this.announce(k + 'w', `SECTOR ${two(v.level + 1)}`, 'SECURED', `${Math.round(v.pct * 100)}% TERRITORY`, 'won');
      else this.announce(k + 'y', '', '', '');
    } else if (v.phase === Phase.Over && v.mode !== 'single') {
      if (s < 1.6) return;
      if (v.mode === 'coop') this.announce(k + 'l', `SECTOR ${two(v.level + 1)}`, 'SQUAD LOST', `${Math.round(v.pct * 100)}% TERRITORY`, 'foe');
      else {
        const w = v.players[v.winner];
        if (w) {
          this.announce(k + 'v', w.slot === v.self ? 'VICTORY' : 'WINNER', w.name, `${((w.cells / CAPTURABLE) * 100).toFixed(1)}% TERRITORY`, 'crown');
          this.title.style.setProperty('--c', PLAYER_CSS[w.slot]);
        }
      }
    } else if (v.phase === Phase.Victory && v.mode === 'coop') this.announce('end', 'ALL SECTORS', 'FREED', '', 'won');
  }

  update(v: View, dt: number, info: HudInfo): void {
    const me = v.players[v.self];
    const versus = v.mode === 'versus';
    const playing = v.phase === Phase.Play;
    this.root.classList.toggle('dim', v.phase === Phase.Intro);
    this.announceFor(v);

    // Lives: one hull per ship left, the one being flown included.
    if (this.lifeSlot !== v.self) {
      this.lifeSlot = v.self;
      this.lives.replaceChildren(...Array.from({ length: 6 }, () => shipIcon(v.self)));
    }
    for (let i = 0; i < 6; i++) (this.lives.children[i] as SVGElement).classList.toggle('on', i < me.lives);

    this.shownScore += (me.score - this.shownScore) * Math.min(1, dt * 9);
    if (Math.abs(me.score - this.shownScore) < 6) this.shownScore = me.score;
    put(this.score, num(this.shownScore));

    // Territory.
    const target = versus ? me.cells / CAPTURABLE : v.pct;
    this.shownPct += (target - this.shownPct) * Math.min(1, dt * 5);
    if (Math.abs(target - this.shownPct) < 0.0004) this.shownPct = target;
    put(this.pct, `${(this.shownPct * 100).toFixed(1)}`);
    put(this.goal, versus ? '%' : `/ ${Math.round(v.target * 100)}%`);
    if (versus) {
      for (const p of v.players) css(this.shares[p.slot], 'width', `${((p.active ? p.cells / CAPTURABLE : 0) * 100).toFixed(2)}%`);
    } else css(this.fill, 'transform', `scaleX(${this.shownPct.toFixed(4)})`);
    css(this.mark, 'left', `${v.target * 100}%`);
    put(this.timer, clock(v.matchTicks));
    this.timer.classList.toggle('late', versus && playing && v.matchTicks < 15 * TICK_RATE);

    // Guardians hold together only as long as they have room.
    const b = chief(v);
    put(this.bossName, b === v.bosses[0] ? LEVELS[v.level].bossName : guardianName(b.kind));
    const room = `scaleX(${Math.max(0.02, 1 - v.pct / v.target).toFixed(3)})`;
    v.bosses.forEach((o, i) => {
      const { el, fill } = this.bossBars[i];
      el.hidden = !o.active;
      css(fill, 'transform', o.alive ? room : 'scaleX(0)');
      el.classList.toggle('stunned', o.stun > 0 || v.freeze > 0);
    });
    this.boss.classList.toggle('dead', !b.alive);

    const low = me.alive && me.shield < 0.2;
    css(this.shieldFill, 'transform', `scaleX(${me.shield.toFixed(3)})`);
    put(this.shieldSec, me.shield > 0 ? `${Math.ceil(me.shield * SHIELD_SECONDS)}` : 'OUT');
    this.shield.classList.toggle('low', low && playing);
    this.shield.classList.toggle('idle', me.cutting);
    for (let i = 0; i < TIMED.length; i++) {
      const [, key, secs] = TIMED[i];
      const left = key === 'freeze' ? v.freeze : me[key];
      this.powers[i].el.hidden = left <= 0;
      if (left > 0) css(this.powers[i].ring, 'transform', `scaleX(${Math.min(1, left / (secs * TICK_RATE)).toFixed(3)})`);
    }

    if (v.mode !== 'single') this.standings(v);
    this.boardEl.hidden = v.mode === 'single';
    this.ping.hidden = !info.online;
    if (info.online) put(this.ping, `${Math.round(info.ping)} MS`);

    for (const p of v.players) {
      const tag = this.tags[p.slot];
      const on = v.mode !== 'single' && p.active && p.alive && v.phase <= Phase.Play;
      tag.hidden = !on;
      if (!on) continue;
      put(tag, p.name);
      // Above the ship, except along the top edge where that would run into the HUD.
      const below = p.y < 9;
      const at = this.project(p.x, p.y + (below ? 8 : -7), 0.5);
      css(tag, 'transform', `translate(${at.x.toFixed(1)}px, ${at.y.toFixed(1)}px) translate(-50%, ${below ? 0 : -100}%)`);
      tag.classList.toggle('self', p.slot === v.self);
    }

    const teach = v.mode === 'single' && playing && !info.taught && v.phaseT > 60;
    this.hint.classList.toggle('on', teach);
    if (teach) put(this.hint, me.cutting ? 'CLOSE THE LINE ON SOLID GROUND' : info.touch ? 'HOLD CUT AND STEER OFF THE EDGE' : 'HOLD SPACE AND STEER OFF THE EDGE');
    const canSkip = v.mode === 'single' && ((v.phase === Phase.Intro && v.phaseT > 30) || (v.phase === Phase.Clear && v.phaseT > 180));
    this.skip.classList.toggle('on', canSkip);
    if (canSkip) put(this.skip, info.touch ? 'TAP TO SKIP' : 'SPACE TO SKIP');
  }

  private standings(v: View): void {
    const list = v.players.filter((p) => p.active || p.name).sort((a, b) => (v.mode === 'versus' ? b.cells - a.cells : b.score - a.score) || a.slot - b.slot);
    for (let i = 0; i < 4; i++) {
      const r = this.board[i], p = list[i];
      r.el.hidden = !p;
      if (!p) continue;
      css(r.el, '--c', PLAYER_CSS[p.slot]);
      put(r.name, p.name);
      put(r.pct, v.mode === 'versus' ? `${((p.cells / CAPTURABLE) * 100).toFixed(1)}%` : num(p.score));
      put(r.lives, p.active ? '|'.repeat(Math.max(0, p.lives)) : '');
      r.el.classList.toggle('gone', !p.active || p.out);
      r.el.classList.toggle('self', p.slot === v.self);
    }
  }
}

/** The line under a guardian's name that says who came along. */
function company(v: View): string {
  const [own, ...escorts] = lineup(v.level, v.difficulty);
  if (!escorts.length) return '';
  if (escorts[0] === own) return escorts.length > 1 ? `WITH TWO MORE ${guardianName(own)}S` : `WITH ANOTHER ${guardianName(own)}`;
  return `WITH ${escorts.map((k) => LEVELS[k].bossName).join(' AND ')}`;
}
