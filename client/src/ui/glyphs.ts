import { svg } from './dom.ts';

/** Top-down silhouettes of the four hulls, used as life counters and in lists. */
const SHIPS = [
  '<path d="M12 1 14.4 9 22 17.4 21 20 14.6 17.6 14 21.5H10L9.4 17.6 3 20 2 17.4 9.6 9Z"/><path class="cut" d="M12 5v11"/>',
  '<path d="M12 2.4 13.8 10 23 5.6 20.4 14.8 15 17 12 22 9 17 3.6 14.8 1 5.6 10.2 10Z"/><path class="cut" d="M12 8v9"/>',
  '<path d="M9.8 2 11 9.4H13L14.2 2 16.6 10 22 14.4 19.4 21.4 15.4 16.8H8.6L4.6 21.4 2 14.4 7.4 10Z"/><path class="cut" d="M12 11v5"/>',
  '<path d="M8.6 3H15.4L17.4 8.4 22 9.6V18.6L17 20.4 15.6 22H8.4L7 20.4 2 18.6V9.6L6.6 8.4Z"/><path class="cut" d="M12 6v10M6.8 11v7M17.2 11v7"/>',
];
export const shipIcon = (slot: number): SVGSVGElement => svg(SHIPS[slot], '0 0 24 24', 'ship-icon');

const POWERS = [
  '<path d="M4 5l7 7-7 7M12 5l7 7-7 7"/>',
  '<path d="M12 3l8 3v6c0 5-3.6 8-8 9.4C7.6 20 4 17 4 12V6z"/>',
  '<path d="M12 3v18M4.2 7.5l15.6 9M19.8 7.5l-15.6 9"/>',
  '<path d="M12 2v20M8 6l4-4 4 4M6 14h12"/>',
  '<circle cx="12" cy="12" r="3.4"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4M5 5l2.8 2.8M16.2 16.2 19 19M19 5l-2.8 2.8M7.8 16.2 5 19"/>',
  '<path d="M12 5v14M5 12h14"/>',
];
export const powerIcon = (kind: number): SVGSVGElement => svg(POWERS[kind], '0 0 24 24', 'power-icon');

// ---------------------------------------------------------------------- logo

/** Letter strokes on a 60 x 80 box. Corners are chamfered, joints left open on purpose. */
const GLYPH: Record<string, string> = {
  N: 'M4 80V4L56 76V0',
  E: 'M58 3H16L4 15V65L16 77H58M4 40H46',
  O: 'M16 3H44L56 15V65L44 77H16L4 65V15Z',
  S: 'M57 3H16L4 15V28L16 40H44L56 52V65L44 77H3',
  C: 'M58 3H16L4 15V65L16 77H58',
  T: 'M0 3H60M30 13V80',
  R: 'M4 80V3H44L56 15V30L44 42H14M34 42L56 80',
};
const line = (word: string, x0: number, y: number, step: number, k: number, first: number) =>
  [...word].map((c, i) => `<g transform="translate(${x0 + i * step} ${y}) scale(${k})" style="--i:${first + i}"><path class="tube" d="${GLYPH[c]}"/><path class="gas" d="${GLYPH[c]}"/></g>`).join('');

export function logo(): SVGSVGElement {
  return svg(
    `<g class="logo-neon">${line('NEON', 6, 8, 88, 1.12, 0)}</g>
     <path class="logo-rule" d="M6 116H190L202 128H346"/>
     <g class="logo-sector">${line('SECTOR', 6, 142, 58.4, 0.62, 4)}</g>`,
    '0 0 356 200', 'logo',
  );
}
