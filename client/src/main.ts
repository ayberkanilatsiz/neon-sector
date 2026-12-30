import './style.css';
import { App } from './app.ts';
import { Engine } from './gfx/engine.ts';
import { loadSettings } from './gfx/quality.ts';
import { h } from './ui/dom.ts';

const ui = document.querySelector<HTMLElement>('#ui')!;
const bar = h('i');
const step = h('b', null, '0%');
const note = h('span', null, 'The first launch builds the shaders. Later ones are quick.');
const curtain = h('div', { class: 'curtain' }, h('div', { class: 'load' }, h('div', null, h('em', null, 'PREPARING'), step), bar, note));
document.body.append(curtain);
// Only worth saying when the wait is long enough to wonder about.
setTimeout(() => note.classList.add('on'), 2500);

try {
  const engine = await Engine.create(new URLSearchParams(location.search).has('webgl'));
  const app = new App(engine, loadSettings(), ui);
  if (import.meta.env.DEV) Object.assign(window, { app, Autopilot: (await import('../../shared/bot.ts')).Autopilot });
  await app.boot((k) => {
    bar.style.transform = `scaleX(${k})`;
    step.textContent = `${Math.round(k * 100)}%`;
  });
} catch (e) {
  console.error(e);
  curtain.replaceChildren(h('p', null, 'This browser could not start WebGPU or WebGL 2. Try a current version of Chrome, Edge, Safari or Firefox, with hardware acceleration turned on.'));
}
