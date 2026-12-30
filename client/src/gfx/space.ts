import { GRID_H, GRID_W } from '../../../shared/constants.ts';

/** World units per lattice cell, and the arena footprint they add up to. */
export const CELL = 0.25;
export const ARENA_W = GRID_W * CELL;
export const ARENA_H = GRID_H * CELL;
export const wx = (cx: number) => (cx - (GRID_W - 1) / 2) * CELL;
export const wz = (cy: number) => (cy - (GRID_H - 1) / 2) * CELL;

export const PLAYER_HEX = [0x19d8ff, 0xff2fa8, 0x6dff3a, 0xff8a1f] as const;
export const PLAYER_CSS = ['#35dcff', '#ff4bb4', '#83ff52', '#ff9a3a'] as const;
export const SHIP_NAMES = ['INTERCEPTOR', 'PHANTOM', 'VIPER', 'TITAN'] as const;
