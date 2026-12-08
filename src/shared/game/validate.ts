// Validation for Dungeon Master drafts. The server runs this on every submit;
// the client runs the cheap parts (cost, rules) for live feedback.

import { simulateDungeon, type SimReport } from './bot.ts';
import {
  BOSS_MONSTERS,
  BOUNTIES,
  BUDGET,
  DESCRIPTION_MAX,
  DIFFICULTIES,
  DIFFICULTY_IDS,
  ELITE_MONSTERS,
  ELITE_SCALING,
  ENCOUNTER_MONSTERS,
  MAX_ARTIFACTS,
  MAX_CHESTS,
  MAX_DM_GOLD,
  MAX_ENCOUNTER_MONSTERS,
  MAX_PITS,
  MAX_SEALED_CHESTS,
  MAX_TRAPS,
  MIN_BEATABLE_WIN_RATE,
  MONSTERS,
  NAME_MAX,
  NAME_MIN,
  PIT_COST,
  REWARDS,
  REWARD_IDS,
  ROOM_COUNT,
  ROOM_INFO,
  SECRET_COST,
  SECRET_REWARD_IDS,
  THEME_IDS,
  TRAPS,
  TRAP_COLS,
  TRAP_IDS,
  TRAP_ROWS,
} from './content.ts';
import type {
  CellId,
  Chest,
  DifficultyId,
  DungeonConfig,
  MonsterId,
  RoomConfig,
  RoomType,
  SecretConfig,
  ThemeId,
} from './types.ts';

export type CostLine = { label: string; cost: number };

export type ValidationResult = {
  ok: boolean;
  errors: string[];
  warnings: string[];
  cost: number;
  breakdown: CostLine[];
  dungeon: DungeonConfig | null;
  sim: SimReport | null;
};

// ---------------------------------------------------------------------------
// Parsing untrusted input
// ---------------------------------------------------------------------------

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const oneOf = <T extends string>(list: readonly T[], v: unknown): v is T =>
  typeof v === 'string' && list.some((item) => item === v);

const CELL_IDS: readonly CellId[] = [...TRAP_IDS, 'pit', 'empty'];
const ROOM_TYPES: readonly RoomType[] = ['encounter', 'trap', 'treasure', 'elite', 'boss'];

const isUnsafeChar = (code: number): boolean =>
  code < 32 ||
  code === 127 ||
  (code >= 0x200b && code <= 0x200f) ||
  (code >= 0x202a && code <= 0x202e) ||
  (code >= 0x2066 && code <= 0x2069);

/** Removes control, zero-width and bidi-override characters plus angle brackets; collapses whitespace. */
export const sanitizeText = (value: string, max: number): string => {
  let out = '';
  for (const ch of value) {
    const code = ch.codePointAt(0) ?? 0;
    out += isUnsafeChar(code) || ch === '<' || ch === '>' ? ' ' : ch;
  }
  return out.replace(/\s+/g, ' ').trim().slice(0, max);
};

const parseRoom = (raw: unknown, index: number, errors: string[]): RoomConfig | null => {
  const where = `Room ${index + 1}`;
  if (!isRecord(raw) || !oneOf(ROOM_TYPES, raw.type)) {
    errors.push(`${where} has an unknown room type.`);
    return null;
  }
  switch (raw.type) {
    case 'encounter': {
      const list = Array.isArray(raw.monsters) ? raw.monsters : [];
      const monsters: MonsterId[] = [];
      for (const m of list) {
        if (oneOf(ENCOUNTER_MONSTERS, m)) monsters.push(m);
        else errors.push(`${where}: "${String(m)}" cannot be placed in a monster den.`);
      }
      if (monsters.length < 1) errors.push(`${where}: a monster den needs at least one monster.`);
      if (monsters.length > MAX_ENCOUNTER_MONSTERS) {
        errors.push(`${where}: at most ${MAX_ENCOUNTER_MONSTERS} monsters per lair.`);
      }
      return { type: 'encounter', monsters: monsters.slice(0, MAX_ENCOUNTER_MONSTERS) };
    }
    case 'trap': {
      const rows = Array.isArray(raw.grid) ? raw.grid : [];
      if (rows.length !== TRAP_ROWS) errors.push(`${where}: the trap floor must have ${TRAP_ROWS} rows.`);
      const grid: CellId[][] = [];
      for (let r = 0; r < TRAP_ROWS; r++) {
        const rowRaw: unknown = rows[r];
        const cells = Array.isArray(rowRaw) ? rowRaw : [];
        if (cells.length !== TRAP_COLS) errors.push(`${where}: each trap row needs ${TRAP_COLS} plates.`);
        const row: CellId[] = [];
        for (let c = 0; c < TRAP_COLS; c++) {
          const cell: unknown = cells[c];
          if (oneOf(CELL_IDS, cell)) row.push(cell);
          else {
            if (cell !== undefined) errors.push(`${where}: unknown trap "${String(cell)}".`);
            row.push('empty');
          }
        }
        grid.push(row);
      }
      return { type: 'trap', grid };
    }
    case 'treasure': {
      const list = Array.isArray(raw.chests) ? raw.chests : [];
      const chests: Chest[] = [];
      for (const c of list) {
        if (isRecord(c) && oneOf(REWARD_IDS, c.reward)) {
          chests.push({ reward: c.reward, sealed: c.sealed === true });
        } else {
          errors.push(`${where}: a chest has an unknown reward.`);
        }
      }
      if (chests.length < 1) errors.push(`${where}: the treasury needs at least one chest.`);
      if (chests.length > MAX_CHESTS) errors.push(`${where}: at most ${MAX_CHESTS} chests.`);
      return { type: 'treasure', chests: chests.slice(0, MAX_CHESTS) };
    }
    case 'elite': {
      if (!oneOf(ELITE_MONSTERS, raw.monster)) {
        errors.push(`${where}: choose an Orc Brute, Dark Mage or Elite Guardian for the elite sanctum.`);
        return { type: 'elite', monster: 'guardian' };
      }
      return { type: 'elite', monster: raw.monster };
    }
    case 'boss': {
      if (!oneOf(BOSS_MONSTERS, raw.boss)) {
        errors.push(`${where}: choose a final boss.`);
      }
      const boss: MonsterId = oneOf(BOSS_MONSTERS, raw.boss) ? raw.boss : 'boneTyrant';
      const bounty = typeof raw.bounty === 'number' ? raw.bounty : NaN;
      if (!BOUNTIES.some((b) => b.gold === bounty)) {
        errors.push(`${where}: the boss bounty must be one of ${BOUNTIES.map((b) => b.gold).join(', ')} gold.`);
      }
      return {
        type: 'boss',
        boss,
        bounty: BOUNTIES.some((b) => b.gold === bounty) ? bounty : 100,
      };
    }
  }
};

export const parseDraft = (input: unknown): { dungeon: DungeonConfig | null; errors: string[] } => {
  const errors: string[] = [];
  if (!isRecord(input)) return { dungeon: null, errors: ['The lair blueprint is unreadable.'] };

  const name = typeof input.name === 'string' ? sanitizeText(input.name, NAME_MAX) : '';
  if (name.length < NAME_MIN) errors.push(`Name your lair (${NAME_MIN}-${NAME_MAX} characters).`);
  const description =
    typeof input.description === 'string' ? sanitizeText(input.description, DESCRIPTION_MAX) : '';

  let theme: ThemeId = 'crypt';
  if (oneOf(THEME_IDS, input.theme)) theme = input.theme;
  else errors.push('Choose a lair theme.');

  let difficulty: DifficultyId = 'adept';
  if (oneOf(DIFFICULTY_IDS, input.difficulty)) difficulty = input.difficulty;
  else errors.push('Choose a difficulty.');

  const roomsRaw = Array.isArray(input.rooms) ? input.rooms : [];
  if (roomsRaw.length !== ROOM_COUNT) {
    errors.push(`A lair must have exactly ${ROOM_COUNT} rooms.`);
  }
  const rooms: RoomConfig[] = [];
  roomsRaw.slice(0, ROOM_COUNT).forEach((raw: unknown, i) => {
    const room = parseRoom(raw, i, errors);
    if (room) rooms.push(room);
  });

  let secret: SecretConfig | null = null;
  if (input.secret !== null && input.secret !== undefined) {
    const s = input.secret;
    if (
      isRecord(s) &&
      typeof s.roomIndex === 'number' &&
      Number.isInteger(s.roomIndex) &&
      oneOf(SECRET_REWARD_IDS, s.reward)
    ) {
      secret = { roomIndex: s.roomIndex, reward: s.reward };
    } else {
      errors.push('The secret passage is misconfigured.');
    }
  }

  if (rooms.length !== roomsRaw.length || rooms.length !== ROOM_COUNT) {
    return { dungeon: null, errors };
  }
  return { dungeon: { name, description, theme, difficulty, rooms, secret }, errors };
};

// ---------------------------------------------------------------------------
// Costs and rules
// ---------------------------------------------------------------------------

export const bountyCost = (gold: number): number =>
  BOUNTIES.find((b) => b.gold === gold)?.cost ?? 0;

export const roomCost = (room: RoomConfig): number => {
  switch (room.type) {
    case 'encounter':
      return room.monsters.reduce((sum, m) => sum + MONSTERS[m].cost, 0);
    case 'trap':
      return room.grid
        .flat()
        .reduce(
          (sum, cell) =>
            sum + (cell === 'empty' ? 0 : cell === 'pit' ? PIT_COST : TRAPS[cell].cost),
          0
        );
    case 'treasure':
      return room.chests.reduce((sum, c) => sum + REWARDS[c.reward].cost, 0);
    case 'elite':
      return MONSTERS[room.monster].eliteCost;
    case 'boss':
      return MONSTERS[room.boss].cost + bountyCost(room.bounty);
  }
};

export const dungeonCost = (d: DungeonConfig): { total: number; lines: CostLine[] } => {
  const lines: CostLine[] = d.rooms.map((room, i) => ({
    label: `Room ${i + 1}: ${ROOM_INFO[room.type].name}`,
    cost: roomCost(room),
  }));
  if (d.secret) lines.push({ label: 'Secret passage', cost: SECRET_COST });
  return { total: lines.reduce((sum, l) => sum + l.cost, 0), lines };
};

/** True if a path exists from the entrance to the far row avoiding pits. */
export const trapPathExists = (grid: CellId[][]): boolean => {
  let reachable = Array.from({ length: TRAP_COLS }, (_, c) => grid[0]?.[c] !== 'pit');
  for (let r = 1; r < TRAP_ROWS; r++) {
    const next = Array.from({ length: TRAP_COLS }, () => false);
    for (let c = 0; c < TRAP_COLS; c++) {
      if (grid[r]?.[c] === 'pit') continue;
      for (let p = Math.max(0, c - 1); p <= Math.min(TRAP_COLS - 1, c + 1); p++) {
        if (reachable[p]) next[c] = true;
      }
    }
    reachable = next;
  }
  return reachable.some(Boolean);
};

const STAT_BOUNDS: Record<'hp' | 'atk' | 'def', [min: number, max: number]> = {
  hp: [1, 450],
  atk: [1, 45],
  def: [0, 20],
};

export const dungeonGold = (d: DungeonConfig): number => {
  let gold = 0;
  for (const room of d.rooms) {
    if (room.type === 'treasure') {
      gold += room.chests.reduce((sum, c) => sum + REWARDS[c.reward].gold, 0);
    }
    if (room.type === 'boss') gold += room.bounty;
  }
  if (d.secret) gold += REWARDS[d.secret.reward].gold;
  return gold;
};

export const checkRules = (d: DungeonConfig): { errors: string[]; warnings: string[] } => {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (d.rooms.length !== ROOM_COUNT) errors.push(`A lair must have exactly ${ROOM_COUNT} rooms.`);
  for (const type of ROOM_TYPES) {
    const count = d.rooms.filter((r) => r.type === type).length;
    if (count !== 1) {
      errors.push(
        count === 0
          ? `Missing a mandatory room: ${ROOM_INFO[type].name}.`
          : `Only one ${ROOM_INFO[type].name} is allowed.`
      );
    }
  }
  if (d.rooms[d.rooms.length - 1]?.type !== 'boss') {
    errors.push('The final boss must guard the last room.');
  }

  const mult = DIFFICULTIES[d.difficulty].mult;
  let artifacts = 0;
  for (const [i, room] of d.rooms.entries()) {
    const where = `Room ${i + 1}`;
    if (room.type === 'trap') {
      const cells = room.grid.flat();
      const traps = cells.filter((c) => c !== 'empty' && c !== 'pit').length;
      const pits = cells.filter((c) => c === 'pit').length;
      if (traps < 1) errors.push(`${where}: place at least one trap in the gauntlet.`);
      if (traps > MAX_TRAPS) errors.push(`${where}: at most ${MAX_TRAPS} traps.`);
      if (pits > MAX_PITS) errors.push(`${where}: at most ${MAX_PITS} pits.`);
      if (!trapPathExists(room.grid)) {
        errors.push(`${where}: pits block every path. Leave a way through to the exit.`);
      }
    }
    if (room.type === 'treasure') {
      const sealed = room.chests.filter((c) => c.sealed).length;
      if (sealed > MAX_SEALED_CHESTS) errors.push(`${where}: only ${MAX_SEALED_CHESTS} chest may be sealed.`);
      artifacts += room.chests.filter((c) => REWARDS[c.reward].artifact).length;
      if (room.chests.length === 1) {
        warnings.push(`${where}: with a single chest there is no choice to make.`);
      }
    }
    const monsters: { id: MonsterId; elite: boolean }[] =
      room.type === 'encounter'
        ? room.monsters.map((id) => ({ id, elite: false }))
        : room.type === 'elite'
          ? [{ id: room.monster, elite: true }]
          : room.type === 'boss'
            ? [{ id: room.boss, elite: false }]
            : [];
    for (const m of monsters) {
      const def = MONSTERS[m.id];
      const empowered = m.elite && def.tier === 'strong';
      const hp = def.hp * mult * (empowered ? ELITE_SCALING.hp : 1);
      const atk = def.atk * mult * (empowered ? ELITE_SCALING.atk : 1);
      if (
        hp < STAT_BOUNDS.hp[0] ||
        hp > STAT_BOUNDS.hp[1] ||
        atk < STAT_BOUNDS.atk[0] ||
        atk > STAT_BOUNDS.atk[1] ||
        def.def < STAT_BOUNDS.def[0] ||
        def.def > STAT_BOUNDS.def[1]
      ) {
        errors.push(`${where}: ${def.name} would have impossible statistics.`);
      }
    }
  }
  if (artifacts > MAX_ARTIFACTS) errors.push(`At most ${MAX_ARTIFACTS} rare artifact per lair.`);

  const gold = dungeonGold(d);
  if (gold > MAX_DM_GOLD) errors.push(`Too much gold: ${gold} placed, the limit is ${MAX_DM_GOLD}.`);

  if (d.secret) {
    const target = d.rooms[d.secret.roomIndex];
    if (!target || target.type === 'boss' || d.secret.roomIndex < 0) {
      errors.push('The secret passage must be hidden in one of the first four rooms.');
    }
    if (!REWARDS[d.secret.reward].secretAllowed) {
      errors.push('That reward cannot be hidden in a secret passage.');
    }
  } else {
    warnings.push('No secret passage: nobody can earn the +100 discovery bonus.');
  }

  const cost = dungeonCost(d).total;
  if (cost > BUDGET) errors.push(`Over budget: ${cost} / ${BUDGET} points.`);
  return { errors, warnings };
};

// ---------------------------------------------------------------------------
// Full validation
// ---------------------------------------------------------------------------

export const validateDungeon = (
  input: unknown,
  opts: { simulate: boolean; seeds?: number } = { simulate: true }
): ValidationResult => {
  const parsed = parseDraft(input);
  if (!parsed.dungeon) {
    return {
      ok: false,
      errors: parsed.errors,
      warnings: [],
      cost: 0,
      breakdown: [],
      dungeon: null,
      sim: null,
    };
  }
  const d = parsed.dungeon;
  const rules = checkRules(d);
  const errors = [...parsed.errors, ...rules.errors];
  const { total, lines } = dungeonCost(d);
  let sim: SimReport | null = null;
  if (errors.length === 0 && opts.simulate) {
    sim = simulateDungeon(d, opts.seeds ?? 10);
    if (sim.bestWinRate < MIN_BEATABLE_WIN_RATE) {
      errors.push(
        `Too deadly: across ${sim.runs} simulated adventurers, the best class cleared it only ${Math.round(
          sim.bestWinRate * 100
        )}% of the time (minimum ${Math.round(MIN_BEATABLE_WIN_RATE * 100)}%). Lower the difficulty or soften a room.`
      );
    }
  }
  return {
    ok: errors.length === 0,
    errors,
    warnings: rules.warnings,
    cost: total,
    breakdown: lines,
    dungeon: d,
    sim,
  };
};
