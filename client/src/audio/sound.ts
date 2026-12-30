import { BossState, EnemyKind, Phase, PowerKind, ShotKind, type SimEvent } from '../../../shared/types.ts';
import type { View } from '../game/view.ts';
import { Mixer } from './mixer.ts';
import { Music } from './music.ts';

interface Tone {
  type?: OscillatorType;
  f: number;
  to?: number;
  dur: number;
  gain: number;
  attack?: number;
  at?: number;
  pan?: number;
  cut?: number;
  cutTo?: number;
  q?: number;
  wet?: number;
  detune?: number;
}
interface Hiss {
  dur: number;
  gain: number;
  f: number;
  to?: number;
  q?: number;
  type?: BiquadFilterType;
  attack?: number;
  at?: number;
  pan?: number;
  wet?: number;
}
const panOf = (cx: number) => Math.max(-0.75, Math.min(0.75, (cx - 84) / 100));

/** Reacts to the view and to simulation events. Silent until the first user gesture. */
export class Sound {
  mixer: Mixer | null = null;
  private tunes: Music | null = null;
  private vol = { music: 0.7, effects: 0.9 };
  private loops: { hum: GainNode; humF: BiquadFilterNode; humA: OscillatorNode; humB: OscillatorNode; cut: GainNode; cutF: BiquadFilterNode; cutO: OscillatorNode; beam: GainNode; beamO: OscillatorNode } | null = null;
  private sparkT = 0;
  private lowT = 0;
  private combo = 0;
  private comboT = 0;
  private bossState = [-1, -1, -1];
  private tick = 0;
  private track = -1;
  private lastFire = 0;

  constructor() {
    const go = () => {
      if (!this.mixer) this.boot();
      if (this.mixer!.ctx.state !== 'running') void this.mixer!.ctx.resume();
    };
    for (const e of ['pointerdown', 'keydown', 'touchend']) addEventListener(e, go, { capture: true });
    document.addEventListener('visibilitychange', () => this.mixer?.setSuspended(document.hidden));
  }

  private boot(): void {
    const m = (this.mixer = new Mixer());
    m.volumes(this.vol.music, this.vol.effects);
    this.tunes = new Music(m);
    this.tunes.play(this.track);
    const c = m.ctx;
    const osc = (type: OscillatorType, f: number, to: AudioNode) => {
      const o = c.createOscillator();
      o.type = type;
      o.frequency.value = f;
      o.connect(to);
      o.start();
      return o;
    };
    const gain = (to: AudioNode, v = 0) => {
      const g = c.createGain();
      g.gain.value = v;
      g.connect(to);
      return g;
    };
    const filter = (type: BiquadFilterType, f: number, q: number, to: AudioNode) => {
      const b = c.createBiquadFilter();
      b.type = type;
      b.frequency.value = f;
      b.Q.value = q;
      b.connect(to);
      return b;
    };
    const hiss = (to: AudioNode) => {
      const s = c.createBufferSource();
      s.buffer = m.noise;
      s.loop = true;
      s.connect(to);
      s.start();
    };
    const hum = gain(m.sfx);
    const humF = filter('lowpass', 220, 3, hum);
    const humA = osc('sawtooth', 46, humF), humB = osc('sawtooth', 46.7, humF);
    hiss(gain(humF, 0.12));
    const cut = gain(m.sfx);
    const cutF = filter('bandpass', 900, 3.5, cut);
    const cutO = osc('sawtooth', 110, cutF);
    hiss(gain(cutF, 0.7));
    const beam = gain(m.sfx);
    const beamF = filter('lowpass', 1500, 6, beam);
    const beamO = osc('sawtooth', 62, beamF);
    osc('square', 93.5, gain(beamF, 0.4));
    hiss(gain(beamF, 0.5));
    this.loops = { hum, humF, humA, humB, cut, cutF, cutO, beam, beamO };
  }

  volumes(music: number, effects: number): void {
    this.vol = { music, effects };
    this.mixer?.volumes(music, effects);
  }
  /** -1 silence, 0..4 sector themes, 5 title theme. */
  setTrack(n: number): void {
    if (this.track === n) return;
    this.track = n;
    this.tunes?.play(n);
  }

  // --------------------------------------------------------------- one-shots

  private tone(o: Tone): void {
    const m = this.mixer;
    if (!m || m.ctx.state !== 'running') return;
    const c = m.ctx, t = c.currentTime + (o.at ?? 0);
    const osc = c.createOscillator();
    osc.type = o.type ?? 'sine';
    osc.frequency.setValueAtTime(o.f, t);
    if (o.to) osc.frequency.exponentialRampToValueAtTime(Math.max(12, o.to), t + o.dur);
    if (o.detune) osc.detune.value = o.detune;
    this.shape(osc, o, t);
    osc.start(t);
    osc.stop(t + o.dur + 0.05);
  }
  private hiss(o: Hiss): void {
    const m = this.mixer;
    if (!m || m.ctx.state !== 'running') return;
    const c = m.ctx, t = c.currentTime + (o.at ?? 0);
    const s = c.createBufferSource();
    s.buffer = m.noise;
    s.loop = true;
    this.shape(s, { ...o, cut: o.f, cutTo: o.to, kind: o.type }, t);
    s.start(t, Math.random() * 1.5);
    s.stop(t + o.dur + 0.05);
  }
  private shape(src: AudioNode, o: { dur: number; gain: number; attack?: number; pan?: number; cut?: number; cutTo?: number; q?: number; wet?: number; kind?: BiquadFilterType }, t: number): void {
    const m = this.mixer!, c = m.ctx;
    let n = src;
    if (o.cut) {
      const f = c.createBiquadFilter();
      f.type = o.kind ?? 'lowpass';
      f.frequency.setValueAtTime(o.cut, t);
      if (o.cutTo) f.frequency.exponentialRampToValueAtTime(Math.max(20, o.cutTo), t + o.dur);
      f.Q.value = o.q ?? 0.8;
      n = n.connect(f);
    }
    const g = c.createGain();
    const a = o.attack ?? 0.004;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, o.gain), t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + o.dur);
    n = n.connect(g);
    if (o.pan) {
      const p = c.createStereoPanner();
      p.pan.value = o.pan;
      n = n.connect(p);
    }
    n.connect(m.sfx);
    if (o.wet) {
      const w = c.createGain();
      w.gain.value = o.wet * this.vol.effects;
      n.connect(w).connect(m.verb);
    }
  }

  move(): void {
    this.tone({ type: 'triangle', f: 1150, to: 900, dur: 0.05, gain: 0.05 });
  }
  pick(): void {
    this.tone({ type: 'triangle', f: 620, to: 1240, dur: 0.11, gain: 0.11, wet: 0.2 });
    this.hiss({ dur: 0.05, gain: 0.05, f: 5000, type: 'highpass' });
  }
  countdown(last: boolean): void {
    this.tone({ type: 'square', f: last ? 880 : 440, dur: last ? 0.4 : 0.12, gain: 0.07, cut: 2400, wet: 0.3 });
  }

  private boom(k: number, pan: number, wet = 0.35): void {
    this.tone({ f: 150 * (1.1 - k * 0.25), to: 30, dur: 0.35 + k * 0.6, gain: 0.5 * (0.5 + k * 0.5), pan });
    this.hiss({ dur: 0.3 + k * 0.7, gain: 0.34 * (0.5 + k * 0.5), f: 2600, to: 110, pan, wet });
    this.hiss({ dur: 0.05, gain: 0.3, f: 3500, type: 'highpass', pan });
  }

  onEvent(e: SimEvent, v: View): void {
    const mine = 'p' in e && e.p === v.self;
    const vol = mine ? 1 : 0.45;
    switch (e.t) {
      case 'cutStart':
        this.tone({ type: 'sawtooth', f: 180, to: 720, dur: 0.16, gain: 0.11 * vol, cut: 900, cutTo: 3800, pan: panOf(e.x) });
        this.hiss({ dur: 0.12, gain: 0.12 * vol, f: 3200, type: 'bandpass', q: 1.5, pan: panOf(e.x) });
        break;
      case 'cutCancel':
        this.tone({ type: 'triangle', f: 500, to: 160, dur: 0.14, gain: 0.1 * vol });
        break;
      case 'capture': {
        const big = Math.min(1, e.gain * 7);
        const pan = panOf(e.x);
        this.tone({ f: 95, to: 32, dur: 0.5 + big * 0.7, gain: 0.5 * vol * (0.6 + big * 0.4) });
        this.hiss({ dur: 0.7 + big, gain: 0.2 * vol, f: 400, to: 7000, type: 'bandpass', q: 1.2, attack: 0.09, pan, wet: 0.5 });
        // A rising run of the current key: the more ground, the longer it climbs.
        const scale = this.tunes?.scale() ?? [0, 3, 5, 7, 10];
        const n = 4 + Math.round(big * 7);
        for (let i = 0; i < n; i++) {
          const f = 293.7 * 2 ** ((scale[i % scale.length] + 12 * Math.floor(i / scale.length)) / 12);
          this.tone({ type: 'triangle', f, dur: 0.34, gain: 0.1 * vol, at: 0.03 + i * 0.047, pan: pan * 0.5, wet: 0.5 });
          this.tone({ f: f * 2, dur: 0.22, gain: 0.035 * vol, at: 0.03 + i * 0.047, wet: 0.5 });
        }
        break;
      }
      case 'spark':
        this.hiss({ dur: 0.3, gain: 0.36 * vol, f: 5200, to: 700, type: 'bandpass', q: 1.4, pan: panOf(e.x), wet: 0.25 });
        this.tone({ type: 'square', f: 1400, to: 90, dur: 0.24, gain: 0.16 * vol, cut: 3200, pan: panOf(e.x) });
        break;
      case 'death':
        this.boom(mine ? 1 : 0.6, panOf(e.x), 0.6);
        this.tone({ type: 'sawtooth', f: 620, to: 38, dur: 1.1, gain: 0.2 * vol, cut: 2600, cutTo: 160, wet: 0.4 });
        if (mine) this.tunes?.dip(1.6);
        break;
      case 'respawn':
        this.tone({ type: 'sawtooth', f: 90, to: 540, dur: 0.75, gain: 0.09 * vol, attack: 0.25, cut: 500, cutTo: 3600, wet: 0.4 });
        for (let i = 0; i < 3; i++) this.tone({ type: 'triangle', f: 440 * 1.5 ** i, dur: 0.4, gain: 0.05 * vol, at: 0.3 + i * 0.1, wet: 0.5 });
        break;
      case 'shieldHit':
        this.tone({ type: 'square', f: 820, to: 210, dur: 0.17, gain: 0.12 * vol, cut: 2200, pan: panOf(e.x) });
        this.hiss({ dur: 0.12, gain: 0.16 * vol, f: 2400, type: 'bandpass', q: 3 });
        break;
      case 'shieldOut':
        if (mine) this.tone({ type: 'sawtooth', f: 440, to: 70, dur: 0.6, gain: 0.17, cut: 1600, cutTo: 200 });
        break;
      case 'enemyDie': {
        if (e.p < 0) {
          this.boom(0.2, panOf(e.x), 0.2);
          break;
        }
        this.combo = this.comboT > 0 ? Math.min(8, this.combo + 1) : 0;
        this.comboT = 0.6;
        this.boom(e.kind === EnemyKind.Drone ? 0.45 : 0.25, panOf(e.x));
        this.tone({ type: 'square', f: 392 * 2 ** (this.combo / 6), dur: 0.16, gain: 0.07, at: 0.02 + this.combo * 0.05, cut: 3000, wet: 0.4 });
        break;
      }
      case 'fire': {
        if (this.tick - this.lastFire < 2 && e.kind !== ShotKind.Laser) break;
        this.lastFire = this.tick;
        const pan = panOf(e.x);
        if (e.kind === ShotKind.Laser) this.tone({ type: 'sawtooth', f: 1900, to: 280, dur: 0.12, gain: 0.09, cut: 5200, pan });
        else if (e.kind === ShotKind.Shell) {
          this.tone({ f: 170, to: 45, dur: 0.3, gain: 0.34, pan });
          this.hiss({ dur: 0.2, gain: 0.16, f: 1500, to: 200, pan });
        } else if (e.kind === ShotKind.Orb) this.tone({ type: 'triangle', f: 300, to: 640, dur: 0.22, gain: 0.1, pan, wet: 0.3 });
        else if (e.kind === ShotKind.Flame) this.hiss({ dur: 0.2, gain: 0.07, f: 900, type: 'bandpass', q: 0.8, pan });
        else this.tone({ type: 'square', f: 980, to: 210, dur: 0.13, gain: 0.07, cut: 2800, pan });
        break;
      }
      case 'power': {
        const root = [523, 392, 659, 587, 330, 698][e.kind];
        [1, 1.25, 1.5, 2].forEach((k, i) => this.tone({ type: 'triangle', f: root * k, dur: 0.32, gain: 0.11 * vol, at: i * 0.06, wet: 0.5 }));
        if (e.kind === PowerKind.Nova) this.boom(1, 0, 0.7);
        if (e.kind === PowerKind.Freeze) {
          this.hiss({ dur: 1.3, gain: 0.16, f: 7800, to: 1400, type: 'bandpass', q: 5, wet: 0.7 });
          this.tunes?.dip(4.5, 700);
        }
        break;
      }
      case 'bossHit':
        this.tone({ type: 'square', f: 240, to: 120, dur: 0.12, gain: 0.13, cut: 1500 });
        this.hiss({ dur: 0.07, gain: 0.16, f: 3600, type: 'highpass' });
        break;
      case 'bossPhase':
        this.growl(1);
        this.boom(0.7, 0, 0.7);
        break;
      case 'bossDie':
        if (!e.last) {
          // An escort: one hard crack and a short fall, the fight goes on.
          this.boom(e.bonus ? 1 : 0.5, 0, 0.6);
          this.tone({ type: 'sawtooth', f: 520, to: 60, dur: 0.8, gain: 0.14, cut: 2600, cutTo: 300, wet: 0.4 });
          if (e.bonus && e.p === v.self) [0, 7, 12].forEach((s, i) => this.tone({ type: 'triangle', f: 440 * 2 ** (s / 12), dur: 0.4, gain: 0.1, at: 0.15 + i * 0.09, wet: 0.5 }));
          break;
        }
        // Eight stages, matching the visuals: cracks, charge, silence, then everything.
        this.tunes?.dip(4, 240);
        for (let i = 0; i < 7; i++) {
          this.hiss({ dur: 0.18, gain: 0.26, f: 2600 - i * 200, to: 200, at: i * 0.17, pan: Math.random() - 0.5, wet: 0.3 });
          this.tone({ f: 130, to: 40, dur: 0.2, gain: 0.3, at: i * 0.17 });
        }
        this.tone({ type: 'sawtooth', f: 60, to: 900, dur: 1.3, gain: 0.16, attack: 0.9, cut: 400, cutTo: 5000 });
        this.tone({ f: 95, to: 24, dur: 2.4, gain: 0.8, at: 1.42 });
        this.hiss({ dur: 2.6, gain: 0.6, f: 5200, to: 70, at: 1.42, wet: 0.9 });
        this.hiss({ dur: 0.1, gain: 0.5, f: 4200, type: 'highpass', at: 1.42 });
        break;
      case 'phase':
        if (e.phase === Phase.Play) {
          this.tone({ type: 'sawtooth', f: 146.8, dur: 0.7, gain: 0.13, cut: 700, cutTo: 3000, wet: 0.5 });
          this.tone({ type: 'sawtooth', f: 220, dur: 0.7, gain: 0.11, cut: 700, cutTo: 3000, wet: 0.5 });
          this.tone({ f: 80, to: 36, dur: 0.5, gain: 0.5 });
        } else if (e.phase === Phase.Victory || (e.phase === Phase.Over && v.mode === 'versus' && v.winner === v.self)) this.fanfare();
        else if (e.phase === Phase.Over) {
          [0, -2, -5, -9].forEach((s, i) => this.tone({ type: 'sawtooth', f: 220 * 2 ** (s / 12), dur: 0.9, gain: 0.1, at: 0.5 + i * 0.28, cut: 900, wet: 0.6 }));
        }
        break;
      case 'level':
        this.hiss({ dur: 2.4, gain: 0.16, f: 180, to: 2600, type: 'bandpass', q: 0.9, attack: 1.5, wet: 0.5 });
        break;
      default:
        break;
    }
  }

  private fanfare(): void {
    [0, 4, 7, 12, 16, 19, 24].forEach((s, i) => {
      this.tone({ type: 'sawtooth', f: 220 * 2 ** (s / 12), dur: 1.5, gain: 0.08, at: 0.2 + i * 0.12, cut: 2600, wet: 0.6 });
      this.tone({ type: 'triangle', f: 440 * 2 ** (s / 12), dur: 1.2, gain: 0.07, at: 0.2 + i * 0.12, wet: 0.6 });
    });
  }
  private growl(k: number): void {
    this.tone({ type: 'sawtooth', f: 74, to: 41, dur: 0.9, gain: 0.22 * k, attack: 0.1, cut: 900, cutTo: 160, q: 5, wet: 0.5 });
    this.tone({ type: 'sawtooth', f: 78, to: 40, dur: 0.9, gain: 0.2 * k, attack: 0.1, cut: 700, cutTo: 140, q: 5 });
  }

  /** Telegraphs get their own sound so an attack can be heard coming. */
  private bossCue(s: BossState): void {
    switch (s) {
      case BossState.Aim: this.tone({ type: 'triangle', f: 480, to: 760, dur: 0.22, gain: 0.06 }); break;
      case BossState.BeamCharge: this.tone({ type: 'sawtooth', f: 120, to: 1300, dur: 0.95, gain: 0.1, attack: 0.5, cut: 500, cutTo: 4200 }); break;
      case BossState.LashCharge: case BossState.FieldCharge: this.growl(0.9); break;
      case BossState.DashCharge: this.tone({ type: 'square', f: 210, dur: 0.12, gain: 0.1, cut: 1200 }); this.tone({ type: 'square', f: 210, dur: 0.12, gain: 0.1, at: 0.2, cut: 1200 }); this.growl(0.6); break;
      case BossState.Dash: this.hiss({ dur: 0.6, gain: 0.26, f: 300, to: 2400, type: 'bandpass', q: 0.8 }); break;
      case BossState.Transform: this.growl(1.1); break;
      case BossState.Breath: this.hiss({ dur: 0.9, gain: 0.2, f: 500, to: 1500, type: 'bandpass', q: 0.7, attack: 0.1 }); break;
      default: break;
    }
  }

  // ------------------------------------------------------------------- frame

  /** `game` is false on the title screen, where only the music plays. */
  update(v: View | null, dt: number, game: boolean): void {
    this.tick++;
    this.comboT -= dt;
    const m = this.mixer, L = this.loops;
    if (!m || !L) return;
    const t = m.ctx.currentTime;
    const set = (p: AudioParam, x: number, k = 0.06) => p.setTargetAtTime(x, t, k);
    if (!v || !game) {
      set(L.hum.gain, 0);
      set(L.cut.gain, 0);
      set(L.beam.gain, 0);
      this.tunes?.update(0.25, 0);
      return;
    }
    const p = v.players[v.self];
    const live = p.alive && v.phase === Phase.Play;
    const boost = p.speedT > 0 ? 1.35 : 1;
    set(L.hum.gain, live ? (p.moving ? 0.1 : 0.05) : 0);
    set(L.humF.frequency, (p.moving ? 420 : 190) * boost, 0.1);
    set(L.humA.frequency, (p.moving ? 58 : 44) * boost, 0.12);
    set(L.humB.frequency, (p.moving ? 58.8 : 44.5) * boost, 0.12);
    // The cut whines higher the longer the line, so greed is audible.
    const len = Math.min(1, p.trailLen / 170);
    set(L.cut.gain, live && p.cutting ? 0.045 + len * 0.05 : 0, 0.04);
    set(L.cutF.frequency, 700 + len * 2300);
    set(L.cutO.frequency, 110 * 2 ** (len * 1.6));

    if (live && p.spark >= 0 && p.trailLen > 0) {
      // Alarm that speeds up and climbs as the spark closes in.
      const k = Math.min(1, p.spark / p.trailLen);
      this.sparkT -= dt;
      if (this.sparkT <= 0) {
        this.sparkT = 0.17 - k * 0.12;
        this.tone({ type: 'square', f: 520 + k * 1300, to: 420 + k * 1000, dur: 0.07, gain: 0.1 + k * 0.1, cut: 3600 });
        this.hiss({ dur: 0.06, gain: 0.08 + k * 0.1, f: 4200, type: 'bandpass', q: 2 });
      }
    } else this.sparkT = 0;
    if (live && !p.cutting && p.shield < 0.2) {
      this.lowT -= dt;
      if (this.lowT <= 0) {
        this.lowT = p.shield <= 0 ? 0.32 : 0.62;
        this.tone({ type: 'square', f: 330, dur: 0.09, gain: 0.07, cut: 1400 });
      }
    } else this.lowT = 0;

    const hot = v.phase === Phase.Play && v.freeze === 0;
    let beam = false;
    v.bosses.forEach((b, i) => {
      if (!b.active) return;
      if (b.state !== this.bossState[i]) {
        this.bossState[i] = b.state;
        if (hot && b.alive) this.bossCue(b.state);
      }
      if (hot && b.alive && b.state === BossState.Beam) beam = true;
    });
    set(L.beam.gain, beam ? 0.13 : 0, 0.05);
    set(L.beamO.frequency, 62 + Math.sin(t * 9) * 5, 0.02);
    const progress = v.target > 0 ? v.pct / v.target : 0;
    const danger = p.spark >= 0 ? 1 : p.cutting ? 0.4 + len * 0.4 : 0;
    this.tunes?.update(v.phase === Phase.Play ? 0.35 + progress * 0.65 : v.phase === Phase.Intro ? 0.2 : 0.1, danger);
  }
}
