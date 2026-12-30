import type { Mixer } from './mixer.ts';

interface Theme {
  bpm: number;
  /** MIDI root, scale steps and a four-bar progression in scale degrees. */
  root: number;
  scale: number[];
  chords: number[];
  bass: string;
  kick: string;
  snare: string;
  hat: string;
  arp: number[];
  lead: (number | null)[];
  bassWave: OscillatorType;
  arpWave: OscillatorType;
  bright: number;
  swing: number;
}
const _ = null;
const THEMES: Theme[] = [
  // Orbital Station: steady, clean, forward.
  { bpm: 112, root: 38, scale: [0, 2, 3, 5, 7, 8, 10], chords: [0, 5, 2, 6], bass: 'x..x..x.x..x..x.', kick: 'x...x...x...x...', snare: '....x.......x...', hat: '..x...x...x...x.', arp: [0, 2, 4, 7, 4, 2, 4, 9], lead: [7, _, _, 6, _, _, 4, _, _, _, 2, _, 4, _, _, _], bassWave: 'sawtooth', arpWave: 'triangle', bright: 1, swing: 0 },
  // Nebula: slower, floating, wide intervals.
  { bpm: 96, root: 42, scale: [0, 2, 3, 6, 7, 9, 10], chords: [0, 3, 1, 4], bass: 'x.....x...x.....', kick: 'x.......x..x....', snare: '........x.......', hat: 'x.x.x.x.x.x.x.xx', arp: [0, 4, 7, 9, 11, 9, 7, 4], lead: [9, _, _, _, _, _, 7, _, 11, _, _, _, _, _, _, _], bassWave: 'triangle', arpWave: 'sine', bright: 0.7, swing: 0.1 },
  // Asteroid Field: heavy machinery.
  { bpm: 118, root: 36, scale: [0, 1, 3, 5, 7, 8, 10], chords: [0, 0, 5, 1], bass: 'x.xx..x.x.xx..xx', kick: 'x..x..x.x..x..x.', snare: '....x.......x..x', hat: 'x.xxx.xxx.xxx.xx', arp: [0, 0, 4, 0, 6, 0, 4, 2], lead: [4, _, 4, _, 5, _, 4, _, _, _, 2, _, _, _, _, _], bassWave: 'square', arpWave: 'square', bright: 0.85, swing: 0.06 },
  // Solar Storm: fast, burning.
  { bpm: 132, root: 40, scale: [0, 1, 4, 5, 7, 8, 11], chords: [0, 1, 0, 5], bass: 'x.x.x.x.x.x.x.x.', kick: 'x...x...x...x.x.', snare: '....x.......x...', hat: '..x...x...x...xx', arp: [0, 2, 1, 4, 2, 5, 4, 7], lead: [7, _, 6, _, 7, _, 8, 7, _, _, 4, _, _, _, 5, _], bassWave: 'sawtooth', arpWave: 'sawtooth', bright: 1.15, swing: 0 },
  // Black Hole: final, dark, driving.
  { bpm: 140, root: 35, scale: [0, 2, 3, 5, 7, 8, 11], chords: [0, 5, 3, 4], bass: 'xx.xx.xxxx.xx.x.', kick: 'x...x...x...x...', snare: '....x..x....x...', hat: 'x.x.x.x.x.x.x.x.', arp: [0, 4, 7, 11, 9, 7, 4, 2], lead: [7, _, _, 8, _, 7, _, 4, _, _, 6, _, 7, _, _, _], bassWave: 'sawtooth', arpWave: 'sawtooth', bright: 1.1, swing: 0 },
  // Title: half-time, wide pads.
  { bpm: 84, root: 38, scale: [0, 2, 3, 5, 7, 8, 10], chords: [0, 5, 3, 6], bass: 'x.......x.....x.', kick: '................', snare: '................', hat: '................', arp: [0, 4, 7, 9, 7, 11, 9, 7], lead: [11, _, _, _, 9, _, _, _, 7, _, _, _, _, _, _, _], bassWave: 'triangle', arpWave: 'triangle', bright: 0.6, swing: 0 },
];
const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

/** A small sequencer. Layers fade in with progress; danger opens the filters. */
export class Music {
  private theme: Theme | null = null;
  private step = 0;
  private next = 0;
  private level = 0;
  private danger = 0;
  private out: GainNode;
  private echo: DelayNode;

  constructor(private m: Mixer) {
    const c = m.ctx;
    this.out = c.createGain();
    this.out.connect(m.duck);
    this.echo = c.createDelay(1.5);
    const fb = c.createGain(), wet = c.createGain();
    fb.gain.value = 0.38;
    wet.gain.value = 0.34;
    this.echo.connect(fb).connect(this.echo);
    this.echo.connect(wet).connect(this.out);
    window.setInterval(() => this.pump(), 25);
  }

  scale(): number[] | null {
    if (!this.theme) return null;
    const s = this.theme.scale;
    return [0, 2, 4, 5, 6].map((i) => s[i % s.length]);
  }

  play(n: number): void {
    const c = this.m.ctx, t = c.currentTime;
    this.theme = THEMES[n] ?? null;
    this.step = 0;
    this.next = t + 0.35;
    this.out.gain.cancelScheduledValues(t);
    this.out.gain.setTargetAtTime(0, t, 0.08);
    this.out.gain.setTargetAtTime(1, t + 0.35, 0.05);
    if (this.theme) this.echo.delayTime.setValueAtTime((60 / this.theme.bpm) * 0.75, t + 0.3);
  }

  /** Pull the band back for a moment: a death, a frozen arena, a dying boss. */
  dip(seconds: number, cut = 380): void {
    const f = this.m.musicTone.frequency, t = this.m.ctx.currentTime;
    f.cancelScheduledValues(t);
    f.setTargetAtTime(cut, t, 0.06);
    f.setTargetAtTime(18000, t + seconds, 0.35);
  }

  update(level: number, danger: number): void {
    this.level += (level - this.level) * 0.03;
    this.danger += (danger - this.danger) * 0.08;
  }

  private pump(): void {
    const T = this.theme, c = this.m.ctx;
    if (!T || c.state !== 'running') return;
    if (this.next < c.currentTime - 0.3) this.next = c.currentTime + 0.05;
    const len = 60 / T.bpm / 4;
    while (this.next < c.currentTime + 0.12) {
      this.play16(T, this.step, this.next + (this.step % 2 ? len * T.swing : 0), len);
      this.step++;
      this.next += len;
    }
  }

  private play16(T: Theme, s: number, t: number, len: number): void {
    const i = s % 16, bar = Math.floor(s / 16), k = this.level, d = this.danger;
    const deg = T.chords[bar % 4];
    const at = (n: number, oct = 0) => T.root + T.scale[((n % 7) + 7) % 7] + 12 * (Math.floor(n / 7) + oct);
    if (i === 0) for (const n of [0, 2, 4, 6]) this.pad(hz(at(deg + n, 1)), t, len * 16.5, 0.034 * T.bright);
    if (T.bass[i] === 'x') {
      const f = hz(at(deg) - (T.root > 40 ? 12 : 0));
      this.voice(T.bassWave, f, t, len * 1.7, 0.2, (260 + k * 700 + d * 900) * T.bright, 6);
      this.voice('sine', f, t, len * 1.8, 0.2, 400, 0.5);
    }
    const fill = bar % 8 === 7 && i >= 12;
    if (k > 0.18 && T.kick[i] === 'x') this.kick(t);
    if (k > 0.42 && (T.snare[i] === 'x' || (fill && k > 0.6))) this.snare(t, fill ? 0.09 : 0.15);
    if (k > 0.28 && T.hat[i] === 'x') this.hat(t, 0.035 + k * 0.02, i % 4 === 2 && k > 0.6 ? 0.12 : 0.035);
    const arpOn = T === THEMES[5] ? i % 2 === 0 : k > 0.3 && (k > 0.68 || i % 2 === 0);
    if (arpOn) {
      const n = T.arp[(k > 0.68 ? s : s >> 1) % T.arp.length];
      this.voice(T.arpWave, hz(at(deg + n, 2)), t, len * 1.5, 0.045, (1300 + k * 2400 + d * 1800) * T.bright, 2, true);
    }
    const L = T.lead[i];
    if (L !== null && (k > 0.55 || T === THEMES[5]) && bar % 4 >= 2) this.voice('sawtooth', hz(at(deg + L, 2)), t, len * 5, 0.04, 2100 * T.bright, 1.5, true, 0.03);
  }

  private voice(type: OscillatorType, f: number, t: number, dur: number, gain: number, cut: number, q: number, echo = false, attack = 0.006): void {
    const c = this.m.ctx;
    const o = c.createOscillator(), b = c.createBiquadFilter(), g = c.createGain();
    o.type = type;
    o.frequency.value = f;
    b.type = 'lowpass';
    b.Q.value = q;
    b.frequency.setValueAtTime(Math.min(16000, cut * 1.9), t);
    b.frequency.exponentialRampToValueAtTime(Math.max(60, cut * 0.6), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(b).connect(g).connect(this.out);
    if (echo) g.connect(this.echo);
    o.start(t);
    o.stop(t + dur + 0.02);
  }
  private pad(f: number, t: number, dur: number, gain: number): void {
    const c = this.m.ctx;
    const b = c.createBiquadFilter(), g = c.createGain();
    b.type = 'lowpass';
    b.frequency.setValueAtTime(420, t);
    b.frequency.linearRampToValueAtTime(900 + this.level * 1500 + this.danger * 900, t + dur * 0.5);
    b.frequency.linearRampToValueAtTime(420, t + dur);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + dur * 0.22);
    g.gain.setValueAtTime(gain, t + dur * 0.75);
    g.gain.linearRampToValueAtTime(0, t + dur * 1.12);
    for (const cents of [-9, 8]) {
      const o = c.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = f;
      o.detune.value = cents;
      o.connect(b);
      o.start(t);
      o.stop(t + dur * 1.15);
    }
    b.connect(g).connect(this.out);
    g.connect(this.m.verb);
  }
  private kick(t: number): void {
    const c = this.m.ctx;
    const o = c.createOscillator(), g = c.createGain();
    o.frequency.setValueAtTime(150, t);
    o.frequency.exponentialRampToValueAtTime(42, t + 0.11);
    g.gain.setValueAtTime(0.42, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
    o.connect(g).connect(this.m.musicTone);
    o.start(t);
    o.stop(t + 0.32);
    // Everything else breathes around the kick.
    const d = this.m.duck.gain;
    d.setValueAtTime(0.55, t);
    d.linearRampToValueAtTime(1, t + 0.22);
  }
  private burst(t: number, dur: number, gain: number, type: BiquadFilterType, f: number): void {
    const c = this.m.ctx;
    const s = c.createBufferSource(), b = c.createBiquadFilter(), g = c.createGain();
    s.buffer = this.m.noise;
    b.type = type;
    b.frequency.value = f;
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(b).connect(g).connect(this.out);
    s.start(t, Math.random());
    s.stop(t + dur + 0.02);
  }
  private snare(t: number, gain: number): void {
    this.burst(t, 0.17, gain, 'bandpass', 1900);
    this.voice('triangle', 190, t, 0.1, gain * 0.8, 1200, 0.5);
  }
  private hat(t: number, gain: number, dur: number): void {
    this.burst(t, dur, gain, 'highpass', 8200);
  }
}
