// Deterministic, pure game engine. The server runs it authoritatively; the
// client never computes outcomes, it only renders the returned view and events.

import {
  BASE_INSIGHT,
  CLASSES,
  CONSUMABLE_IDS,
  DEFEND_MP,
  DIFFICULTIES,
  ELITE_SCALING,
  ESCAPE_GOLD,
  FIRE_BOMB_DAMAGE,
  HP_POTION_HEAL,
  ITEMS,
  MONSTERS,
  MP_POTION_RESTORE,
  REWARDS,
  ROOM_INFO,
  ROOM_MP_REGEN,
  SCORE,
  TRAPS,
  TRAP_COLS,
  TRAP_ROWS,
  isArtifact,
  isEquipment,
  type MoveDef,
} from './content.ts';
import { createRng, type Rng } from './rng.ts';
import type {
  ActionOption,
  CellId,
  CellView,
  ClassId,
  CombatRuntime,
  ConsumableId,
  DungeonConfig,
  Element,
  EnemyState,
  EnemyStatusId,
  EnemyView,
  EquipmentId,
  GameEvent,
  HeroState,
  HeroStatusId,
  IntentView,
  MonsterId,
  PlayerAction,
  RewardId,
  RoomConfig,
  RoomView,
  RunMode,
  RunState,
  RunView,
  ScoreBreakdown,
  Tone,
  TrapRuntime,
  TreasureRuntime,
} from './types.ts';

type Ctx = {
  s: RunState;
  d: DungeonConfig;
  rng: Rng;
  ev: GameEvent[];
  now: number;
  mult: number;
};

const LOG_LIMIT = 40;
const VIEW_LOG = 14;
const WEAK_POWER = 0.25;

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

const say = (ctx: Ctx, text: string, tone: Tone = 'info'): void => {
  ctx.ev.push({ t: 'log', text, tone });
  ctx.s.log.push({ text, tone });
  if (ctx.s.log.length > LOG_LIMIT) {
    ctx.s.log.splice(0, ctx.s.log.length - LOG_LIMIT);
  }
};

const roomAt = (d: DungeonConfig, index: number): RoomConfig => {
  const room = d.rooms[index];
  if (!room) throw new Error(`Room ${index} does not exist`);
  return room;
};

const heroStatus = (h: HeroState, id: HeroStatusId) =>
  h.statuses.find((st) => st.id === id);

const addHeroStatus = (
  h: HeroState,
  id: HeroStatusId,
  turns: number,
  power: number
): void => {
  const existing = heroStatus(h, id);
  if (existing) {
    existing.turns = Math.max(existing.turns, turns);
    existing.power = Math.max(existing.power, power);
  } else {
    h.statuses.push({ id, turns, power });
  }
};

const removeHeroStatus = (h: HeroState, ...ids: HeroStatusId[]): void => {
  h.statuses = h.statuses.filter((st) => !ids.includes(st.id));
};

const enemyStatus = (e: EnemyState, id: EnemyStatusId) =>
  e.statuses.find((st) => st.id === id);

const addEnemyStatus = (
  e: EnemyState,
  id: EnemyStatusId,
  turns: number,
  power: number
): void => {
  const existing = enemyStatus(e, id);
  if (existing) {
    existing.turns = turns;
    existing.power = power;
  } else {
    e.statuses.push({ id, turns, power });
  }
};

const patternOf = (e: EnemyState): string[] => {
  const def = MONSTERS[e.id];
  return e.enraged && def.enragedPattern ? def.enragedPattern : def.pattern;
};

const moveDef = (id: MonsterId, key: string): MoveDef => {
  const move = MONSTERS[id].moves[key];
  if (!move) throw new Error(`Unknown move ${key} for ${id}`);
  return move;
};

const resolveMove = (e: EnemyState, key: string | undefined): string => {
  const pattern = patternOf(e);
  const chosen = key ?? pattern[0];
  if (!chosen) throw new Error(`Monster ${e.id} has no moves`);
  const move = moveDef(e.id, chosen);
  if (move.substitute && move.healPct && e.hp > e.maxHp * 0.7) {
    return move.substitute;
  }
  return chosen;
};

const qty = (s: RunState, item: ConsumableId): number => s.inventory[item] ?? 0;

const heal = (ctx: Ctx, amount: number): number => {
  const h = ctx.s.hero;
  const actual = Math.max(0, Math.min(h.maxHp - h.hp, Math.round(amount)));
  h.hp += actual;
  if (actual > 0) ctx.ev.push({ t: 'heroHeal', amount: actual });
  return actual;
};

const gainMp = (ctx: Ctx, amount: number): number => {
  const h = ctx.s.hero;
  const actual = Math.max(0, Math.min(h.maxMp - h.mp, Math.round(amount)));
  h.mp += actual;
  if (actual > 0) ctx.ev.push({ t: 'heroMana', amount: actual });
  return actual;
};

// ---------------------------------------------------------------------------
// Rooms
// ---------------------------------------------------------------------------

const spawnEnemy = (
  ctx: Ctx,
  id: MonsterId,
  opts: { elite: boolean; bounty: number }
): EnemyState => {
  const def = MONSTERS[id];
  const empowered = opts.elite && def.tier === 'strong';
  let hp = def.hp * ctx.mult;
  let atk = def.atk * ctx.mult;
  let gold: number = def.gold;
  if (empowered) {
    hp *= ELITE_SCALING.hp;
    atk *= ELITE_SCALING.atk;
    gold *= ELITE_SCALING.gold;
  }
  if (def.tier === 'boss') gold = opts.bounty;
  const start =
    def.tier === 'boss' ? 0 : ctx.rng.int(0, def.pattern.length - 1);
  const enemy: EnemyState = {
    id,
    name: empowered ? def.eliteName : def.name,
    tier: def.tier,
    elite: opts.elite || def.tier === 'elite',
    hp: Math.round(hp),
    maxHp: Math.round(hp),
    atk: Math.round(atk),
    def: def.def,
    gold: Math.round(gold),
    undead: def.undead,
    patternIndex: start,
    intent: '',
    followUp: false,
    enraged: false,
    statuses: [],
    reassembled: false,
    stolenGold: 0,
    inspected: false,
  };
  enemy.intent = resolveMove(enemy, def.pattern[start]);
  ctx.ev.push({ t: 'enemyAppears', monster: id });
  if (def.tier === 'boss') {
    say(ctx, `${enemy.name} awakens! ${def.lore}`, 'boss');
  } else {
    say(ctx, `${enemy.name} blocks your path.`, 'bad');
  }
  return enemy;
};

const enterRoom = (ctx: Ctx, index: number): void => {
  const s = ctx.s;
  const cfg = roomAt(ctx.d, index);
  s.roomIndex = index;
  s.phase = 'active';
  s.hero.statuses = [];
  ctx.ev.push({ t: 'roomEnter', index, roomType: cfg.type });
  say(ctx, `Room ${index + 1}: ${ROOM_INFO[cfg.type].name}.`, 'info');
  if (index > 0) gainMp(ctx, ROOM_MP_REGEN);

  if (cfg.type === 'trap') {
    const blank = (): boolean[][] =>
      Array.from({ length: TRAP_ROWS }, () =>
        Array.from({ length: TRAP_COLS }, () => false)
      );
    s.room = {
      kind: 'trap',
      row: -1,
      col: 1,
      revealed: blank(),
      visited: blank(),
      triggered: blank(),
    };
    say(ctx, 'Pressure plates cover the floor. Choose your steps carefully.');
    return;
  }
  if (cfg.type === 'treasure') {
    s.room = { kind: 'treasure', opened: null, revealedSealed: false };
    say(
      ctx,
      cfg.chests.length > 1
        ? `${cfg.chests.length} chests glitter in the dark. The lock-runes allow only one to be opened.`
        : 'A lone chest rests on a pedestal.',
      'loot'
    );
    return;
  }
  const queue: MonsterId[] =
    cfg.type === 'encounter'
      ? [...cfg.monsters]
      : cfg.type === 'elite'
        ? [cfg.monster]
        : [cfg.boss];
  const first = queue.shift();
  if (!first) throw new Error('Combat room without monsters');
  const room: CombatRuntime = {
    kind: 'combat',
    queue,
    enemy: null,
    defeated: 0,
    escaped: false,
    rounds: 0,
  };
  s.room = room;
  room.enemy = spawnEnemy(ctx, first, {
    elite: cfg.type === 'elite',
    bounty: cfg.type === 'boss' ? cfg.bounty : 0,
  });
};

const clearRoom = (ctx: Ctx, text: string): void => {
  ctx.s.phase = 'cleared';
  removeHeroStatus(ctx.s.hero, 'defending', 'shieldWall', 'brace');
  ctx.ev.push({ t: 'roomCleared' });
  say(ctx, text, 'good');
};

// ---------------------------------------------------------------------------
// Rewards and items
// ---------------------------------------------------------------------------

const equip = (ctx: Ctx, item: EquipmentId): void => {
  const h = ctx.s.hero;
  const def = ITEMS[item];
  const slot = def.kind === 'weapon' ? 'weapon' : 'shield';
  const old = h[slot];
  if (old) {
    const oldDef = ITEMS[old];
    h.atk -= oldDef.atk ?? 0;
    h.mag -= oldDef.mag ?? 0;
    h.def -= oldDef.def ?? 0;
  }
  h[slot] = item;
  h.atk += def.atk ?? 0;
  h.mag += def.mag ?? 0;
  h.def += def.def ?? 0;
  say(
    ctx,
    old
      ? `You equip the ${def.name} (${def.desc}) and leave the ${ITEMS[old].name} behind.`
      : `You equip the ${def.name} (${def.desc}).`,
    'loot'
  );
};

const grantReward = (ctx: Ctx, rewardId: RewardId): void => {
  const s = ctx.s;
  const reward = REWARDS[rewardId];
  if (reward.gold > 0) {
    s.gold += reward.gold;
    s.stats.goldEarned += reward.gold;
    ctx.ev.push({ t: 'gold', amount: reward.gold });
    say(ctx, `You scoop up ${reward.gold} gold.`, 'loot');
  }
  const item = reward.item;
  if (!item) return;
  const def = ITEMS[item];
  if (def.kind === 'consumable') {
    const id = CONSUMABLE_IDS.find((c) => c === item);
    if (id) {
      s.inventory[id] = qty(s, id) + reward.qty;
      say(ctx, `You take ${reward.name}.`, 'loot');
    }
    return;
  }
  if (isArtifact(item)) {
    s.hero.artifacts.push(item);
    say(ctx, `A rare artifact! ${def.name}: ${def.desc}`, 'loot');
    if (item === 'amuletOfVigor') {
      s.hero.maxHp += 25;
      heal(ctx, 25);
    }
    return;
  }
  if (isEquipment(item)) equip(ctx, item);
};

const consume = (ctx: Ctx, item: ConsumableId): void => {
  ctx.s.inventory[item] = Math.max(0, qty(ctx.s, item) - 1);
  ctx.ev.push({ t: 'item', item });
};

/** Potions usable in and out of combat. Returns false if the item needs combat handling. */
const drinkPotion = (ctx: Ctx, item: ConsumableId): boolean => {
  const h = ctx.s.hero;
  if (item === 'hpPotion') {
    consume(ctx, item);
    ctx.s.stats.potionsUsed++;
    const healed = heal(ctx, HP_POTION_HEAL);
    removeHeroStatus(h, 'poison');
    say(ctx, `You drink a Health Potion (+${healed} HP).`, 'good');
    return true;
  }
  if (item === 'mpPotion') {
    consume(ctx, item);
    ctx.s.stats.potionsUsed++;
    const gained = gainMp(ctx, MP_POTION_RESTORE);
    say(ctx, `You drink a Mana Potion (+${gained} MP).`, 'good');
    return true;
  }
  if (item === 'elixir') {
    consume(ctx, item);
    ctx.s.stats.potionsUsed++;
    heal(ctx, h.maxHp);
    gainMp(ctx, h.maxMp);
    removeHeroStatus(h, 'poison', 'burn', 'weak');
    say(ctx, 'The Elixir restores you completely.', 'good');
    return true;
  }
  return false;
};

// ---------------------------------------------------------------------------
// Damage
// ---------------------------------------------------------------------------

/** Returns true if the run ended in defeat. */
const checkHeroDeath = (ctx: Ctx): boolean => {
  const s = ctx.s;
  const h = s.hero;
  if (h.hp > 0) return false;
  if (h.artifacts.includes('phoenixFeather') && !h.phoenixUsed) {
    h.phoenixUsed = true;
    h.hp = Math.round(h.maxHp * 0.4);
    ctx.ev.push({ t: 'revive' });
    say(ctx, 'The Phoenix Feather bursts into flame. You rise again!', 'good');
    return false;
  }
  h.hp = 0;
  s.status = 'defeat';
  s.endedAt = ctx.now;
  ctx.ev.push({ t: 'defeat' });
  say(ctx, 'You have fallen. The lair claims another soul.', 'bad');
  return true;
};

/** Poison and burn tick at the start of the hero's turn. Returns true on defeat. */
const tickDots = (ctx: Ctx): boolean => {
  const h = ctx.s.hero;
  const dots: ('poison' | 'burn')[] = ['poison', 'burn'];
  for (const id of dots) {
    const st = heroStatus(h, id);
    if (!st) continue;
    const dmg = Math.max(1, Math.round(st.power));
    h.hp -= dmg;
    ctx.s.stats.damageTaken += dmg;
    ctx.ev.push({ t: 'heroHurt', amount: dmg, source: id });
    say(ctx, `${id === 'poison' ? 'Poison' : 'Burns'} deal ${dmg} damage.`, 'bad');
    st.turns -= 1;
    if (st.turns <= 0) removeHeroStatus(h, id);
  }
  return checkHeroDeath(ctx);
};

type StrikeOpts = {
  mult: number;
  element: Element;
  ignoreDef: boolean;
  crit: 'roll' | 'always' | 'never';
  flat?: number;
  label: string;
};

const strike = (ctx: Ctx, e: EnemyState, o: StrikeOpts): number => {
  const s = ctx.s;
  const h = s.hero;
  const base =
    o.flat ?? (o.element === 'phys' ? h.atk : h.mag) * o.mult;
  const armor = o.ignoreDef
    ? 0
    : o.element === 'arcane'
      ? e.def * 0.25
      : e.def * 0.5;
  let dmg = Math.max(base * 0.3, base - armor);
  if (o.element !== 'fire') {
    const weak = heroStatus(h, 'weak');
    if (weak) dmg *= 1 - weak.power;
    const empowered = heroStatus(h, 'empowered');
    if (empowered) {
      dmg *= 1 + empowered.power;
      removeHeroStatus(h, 'empowered');
    }
  }
  if (enemyStatus(e, 'studied')) dmg *= 1.2;
  const undeadBonus = CLASSES[h.classId].undeadBonus;
  if (undeadBonus > 0 && e.undead) dmg *= 1 + undeadBonus;
  dmg *= 0.9 + ctx.rng.next() * 0.2;
  let crit = false;
  if (o.crit === 'always' || (o.crit === 'roll' && ctx.rng.chance(h.crit))) {
    dmg *= h.critMult;
    crit = true;
  }
  const guard = enemyStatus(e, 'guard');
  if (guard) dmg *= 1 - guard.power;
  const final = Math.max(1, Math.round(dmg));
  e.hp -= final;
  s.stats.damageDealt += final;
  let reflected = 0;
  const mirror = enemyStatus(e, 'mirror');
  if (mirror) {
    reflected = Math.max(1, Math.round(final * mirror.power));
    h.hp -= reflected;
    s.stats.damageTaken += reflected;
  }
  ctx.ev.push({ t: 'heroStrike', dmg: final, crit, element: o.element, reflected });
  say(
    ctx,
    `${o.label} hits ${e.name} for ${final}${crit ? ' (CRITICAL!)' : ''}${guard ? ' (guarded)' : ''}.`,
    crit ? 'crit' : 'info'
  );
  if (reflected > 0) {
    say(ctx, `The Void Mirror reflects ${reflected} damage back at you!`, 'bad');
  }
  return final;
};

const hitHero = (
  ctx: Ctx,
  e: EnemyState,
  move: MoveDef,
  power: number
): { dmg: number; dodged: boolean } => {
  const s = ctx.s;
  const h = s.hero;
  const raw = e.atk * power * (0.9 + ctx.rng.next() * 0.2);
  const armor = move.pierce ? 0 : h.def * 0.5;
  let dmg = Math.max(raw * 0.3, raw - armor);
  if (heroStatus(h, 'defending')) dmg *= move.heavy ? 0.25 : 0.5;
  const wall = heroStatus(h, 'shieldWall');
  if (wall) dmg *= 1 - wall.power;
  if (h.artifacts.includes('dragonscaleCharm') && (e.elite || e.tier === 'boss')) {
    dmg *= 0.75;
  }
  const dodged = h.dodge > 0 && ctx.rng.chance(h.dodge);
  const final = dodged ? 0 : Math.max(1, Math.round(dmg));
  h.hp -= final;
  s.stats.damageTaken += final;
  ctx.ev.push({ t: 'enemyStrike', dmg: final, heavy: move.heavy === true, dodged });
  if (dodged) {
    say(ctx, `You dodge ${e.name}'s ${move.name}!`, 'good');
  } else {
    say(ctx, `${e.name} uses ${move.name}: ${final} damage.`, 'bad');
    const rage = CLASSES[h.classId].rageOnHit;
    if (rage > 0 && h.hp > 0) gainMp(ctx, rage);
  }
  return { dmg: final, dodged };
};

// ---------------------------------------------------------------------------
// Combat
// ---------------------------------------------------------------------------

const enemyTurn = (ctx: Ctx, e: EnemyState): void => {
  const s = ctx.s;
  const h = s.hero;
  // Guard and mirror only protect against the hero's action of this round.
  e.statuses = e.statuses.filter((st) => st.id === 'studied');
  const move = moveDef(e.id, e.intent);

  if (move.windup) {
    ctx.ev.push({ t: 'enemyWindup' });
    say(ctx, `${e.name}: ${move.name}...`, 'bad');
  }
  if (move.guard) {
    addEnemyStatus(e, 'guard', 1, move.guard);
    ctx.ev.push({ t: 'enemyGuard', kind: 'guard' });
    say(ctx, `${e.name} uses ${move.name}. Your next hit will be blunted.`, 'bad');
  }
  if (move.mirror) {
    addEnemyStatus(e, 'mirror', 1, move.mirror);
    ctx.ev.push({ t: 'enemyGuard', kind: 'mirror' });
    say(ctx, `${e.name} raises a ${move.name}. Attacking now will hurt you!`, 'bad');
  }
  if (move.healPct) {
    const amount = Math.min(e.maxHp - e.hp, Math.round(e.maxHp * move.healPct));
    if (amount > 0) {
      e.hp += amount;
      ctx.ev.push({ t: 'enemyHeal', amount });
      say(ctx, `${e.name} casts ${move.name} and recovers ${amount} HP.`, 'bad');
    }
  }

  let landed = true;
  if (move.power > 0) {
    let power = move.power;
    if (move.steal) {
      if (s.gold > 0) {
        const stolen = Math.min(move.steal, s.gold);
        s.gold -= stolen;
        e.stolenGold += stolen;
        power = 0.5;
        say(ctx, `${e.name} snatches ${stolen} of your gold!`, 'bad');
      }
    }
    const result = hitHero(ctx, e, move, power);
    landed = !result.dodged;
    if (move.lifesteal && result.dmg > 0) {
      const amount = Math.min(e.maxHp - e.hp, Math.round(result.dmg * move.lifesteal));
      if (amount > 0) {
        e.hp += amount;
        ctx.ev.push({ t: 'enemyHeal', amount });
        say(ctx, `${e.name} drinks your life force (+${amount} HP).`, 'bad');
      }
    }
  }
  if (landed) {
    if (move.poison) {
      addHeroStatus(h, 'poison', move.poison.turns, Math.round(move.poison.dmg * ctx.mult));
      ctx.ev.push({ t: 'enemyDebuff' });
      say(ctx, 'You are poisoned!', 'bad');
    }
    if (move.burn) {
      addHeroStatus(h, 'burn', move.burn.turns, Math.round(move.burn.dmg * ctx.mult));
      say(ctx, 'You are burning!', 'bad');
    }
    if (move.weak) {
      addHeroStatus(h, 'weak', move.weak, WEAK_POWER);
      ctx.ev.push({ t: 'enemyDebuff' });
      say(ctx, 'You feel weakened (-25% damage).', 'bad');
    }
    if (move.mpDrain) {
      const drained = Math.min(h.mp, move.mpDrain);
      h.mp -= drained;
      if (drained > 0) say(ctx, `${drained} MP is drained away.`, 'bad');
    }
  }

  if (move.followUp) {
    e.intent = move.followUp;
    e.followUp = true;
  } else {
    const pattern = patternOf(e);
    e.patternIndex = (e.patternIndex + 1) % pattern.length;
    e.intent = resolveMove(e, pattern[e.patternIndex]);
    e.followUp = false;
  }
};

const maybeEnrage = (ctx: Ctx, e: EnemyState): void => {
  const def = MONSTERS[e.id];
  if (e.enraged || !def.enragedPattern || e.hp > e.maxHp * 0.5) return;
  e.enraged = true;
  e.atk = Math.round(e.atk * (def.enrageAtkMult ?? 1));
  e.def += def.enrageDefBonus ?? 0;
  // Next pattern advance starts the enraged pattern from its first move.
  e.patternIndex = -1;
  ctx.ev.push({ t: 'enemyEnrage' });
  say(ctx, `${e.name} becomes ENRAGED!`, 'boss');
};

const victory = (ctx: Ctx): void => {
  const s = ctx.s;
  s.tally.completed = true;
  s.status = 'victory';
  s.endedAt = ctx.now;
  ctx.ev.push({ t: 'victory' });
  say(ctx, 'VICTORY! The lair is conquered.', 'good');
};

/** Handles an enemy reaching 0 HP. Returns true if it is gone for good. */
const enemyDown = (
  ctx: Ctx,
  room: CombatRuntime,
  e: EnemyState,
  element: Element | null
): boolean => {
  const s = ctx.s;
  if (
    e.id === 'skeleton' &&
    !e.reassembled &&
    element !== 'holy' &&
    element !== 'arcane' &&
    element !== 'fire'
  ) {
    e.reassembled = true;
    e.hp = Math.round(e.maxHp * 0.4);
    ctx.ev.push({ t: 'enemyRevive' });
    say(ctx, 'The bones clatter back together! (Holy, arcane or fire damage destroys them for good.)', 'bad');
    return false;
  }
  e.hp = 0;
  const gold = e.gold + e.stolenGold;
  ctx.ev.push({ t: 'enemyDefeated', monster: e.id });
  say(ctx, `${e.name} is defeated!`, 'good');
  if (gold > 0) {
    s.gold += gold;
    s.stats.goldEarned += e.gold;
    ctx.ev.push({ t: 'gold', amount: gold });
    say(ctx, `+${gold} gold${e.stolenGold > 0 ? ' (including what it stole)' : ''}.`, 'loot');
  }
  if (e.tier === 'boss') {
    s.tally.bossKills += 1;
    room.enemy = null;
    victory(ctx);
    return true;
  }
  if (e.elite) s.tally.eliteKills += 1;
  else s.tally.normalKills += 1;
  room.defeated += 1;
  const next = room.queue.shift();
  if (next) {
    room.enemy = spawnEnemy(ctx, next, { elite: false, bounty: 0 });
  } else {
    room.enemy = null;
    clearRoom(ctx, 'The room falls silent. You may search it or press on.');
  }
  return true;
};

const flee = (ctx: Ctx, room: CombatRuntime, free: boolean): void => {
  const s = ctx.s;
  if (!free) {
    if (s.gold >= ESCAPE_GOLD) {
      s.gold -= ESCAPE_GOLD;
      say(ctx, `You toss ${ESCAPE_GOLD} gold to distract the foe and slip away.`, 'info');
    } else {
      const dmg = Math.min(s.hero.hp - 1, Math.round(s.hero.maxHp * 0.1));
      s.hero.hp -= dmg;
      s.stats.damageTaken += dmg;
      if (dmg > 0) ctx.ev.push({ t: 'heroHurt', amount: dmg, source: 'flee' });
      say(ctx, `With no gold to spare, you flee wounded (-${dmg} HP).`, 'bad');
    }
  } else {
    say(ctx, 'A cloud of smoke covers your escape.', 'info');
  }
  room.escaped = true;
  room.enemy = null;
  room.queue = [];
  s.stats.escapes += 1;
  ctx.ev.push({ t: 'escape' });
  clearRoom(ctx, 'You escaped. The monsters keep their secrets (and their gold).');
};

const combatAction = (ctx: Ctx, room: CombatRuntime, action: PlayerAction): void => {
  const s = ctx.s;
  const h = s.hero;
  const e = room.enemy;
  if (!e) return;
  const cls = CLASSES[h.classId];

  if (tickDots(ctx)) return;
  if (cls.mpRegen > 0) gainMp(ctx, cls.mpRegen);
  room.rounds += 1;

  let element: Element | null = null;
  switch (action.type) {
    case 'attack': {
      element = cls.basic.element;
      strike(ctx, e, {
        mult: h.classId === 'mage' ? 0.7 : 1,
        element,
        ignoreDef: false,
        crit: 'roll',
        label: cls.basic.name,
      });
      break;
    }
    case 'defend': {
      addHeroStatus(h, 'defending', 1, 1);
      const mp = gainMp(ctx, DEFEND_MP);
      ctx.ev.push({ t: 'heroDefend' });
      say(ctx, `You brace for impact${mp > 0 ? ` (+${mp} MP)` : ''}.`, 'info');
      break;
    }
    case 'ability': {
      h.mp -= cls.ability.cost;
      s.stats.abilityUses += 1;
      ctx.ev.push({ t: 'ability', classId: h.classId });
      element = abilityInCombat(ctx, e, h.classId);
      break;
    }
    case 'useItem': {
      if (action.item === 'fireBomb') {
        consume(ctx, 'fireBomb');
        element = 'fire';
        strike(ctx, e, {
          mult: 1,
          element: 'fire',
          ignoreDef: true,
          crit: 'never',
          flat: FIRE_BOMB_DAMAGE,
          label: 'Your Fire Bomb',
        });
      } else if (action.item === 'smokeBomb') {
        consume(ctx, 'smokeBomb');
        flee(ctx, room, true);
        return;
      } else {
        drinkPotion(ctx, action.item);
      }
      break;
    }
    case 'inspect': {
      e.inspected = true;
      addEnemyStatus(e, 'studied', 999, 0.2);
      ctx.ev.push({ t: 'inspect' });
      say(ctx, `You study ${e.name} and find a weak spot (+20% damage).`, 'good');
      for (const trait of MONSTERS[e.id].traits) say(ctx, trait, 'info');
      break;
    }
    case 'escape': {
      flee(ctx, room, false);
      return;
    }
    default:
      return;
  }

  const weak = heroStatus(h, 'weak');
  if (weak) {
    weak.turns -= 1;
    if (weak.turns <= 0) removeHeroStatus(h, 'weak');
  }

  if (checkHeroDeath(ctx)) return;
  if (e.hp <= 0 && enemyDown(ctx, room, e, element)) return;

  maybeEnrage(ctx, e);
  enemyTurn(ctx, e);

  removeHeroStatus(h, 'defending');
  const wall = heroStatus(h, 'shieldWall');
  if (wall) {
    wall.turns -= 1;
    if (wall.turns <= 0) removeHeroStatus(h, 'shieldWall');
  }
  checkHeroDeath(ctx);
};

const abilityInCombat = (ctx: Ctx, e: EnemyState, classId: ClassId): Element | null => {
  const h = ctx.s.hero;
  const cls = CLASSES[classId];
  switch (classId) {
    case 'warrior':
      addHeroStatus(h, 'shieldWall', 2, 0.7);
      addHeroStatus(h, 'empowered', 999, 0.75);
      say(ctx, 'SHIELD WALL! Incoming damage is cut by 70% for 2 turns, and your next attack deals +75%.', 'good');
      return null;
    case 'rogue':
      strike(ctx, e, {
        mult: 1,
        element: 'phys',
        ignoreDef: true,
        crit: 'always',
        label: cls.ability.name,
      });
      return 'phys';
    case 'mage':
      strike(ctx, e, {
        mult: 2,
        element: 'arcane',
        ignoreDef: true,
        crit: 'roll',
        label: cls.ability.name,
      });
      return 'arcane';
    case 'cleric': {
      const healed = heal(ctx, h.maxHp * 0.3);
      removeHeroStatus(h, 'poison', 'burn', 'weak');
      say(ctx, `DIVINE HEAL restores ${healed} HP and cleanses you.`, 'good');
      strike(ctx, e, {
        mult: 1,
        element: 'holy',
        ignoreDef: true,
        crit: 'never',
        label: 'Holy light',
      });
      return 'holy';
    }
  }
};

// ---------------------------------------------------------------------------
// Trap room
// ---------------------------------------------------------------------------

const trapGrid = (ctx: Ctx) => {
  const cfg = roomAt(ctx.d, ctx.s.roomIndex);
  if (cfg.type !== 'trap') throw new Error('Not a trap room');
  return cfg.grid;
};

const revealRows = (ctx: Ctx, room: TrapRuntime, rows: number): void => {
  const grid = trapGrid(ctx);
  const cells: { row: number; col: number; cell: CellId }[] = [];
  for (let r = room.row + 1; r <= Math.min(TRAP_ROWS - 1, room.row + rows); r++) {
    for (let c = 0; c < TRAP_COLS; c++) {
      const revealedRow = room.revealed[r];
      const cell = grid[r]?.[c];
      if (!revealedRow || cell === undefined) continue;
      if (!revealedRow[c]) {
        revealedRow[c] = true;
        cells.push({ row: r, col: c, cell });
      }
    }
  }
  ctx.ev.push({ t: 'reveal', cells });
  const traps = cells.filter((c) => c.cell !== 'empty' && c.cell !== 'pit').length;
  say(
    ctx,
    cells.length === 0
      ? 'Nothing new is revealed.'
      : traps === 0
        ? 'The light reveals safe plates ahead.'
        : `The light reveals ${traps} trap${traps > 1 ? 's' : ''} ahead.`,
    'info'
  );
};

const trapAction = (ctx: Ctx, room: TrapRuntime, action: PlayerAction): void => {
  const s = ctx.s;
  const h = s.hero;
  const cls = CLASSES[h.classId];
  switch (action.type) {
    case 'step': {
      if (tickDots(ctx)) return;
      const grid = trapGrid(ctx);
      const row = room.row + 1;
      const col = action.col;
      room.row = row;
      room.col = col;
      const visitedRow = room.visited[row];
      if (visitedRow) visitedRow[col] = true;
      const cell = grid[row]?.[col] ?? 'empty';
      ctx.ev.push({ t: 'step', row, col });
      if (cell !== 'empty' && cell !== 'pit') {
        const trap = TRAPS[cell];
        const triggeredRow = room.triggered[row];
        if (triggeredRow) triggeredRow[col] = true;
        const revealedRow = room.revealed[row];
        if (revealedRow) revealedRow[col] = true;
        s.stats.trapsTriggered += 1;
        const braced = heroStatus(h, 'brace');
        if (braced) {
          removeHeroStatus(h, 'brace');
          ctx.ev.push({ t: 'trap', trap: cell, row, col, dmg: 0, negated: true });
          say(ctx, `${trap.name}! Your braced shield absorbs it completely.`, 'good');
        } else {
          const dmg = Math.max(1, Math.round(trap.dmg * ctx.mult * (1 - cls.trapReduction)));
          h.hp -= dmg;
          s.stats.damageTaken += dmg;
          ctx.ev.push({ t: 'trap', trap: cell, row, col, dmg, negated: false });
          say(ctx, `${trap.name}! You take ${dmg} damage.`, 'bad');
          if (trap.poison) {
            addHeroStatus(h, 'poison', trap.poison.turns, Math.round(trap.poison.dmg * ctx.mult));
            say(ctx, 'The darts were poisoned!', 'bad');
          }
          if (trap.mpDrain) {
            const drained = Math.min(h.mp, trap.mpDrain);
            h.mp -= drained;
            if (drained > 0) say(ctx, `The rune drains ${drained} MP.`, 'bad');
          }
          if (checkHeroDeath(ctx)) return;
        }
      } else {
        say(ctx, 'The plate holds. Safe.', 'info');
      }
      if (row === TRAP_ROWS - 1) {
        clearRoom(ctx, 'You reach the far door. The gauntlet is behind you.');
      }
      return;
    }
    case 'inspect': {
      s.insight -= 1;
      ctx.ev.push({ t: 'inspect' });
      say(ctx, 'You raise your lantern.', 'info');
      revealRows(ctx, room, 1);
      return;
    }
    case 'ability': {
      h.mp -= cls.ability.cost;
      s.stats.abilityUses += 1;
      ctx.ev.push({ t: 'ability', classId: h.classId });
      if (h.classId === 'warrior') {
        addHeroStatus(h, 'brace', 999, 1);
        say(ctx, 'You brace your shield: the next trap will be absorbed.', 'good');
      } else if (h.classId === 'rogue') {
        say(ctx, 'You shadowstep ahead and scout the plates.', 'good');
        revealRows(ctx, room, 1);
      } else if (h.classId === 'mage') {
        say(ctx, 'Arcane Sight pierces the floor.', 'good');
        revealRows(ctx, room, 2);
      } else {
        const healed = heal(ctx, h.maxHp * 0.3);
        removeHeroStatus(h, 'poison', 'burn', 'weak');
        say(ctx, `DIVINE HEAL restores ${healed} HP.`, 'good');
      }
      return;
    }
    case 'useItem': {
      drinkPotion(ctx, action.item);
      return;
    }
    default:
      return;
  }
};

// ---------------------------------------------------------------------------
// Treasure room
// ---------------------------------------------------------------------------

const treasureAction = (ctx: Ctx, room: TreasureRuntime, action: PlayerAction): void => {
  const s = ctx.s;
  const cfg = roomAt(ctx.d, s.roomIndex);
  if (cfg.type !== 'treasure') return;
  switch (action.type) {
    case 'inspect': {
      s.insight -= 1;
      room.revealedSealed = true;
      ctx.ev.push({ t: 'inspect' });
      const sealedChest = cfg.chests.find((c) => c.sealed);
      say(
        ctx,
        sealedChest
          ? `Your lantern reveals the sealed chest holds: ${REWARDS[sealedChest.reward].name}.`
          : 'Nothing is hidden here.',
        'loot'
      );
      return;
    }
    case 'openChest': {
      const chest = cfg.chests[action.index];
      if (!chest) return;
      room.opened = action.index;
      ctx.ev.push({ t: 'chest', index: action.index, reward: chest.reward });
      say(ctx, 'The lock-rune flares and the chest creaks open...', 'loot');
      grantReward(ctx, chest.reward);
      s.tally.treasures += 1;
      if (cfg.chests.length > 1) say(ctx, 'The other chests seal themselves shut.', 'info');
      clearRoom(ctx, 'Treasure claimed.');
      return;
    }
    case 'useItem': {
      drinkPotion(ctx, action.item);
      return;
    }
    default:
      return;
  }
};

// ---------------------------------------------------------------------------
// Cleared room (search, move on)
// ---------------------------------------------------------------------------

const clearedAction = (ctx: Ctx, action: PlayerAction): void => {
  const s = ctx.s;
  switch (action.type) {
    case 'search': {
      s.insight -= 1;
      s.searched[s.roomIndex] = true;
      const secret = ctx.d.secret;
      const found = secret !== null && secret.roomIndex === s.roomIndex && !s.secretFound;
      ctx.ev.push({ t: 'search', found });
      if (found && secret) {
        s.secretFound = true;
        s.tally.secret = true;
        s.tally.treasures += 1;
        say(ctx, 'A loose stone gives way... a SECRET PASSAGE!', 'loot');
        grantReward(ctx, secret.reward);
      } else {
        say(ctx, 'You search every corner but find only dust and bones.', 'info');
      }
      return;
    }
    case 'advance': {
      const next = s.roomIndex + 1;
      if (next < ctx.d.rooms.length) enterRoom(ctx, next);
      return;
    }
    case 'useItem': {
      drinkPotion(ctx, action.item);
      return;
    }
    default:
      return;
  }
};

// ---------------------------------------------------------------------------
// Available actions (single source of truth for validation and UI)
// ---------------------------------------------------------------------------

const potionOptions = (s: RunState, inCombat: boolean, canFlee: boolean): ActionOption[] => {
  const out: ActionOption[] = [];
  for (const item of CONSUMABLE_IDS) {
    const count = qty(s, item);
    if (count <= 0) continue;
    const combatOnly = item === 'fireBomb' || item === 'smokeBomb';
    if (combatOnly && !inCombat) continue;
    if (item === 'smokeBomb' && !canFlee) continue;
    const def = ITEMS[item];
    out.push({
      type: 'useItem',
      item,
      label: `${def.name} x${count}`,
      enabled: true,
      hint: def.desc,
    });
  }
  return out;
};

export const availableActions = (s: RunState, d: DungeonConfig): ActionOption[] => {
  if (s.status !== 'active') return [];
  const h = s.hero;
  const cls = CLASSES[h.classId];
  const cfg = d.rooms[s.roomIndex];
  if (!cfg) return [];
  const hasMp = h.mp >= cls.ability.cost;

  if (s.phase === 'cleared') {
    const isLast = s.roomIndex >= d.rooms.length - 1;
    const nextRoom = d.rooms[s.roomIndex + 1];
    const out: ActionOption[] = [];
    if (!isLast && nextRoom) {
      out.push({
        type: 'advance',
        label: nextRoom.type === 'boss' ? 'Enter the boss chamber' : 'Onward',
        enabled: true,
        hint: `Next: ${ROOM_INFO[nextRoom.type].name}`,
      });
    }
    const searched = s.searched[s.roomIndex] === true;
    out.push({
      type: 'search',
      label: 'Search room',
      enabled: !searched && s.insight > 0,
      hint: searched
        ? 'Already searched.'
        : s.insight > 0
          ? 'Spend 1 lantern to search for a secret passage.'
          : 'No lanterns left.',
    });
    out.push(...potionOptions(s, false, false));
    return out;
  }

  const room = s.room;
  if (room.kind === 'combat') {
    const e = room.enemy;
    if (!e) return [];
    const canFlee = cfg.type !== 'boss';
    const out: ActionOption[] = [
      { type: 'attack', label: cls.basic.name, enabled: true, hint: 'Strike the enemy.' },
      {
        type: 'defend',
        label: 'Defend',
        enabled: true,
        hint: `Halve damage this turn (75% vs heavy attacks) and recover ${DEFEND_MP} MP.`,
      },
      {
        type: 'ability',
        label: `${cls.ability.name} (${cls.ability.cost} MP)`,
        enabled: hasMp,
        hint: hasMp ? cls.ability.desc : 'Not enough MP.',
      },
      {
        type: 'inspect',
        label: 'Inspect',
        enabled: !e.inspected,
        hint: e.inspected
          ? 'Already studied.'
          : 'Spend your turn to learn its moves and find a weak spot (+20% damage).',
      },
      {
        type: 'escape',
        label: 'Escape',
        enabled: canFlee,
        hint: canFlee
          ? `Flee this room and forfeit its rewards. Costs ${ESCAPE_GOLD} gold (or 10% HP if you have none).`
          : 'There is no escape from the boss.',
      },
    ];
    out.push(...potionOptions(s, true, canFlee));
    return out;
  }

  if (room.kind === 'trap') {
    const out: ActionOption[] = [];
    const grid = cfg.type === 'trap' ? cfg.grid : [];
    const nextRow = room.row + 1;
    for (let c = 0; c < TRAP_COLS; c++) {
      const reachable = Math.abs(c - room.col) <= 1 || room.row < 0;
      const cell = grid[nextRow]?.[c];
      const blocked = cell === undefined || cell === 'pit';
      out.push({
        type: 'step',
        col: c,
        label: c === 0 ? 'Step left' : c === 1 ? 'Step center' : 'Step right',
        enabled: reachable && !blocked,
        hint: blocked ? 'A bottomless pit.' : reachable ? 'Step onto this plate.' : 'Too far to reach.',
      });
    }
    const nextUnknown = (rows: number): boolean => {
      for (let r = nextRow; r < Math.min(TRAP_ROWS, nextRow + rows); r++) {
        for (let c = 0; c < TRAP_COLS; c++) {
          if (!room.revealed[r]?.[c] && !room.visited[r]?.[c] && grid[r]?.[c] !== 'pit') return true;
        }
      }
      return false;
    };
    out.push({
      type: 'inspect',
      label: 'Lantern',
      enabled: s.insight > 0 && nextUnknown(1),
      hint: s.insight > 0 ? 'Spend 1 lantern to reveal the next row.' : 'No lanterns left.',
    });
    const abilityUseful =
      h.classId === 'warrior'
        ? !heroStatus(h, 'brace')
        : h.classId === 'rogue'
          ? nextUnknown(1)
          : h.classId === 'mage'
            ? nextUnknown(2)
            : true;
    out.push({
      type: 'ability',
      label: `${cls.ability.trapName} (${cls.ability.cost} MP)`,
      enabled: hasMp && abilityUseful,
      hint: hasMp ? cls.ability.trapDesc : 'Not enough MP.',
    });
    out.push(...potionOptions(s, false, false));
    return out;
  }

  // Treasure room.
  const out: ActionOption[] = [];
  const chests = cfg.type === 'treasure' ? cfg.chests : [];
  chests.forEach((chest, index) => {
    const visible = !chest.sealed || room.revealedSealed;
    out.push({
      type: 'openChest',
      index,
      label: `Open chest ${index + 1}`,
      enabled: room.opened === null,
      hint: visible ? REWARDS[chest.reward].name : 'Sealed: contents unknown.',
    });
  });
  const hasSealed = chests.some((c) => c.sealed);
  out.push({
    type: 'inspect',
    label: 'Lantern',
    enabled: hasSealed && !room.revealedSealed && s.insight > 0,
    hint: hasSealed ? 'Spend 1 lantern to see inside the sealed chest.' : 'No sealed chest here.',
  });
  out.push(...potionOptions(s, false, false));
  return out;
};

const isAllowed = (options: ActionOption[], action: PlayerAction): boolean =>
  options.some((o) => {
    if (!o.enabled || o.type !== action.type) return false;
    if (action.type === 'step') return o.col === action.col;
    if (action.type === 'openChest') return o.index === action.index;
    if (action.type === 'useItem') return o.item === action.item;
    return true;
  });

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export type CreateRunInput = {
  runId: string;
  userId: string;
  username: string;
  mode: RunMode;
  day: string;
  dungeonRef: string;
  classId: ClassId;
  seed: number;
  now: number;
};

const makeCtx = (s: RunState, d: DungeonConfig, now: number): Ctx => ({
  s,
  d,
  rng: createRng(s.rng),
  ev: [],
  now,
  mult: DIFFICULTIES[d.difficulty].mult,
});

export const createRun = (
  d: DungeonConfig,
  input: CreateRunInput
): { state: RunState; events: GameEvent[] } => {
  const cls = CLASSES[input.classId];
  const state: RunState = {
    v: 1,
    runId: input.runId,
    userId: input.userId,
    username: input.username,
    mode: input.mode,
    day: input.day,
    dungeonRef: input.dungeonRef,
    classId: input.classId,
    status: 'active',
    turn: 0,
    startedAt: input.now,
    endedAt: null,
    rng: input.seed >>> 0,
    hero: {
      classId: input.classId,
      hp: cls.hp,
      maxHp: cls.hp,
      mp: cls.mp,
      maxMp: cls.mp,
      atk: cls.atk,
      def: cls.def,
      mag: cls.mag,
      crit: cls.crit,
      critMult: cls.critMult,
      dodge: cls.dodge,
      statuses: [],
      weapon: null,
      shield: null,
      artifacts: [],
      phoenixUsed: false,
    },
    inventory: { ...cls.start },
    gold: 0,
    insight: BASE_INSIGHT + cls.insightBonus,
    roomIndex: 0,
    phase: 'active',
    room: { kind: 'treasure', opened: null, revealedSealed: false },
    searched: d.rooms.map(() => false),
    secretFound: false,
    tally: {
      normalKills: 0,
      eliteKills: 0,
      bossKills: 0,
      treasures: 0,
      secret: false,
      completed: false,
    },
    stats: {
      trapsTriggered: 0,
      damageDealt: 0,
      damageTaken: 0,
      potionsUsed: 0,
      escapes: 0,
      actions: 0,
      goldEarned: 0,
      abilityUses: 0,
    },
    log: [],
  };
  const ctx = makeCtx(state, d, input.now);
  say(ctx, `${cls.name}, you descend into ${d.name}.`, 'info');
  enterRoom(ctx, 0);
  state.rng = ctx.rng.state();
  return { state, events: ctx.ev };
};

export type ActionResult =
  | { ok: true; state: RunState; events: GameEvent[] }
  | { ok: false; error: string };

export const applyAction = (
  prev: RunState,
  d: DungeonConfig,
  action: PlayerAction,
  now: number
): ActionResult => {
  if (prev.status !== 'active') {
    return { ok: false, error: 'This run has already ended.' };
  }
  if (!isAllowed(availableActions(prev, d), action)) {
    return { ok: false, error: "That move isn't possible right now." };
  }
  const s = structuredClone(prev);
  const ctx = makeCtx(s, d, now);
  s.turn += 1;
  s.stats.actions += 1;

  if (s.phase === 'cleared') {
    clearedAction(ctx, action);
  } else if (s.room.kind === 'combat') {
    combatAction(ctx, s.room, action);
  } else if (s.room.kind === 'trap') {
    trapAction(ctx, s.room, action);
  } else {
    treasureAction(ctx, s.room, action);
  }

  s.rng = ctx.rng.state();
  return { ok: true, state: s, events: ctx.ev };
};

export const expireRun = (prev: RunState, now: number): RunState => {
  const s = structuredClone(prev);
  if (s.status === 'active') {
    s.status = 'expired';
    s.endedAt = now;
    s.log.push({ text: 'The lair closed before you finished. This run was sealed.', tone: 'bad' });
  }
  return s;
};

// ---------------------------------------------------------------------------
// Scoring
// ---------------------------------------------------------------------------

export const vitalityBonus = (s: RunState): number =>
  s.tally.completed && s.hero.maxHp > 0
    ? Math.round((SCORE.vitalityMax * Math.max(0, s.hero.hp)) / s.hero.maxHp)
    : 0;

export const scoreRun = (s: RunState): ScoreBreakdown => {
  const t = s.tally;
  const lines = [
    { label: `Monsters slain x${t.normalKills}`, points: t.normalKills * SCORE.normalKill },
    { label: `Elites slain x${t.eliteKills}`, points: t.eliteKills * SCORE.eliteKill },
    { label: 'Boss defeated', points: t.bossKills * SCORE.bossKill },
    { label: 'Secret passage found', points: t.secret ? SCORE.secret : 0 },
    { label: `Treasures collected x${t.treasures}`, points: t.treasures * SCORE.treasure },
    { label: 'Lair completed', points: t.completed ? SCORE.completion : 0 },
    { label: 'Vitality bonus (remaining HP)', points: vitalityBonus(s) },
  ];
  return { lines, total: lines.reduce((sum, l) => sum + l.points, 0) };
};

/** Run duration in milliseconds as measured by server timestamps. */
export const runDurationMs = (s: RunState, now: number): number =>
  Math.max(0, (s.endedAt ?? now) - s.startedAt);

// ---------------------------------------------------------------------------
// View (sanitized for the client)
// ---------------------------------------------------------------------------

const intentView = (s: RunState, e: EnemyState): IntentView => {
  const move = moveDef(e.id, e.intent);
  let power = move.power;
  let hint = move.hint;
  if (move.steal && s.gold > 0) {
    power = 0.5;
    hint = `Steals up to ${move.steal} of your gold.`;
  }
  return {
    name: move.name,
    icon: move.icon,
    hint,
    estimate: power > 0 ? Math.round(e.atk * power) : null,
  };
};

const upcomingMoves = (e: EnemyState, count: number): string[] => {
  const names: string[] = [];
  let index = e.patternIndex;
  let key = e.intent;
  const pattern = patternOf(e);
  for (let i = 0; i < count; i++) {
    const move = moveDef(e.id, key);
    names.push(move.name);
    if (move.followUp) {
      key = move.followUp;
    } else {
      index = (index + 1) % pattern.length;
      key = pattern[index] ?? key;
    }
  }
  return names;
};

const enemyView = (s: RunState, e: EnemyState): EnemyView => ({
  id: e.id,
  name: e.name,
  tier: e.tier,
  elite: e.elite,
  hp: Math.max(0, e.hp),
  maxHp: e.maxHp,
  atk: e.atk,
  def: e.def,
  undead: e.undead,
  statuses: e.statuses.filter((st) => st.id !== 'studied' || e.inspected),
  intent: intentView(s, e),
  inspected: e.inspected,
  details: e.inspected
    ? { pattern: upcomingMoves(e, 5), traits: MONSTERS[e.id].traits }
    : null,
});

const roomView = (s: RunState, d: DungeonConfig): RoomView => {
  const cfg = roomAt(d, s.roomIndex);
  const room = s.room;
  if (room.kind === 'combat') {
    const canEscape = cfg.type !== 'boss';
    return {
      kind: 'combat',
      enemy: room.enemy ? enemyView(s, room.enemy) : null,
      remaining: room.queue.length,
      canEscape,
      escapeCost: s.gold >= ESCAPE_GOLD ? `${ESCAPE_GOLD} gold` : '10% HP',
    };
  }
  if (room.kind === 'trap') {
    const grid = cfg.type === 'trap' ? cfg.grid : [];
    const active = s.phase === 'active';
    const cells: CellView[][] = [];
    for (let r = 0; r < TRAP_ROWS; r++) {
      const row: CellView[] = [];
      for (let c = 0; c < TRAP_COLS; c++) {
        const cell = grid[r]?.[c] ?? 'empty';
        const known = room.revealed[r]?.[c] === true || room.visited[r]?.[c] === true;
        const state: CellView['state'] =
          cell === 'pit' ? 'pit' : known ? (cell === 'empty' ? 'safe' : 'trap') : 'unknown';
        row.push({
          state,
          trap: state === 'trap' && cell !== 'pit' && cell !== 'empty' ? cell : null,
          triggered: room.triggered[r]?.[c] === true,
          visited: room.visited[r]?.[c] === true,
          reachable:
            active &&
            r === room.row + 1 &&
            (room.row < 0 || Math.abs(c - room.col) <= 1) &&
            cell !== 'pit',
        });
      }
      cells.push(row);
    }
    let danger: number | null = null;
    if (active && room.row + 1 < TRAP_ROWS) {
      danger = 0;
      for (let c = 0; c < TRAP_COLS; c++) {
        if (room.row >= 0 && Math.abs(c - room.col) > 1) continue;
        const cell = grid[room.row + 1]?.[c];
        if (cell && cell !== 'empty' && cell !== 'pit') danger++;
      }
    }
    return { kind: 'trap', row: room.row, col: room.col, cells, danger };
  }
  const chests = cfg.type === 'treasure' ? cfg.chests : [];
  return {
    kind: 'treasure',
    opened: room.opened,
    chests: chests.map((chest, index) => ({
      index,
      sealed: chest.sealed,
      reward:
        !chest.sealed || room.revealedSealed || room.opened === index ? chest.reward : null,
      opened: room.opened === index,
    })),
  };
};

export const toView = (
  s: RunState,
  d: DungeonConfig,
  meta: { dmUsername: string | null }
): RunView => {
  const { phoenixUsed, ...hero } = s.hero;
  return {
    runId: s.runId,
    mode: s.mode,
    status: s.status,
    turn: s.turn,
    classId: s.classId,
    day: s.day,
    startedAt: s.startedAt,
    endedAt: s.endedAt,
    dungeon: {
      name: d.name,
      theme: d.theme,
      difficulty: d.difficulty,
      rooms: d.rooms.map((r) => r.type),
      dmUsername: meta.dmUsername,
    },
    hero: {
      ...hero,
      hp: Math.max(0, hero.hp),
      statuses: hero.statuses.map((st) => ({ ...st })),
      artifacts: [...hero.artifacts],
      phoenixReady: hero.artifacts.includes('phoenixFeather') && !phoenixUsed,
    },
    inventory: CONSUMABLE_IDS.filter((id) => qty(s, id) > 0).map((id) => ({
      id,
      qty: qty(s, id),
    })),
    gold: s.gold,
    insight: s.insight,
    roomIndex: s.roomIndex,
    phase: s.phase,
    room: roomView(s, d),
    searched: s.searched[s.roomIndex] === true,
    clue:
      d.secret !== null && d.secret.roomIndex === s.roomIndex && !s.secretFound,
    secretFound: s.secretFound,
    score: scoreRun(s),
    stats: { ...s.stats },
    log: s.log.slice(-VIEW_LOG),
    actions: availableActions(s, d),
  };
};
