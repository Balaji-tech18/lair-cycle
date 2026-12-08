import type { ThemeId } from '../../shared/game/types';

export type ThemePalette = {
  void: string;
  wall: string;
  wallLight: string;
  wallDark: string;
  mortar: string;
  floor: string;
  floorLight: string;
  floorDark: string;
  accent: string;
  glow: string;
  particles: string[];
  /** 'rise' floats upward (embers), 'fall' drifts down (snow, ash), 'drift' wanders. */
  motion: 'rise' | 'fall' | 'drift';
};

export const THEME_PALETTES: Record<ThemeId, ThemePalette> = {
  crypt: {
    void: '#0d0a12',
    wall: '#3a3446',
    wallLight: '#4c4558',
    wallDark: '#2a2534',
    mortar: '#1c1824',
    floor: '#2e2938',
    floorLight: '#3a3446',
    floorDark: '#221e2a',
    accent: '#8a7fa0',
    glow: '#ffb04a',
    particles: ['#8a7fa0', '#5a5268', '#c9c0d8'],
    motion: 'drift',
  },
  forest: {
    void: '#070d0a',
    wall: '#24352a',
    wallLight: '#30463a',
    wallDark: '#18241c',
    mortar: '#0e1611',
    floor: '#2a2e1e',
    floorLight: '#363a26',
    floorDark: '#1e2216',
    accent: '#6a9a5a',
    glow: '#c8f07a',
    particles: ['#c8f07a', '#9adf5a', '#e8ffb0'],
    motion: 'drift',
  },
  volcano: {
    void: '#120606',
    wall: '#3a2222',
    wallLight: '#4e2c26',
    wallDark: '#281616',
    mortar: '#160a0a',
    floor: '#2e1c1a',
    floorLight: '#3e2420',
    floorDark: '#201210',
    accent: '#ff6a2a',
    glow: '#ff8a2a',
    particles: ['#ff8a2a', '#ffd24a', '#c8323c'],
    motion: 'rise',
  },
  frozen: {
    void: '#060a12',
    wall: '#2e4058',
    wallLight: '#40587a',
    wallDark: '#1e2c40',
    mortar: '#121a28',
    floor: '#2a3a50',
    floorLight: '#3a5070',
    floorDark: '#1c2838',
    accent: '#a8e0ff',
    glow: '#a8e0ff',
    particles: ['#ffffff', '#d8f0ff', '#a8e0ff'],
    motion: 'fall',
  },
  temple: {
    void: '#120e06',
    wall: '#6a5434',
    wallLight: '#8a6e44',
    wallDark: '#4a3a22',
    mortar: '#2a2010',
    floor: '#54422a',
    floorLight: '#6a5434',
    floorDark: '#3a2e1c',
    accent: '#f2c14e',
    glow: '#f2c14e',
    particles: ['#f2c14e', '#ffe9a0', '#fff6c0'],
    motion: 'drift',
  },
  shadow: {
    void: '#050308',
    wall: '#1e1630',
    wallLight: '#2a1f44',
    wallDark: '#140e20',
    mortar: '#0a0612',
    floor: '#181226',
    floorLight: '#221a36',
    floorDark: '#100b1a',
    accent: '#5ee3f0',
    glow: '#7a5ac8',
    particles: ['#5ee3f0', '#7a5ac8', '#c070ff'],
    motion: 'rise',
  },
};

export const UI = {
  charcoal: '#14111b',
  panel: '#1f1a2b',
  border: '#3d3452',
  stone: '#8a8494',
  gold: '#f2c14e',
  crimson: '#d63a44',
  cyan: '#5ee3f0',
  purple: '#6a46a8',
  white: '#f4efe6',
};
