import { TICK_RATE } from '../../shared/constants.ts';
import type { Difficulty } from '../../shared/difficulty.ts';
import { LEVELS } from '../../shared/levels.ts';
import { cleanName, type Lobby } from '../../shared/net.ts';
import { Phase, type SimEvent } from '../../shared/types.ts';
import { Autopilot } from '../../shared/bot.ts';
import { Sound } from './audio/sound.ts';
import { LocalSession } from './game/local.ts';
import { Link, NetSession } from './game/net.ts';
import { loadProfile, saveProfile } from './game/profile.ts';
import type { Session } from './game/view.ts';
import type { Engine } from './gfx/engine.ts';
import { AdaptiveQuality, PRESET_ORDER, applyPreset, saveSettings, type GfxSettings } from './gfx/quality.ts';
import { Stage } from './gfx/stage.ts';
import { Controls } from './input.ts';
import { h } from './ui/dom.ts';
import { Hud, type HudInfo } from './ui/hud.ts';
import { Meter } from './ui/meter.ts';
import { Nav } from './ui/nav.ts';
import { Screens } from './ui/screens.ts';
import { Touch } from './ui/touch.ts';

type Where = 'title' | 'lobby' | 'solo' | 'match';

/** Glue: owns the frame loop and decides what is on screen and which session feeds it. */
export class App {
  readonly me = loadProfile();
  readonly stage: Stage;
  readonly controls = new Controls();
  readonly sound = new Sound();
  readonly nav = new Nav();
  readonly screens: Screens;
  readonly hud: Hud;
  readonly touch: Touch;
  readonly meter: Meter;
  session: Session;
  link: Link | null = null;
  where: Where = 'title';
  private sector = 0;
  private loading = false;
  private shutter = false;
  private paused = false;
  private resultIn = -1;
  private last = 0;
  private adapt = new AdaptiveQuality();
  private curtain: HTMLElement;
  private netNote = h('p', { class: 'net-note' }, 'RECONNECTING');
  private beep = 0;

  constructor(readonly engine: Engine, private settings: GfxSettings, ui: HTMLElement) {
    this.stage = new Stage(engine, settings);
    this.curtain = document.querySelector<HTMLElement>('.curtain')!;
    this.hud = new Hud(ui, (x, y, lift) => this.stage.project(x, y, lift));
    this.touch = new Touch(ui, this.controls, () => this.pause());
    this.screens = new Screens(ui, this.nav, {
      single: (level) => void this.startSolo(level),
      ship: (slot) => this.stage.showcase.select(slot),
      quick: async (mode) => this.enterLobby(await this.connect().quick(mode, this.me.difficulty, this.pilot)),
      create: async (mode) => this.enterLobby(await this.connect().create(mode, this.me.difficulty, this.pilot)),
      join: async (code) => this.enterLobby(await this.connect().join(code, this.pilot)),
      ready: (v) => this.link?.ready(v),
      bay: (slot) => this.link?.pick(slot),
      roomDifficulty: (d) => {
        this.me.difficulty = d;
        saveProfile(this.me);
        this.link?.setDifficulty(d);
      },
      leaveRoom: () => {
        const mode = this.link?.lobby?.mode ?? 'coop';
        this.link?.leave();
        this.where = 'title';
        this.stage.showcase.select(this.me.ship);
        this.screens.openOnline(mode);
      },
      resume: () => this.resume(),
      restart: () => void this.startSolo(this.session.view.phase === Phase.Victory ? 0 : this.sector),
      harder: () => {
        this.me.difficulty = (this.session.view.difficulty + 1) as Difficulty;
        saveProfile(this.me);
        void this.startSolo(0);
      },
      quit: () => void this.quit(),
      settings: (key) => this.applySetting(key),
      profile: () => saveProfile(this.me),
    }, settings, this.me);
    this.netNote.hidden = true;
    ui.append(this.netNote);
    this.meter = new Meter(ui);
    this.nav.onMove = () => this.sound.move();
    this.nav.onPick = () => this.sound.pick();
    this.nav.onPause = () => this.pause();
    this.sound.volumes(this.me.music, this.me.effects);
    this.session = this.demo();

    addEventListener('resize', () => this.resize());
    addEventListener('keydown', (e) => {
      if (!e.repeat && ['Space', 'Enter'].includes(e.code)) this.skip();
    });
    addEventListener('pointerdown', (e) => {
      if (!(e.target as Element).closest?.('button')) this.skip();
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.where === 'solo') this.pause();
    });
  }

  private get pilot(): string {
    return cleanName(this.me.name);
  }

  /** Compile everything behind the curtain, then raise it on the title screen. */
  async boot(progress: (k: number) => void): Promise<void> {
    this.resize();
    this.stage.showcase.select(this.me.ship);
    await this.stage.prime(progress);
    this.stage.setMenu(true, 0);
    this.sound.setTrack(5);
    const code = new URLSearchParams(location.search).get('join');
    this.screens.openMain();
    this.last = performance.now();
    requestAnimationFrame(this.frame);
    this.curtain.classList.add('off');
    this.curtain.classList.add('bare');
    if (code) {
      history.replaceState(null, '', location.pathname);
      this.screens.openOnline('coop', 'CONNECTING');
      this.connect().join(code, this.pilot).then((l) => this.enterLobby(l), (e: Error) => this.screens.openOnline('coop', e.message));
    }
  }

  // --------------------------------------------------------------- sessions

  /** The match playing itself behind the title screen. */
  private demo(): LocalSession {
    const slot = (this.me.ship + 1 + Math.floor(Math.random() * 3)) % 4;
    const s = new LocalSession({ mode: 'single', seed: 1 + Math.floor(Math.random() * 1e9), players: [{ slot, name: '' }] });
    const bot = new Autopilot(slot, Math.random);
    s.driver = (w, out) => bot.drive(w, out);
    s.skip();
    this.stage.recast();
    return s;
  }

  private async startSolo(level: number): Promise<void> {
    if (this.loading) return;
    const s = new LocalSession({ mode: 'single', difficulty: this.me.difficulty, seed: 1 + Math.floor(Math.random() * 1e9), level, players: [{ slot: this.me.ship, name: this.pilot }] });
    await this.begin(s, 'solo', level);
  }

  /** Put a session on stage. The camera flies in from wherever it is now. */
  private async begin(s: Session, where: Where, level: number): Promise<void> {
    const seamless = this.where === 'title' && level === this.sector;
    this.screens.hide();
    this.nav.open(null);
    this.paused = false;
    this.stage.frozen = false;
    this.resultIn = -1;
    this.where = where;
    this.controls.release();
    await this.dress(level, !seamless, () => {
      this.session.dispose();
      this.session = s;
      this.stage.clear();
      this.stage.setMenu(false);
      this.hud.root.hidden = false;
      this.hud.begin(s.view);
      this.touch.show(this.touch.used);
      this.hud.update(s.view, 0, this.hudInfo());
      this.frameArena();
    });
  }

  /** Change the set, hiding the swap behind the shutter unless the sky stays the same. */
  private async dress(level: number, shutter: boolean, swap: () => void): Promise<void> {
    this.loading = true;
    if (shutter) {
      this.curtain.classList.remove('off');
      if (!this.shutter) await new Promise((r) => setTimeout(r, 340));
    }
    swap();
    this.sector = level;
    await this.stage.setLevel(level, this.session.view.difficulty);
    const v = this.session.view;
    const final = v.mode === 'single' && level === LEVELS.length - 1;
    const total = v.mode === 'single' ? (final ? 7 : 5) : 5;
    if (shutter) this.stage.rig.hold(this.stage.victoryPose(), 0);
    if (shutter) this.stage.rig.update(0.001, 0);
    this.stage.intro(Math.max(0.6, total - 0.15 - (v.phase === Phase.Intro ? v.phaseT / TICK_RATE : total)), final, v);
    this.sound.setTrack(level);
    this.adapt.reset();
    this.last = performance.now();
    this.loading = false;
    this.shutter = false;
    this.curtain.classList.add('off');
  }

  private pause(): void {
    if ((this.where !== 'solo' && this.where !== 'match') || this.loading || this.paused || this.resultIn >= 0) return;
    const phase = this.session.view.phase;
    if (this.where === 'solo' && (phase === Phase.Over || phase === Phase.Victory)) return;
    this.paused = true;
    this.controls.enabled = false;
    this.controls.release();
    this.touch.show(false);
    if (this.where === 'solo') {
      (this.session as LocalSession).paused = true;
      this.stage.frozen = true;
    }
    this.screens.openPause(this.where === 'match');
  }
  private resume(): void {
    this.paused = false;
    this.controls.enabled = true;
    this.stage.frozen = false;
    if (this.session instanceof LocalSession) this.session.paused = false;
    this.screens.hide();
    this.nav.open(null);
    this.touch.show(this.touch.used);
  }

  private async quit(): Promise<void> {
    if (this.where === 'match') this.link?.leave();
    await this.toTitle();
    this.screens.openMain();
  }

  /** Back to the hangar. The caller opens whichever screen belongs there. */
  private async toTitle(): Promise<void> {
    this.screens.hide();
    this.paused = false;
    this.controls.enabled = true;
    this.stage.frozen = false;
    this.resultIn = -1;
    this.netNote.hidden = true;
    this.touch.show(false);
    this.hud.root.hidden = true;
    this.where = 'title';
    // The match behind the title is always an Easy one in the first sector.
    const redress = this.sector !== 0 || this.session.view.difficulty !== 0;
    this.session.dispose();
    this.session = this.demo();
    this.stage.clear();
    this.sound.setTrack(5);
    if (redress) {
      this.loading = true;
      this.curtain.classList.remove('off');
      await new Promise((r) => setTimeout(r, 340));
      this.sector = 0;
      await this.stage.setLevel(0);
      this.stage.setMenu(true, 0);
      this.last = performance.now();
      this.loading = false;
      this.curtain.classList.add('off');
    } else {
      this.stage.arena.territory.reset();
      this.stage.setMenu(true, 1.8);
    }
  }

  private skip(): void {
    if (this.nav.screen || this.loading) return;
    const v = this.session.view;
    if (this.where === 'solo') {
      if ((v.phase === Phase.Intro && v.phaseT > 30) || (v.phase === Phase.Clear && v.phaseT > 180)) this.session.skip();
    } else if (this.where === 'match' && v.phase === Phase.Intro) this.stage.rig.skip();
  }

  // ---------------------------------------------------------------- network

  private connect(): Link {
    if (this.link) return this.link;
    const l = (this.link = new Link());
    l.onLobby = (b) => this.onLobby(b);
    l.onStart = (q) => {
      const lobby = l.lobby!;
      const s = new NetSession(l, lobby.mode, q.slot, q.level, q.difficulty, lobby.players);
      void this.begin(s, 'match', q.level);
    };
    l.onLost = (why) => void this.lost(why);
    return l;
  }
  private async lost(why: string): Promise<void> {
    const mode = this.session.view.mode === 'versus' ? 'versus' : 'coop';
    if (this.where === 'match') await this.toTitle();
    this.where = 'title';
    this.screens.openOnline(mode, why);
  }
  private enterLobby(l: Lobby, note = ''): void {
    this.where = 'lobby';
    this.stage.showcase.select(this.link!.slot);
    this.screens.openLobby(l, this.link!.slot, note);
  }
  private onLobby(l: Lobby | null): void {
    if (!l) return;
    if (this.where === 'match' && l.state !== 'playing') {
      const v = this.session.view;
      const w = v.players[v.winner];
      const note = v.mode === 'versus' && w ? `${w.name} WON THE LAST MATCH` : `LAST RUN REACHED SECTOR ${v.level + 1}`;
      void this.toTitle().then(() => this.link?.lobby && this.enterLobby(this.link.lobby, note));
    } else if (this.where === 'lobby') {
      this.stage.showcase.select(this.link!.slot);
      this.screens.updateLobby(l, this.link!.slot);
      this.beep = l.state === 'starting' ? 4 : 0;
    }
  }

  // --------------------------------------------------------------- settings

  private applySetting(key: string): void {
    const s = this.settings;
    if (key === 'music' || key === 'effects') {
      this.sound.volumes(this.me.music, this.me.effects);
      saveProfile(this.me);
      return;
    }
    if (key === 'preset') applyPreset(s, s.preset === 'auto' || s.preset === 'custom' ? s.auto : s.preset);
    saveSettings(s);
    this.adapt.reset();
    if (key === 'shake') this.stage.rig.shakeScale = s.shake;
    else if (key === 'renderScale') this.engine.applyScale(s, 1);
    else if (key !== 'fpsLimit' && key !== 'showFps') this.stage.configure(s);
  }

  private tune(ms: number, script: number): void {
    const s = this.settings;
    if (s.preset !== 'auto' || document.hidden) return;
    const act = this.adapt.sample(ms, s.fpsLimit, script);
    if (act === 'scale') this.engine.applyScale(s, this.adapt.scale);
    else if (act === 'preset') {
      const i = PRESET_ORDER.indexOf(s.auto);
      if (i <= 0) return;
      s.auto = PRESET_ORDER[i - 1];
      applyPreset(s, s.auto);
      saveSettings(s);
      this.stage.configure(s);
      this.engine.applyScale(s, this.adapt.scale);
    }
  }

  private resize(): void {
    const w = innerWidth, hh = innerHeight;
    const tall = w < hh;
    const u = tall ? Math.max(0.8, Math.min(1.6, w / 430)) : Math.max(0.72, Math.min(1.8, Math.min(w / 1600, hh / 900)));
    document.documentElement.style.setProperty('--u', String(u));
    const dpr = Math.min(devicePixelRatio || 1, 2);
    this.engine.resize(w, hh, dpr);
    this.stage.resize(w * dpr, hh * dpr);
    this.frameArena();
  }

  /** Fit the arena between the HUD strips and line the strips up with its edges. */
  private frameArena(): void {
    const root = this.hud.root;
    if (root.hidden) return;
    const rect = (q: string) => root.querySelector<HTMLElement>(q)!;
    const top = rect('header').offsetTop + rect('header').offsetHeight, foot = rect('footer').offsetTop;
    this.stage.rig.frame((top + 8) / innerHeight, (innerHeight - foot + 6) / innerHeight);
    const cam = this.engine.camera.clone();
    cam.position.copy(this.stage.rig.game.pos);
    cam.lookAt(this.stage.rig.game.look);
    cam.updateMatrixWorld();
    const p = cam.position.clone().set(-21.4, 0, -12).project(cam);
    root.style.setProperty('--side', `${Math.max(12, (p.x * 0.5 + 0.5) * innerWidth)}px`);
  }

  // ------------------------------------------------------------------ frame

  private onEvent = (e: SimEvent): void => {
    const v = this.session.view;
    if (e.t === 'level') {
      if (this.where === 'title' || this.where === 'lobby') {
        if (e.level !== 0) this.session = this.demo();
        return;
      }
      if (e.level !== this.sector) {
        if (this.where === 'solo') {
          this.me.reached[v.difficulty] = Math.max(this.me.reached[v.difficulty], e.level);
          saveProfile(this.me);
        }
        void this.dress(e.level, true, () => this.stage.clear());
      }
    }
    this.stage.onEvent(e, v);
    if (this.where !== 'solo' && this.where !== 'match') return;
    this.hud.onEvent(e, v);
    this.sound.onEvent(e, v);
    if (e.t === 'capture' && e.p === v.self && e.cells > 40 && !this.me.taught) {
      this.me.taught = true;
      saveProfile(this.me);
    }
    if (e.t === 'phase' && this.where === 'solo' && (e.phase === Phase.Over || e.phase === Phase.Victory)) this.resultIn = e.phase === Phase.Over ? 1.7 : 1.2;
  };

  private hudInfo(): HudInfo {
    const i = this.info;
    i.ping = this.link?.ping ?? 0;
    i.online = this.where === 'match';
    i.touch = this.touch.used;
    i.taught = this.me.taught;
    return i;
  }
  private info: HudInfo = { ping: 0, online: false, touch: false, taught: false };

  private frame = (now: number): void => {
    requestAnimationFrame(this.frame);
    const limit = this.settings.fpsLimit;
    if (limit && now - this.last < 1000 / limit - 2) return;
    const ms = now - this.last;
    this.last = now;
    const dt = Math.min(0.1, Math.max(0, ms / 1000));
    this.nav.poll(dt);
    if (this.loading) return;
    const t0 = performance.now();

    const s = this.session, v = s.view;
    const playing = this.where === 'solo' || this.where === 'match';
    s.update(dt, this.controls.read());
    s.drain(this.onEvent);
    if (this.loading || this.session !== s) return;
    if (!playing && v.phase === Phase.Over && v.phaseT > 200) this.session = this.demo();

    this.stage.update(v, dt);
    this.stage.render();
    if (playing) {
      this.hud.update(v, dt, this.hudInfo());
      if (this.touch.used && this.touch.root.hidden && !this.nav.screen) this.touch.show(true);
      // Close the shutter just before the simulation moves on to the next sector.
      if (v.phase === Phase.Clear && v.phaseT > 60 * 6 - 22 && v.level + 1 < LEVELS.length && !this.shutter) {
        this.shutter = true;
        this.curtain.classList.remove('off');
      }
    } else if (this.where === 'lobby') this.lobbyTick();
    this.netNote.hidden = !(this.where === 'match' && this.link && !this.link.connected);
    this.sound.update(v, dt, playing && !this.paused);
    if (this.resultIn > 0 && (this.resultIn -= dt) <= 0) this.finish();
    this.meter.update(this.stage, ms, performance.now() - t0, this.settings.showFps, this.where === 'match' && this.link ? { ping: this.link.ping, rate: this.link.tickRate } : null);
    if (playing && !this.paused) this.tune(ms, performance.now() - t0);
  };

  private lobbyTick(): void {
    this.screens.tickLobby(this.link?.lobby ?? null);
    if (this.beep <= 0 || !this.link?.lobby) return;
    const left = this.screens.launchLeft();
    if (left > 0 && left < this.beep) {
      this.beep = left;
      this.sound.countdown(left === 1);
    }
  }

  private finish(): void {
    const v = this.session.view;
    const score = v.players[v.self].score, d = v.difficulty;
    const record = score > this.me.best[d];
    if (record) this.me.best[d] = score;
    if (v.phase === Phase.Victory) this.me.reached[d] = LEVELS.length - 1;
    saveProfile(this.me);
    this.touch.show(false);
    this.screens.openResult(v, record);
  }
}
