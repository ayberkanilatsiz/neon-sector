import { DIFFICULTIES, type Difficulty } from '../../../shared/difficulty.ts';
import { LEVELS } from '../../../shared/levels.ts';
import { NAME_MAX, type Lobby, type NetMode } from '../../../shared/net.ts';
import type { Profile } from '../game/profile.ts';
import type { View } from '../game/view.ts';
import { PARTICLE_STEPS, type GfxSettings, type PresetName } from '../gfx/quality.ts';
import { PLAYER_CSS, SHIP_NAMES } from '../gfx/space.ts';
import { clock, h, num, put, two } from './dom.ts';
import { logo, shipIcon } from './glyphs.ts';
import type { Nav } from './nav.ts';

export interface ScreenHooks {
  single(level: number): void;
  ship(slot: number): void;
  quick(mode: NetMode): Promise<void>;
  create(mode: NetMode): Promise<void>;
  join(code: string): Promise<void>;
  ready(v: boolean): void;
  bay(slot: number): void;
  roomDifficulty(d: Difficulty): void;
  leaveRoom(): void;
  resume(): void;
  restart(): void;
  /** Same campaign from the start, one difficulty up. */
  harder(): void;
  quit(): void;
  settings(changed: keyof GfxSettings | 'music' | 'effects'): void;
  profile(): void;
}

interface Option<T> { label: string; value: T }
const onOff: Option<boolean>[] = [{ label: 'OFF', value: false }, { label: 'ON', value: true }];
const stepLevel = (d: Difficulty, by: number) => ((d + by + DIFFICULTIES.length) % DIFFICULTIES.length) as Difficulty;
const pct = (v: number) => `${Math.round(v * 100)}%`;

/** Every menu, built once and shown by toggling. */
export class Screens {
  readonly main: HTMLElement;
  readonly online: HTMLElement;
  readonly lobby: HTMLElement;
  readonly settings: HTMLElement;
  readonly pause: HTMLElement;
  readonly result: HTMLElement;
  private all: HTMLElement[];
  private mode: NetMode = 'coop';
  private start = 0;
  private refreshers: (() => void)[] = [];
  private onlineTitle = h('h2');
  private status = h('p', { class: 'status', role: 'status' });
  private nameInput: HTMLInputElement;
  private codeInput: HTMLInputElement;
  private shipLabel = h('span', { class: 'ship-name' });
  private shipIndex = h('span', { class: 'ship-index' });
  private hangar: HTMLElement;
  private best = h('p', { class: 'best' });
  private startItem: HTMLElement;
  private startVal = h('span', { class: 'val' });
  private levelVal = h('span', { class: 'val' });
  private roomLevel: HTMLButtonElement;
  private roomLevelVal = h('span', { class: 'val' });
  private lobbyCode = h('strong');
  private lobbyMode = h('h2');
  private bays: HTMLButtonElement[] = [];
  private lobbyNote = h('p', { class: 'status', role: 'status' });
  private readyBtn: HTMLButtonElement;
  private isReady = false;
  private settingsReturn: () => void = () => {};
  private pauseRestart: HTMLElement;
  private pauseQuit: HTMLElement;
  private busy = false;

  constructor(root: HTMLElement, private nav: Nav, private on: ScreenHooks, gfx: GfxSettings, private me: Profile) {
    const item = (label: string, act: () => void, cls = '') => h('button', { class: `item ${cls}`, type: 'button', onclick: act }, h('span', null, label));

    // ---------------------------------------------------------------- title
    this.startItem = item('SINGLE PLAYER', () => on.single(this.start), 'big first');
    this.startItem.append(this.startVal);
    this.hangar = h('button', { class: 'item hangar', type: 'button', 'data-step': '', 'aria-label': 'Choose ship' },
      h('i', { class: 'chev l' }), h('span', { class: 'ship-text' }, this.shipLabel, this.shipIndex), h('i', { class: 'chev r' }));
    this.stepper(this.hangar, (d) => {
      me.ship = (me.ship + d + 4) % 4;
      this.showShip();
      on.ship(me.ship);
      on.profile();
    });
    this.startItem.addEventListener('step', (e) => {
      const n = me.reached[me.difficulty] + 1;
      this.start = (this.start + (e as CustomEvent<number>).detail + n) % n;
      this.showStart();
    });
    const level = h('button', { class: 'item big pick', type: 'button', 'data-step': '' },
      h('span', null, 'DIFFICULTY'), h('i', { class: 'chev l' }), this.levelVal, h('i', { class: 'chev r' }));
    this.stepper(level, (d) => {
      me.difficulty = stepLevel(me.difficulty, d);
      this.start = me.reached[me.difficulty];
      this.showStart();
      on.profile();
    });
    this.main = h('section', { class: 'screen main' },
      h('h1', { class: 'title', 'aria-label': 'Neon Sector' }, logo()),
      h('nav', { class: 'list' },
        this.startItem,
        item('ONLINE CO-OP', () => this.openOnline('coop'), 'big'),
        item('ONLINE VERSUS', () => this.openOnline('versus'), 'big'),
        level,
        item('SETTINGS', () => this.openSettings(() => this.openMain()), 'big')),
      this.hangar, this.best);

    // --------------------------------------------------------------- online
    this.nameInput = h('input', { class: 'item field', type: 'text', maxLength: NAME_MAX, spellcheck: 'false', autocomplete: 'off', placeholder: 'PILOT', 'aria-label': 'Pilot name', value: me.name });
    this.nameInput.addEventListener('input', () => {
      me.name = this.nameInput.value;
      on.profile();
    });
    this.codeInput = h('input', { class: 'item field code', type: 'text', maxLength: 4, spellcheck: 'false', autocomplete: 'off', placeholder: 'CODE', 'aria-label': 'Room code' });
    this.codeInput.addEventListener('input', () => {
      this.codeInput.value = this.codeInput.value.toUpperCase().replace(/[^A-Z]/g, '');
      if (this.codeInput.value.length === 4) void this.attempt(() => on.join(this.codeInput.value));
    });
    this.online = h('section', { class: 'screen side' }, this.onlineTitle,
      h('label', { class: 'row' }, h('span', null, 'PILOT'), this.nameInput),
      h('nav', { class: 'list' },
        item('QUICK MATCH', () => void this.attempt(() => on.quick(this.mode)), 'mid first'),
        item('CREATE ROOM', () => void this.attempt(() => on.create(this.mode)), 'mid')),
      h('label', { class: 'row' }, h('span', null, 'JOIN ROOM'), this.codeInput),
      this.status, item('BACK', () => this.openMain(), 'back'));

    // ---------------------------------------------------------------- lobby
    for (let i = 0; i < 4; i++) {
      const b = h('button', { class: 'item bay', type: 'button', style: `--c:${PLAYER_CSS[i]}`, onclick: () => on.bay(i) },
        shipIcon(i), h('span', { class: 'who' }), h('span', { class: 'state' }));
      this.bays.push(b);
    }
    this.readyBtn = item('READY', () => {
      this.isReady = !this.isReady;
      on.ready(this.isReady);
    }, 'mid first');
    const invite = item('COPY INVITE LINK', () => {
      const link = `${location.origin}/?join=${this.lobbyCode.textContent}`;
      navigator.clipboard?.writeText(link).then(() => put(invite.firstElementChild!, 'LINK COPIED'), () => put(invite.firstElementChild!, link));
      setTimeout(() => put(invite.firstElementChild!, 'COPY INVITE LINK'), 2500);
    }, 'mid');
    this.roomLevel = h('button', { class: 'item opt level', type: 'button', 'data-step': '' },
      h('span', null, 'DIFFICULTY'), h('i', { class: 'chev l' }), this.roomLevelVal, h('i', { class: 'chev r' }));
    this.stepper(this.roomLevel, (d) => on.roomDifficulty(stepLevel(this.roomPick, d)));
    this.lobby = h('section', { class: 'screen side' }, this.lobbyMode,
      h('p', { class: 'room' }, h('span', null, 'ROOM'), this.lobbyCode), this.roomLevel,
      h('div', { class: 'bays' }, ...this.bays), this.lobbyNote,
      h('nav', { class: 'list' }, this.readyBtn, invite), item('LEAVE', () => on.leaveRoom(), 'back'));

    // ------------------------------------------------------------- settings
    const g = gfx;
    const cols = [h('div', { class: 'col' }), h('div', { class: 'col' })];
    const add = <T>(col: number, label: string, get: () => T, set: (v: T) => void, options: Option<T>[], key: Parameters<ScreenHooks['settings']>[0], custom = true) => {
      const val = h('span', { class: 'val' });
      const row = h('button', { class: 'item opt', type: 'button', 'data-step': '' }, h('span', null, label), h('i', { class: 'chev l' }), val, h('i', { class: 'chev r' }));
      const at = () => {
        const v = get();
        const i = options.findIndex((o) => o.value === v);
        if (i >= 0) return i;
        // Presets can set values between the steps: show the closest one.
        return options.reduce((b, o, j) => (Math.abs(Number(o.value) - Number(v)) < Math.abs(Number(options[b].value) - Number(v)) ? j : b), 0);
      };
      const show = () => put(val, options[at()].label);
      this.stepper(row, (d) => {
        const n = options.length;
        const i = typeof get() === 'number' && n > 4 ? Math.max(0, Math.min(n - 1, at() + d)) : (at() + d + n) % n;
        set(options[i].value);
        if (custom) g.preset = 'custom';
        on.settings(key);
        this.refresh();
      });
      this.refreshers.push(show);
      cols[col].append(row);
    };
    const steps = (a: number, b: number, s: number): Option<number>[] => {
      const out: Option<number>[] = [];
      for (let v = a; v <= b + 1e-6; v += s) out.push({ label: pct(v), value: Math.round(v * 100) / 100 });
      return out;
    };
    const tier = (...l: string[]) => l.map((label, value) => ({ label, value }));
    add(0, 'QUALITY', () => g.preset, (v) => (g.preset = v), ['auto', 'low', 'medium', 'high', 'ultra'].map((v) => ({ label: v.toUpperCase(), value: v as PresetName | 'auto' })) as Option<GfxSettings['preset']>[], 'preset', false);
    add(0, 'RENDER RESOLUTION', () => g.renderScale, (v) => (g.renderScale = v), steps(0.5, 1, 0.05), 'renderScale');
    add(0, 'PARTICLES', () => g.particles, (v) => (g.particles = v), PARTICLE_STEPS.map((v) => ({ label: `${v / 1000}K`, value: v })), 'particles');
    add(0, 'BLOOM', () => g.bloom as number, (v) => (g.bloom = v as 0 | 1 | 2), tier('OFF', 'NORMAL', 'HIGH'), 'bloom');
    add(0, 'SHADOWS', () => g.shadows as number, (v) => (g.shadows = v as 0 | 1 | 2), tier('OFF', 'NORMAL', 'HIGH'), 'shadows');
    add(0, 'ENVIRONMENT', () => g.environment as number, (v) => (g.environment = v as 0 | 1 | 2), tier('SIMPLE', 'NORMAL', 'HIGH'), 'environment');
    add(0, 'VOLUMETRICS', () => g.volumetrics, (v) => (g.volumetrics = v), onOff, 'volumetrics');
    add(0, 'DISTORTION', () => g.distortion, (v) => (g.distortion = v), onOff, 'distortion');
    add(0, 'ANTI-ALIASING', () => g.aa as string, (v) => (g.aa = v as GfxSettings['aa']), [{ label: 'OFF', value: 'off' }, { label: 'FXAA', value: 'fxaa' }, { label: 'MSAA 4X', value: 'msaa' }], 'aa');
    add(1, 'FRAME LIMIT', () => g.fpsLimit as number, (v) => (g.fpsLimit = v as GfxSettings['fpsLimit']), [{ label: 'DISPLAY', value: 0 }, { label: '30', value: 30 }, { label: '60', value: 60 }, { label: '120', value: 120 }], 'fpsLimit', false);
    add(1, 'SHOW FPS', () => g.showFps, (v) => (g.showFps = v), onOff, 'showFps', false);
    add(1, 'SCREEN SHAKE', () => g.shake, (v) => (g.shake = v), steps(0, 1, 0.25), 'shake', false);
    add(1, 'MUSIC', () => me.music, (v) => (me.music = v), steps(0, 1, 0.1), 'music', false);
    add(1, 'EFFECTS', () => me.effects, (v) => (me.effects = v), steps(0, 1, 0.1), 'effects', false);
    const full = h('button', { class: 'item opt', type: 'button', 'data-step': '' }, h('span', null, 'FULL SCREEN'), h('i', { class: 'chev l' }), h('span', { class: 'val' }), h('i', { class: 'chev r' }));
    this.stepper(full, () => void (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.())?.catch(() => {}));
    const fullShow = () => put(full.querySelector('.val')!, document.fullscreenElement ? 'ON' : 'OFF');
    document.addEventListener('fullscreenchange', fullShow);
    this.refreshers.push(fullShow);
    if (document.fullscreenEnabled) cols[1].append(full);
    this.settings = h('section', { class: 'screen side wide' }, h('h2', null, 'SETTINGS'), h('div', { class: 'cols' }, ...cols),
      item('BACK', () => this.settingsReturn(), 'back'));

    // ------------------------------------------------------- pause and result
    this.pauseRestart = item('RESTART SECTOR', () => on.restart(), 'mid');
    this.pauseQuit = item('QUIT TO TITLE', () => on.quit(), 'mid');
    this.pause = h('section', { class: 'screen centre' }, h('h2', null, 'PAUSED'), h('nav', { class: 'list' },
      item('RESUME', () => on.resume(), 'mid first'), item('SETTINGS', () => this.openSettings(() => this.openPause(this.pausedOnline)), 'mid'), this.pauseRestart, this.pauseQuit));
    this.result = h('section', { class: 'screen centre' });

    this.all = [this.main, this.online, this.lobby, this.settings, this.pause, this.result];
    for (const s of this.all) s.hidden = true;
    root.append(...this.all);
    this.start = me.reached[me.difficulty];
    this.showShip();
  }

  /** Click steps forward (or back on the left arrow); keys send a `step` event. */
  private stepper(el: HTMLElement, step: (d: number) => void): void {
    el.addEventListener('step', (e) => step((e as CustomEvent<number>).detail));
    el.addEventListener('click', (e) => step((e.target as Element).classList.contains('l') ? -1 : 1));
  }

  private show(s: HTMLElement | null, back: (() => void) | null = null): void {
    for (const o of this.all) o.hidden = o !== s;
    this.nav.open(s, back);
  }
  hide(): void {
    this.show(null);
  }
  refresh(): void {
    for (const f of this.refreshers) f();
  }

  private showShip(): void {
    put(this.shipLabel, SHIP_NAMES[this.me.ship]);
    put(this.shipIndex, `${this.me.ship + 1} / 4`);
    this.hangar.style.setProperty('--c', PLAYER_CSS[this.me.ship]);
  }
  private showStart(): void {
    const { difficulty: d, reached, best } = this.me;
    put(this.startVal, reached[d] > 0 ? `SECTOR ${two(this.start + 1)}` : '');
    if (reached[d] > 0) this.startItem.dataset.step = '';
    else delete this.startItem.dataset.step;
    put(this.levelVal, DIFFICULTIES[d].name);
    put(this.best, best[d] > 0 ? `BEST  ${num(best[d])}` : '');
  }

  openMain(): void {
    this.start = Math.min(this.start, this.me.reached[this.me.difficulty]);
    this.showStart();
    this.show(this.main);
  }
  openOnline(mode: NetMode, note = ''): void {
    this.mode = mode;
    put(this.onlineTitle, mode === 'coop' ? 'ONLINE CO-OP' : 'ONLINE VERSUS');
    put(this.status, note);
    this.codeInput.value = '';
    this.show(this.online, () => this.openMain());
  }
  private async attempt(f: () => Promise<void>): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    put(this.status, 'CONNECTING');
    try {
      await f();
      put(this.status, '');
    } catch (e) {
      put(this.status, e instanceof Error ? e.message : 'CONNECTION FAILED');
    } finally {
      this.busy = false;
    }
  }

  openLobby(l: Lobby, slot: number, note = ''): void {
    this.isReady = false;
    this.updateLobby(l, slot);
    this.note = note;
    this.tickLobby(l);
    this.show(this.lobby, () => this.on.leaveRoom());
  }
  private note = '';
  private roomPick: Difficulty = 0;
  updateLobby(l: Lobby, slot: number): void {
    put(this.lobbyMode, l.mode === 'coop' ? 'ONLINE CO-OP' : 'ONLINE VERSUS');
    put(this.lobbyCode, l.code);
    this.roomPick = l.difficulty;
    put(this.roomLevelVal, DIFFICULTIES[l.difficulty].name);
    this.roomLevel.disabled = !l.players.find((p) => p.slot === slot)?.host || l.state === 'playing';
    for (let i = 0; i < 4; i++) {
      const p = l.players.find((q) => q.slot === i), b = this.bays[i];
      b.classList.toggle('taken', !!p);
      b.classList.toggle('me', i === slot);
      b.classList.toggle('ready', !!p?.ready);
      b.disabled = !!p || l.state !== 'lobby';
      put(b.children[1], p ? p.name : 'OPEN');
      put(b.children[2], p ? (p.ready ? 'READY' : 'WAITING') : SHIP_NAMES[i]);
      if (i === slot) this.isReady = !!p?.ready;
    }
    put(this.readyBtn.firstElementChild!, this.isReady ? 'CANCEL' : 'READY');
    this.launchAt = l.state === 'starting' ? performance.now() + l.startsIn : 0;
  }
  private launchAt = 0;
  /** Whole seconds until launch, 0 when nothing is counting. */
  launchLeft(): number {
    return this.launchAt ? Math.max(1, Math.ceil((this.launchAt - performance.now()) / 1000)) : 0;
  }
  tickLobby(l: Lobby | null): void {
    if (!l) return;
    let t = this.note;
    if (this.launchAt) t = `LAUNCH IN ${this.launchLeft()}`;
    else if (!t) t = l.players.length < 2 ? 'WAITING FOR ANOTHER PILOT' : l.players.every((p) => p.ready) ? '' : 'LAUNCHES WHEN EVERYONE IS READY';
    put(this.lobbyNote, t);
  }

  openSettings(back: () => void): void {
    this.settingsReturn = back;
    this.refresh();
    this.show(this.settings, back);
  }
  private pausedOnline = false;
  openPause(online: boolean): void {
    this.pausedOnline = online;
    this.pauseRestart.hidden = online;
    put(this.pause.querySelector('h2')!, online ? 'MATCH IN PROGRESS' : 'PAUSED');
    put(this.pauseQuit.firstElementChild!, online ? 'LEAVE MATCH' : 'QUIT TO TITLE');
    this.show(this.pause, () => this.on.resume());
  }

  openResult(v: View, record: boolean): void {
    const p = v.players[v.self];
    const won = v.level === LEVELS.length - 1 && v.phase === 4;
    const name = DIFFICULTIES[v.difficulty].name, next = won ? DIFFICULTIES[v.difficulty + 1] : undefined;
    const line = (k: string, val: string) => h('div', { class: 'stat' }, h('span', null, k), h('b', null, val));
    this.result.replaceChildren(
      h('h2', { class: 'verdict' }, won ? 'SECTOR FREED' : 'SHIP LOST'),
      h('div', { class: 'score' }, num(p.score)),
      h('p', { class: 'record' }, record ? `NEW BEST ON ${name}` : `BEST ON ${name}  ${num(this.me.best[v.difficulty])}`),
      h('div', { class: 'stats' }, line('SECTOR', `${two(v.level + 1)}  ${LEVELS[v.level].name}`), line('TERRITORY', pct(v.pct)), line('TIME', clock(v.matchTicks))),
      h('nav', { class: 'list' },
        next && h('button', { class: 'item mid', type: 'button', onclick: () => this.on.harder() }, h('span', null, `FLY ON ${next.name}`)),
        h('button', { class: 'item mid first', type: 'button', onclick: () => this.on.restart() }, h('span', null, won ? 'FLY AGAIN' : 'RETRY SECTOR')),
        h('button', { class: 'item mid', type: 'button', onclick: () => this.on.quit() }, h('span', null, 'TITLE'))));
    this.show(this.result, () => this.on.quit());
  }
}
