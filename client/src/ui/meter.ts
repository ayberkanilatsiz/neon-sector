import type { Stage } from '../gfx/stage.ts';
import { h } from './dom.ts';

const N = 120;

/** FPS readout, and the full developer overlay on F3. */
export class Meter {
  private text = h('div');
  private canvas = h('canvas', { width: N * 2, height: 68 });
  private el = h('div', { class: 'meter' }, this.text, this.canvas);
  private ms = new Float32Array(N).fill(16.7);
  private head = 0;
  private wait = 0;
  private work = 0;
  full = false;
  fps = 60;

  constructor(parent: HTMLElement) {
    parent.append(this.el);
    this.el.hidden = true;
    addEventListener('keydown', (e) => {
      if (e.code !== 'F3') return;
      e.preventDefault();
      this.full = !this.full;
    });
  }

  /** `frame` is the time between frames, `cpu` what we spent of it in script. */
  update(stage: Stage, frame: number, cpu: number, show: boolean, net: { ping: number; rate: number } | null): void {
    this.ms[this.head] = frame;
    this.head = (this.head + 1) % N;
    this.work += (cpu - this.work) * 0.06;
    this.el.hidden = !show && !this.full;
    if (this.el.hidden || --this.wait > 0) return;
    this.wait = 15;
    let sum = 0, worst = 0;
    for (const v of this.ms) {
      sum += v;
      worst = Math.max(worst, v);
    }
    this.fps = (1000 * N) / sum;
    this.el.classList.toggle('full', this.full);
    this.canvas.hidden = !this.full;
    if (!this.full) {
      this.text.textContent = `${Math.round(this.fps)} FPS`;
      return;
    }
    const e = stage.engine;
    this.text.textContent = [
      `fps         ${this.fps.toFixed(0)}`,
      `frame       ${(sum / N).toFixed(1)} ms   max ${worst.toFixed(1)}`,
      `script      ${this.work.toFixed(1)} ms`,
      `backend     ${e.webgpu ? 'WebGPU' : 'WebGL 2'}`,
      `resolution  ${Math.round(e.width * e.pixelScale)} x ${Math.round(e.height * e.pixelScale)}`,
      `draw calls  ${e.stats.calls}`,
      `triangles   ${(e.stats.triangles / 1000).toFixed(0)}k`,
      `particles   ${stage.particles.active} / ${stage.particles.capacity}`,
      `ping        ${net ? `${net.ping.toFixed(0)} ms` : 'offline'}`,
      `server tick ${net ? `${net.rate} Hz` : 'offline'}`,
    ].join('\n');
    const c = this.canvas.getContext('2d')!;
    c.clearRect(0, 0, N * 2, 68);
    c.fillStyle = 'rgba(150,184,236,.35)';
    c.fillRect(0, 68 - 16.7 * 2, N * 2, 1);
    for (let i = 0; i < N; i++) {
      const v = this.ms[(this.head + i) % N];
      c.fillStyle = v > 25 ? '#ff5a2e' : '#35dcff';
      c.fillRect(i * 2, 68 - Math.min(68, v * 2), 1.4, Math.min(68, v * 2));
    }
  }
}
