import { isTyping } from '../input.ts';

/**
 * One focus model for keyboard, gamepad and pointer. A screen is any element holding
 * `.item` controls; the newest one opened gets the input.
 */
export class Nav {
  screen: HTMLElement | null = null;
  back: (() => void) | null = null;
  onMove: () => void = () => {};
  onPick: () => void = () => {};
  /** Start button or Escape while no menu is open. */
  onPause: () => void = () => {};
  private held = new Set<number>();
  private repeat = 0;

  constructor() {
    addEventListener('keydown', (e) => this.key(e));
    addEventListener('pointerover', (e) => {
      const el = (e.target as Element).closest?.('.item') as HTMLElement | null;
      if (el && e.pointerType === 'mouse' && this.screen?.contains(el) && document.activeElement !== el && !isTyping()) el.focus();
    });
    addEventListener('click', (e) => {
      if ((e.target as Element).closest?.('.item')) this.onPick();
    }, true);
  }

  open(screen: HTMLElement | null, back: (() => void) | null = null, focus?: HTMLElement | null): void {
    this.screen = screen;
    this.back = back;
    (document.activeElement as HTMLElement | null)?.blur?.();
    if (screen && matchMedia('(hover: hover)').matches) (focus ?? screen.querySelector<HTMLElement>('.item.first') ?? this.items()[0])?.focus({ preventScroll: true });
  }

  private items(): HTMLElement[] {
    return this.screen ? [...this.screen.querySelectorAll<HTMLElement>('.item')].filter((e) => !(e as HTMLButtonElement).disabled && e.offsetParent !== null) : [];
  }

  private key(e: KeyboardEvent): void {
    if (e.code === 'Escape' || (e.code === 'KeyP' && !this.screen)) {
      e.preventDefault();
      if (this.screen) this.back?.();
      else if (!e.repeat) this.onPause();
      return;
    }
    if (!this.screen) return;
    const typing = isTyping();
    const dir = { ArrowUp: 'u', ArrowDown: 'd', ArrowLeft: 'l', ArrowRight: 'r', ...(typing ? {} : { KeyW: 'u', KeyS: 'd', KeyA: 'l', KeyD: 'r' }) }[e.code];
    if (dir && !(typing && (dir === 'l' || dir === 'r'))) {
      e.preventDefault();
      this.move(dir);
    } else if ((e.code === 'Enter' || (e.code === 'Space' && !typing)) && !e.repeat) {
      const el = document.activeElement as HTMLElement | null;
      if (el?.classList.contains('item') && !(el instanceof HTMLInputElement)) {
        e.preventDefault();
        el.click();
      }
    }
  }

  private move(dir: string): void {
    const list = this.items();
    if (list.length === 0) return;
    const cur = document.activeElement as HTMLElement;
    const at = list.indexOf(cur);
    if (at < 0) {
      list[0].focus();
      return;
    }
    if ((dir === 'l' || dir === 'r') && cur.dataset.step !== undefined) {
      cur.dispatchEvent(new CustomEvent('step', { detail: dir === 'r' ? 1 : -1 }));
      this.onMove();
      return;
    }
    // Nearest item in that direction, measured on screen.
    const a = cur.getBoundingClientRect();
    const ax = a.left + a.width / 2, ay = a.top + a.height / 2;
    let best: HTMLElement | null = null, score = Infinity;
    for (const el of list) {
      if (el === cur) continue;
      const b = el.getBoundingClientRect();
      const dx = b.left + b.width / 2 - ax, dy = b.top + b.height / 2 - ay;
      const main = dir === 'u' ? -dy : dir === 'd' ? dy : dir === 'l' ? -dx : dx;
      if (main < 4) continue;
      const side = dir === 'u' || dir === 'd' ? Math.max(0, Math.max(b.left - a.right, a.left - b.right)) : Math.abs(dy);
      const s = main + side * 3;
      if (s < score) {
        score = s;
        best = el;
      }
    }
    if (!best && (dir === 'u' || dir === 'd')) best = dir === 'u' ? list[list.length - 1] : list[0];
    if (best && best !== cur) {
      best.focus();
      best.scrollIntoView({ block: 'nearest' });
      this.onMove();
    }
  }

  /** Poll gamepads. Call once per frame. */
  poll(dt: number): void {
    this.repeat -= dt;
    let any = false;
    for (const gp of navigator.getGamepads?.() ?? []) {
      if (!gp) continue;
      const x = gp.axes[0] ?? 0, y = gp.axes[1] ?? 0;
      const on = (i: number) => gp.buttons[i]?.pressed ?? false;
      const down = (i: number) => {
        const v = on(i);
        const fresh = v && !this.held.has(i);
        if (v) this.held.add(i);
        else this.held.delete(i);
        return fresh;
      };
      const pick = down(0), cancel = down(1), start = down(9);
      if (this.screen) {
        const dir = on(12) || y < -0.55 ? 'u' : on(13) || y > 0.55 ? 'd' : on(14) || x < -0.55 ? 'l' : on(15) || x > 0.55 ? 'r' : '';
        if (dir) {
          any = true;
          if (this.repeat <= 0) {
            this.move(dir);
            this.repeat = this.fresh ? 0.36 : 0.13;
            this.fresh = false;
          }
        }
        if (pick) (document.activeElement as HTMLElement | null)?.click?.();
        if (cancel) this.back?.();
      } else if (start) this.onPause();
    }
    if (!any) {
      this.repeat = 0;
      this.fresh = true;
    }
  }
  private fresh = true;
}
