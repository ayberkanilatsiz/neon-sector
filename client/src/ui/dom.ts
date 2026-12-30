type Child = Node | string | null | undefined | false;
type Props = Record<string, unknown> & { class?: string; onclick?: (e: MouseEvent) => void };

/** Tiny element builder: h('div', { class: 'x' }, 'text', child). */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props | null = null, ...kids: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = String(v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v as EventListener);
    else if (k in el && k !== 'style') (el as unknown as Record<string, unknown>)[k] = v;
    else el.setAttribute(k, String(v));
  }
  for (const c of kids) if (c) el.append(c);
  return el;
}

export function svg(markup: string, viewBox: string, cls = ''): SVGSVGElement {
  const t = document.createElement('template');
  t.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" class="${cls}" aria-hidden="true">${markup}</svg>`;
  return t.content.firstElementChild as SVGSVGElement;
}

/** Write text only when it changed: the HUD runs every frame. */
export function put(el: Element, text: string): void {
  if (el.textContent !== text) el.textContent = text;
}

const styles = new WeakMap<HTMLElement, Record<string, string>>();
export function css(el: HTMLElement, name: string, value: string): void {
  let s = styles.get(el);
  if (!s) styles.set(el, (s = {}));
  if (s[name] === value) return;
  s[name] = value;
  el.style.setProperty(name, value);
}
const pad = (n: number) => (n < 10 ? '0' : '') + n;
export const clock = (ticks: number): string => {
  const s = Math.max(0, Math.ceil(ticks / 60));
  return `${Math.floor(s / 60)}:${pad(s % 60)}`;
};
export const num = (n: number): string => Math.round(n).toLocaleString('en-US').replace(/,/g, ' ');
export const two = (n: number): string => pad(n);
