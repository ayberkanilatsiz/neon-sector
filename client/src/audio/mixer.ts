/** Output chain: music and effects buses, shared reverb, limiter. Everything is synthesised. */
export class Mixer {
  readonly ctx: AudioContext;
  readonly sfx: GainNode;
  readonly music: GainNode;
  /** Music passes through here so the mix can duck or be muffled as a whole. */
  readonly musicTone: BiquadFilterNode;
  readonly duck: GainNode;
  readonly verb: GainNode;
  readonly noise: AudioBuffer;
  private master: GainNode;

  constructor() {
    const c = (this.ctx = new AudioContext({ latencyHint: 'interactive' }));
    this.master = c.createGain();
    this.master.gain.value = 0.85;
    const limit = c.createDynamicsCompressor();
    limit.threshold.value = -12;
    limit.knee.value = 10;
    limit.ratio.value = 8;
    limit.attack.value = 0.003;
    limit.release.value = 0.18;
    this.master.connect(limit).connect(c.destination);
    this.sfx = c.createGain();
    this.sfx.connect(this.master);
    this.music = c.createGain();
    this.duck = c.createGain();
    this.musicTone = c.createBiquadFilter();
    this.musicTone.type = 'lowpass';
    this.musicTone.frequency.value = 18000;
    this.duck.connect(this.musicTone).connect(this.music).connect(this.master);

    // Two seconds of decaying, progressively darker noise make a decent hall.
    const n = Math.floor(c.sampleRate * 2.2);
    const ir = c.createBuffer(2, n, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = ir.getChannelData(ch);
      let low = 0;
      for (let i = 0; i < n; i++) {
        const t = i / n;
        low += (Math.random() * 2 - 1 - low) * (0.75 - 0.6 * t);
        d[i] = low * Math.pow(1 - t, 3.2);
      }
    }
    const conv = c.createConvolver();
    conv.buffer = ir;
    this.verb = c.createGain();
    this.verb.gain.value = 0.55;
    this.verb.connect(conv).connect(this.master);

    this.noise = c.createBuffer(1, c.sampleRate * 2, c.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }

  volumes(music: number, effects: number): void {
    const t = this.ctx.currentTime;
    this.music.gain.setTargetAtTime(music * music * 0.8, t, 0.05);
    this.sfx.gain.setTargetAtTime(effects * effects, t, 0.05);
  }
  setSuspended(v: boolean): void {
    if (v && this.ctx.state === 'running') void this.ctx.suspend();
    else if (!v && this.ctx.state !== 'running') void this.ctx.resume();
  }
}
