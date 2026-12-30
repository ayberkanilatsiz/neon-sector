import type { Ambience } from './particles.ts';

/** Look of each sector. Gameplay definitions live in shared/levels.ts. */
export interface Look {
  accent: number;
  accent2: number;
  key: number;
  keyPower: number;
  fill: number;
  boss: number;
  dust: Ambience;
}

export const LOOKS: Look[] = [
  { accent: 0x2f7dff, accent2: 0x3fd8ff, key: 0xd6e6ff, keyPower: 2.3, fill: 0x5f8fe0, boss: 0xff3b20, dust: { color: [0.16, 0.3, 0.55], drift: [0.25, 0.05, 0.1], turbulence: 0.8, size: 0.05 } },
  { accent: 0x6a35ff, accent2: 0xe04ad0, key: 0xe6d2ff, keyPower: 2.0, fill: 0x9a5fe0, boss: 0x2dffc8, dust: { color: [0.42, 0.16, 0.55], drift: [0.1, 0.18, -0.05], turbulence: 1.6, size: 0.06 } },
  { accent: 0x2fa8b8, accent2: 0xffb060, key: 0xffe6c8, keyPower: 2.5, fill: 0x8a7a66, boss: 0xff8a1f, dust: { color: [0.42, 0.3, 0.18], drift: [0.7, 0.02, 0.12], turbulence: 0.5, size: 0.055 } },
  { accent: 0x4a5cff, accent2: 0xffb13a, key: 0xffd2a0, keyPower: 2.8, fill: 0xb05a30, boss: 0xffc83a, dust: { color: [0.75, 0.28, 0.08], drift: [1.5, 0.3, -0.9], turbulence: 3.2, size: 0.06 } },
  { accent: 0x6a4dff, accent2: 0xff9a4a, key: 0xe0d6ff, keyPower: 2.1, fill: 0x6a5aa8, boss: 0xff3ad0, dust: { color: [0.36, 0.22, 0.55], drift: [0.55, 0.12, -0.35], turbulence: 1.2, size: 0.05 } },
];
