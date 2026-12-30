import type { Input } from '../../shared/types.ts';

const DIRS: Record<string, number> = {
  ArrowUp: 1, KeyW: 1, ArrowRight: 2, KeyD: 2, ArrowDown: 3, KeyS: 3, ArrowLeft: 4, KeyA: 4,
};
const CUT = new Set(['Space', 'ShiftLeft', 'ShiftRight', 'KeyJ', 'Enter']);

/** Keyboard, gamepad and touch merged into one "two held directions plus cut" intent. */
export class Controls {
  readonly state: Input = { a: 0, b: 0, cut: false };
  private held: number[] = [];
  private cutKeys = new Set<string>();
  /** Written by the touch overlay. */
  touch = { a: 0, b: 0, cut: false, active: false };
  enabled = true;
  private pad = { a: 0, b: 0, cut: false };

  constructor() {
    addEventListener('keydown', (e) => {
      if (!this.enabled || e.repeat || isTyping()) return;
      const d = DIRS[e.code];
      if (d) {
        this.held = this.held.filter((x) => x !== d);
        this.held.unshift(d);
        e.preventDefault();
      }
      if (CUT.has(e.code)) {
        this.cutKeys.add(e.code);
        e.preventDefault();
      }
    });
    addEventListener('keyup', (e) => {
      const d = DIRS[e.code];
      if (d) this.held = this.held.filter((x) => x !== d);
      this.cutKeys.delete(e.code);
    });
    addEventListener('blur', () => this.release());
  }

  release(): void {
    this.held.length = 0;
    this.cutKeys.clear();
    this.touch.a = this.touch.b = 0;
    this.touch.cut = false;
  }

  read(): Input {
    const s = this.state;
    s.a = this.held[0] ?? 0;
    s.b = this.held[1] ?? 0;
    s.cut = this.cutKeys.size > 0;
    if (this.touch.a) {
      s.a = this.touch.a;
      s.b = this.touch.b;
    }
    s.cut ||= this.touch.cut;
    this.readPad();
    if (this.pad.a) {
      s.a = this.pad.a;
      s.b = this.pad.b;
    }
    s.cut ||= this.pad.cut;
    if (!this.enabled) {
      s.a = s.b = 0;
      s.cut = false;
    }
    return s;
  }

  private readPad(): void {
    const p = this.pad;
    p.a = p.b = 0;
    p.cut = false;
    for (const gp of navigator.getGamepads?.() ?? []) {
      if (!gp) continue;
      const btn = (i: number) => gp.buttons[i]?.pressed ?? false;
      let x = gp.axes[0] ?? 0, y = gp.axes[1] ?? 0;
      if (btn(14)) x = -1;
      if (btn(15)) x = 1;
      if (btn(12)) y = -1;
      if (btn(13)) y = 1;
      const v = stick(x, y, 0.35);
      if (v.a) {
        p.a = v.a;
        p.b = v.b;
      }
      p.cut ||= btn(0) || btn(5) || btn(7);
    }
  }
}

/** Resolve an analogue vector into a dominant and a secondary lattice direction. */
export function stick(x: number, y: number, dead: number): { a: number; b: number } {
  const ax = Math.abs(x), ay = Math.abs(y);
  if (Math.max(ax, ay) < dead) return { a: 0, b: 0 };
  const h = x > 0 ? 2 : 4, v = y > 0 ? 3 : 1;
  const second = Math.min(ax, ay) > Math.max(ax, ay) * 0.45;
  return ax > ay ? { a: h, b: second ? v : 0 } : { a: v, b: second ? h : 0 };
}

export function isTyping(): boolean {
  const el = document.activeElement;
  return el instanceof HTMLInputElement && el.type === 'text';
}
