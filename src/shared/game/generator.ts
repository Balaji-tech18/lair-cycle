// Deterministic procedural dungeon generator. The same seed always produces
// the same dungeon, and every result passes the same validation as DM drafts.

import {
  BOSS_MONSTERS,
  BUDGET,
  ELITE_MONSTERS,
  MAX_DM_GOLD,
  NAME_MAX,
  SECRET_REWARD_IDS,
  THEME_IDS,
  TRAP_COLS,
  TRAP_IDS,
  TRAP_ROWS,
} from './content.ts';
import { createRng, type Rng } from './rng.ts';
import type {
  CellId,
  Chest,
  DifficultyId,
  DungeonConfig,
  MonsterId,
  RewardId,
  ThemeId,
} from './types.ts';
import { dungeonCost, dungeonGold, trapPathExists, validateDungeon } from './validate.ts';

const NAMES: Record<ThemeId, { places: string[]; adjectives: string[]; blurb: string }> = {
  crypt: {
    places: ['Crypt', 'Ossuary', 'Catacombs', 'Barrow', 'Sepulcher', 'Tomb'],
    adjectives: ['Forgotten', 'Silent', 'Hollow', 'Forsaken', 'Weeping', 'Ashen'],
    blurb: 'Candles gutter over rows of open coffins. Something below is counting the living.',
  },
  forest: {
    places: ['Grove', 'Thicket', 'Wildwood', 'Hollow', 'Mire', 'Glade'],
    adjectives: ['Haunted', 'Whispering', 'Withered', 'Moonless', 'Strangled', 'Pale'],
    blurb: 'The trees lean in to listen. Do not answer when they call your name.',
  },
  volcano: {
    places: ['Caldera', 'Forge', 'Magma Halls', 'Cinder Pits', 'Furnace', 'Vents'],
    adjectives: ['Burning', 'Molten', 'Ashen', 'Scorched', 'Smoldering', 'Obsidian'],
    blurb: 'The air shimmers with heat. Every step echoes off cooling magma.',
  },
  frozen: {
    places: ['Fortress', 'Citadel', 'Bastion', 'Keep', 'Halls', 'Spire'],
    adjectives: ['Frozen', 'Rimebound', 'Shattered', 'Frostbitten', 'Silent', 'Glacial'],
    blurb: 'A fallen kingdom sleeps under the ice, and its guardians never thawed.',
  },
  temple: {
    places: ['Temple', 'Sanctum', 'Ziggurat', 'Shrine', 'Reliquary', 'Vault'],
    adjectives: ['Ancient', 'Gilded', 'Sunken', 'Lost', 'Sacred', 'Buried'],
    blurb: 'Golden idols watch the halls. The priests left their traps behind.',
  },
  shadow: {
    places: ['Realm', 'Abyss', 'Rift', 'Void', 'Labyrinth', 'Expanse'],
    adjectives: ['Shadow', 'Starless', 'Endless', 'Hungering', 'Twilight', 'Umbral'],
    blurb: 'Light bends and fails here. Only the brave or the foolish go deeper.',
  },
};

const OWNERS = [
  "Mor'kath",
  'the Pale King',
  'Vexlar',
  'Queen Ysolde',
  'the Hollow Saint',
  'Grimbald',
  'Nyxara',
  'the Ember Tyrant',
  'Old Ruun',
  'the Nameless',
];

const dungeonName = (rng: Rng, theme: ThemeId): string => {
  const parts = NAMES[theme];
  const adj = rng.pick(parts.adjectives);
  const place = rng.pick(parts.places);
  const owner = rng.pick(OWNERS);
  const options = [`The ${adj} ${place} of ${owner}`, `The ${adj} ${place}`, `${place} of ${owner}`];
  return options.find((n) => n.length <= NAME_MAX) ?? `The ${place}`;
};

const buildTrapGrid = (rng: Rng, traps: number, pits: number): CellId[][] => {
  const grid: CellId[][] = Array.from({ length: TRAP_ROWS }, () =>
    Array.from({ length: TRAP_COLS }, (): CellId => 'empty')
  );
  const free = (): { r: number; c: number }[] => {
    const out: { r: number; c: number }[] = [];
    grid.forEach((row, r) => row.forEach((cell, c) => cell === 'empty' && out.push({ r, c })));
    return out;
  };
  for (let i = 0; i < pits; i++) {
    const spot = rng.pick(free());
    const row = grid[spot.r];
    if (!row) continue;
    row[spot.c] = 'pit';
    if (!trapPathExists(grid)) row[spot.c] = 'empty';
  }
  for (let i = 0; i < traps; i++) {
    const spots = free();
    if (spots.length === 0) break;
    const spot = rng.pick(spots);
    const row = grid[spot.r];
    if (row) row[spot.c] = rng.pick(TRAP_IDS);
  }
  return grid;
};

export const buildCandidate = (seed: number, difficulty: DifficultyId): DungeonConfig => {
  const rng = createRng(seed);
  const theme = rng.pick(THEME_IDS);
  const commons: MonsterId[] = ['goblin', 'skeleton', 'spider'];
  const lair: MonsterId[] = [rng.pick(commons), rng.pick(commons)];
  if (rng.chance(0.35)) lair[1] = rng.pick<MonsterId>(['orc', 'darkMage']);

  const chests: Chest[] = [
    { reward: rng.pick<RewardId>(['runedBlade', 'emberStaff', 'towerShield', 'oakBuckler']), sealed: false },
    { reward: rng.pick<RewardId>(['hpPotions', 'elixir', 'mpPotions', 'fireBombs']), sealed: false },
    {
      reward: rng.chance(0.35)
        ? rng.pick<RewardId>(['phoenixFeather', 'amuletOfVigor', 'dragonscaleCharm'])
        : rng.pick<RewardId>(['goldSmall', 'goldLarge']),
      sealed: false,
    },
  ];
  const sealedIndex = rng.int(0, chests.length - 1);
  const sealedChest = chests[sealedIndex];
  if (sealedChest) sealedChest.sealed = true;

  const d: DungeonConfig = {
    name: dungeonName(rng, theme),
    description: NAMES[theme].blurb,
    theme,
    difficulty,
    rooms: [
      { type: 'encounter', monsters: lair },
      { type: 'trap', grid: buildTrapGrid(rng, rng.int(3, 4), rng.int(0, 2)) },
      { type: 'treasure', chests },
      { type: 'elite', monster: rng.pick(ELITE_MONSTERS) },
      { type: 'boss', boss: rng.pick(BOSS_MONSTERS), bounty: rng.pick([100, 150]) },
    ],
    secret: { roomIndex: rng.int(0, 3), reward: rng.pick(SECRET_REWARD_IDS) },
  };
  fitBudget(d);
  return d;
};

/** Applies downgrades until the dungeon respects the budget and gold limit. */
const fitBudget = (d: DungeonConfig): void => {
  const downgrades: (() => boolean)[] = [
    () => {
      for (const room of d.rooms) {
        if (room.type !== 'treasure') continue;
        const chest = room.chests.find((c) =>
          ['phoenixFeather', 'amuletOfVigor', 'dragonscaleCharm'].includes(c.reward)
        );
        if (chest) {
          chest.reward = 'goldSmall';
          return true;
        }
      }
      return false;
    },
    () => {
      for (const room of d.rooms) {
        if (room.type !== 'encounter') continue;
        const i = room.monsters.findIndex((m) => m === 'orc' || m === 'darkMage');
        if (i >= 0) {
          room.monsters[i] = 'goblin';
          return true;
        }
      }
      return false;
    },
    () => {
      for (const room of d.rooms) {
        if (room.type === 'boss' && room.bounty > 50) {
          room.bounty = 50;
          return true;
        }
      }
      return false;
    },
    () => {
      for (const room of d.rooms) {
        if (room.type !== 'trap') continue;
        const cells = room.grid.flat();
        const traps = cells.filter((c) => c !== 'empty' && c !== 'pit').length;
        if (traps <= 2) return false;
        for (const row of room.grid) {
          const c = row.findIndex((cell) => cell !== 'empty' && cell !== 'pit');
          if (c >= 0) {
            row[c] = 'empty';
            return true;
          }
        }
      }
      return false;
    },
    () => {
      for (const room of d.rooms) {
        if (room.type !== 'treasure') continue;
        const chest = room.chests.find((c) => c.reward === 'towerShield' || c.reward === 'goldLarge');
        if (chest) {
          chest.reward = chest.reward === 'towerShield' ? 'oakBuckler' : 'goldSmall';
          return true;
        }
      }
      return false;
    },
    () => {
      for (const room of d.rooms) {
        if (room.type === 'elite' && room.monster !== 'orc') {
          room.monster = 'orc';
          return true;
        }
      }
      return false;
    },
    () => {
      for (const room of d.rooms) {
        if (room.type === 'boss' && room.boss !== 'voidArchon') {
          room.boss = 'voidArchon';
          return true;
        }
      }
      return false;
    },
    () => {
      for (const room of d.rooms) {
        if (room.type !== 'encounter') continue;
        const i = room.monsters.findIndex((m) => m !== 'goblin');
        if (i >= 0) {
          room.monsters[i] = 'goblin';
          return true;
        }
      }
      return false;
    },
    () => {
      if (!d.secret) return false;
      d.secret = null;
      return true;
    },
  ];
  if (dungeonGold(d) > MAX_DM_GOLD && d.secret) d.secret.reward = 'elixir';
  const fits = () => dungeonCost(d).total <= BUDGET && dungeonGold(d) <= MAX_DM_GOLD;
  for (let guard = 0; guard < 40 && !fits(); guard++) {
    if (!downgrades.some((step) => step())) break;
  }
};

/** A hand-built dungeon known to pass validation; the last line of defense. */
export const SAFE_FALLBACK: DungeonConfig = {
  name: 'The Hollow Crypt of the Nameless',
  description: NAMES.crypt.blurb,
  theme: 'crypt',
  difficulty: 'adept',
  rooms: [
    { type: 'encounter', monsters: ['goblin', 'skeleton'] },
    {
      type: 'trap',
      grid: [
        ['spikes', 'empty', 'empty'],
        ['empty', 'empty', 'empty'],
        ['empty', 'darts', 'empty'],
        ['empty', 'empty', 'empty'],
      ],
    },
    {
      type: 'treasure',
      chests: [
        { reward: 'runedBlade', sealed: false },
        { reward: 'hpPotions', sealed: true },
        { reward: 'emberStaff', sealed: false },
      ],
    },
    { type: 'elite', monster: 'orc' },
    { type: 'boss', boss: 'voidArchon', bounty: 50 },
  ],
  secret: { roomIndex: 2, reward: 'elixir' },
};

export type GeneratedDungeon = { dungeon: DungeonConfig; attempts: number; usedSafeFallback: boolean };

/**
 * Generates a balanced dungeon for a seed. Candidates are simulated; only
 * those cleared by a healthy share of simulated adventurers are accepted.
 */
/** Simulated clear-rate band (all classes) that counts as "balanced". */
export const BALANCED_BAND = { min: 0.55, max: 0.95 };

export const generateDungeon = (seed: number): GeneratedDungeon => {
  for (let attempt = 0; attempt < 8; attempt++) {
    const candidate = buildCandidate((seed + attempt * 7_919) >>> 0, 'adept');
    const tryDifficulty = (difficulty: DifficultyId) => {
      const result = validateDungeon({ ...candidate, difficulty }, { simulate: true, seeds: 6 });
      return result.ok && result.dungeon && result.sim
        ? { dungeon: result.dungeon, rate: result.sim.overallWinRate }
        : null;
    };
    const inBand = (rate: number) => rate >= BALANCED_BAND.min && rate <= BALANCED_BAND.max;
    const adept = tryDifficulty('adept');
    if (!adept) continue;
    if (inBand(adept.rate)) {
      return { dungeon: adept.dungeon, attempts: attempt + 1, usedSafeFallback: false };
    }
    // Too easy: try a harder setting. Too hard: try an easier one.
    const retuned = tryDifficulty(adept.rate > BALANCED_BAND.max ? 'veteran' : 'novice');
    if (retuned && inBand(retuned.rate)) {
      return { dungeon: retuned.dungeon, attempts: attempt + 1, usedSafeFallback: false };
    }
  }
  return { dungeon: structuredClone(SAFE_FALLBACK), attempts: 8, usedSafeFallback: true };
};

/** A sensible, in-budget starting point for the Dungeon Forge editor. */
export const starterDraft = (): DungeonConfig => ({
  name: '',
  description: '',
  theme: 'crypt',
  difficulty: 'adept',
  rooms: [
    { type: 'encounter', monsters: ['goblin', 'spider'] },
    {
      type: 'trap',
      grid: [
        ['empty', 'spikes', 'empty'],
        ['empty', 'empty', 'empty'],
        ['spikes', 'empty', 'empty'],
        ['empty', 'empty', 'empty'],
      ],
    },
    {
      type: 'treasure',
      chests: [
        { reward: 'hpPotions', sealed: false },
        { reward: 'oakBuckler', sealed: false },
        { reward: 'goldSmall', sealed: true },
      ],
    },
    { type: 'elite', monster: 'guardian' },
    { type: 'boss', boss: 'voidArchon', bounty: 100 },
  ],
  secret: null,
});
