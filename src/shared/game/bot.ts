// Heuristic adventurer used to prove a dungeon is beatable and to estimate its
// difficulty. It only sees the sanitized RunView, exactly like a human player.

import { CLASS_IDS, TRAPS } from './content.ts';
import { applyAction, createRun, scoreRun, toView } from './engine.ts';
import type {
  ActionOption,
  ClassId,
  DungeonConfig,
  PlayerAction,
  RewardId,
  RunView,
} from './types.ts';

const toAction = (o: ActionOption): PlayerAction | null => {
  switch (o.type) {
    case 'step':
      return o.col === undefined ? null : { type: 'step', col: o.col };
    case 'openChest':
      return o.index === undefined ? null : { type: 'openChest', index: o.index };
    case 'useItem':
      return o.item === undefined ? null : { type: 'useItem', item: o.item };
    case 'attack':
    case 'defend':
    case 'ability':
    case 'inspect':
    case 'escape':
    case 'search':
    case 'advance':
      return { type: o.type };
  }
};

const rewardValue = (reward: RewardId | null, classId: ClassId): number => {
  if (reward === null) return 45;
  const physical = classId !== 'mage';
  switch (reward) {
    case 'phoenixFeather':
      return 100;
    case 'dragonscaleCharm':
      return 80;
    case 'amuletOfVigor':
      return 75;
    case 'runedBlade':
      return physical ? 85 : 5;
    case 'emberStaff':
      return classId === 'mage' ? 90 : classId === 'cleric' ? 50 : 5;
    case 'towerShield':
      return 70;
    case 'oakBuckler':
      return 45;
    case 'hpPotions':
      return 65;
    case 'elixir':
      return 60;
    case 'mpPotions':
      return classId === 'mage' || classId === 'cleric' ? 50 : 25;
    case 'fireBombs':
      return 50;
    case 'goldLarge':
      return 30;
    case 'goldSmall':
      return 15;
    case 'smokeBomb':
      return 15;
  }
};

const AVG_TRAP = 15;

export const botAction = (v: RunView): PlayerAction | null => {
  const enabled = v.actions.filter((a) => a.enabled);
  if (enabled.length === 0) return null;
  const find = (type: ActionOption['type'], pred?: (a: ActionOption) => boolean) =>
    enabled.find((a) => a.type === type && (!pred || pred(a)));
  const item = (id: string) => find('useItem', (a) => a.item === id);
  const pick = (o: ActionOption | undefined): PlayerAction | null => (o ? toAction(o) : null);

  const h = v.hero;
  const hpPct = h.hp / h.maxHp;
  const healItem = () =>
    item('hpPotion') ?? (hpPct < 0.3 ? item('elixir') : undefined);

  if (v.phase === 'cleared') {
    if (hpPct < 0.5) {
      const p = healItem();
      if (p) return pick(p);
    }
    if (h.mp < 12 && (h.classId === 'mage' || h.classId === 'cleric')) {
      const p = item('mpPotion');
      if (p) return pick(p);
    }
    const trapAhead = v.dungeon.rooms.slice(v.roomIndex + 1).includes('trap');
    const treasureAhead = v.dungeon.rooms.slice(v.roomIndex + 1).includes('treasure');
    const reserve = (trapAhead ? 2 : 0) + (treasureAhead ? 1 : 0);
    const search = find('search');
    if (search && (v.clue || v.insight > reserve)) return pick(search);
    return pick(find('advance')) ?? pick(enabled[0]);
  }

  const room = v.room;
  if (room.kind === 'combat') {
    const e = room.enemy;
    if (!e) return pick(enabled[0]);
    if (hpPct < 0.3) {
      const p = healItem();
      if (p) return pick(p);
    }
    const ability = find('ability');
    if (h.classId === 'cleric' && hpPct < 0.55 && ability) return pick(ability);
    const heavy = e.intent.icon === 'heavy';
    if (heavy) {
      const hasWall = h.statuses.some((st) => st.id === 'shieldWall');
      if (h.classId === 'warrior' && ability && !hasWall) return pick(ability);
      return pick(find('defend'));
    }
    const guarded = e.statuses.some((st) => st.id === 'guard' || st.id === 'mirror');
    if (guarded) {
      if (hpPct < 0.6) {
        const p = healItem();
        if (p) return pick(p);
      }
      if (h.classId === 'cleric' && hpPct < 0.8 && ability) return pick(ability);
      return pick(find('defend'));
    }
    if (!e.inspected && (e.tier === 'elite' || e.tier === 'boss' || e.elite)) {
      return pick(find('inspect'));
    }
    if (h.classId === 'mage' && h.mp < 15) {
      const p = item('mpPotion');
      if (p && e.tier === 'boss') return pick(p);
    }
    if (ability && (h.classId === 'rogue' || h.classId === 'mage')) {
      if (e.hp > 15 || h.mp > h.maxMp * 0.6) return pick(ability);
    }
    if (e.tier === 'boss' && e.hp > 30) {
      const bomb = item('fireBomb');
      if (bomb) return pick(bomb);
    }
    if (e.id === 'skeleton' && e.hp < 20 && h.classId === 'cleric' && ability) {
      return pick(ability);
    }
    return pick(find('attack'));
  }

  if (room.kind === 'trap') {
    if (hpPct < 0.35) {
      const p = healItem();
      if (p) return pick(p);
    }
    const lantern = find('inspect');
    if (lantern) return pick(lantern);
    const ability = find('ability');
    if (ability && h.classId !== 'cleric' && h.mp >= h.maxMp * 0.6) return pick(ability);
    if (ability && h.classId === 'cleric' && hpPct < 0.5) return pick(ability);
    const nextRow = room.cells[room.row + 1];
    const steps = enabled.filter((a) => a.type === 'step');
    if (!nextRow || steps.length === 0) return pick(enabled[0]);
    const reach = steps.map((s) => s.col ?? 1);
    const knownTraps = reach.filter((c) => nextRow[c]?.state === 'trap').length;
    const unknown = reach.filter((c) => nextRow[c]?.state === 'unknown').length;
    const hiddenTraps = Math.max(0, (room.danger ?? 0) - knownTraps);
    const unknownRisk = unknown > 0 ? (hiddenTraps / unknown) * AVG_TRAP : 0;
    let best: ActionOption | undefined;
    let bestRisk = Infinity;
    for (const step of steps) {
      const col = step.col ?? 1;
      const cell = nextRow[col];
      let risk = unknownRisk;
      if (cell?.state === 'safe') risk = 0;
      if (cell?.state === 'trap') risk = cell.trap ? TRAPS[cell.trap].dmg : AVG_TRAP;
      if (col === 1) risk -= 0.5;
      if (risk < bestRisk) {
        bestRisk = risk;
        best = step;
      }
    }
    return pick(best);
  }

  // Treasure room.
  const lantern = find('inspect');
  if (lantern) return pick(lantern);
  let best: ActionOption | undefined;
  let bestValue = -Infinity;
  for (const chest of room.chests) {
    const option = find('openChest', (a) => a.index === chest.index);
    if (!option) continue;
    const value = rewardValue(chest.reward, h.classId);
    if (value > bestValue) {
      bestValue = value;
      best = option;
    }
  }
  return pick(best) ?? pick(enabled[0]);
};

export type SimResult = {
  won: boolean;
  score: number;
  hp: number;
  actions: number;
  roomReached: number;
};

export const simulateRun = (
  d: DungeonConfig,
  classId: ClassId,
  seed: number,
  maxActions = 400
): SimResult => {
  let { state } = createRun(d, {
    runId: 'sim',
    userId: 'sim',
    username: 'sim',
    mode: 'preview',
    day: 'sim',
    dungeonRef: 'sim',
    classId,
    seed,
    now: 0,
  });
  for (let i = 0; i < maxActions && state.status === 'active'; i++) {
    const action = botAction(toView(state, d, { dmUsername: null }));
    if (!action) break;
    const result = applyAction(state, d, action, i + 1);
    if (!result.ok) break;
    state = result.state;
  }
  return {
    won: state.status === 'victory',
    score: scoreRun(state).total,
    hp: state.hero.hp,
    actions: state.stats.actions,
    roomReached: state.roomIndex,
  };
};

export type ClassSim = { classId: ClassId; winRate: number; avgScore: number };

export type SimReport = {
  runs: number;
  classes: ClassSim[];
  bestWinRate: number;
  overallWinRate: number;
};

export const simulateDungeon = (
  d: DungeonConfig,
  seedsPerClass = 10,
  baseSeed = 1337
): SimReport => {
  const classes: ClassSim[] = CLASS_IDS.map((classId, ci) => {
    let wins = 0;
    let total = 0;
    for (let i = 0; i < seedsPerClass; i++) {
      const result = simulateRun(d, classId, baseSeed + ci * 1000 + i * 7919);
      if (result.won) wins++;
      total += result.score;
    }
    return {
      classId,
      winRate: wins / seedsPerClass,
      avgScore: Math.round(total / seedsPerClass),
    };
  });
  const bestWinRate = Math.max(...classes.map((c) => c.winRate));
  const overallWinRate =
    classes.reduce((sum, c) => sum + c.winRate, 0) / classes.length;
  return {
    runs: seedsPerClass * CLASS_IDS.length,
    classes,
    bestWinRate,
    overallWinRate,
  };
};
