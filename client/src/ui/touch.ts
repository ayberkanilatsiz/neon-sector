import { stick, type Controls } from '../input.ts';
import { h } from './dom.ts';

/** Floating stick on the left half, cut button on the right. Appears on first touch. */
export class Touch {
  readonly root: HTMLElement;
  used = false;
  private knob = h('i');
  private base = h('div', { class: 'stick' }, this.knob);
  private cut = h('div', { class: 'cut-btn' }, 'CUT');
  private pauseBtn: HTMLElement;
  private id = -1;
  private ox = 0;
  private oy = 0;

  constructor(parent: HTMLElement, private controls: Controls, onPause: () => void) {
    this.pauseBtn = h('button', { class: 'pause-btn', type: 'button', 'aria-label': 'Pause', onclick: onPause }, h('i'), h('i'));
    const pad = h('div', { class: 'pad' }, this.base);
    this.root = h('div', { class: 'touch' }, pad, this.cut, this.pauseBtn);
    this.root.hidden = true;
    parent.append(this.root);
    addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'touch') this.used = true;
    }, true);

    const t = controls.touch;
    pad.addEventListener('pointerdown', (e) => {
      if (this.id >= 0) return;
      this.id = e.pointerId;
      pad.setPointerCapture(e.pointerId);
      const r = pad.getBoundingClientRect();
      this.ox = e.clientX;
      this.oy = e.clientY;
      this.base.style.left = `${e.clientX - r.left}px`;
      this.base.style.top = `${e.clientY - r.top}px`;
      this.base.classList.add('on');
    });
    pad.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.id) return;
      let dx = e.clientX - this.ox, dy = e.clientY - this.oy;
      const reach = this.base.offsetWidth * 0.42, l = Math.hypot(dx, dy);
      if (l > reach) {
        // Drag the base along so reversing direction is always one short flick.
        const over = 1 - reach / l;
        this.ox += dx * over;
        this.oy += dy * over;
        dx *= reach / l;
        dy *= reach / l;
      }
      this.knob.style.transform = `translate(${dx}px, ${dy}px)`;
      const s = stick(dx / reach, dy / reach, 0.3);
      t.a = s.a;
      t.b = s.b;
    });
    const end = (e: PointerEvent) => {
      if (e.pointerId !== this.id) return;
      this.id = -1;
      t.a = t.b = 0;
      this.knob.style.transform = '';
      this.base.classList.remove('on');
    };
    pad.addEventListener('pointerup', end);
    pad.addEventListener('pointercancel', end);
    const press = (v: boolean) => (e: PointerEvent) => {
      e.preventDefault();
      t.cut = v;
      this.cut.classList.toggle('on', v);
      if (v) this.cut.setPointerCapture(e.pointerId);
    };
    this.cut.addEventListener('pointerdown', press(true));
    this.cut.addEventListener('pointerup', press(false));
    this.cut.addEventListener('pointercancel', press(false));
  }

  show(on: boolean): void {
    this.root.hidden = !on;
    if (!on) {
      this.id = -1;
      this.cut.classList.remove('on');
      this.base.classList.remove('on');
      this.controls.release();
    }
  }
}
