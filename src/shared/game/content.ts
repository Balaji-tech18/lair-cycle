import type {
  ArtifactId,
  ClassId,
  ConsumableId,
  DifficultyId,
  EquipmentId,
  IntentIcon,
  ItemId,
  MonsterId,
  MonsterTier,
  RatingId,
  RewardId,
  RoomType,
  ThemeId,
  TrapId,
} from './types.ts';

// ---------------------------------------------------------------------------
// Rules and limits
// ---------------------------------------------------------------------------

export const BUDGET = 1000;
export const ROOM_COUNT = 5;
export const TRAP_ROWS = 4;
export const TRAP_COLS = 3;
export const MAX_ENCOUNTER_MONSTERS = 3;
export const MAX_TRAPS = 6;
export const MAX_PITS = 4;
export const MAX_CHESTS = 3;
export const MAX_SEALED_CHESTS = 1;
export const MAX_ARTIFACTS = 1;
export const MAX_DM_GOLD = 400;
export const SECRET_COST = 40;
export const BASE_INSIGHT = 3;
export const ESCAPE_GOLD = 25;
export const ROOM_MP_REGEN = 5;
export const DEFEND_MP = 6;
export const NAME_MIN = 3;
export const NAME_MAX = 40;
export const DESCRIPTION_MAX = 160;
/** Minimum share of simulated runs (best class) that must clear a dungeon. */
export const MIN_BEATABLE_WIN_RATE = 0.25;

export const SCORE = {
  normalKill: 50,
  eliteKill: 100,
  bossKill: 300,
  secret: 100,
  treasure: 20,
  completion: 250,
  vitalityMax: 200,
};

/** Rooms in their default (canonical) order. The boss room must always be last. */
export const DEFAULT_ROOM_ORDER: RoomType[] = [
  'encounter',
  'trap',
  'treasure',
  'elite',
  'boss',
];

export const ROOM_INFO: Record<
  RoomType,
  { name: string; short: string; desc: string }
> = {
  encounter: {
    name: 'Monster Den',
    short: 'Den',
    desc: 'One to three monsters fought one after another.',
  },
  trap: {
    name: 'Trap Gauntlet',
    short: 'Traps',
    desc: 'A 3x4 floor of pressure plates. Cross it without stepping on hidden traps.',
  },
  treasure: {
    name: 'Treasury',
    short: 'Loot',
    desc: 'Up to three chests. The adventurer may open only one.',
  },
  elite: {
    name: 'Elite Sanctum',
    short: 'Elite',
    desc: 'A single empowered elite guardian.',
  },
  boss: {
    name: 'Throne of the Boss',
    short: 'Boss',
    desc: 'The final boss stands between the adventurer and the exit.',
  },
};

// ---------------------------------------------------------------------------
// Classes
// ---------------------------------------------------------------------------

export type ClassDef = {
  id: ClassId;
  name: string;
  tagline: string;
  hp: number;
  mp: number;
  atk: number;
  def: number;
  mag: number;
  crit: number;
  critMult: number;
  dodge: number;
  insightBonus: number;
  trapReduction: number;
  undeadBonus: number;
  mpRegen: number;
  /** MP gained whenever an enemy attack lands. */
  rageOnHit: number;
  basic: { name: string; element: 'phys' | 'arcane' };
  ability: {
    name: string;
    cost: number;
    desc: string;
    trapName: string;
    trapDesc: string;
  };
  passive: string;
  start: Partial<Record<ConsumableId, number>>;
};

export const CLASSES: Record<ClassId, ClassDef> = {
  warrior: {
    id: 'warrior',
    name: 'Warrior',
    tagline: 'An unbreakable wall of steel.',
    hp: 130,
    mp: 30,
    atk: 15,
    def: 8,
    mag: 2,
    crit: 0.05,
    critMult: 1.8,
    dodge: 0,
    insightBonus: 0,
    trapReduction: 0.3,
    undeadBonus: 0,
    mpRegen: 0,
    rageOnHit: 3,
    basic: { name: 'Sword Slash', element: 'phys' },
    ability: {
      name: 'Shield Wall',
      cost: 10,
      desc: 'Block 70% of damage for the next 2 enemy turns. Your next attack deals +75%.',
      trapName: 'Brace',
      trapDesc: 'Raise your shield: the next trap you trigger deals no damage.',
    },
    passive: 'Battle Rage: gain 3 MP whenever an enemy hits you. Iron Skin: traps deal 30% less damage.',
    start: { hpPotion: 2 },
  },
  rogue: {
    id: 'rogue',
    name: 'Rogue',
    tagline: 'Strikes from the shadows.',
    hp: 95,
    mp: 30,
    atk: 14,
    def: 4,
    mag: 2,
    crit: 0.3,
    critMult: 2,
    dodge: 0.12,
    insightBonus: 2,
    trapReduction: 0,
    undeadBonus: 0,
    mpRegen: 0,
    rageOnHit: 0,
    basic: { name: 'Dagger Strike', element: 'phys' },
    ability: {
      name: 'Shadow Strike',
      cost: 12,
      desc: 'A guaranteed critical strike that ignores armor.',
      trapName: 'Shadowstep',
      trapDesc: 'Slip ahead unseen and reveal the next row of plates.',
    },
    passive: 'Trap Sense: +2 lanterns. Agile: 12% chance to dodge attacks.',
    start: { hpPotion: 2, smokeBomb: 1 },
  },
  mage: {
    id: 'mage',
    name: 'Mage',
    tagline: 'Raw arcane power, fragile body.',
    hp: 75,
    mp: 60,
    atk: 5,
    def: 3,
    mag: 18,
    crit: 0.08,
    critMult: 1.8,
    dodge: 0,
    insightBonus: 0,
    trapReduction: 0,
    undeadBonus: 0,
    mpRegen: 3,
    rageOnHit: 0,
    basic: { name: 'Arcane Bolt', element: 'arcane' },
    ability: {
      name: 'Arcane Blast',
      cost: 15,
      desc: 'Deal 2x magic damage that ignores armor.',
      trapName: 'Arcane Sight',
      trapDesc: 'Reveal the next two rows of plates.',
    },
    passive: 'Mana Flow: regain 3 MP every combat turn. Arcane Bolts use magic power and pierce half of armor.',
    start: { hpPotion: 1, mpPotion: 2 },
  },
  cleric: {
    id: 'cleric',
    name: 'Cleric',
    tagline: 'Faith that mends and smites.',
    hp: 105,
    mp: 45,
    atk: 12,
    def: 6,
    mag: 13,
    crit: 0.05,
    critMult: 1.8,
    dodge: 0,
    insightBonus: 0,
    trapReduction: 0,
    undeadBonus: 0.5,
    mpRegen: 0,
    rageOnHit: 0,
    basic: { name: 'Mace Blow', element: 'phys' },
    ability: {
      name: 'Divine Heal',
      cost: 15,
      desc: 'Restore 30% HP, cleanse poison, burns and weakness, and smite the foe with holy light.',
      trapName: 'Divine Heal',
      trapDesc: 'Restore 30% HP and cleanse poison.',
    },
    passive: 'Holy Wrath: +50% damage against undead.',
    start: { hpPotion: 1, mpPotion: 1 },
  },
};

export const CLASS_IDS: ClassId[] = ['warrior', 'rogue', 'mage', 'cleric'];

// ---------------------------------------------------------------------------
// Monsters
// ---------------------------------------------------------------------------

export type MoveDef = {
  name: string;
  icon: IntentIcon;
  hint: string;
  /** Damage multiplier on ATK. 0 = no direct damage. */
  power: number;
  heavy?: boolean;
  pierce?: boolean;
  windup?: boolean;
  /** Move scheduled right after this one (wind-ups always lead into their heavy attack). */
  followUp?: string;
  /** Move used instead when the monster is above 70% HP (for healing moves). */
  substitute?: string;
  guard?: number;
  mirror?: number;
  healPct?: number;
  lifesteal?: number;
  mpDrain?: number;
  weak?: number;
  poison?: { dmg: number; turns: number };
  burn?: { dmg: number; turns: number };
  steal?: number;
};

export type MonsterDef = {
  id: MonsterId;
  name: string;
  eliteName: string;
  tier: MonsterTier;
  cost: number;
  eliteCost: number;
  hp: number;
  atk: number;
  def: number;
  gold: number;
  undead: boolean;
  rating: number;
  lore: string;
  traits: string[];
  moves: Record<string, MoveDef>;
  pattern: string[];
  enragedPattern?: string[];
  enrageAtkMult?: number;
  enrageDefBonus?: number;
};

const attack = (name: string, hint = 'A basic attack.'): MoveDef => ({
  name,
  icon: 'sword',
  hint,
  power: 1,
});

export const MONSTERS: Record<MonsterId, MonsterDef> = {
  goblin: {
    id: 'goblin',
    name: 'Goblin',
    eliteName: 'Goblin Boss',
    tier: 'normal',
    cost: 75,
    eliteCost: 0,
    hp: 32,
    atk: 8,
    def: 2,
    gold: 15,
    undead: false,
    rating: 1,
    lore: 'A sneaky scavenger with sticky fingers.',
    traits: ['Dirty Trick steals 15 gold (returned when it dies). With no gold to steal, it hits harder instead.'],
    moves: {
      stab: attack('Stab'),
      trick: {
        name: 'Dirty Trick',
        icon: 'steal',
        hint: 'Steals gold, or hits harder if you have none.',
        power: 1.3,
        steal: 15,
      },
    },
    pattern: ['stab', 'stab', 'trick'],
  },
  skeleton: {
    id: 'skeleton',
    name: 'Skeleton Warrior',
    eliteName: 'Skeleton Champion',
    tier: 'normal',
    cost: 100,
    eliteCost: 0,
    hp: 38,
    atk: 10,
    def: 5,
    gold: 20,
    undead: true,
    rating: 2,
    lore: 'Bones bound by an old oath to guard these halls.',
    traits: [
      'Undead.',
      'Reassemble: the first time it falls it rises again with 40% HP, unless destroyed by holy, arcane blast or fire damage.',
    ],
    moves: {
      slash: attack('Rusty Slash'),
      guard: {
        name: 'Bone Guard',
        icon: 'shield',
        hint: 'Raises its shield: your next hit deals 50% less.',
        power: 0,
        guard: 0.5,
      },
      cleave: {
        name: 'Cleave',
        icon: 'sword',
        hint: 'A wide, strong swing.',
        power: 1.4,
      },
    },
    pattern: ['slash', 'guard', 'cleave'],
  },
  spider: {
    id: 'spider',
    name: 'Cave Spider',
    eliteName: 'Broodmother',
    tier: 'normal',
    cost: 85,
    eliteCost: 0,
    hp: 34,
    atk: 9,
    def: 3,
    gold: 15,
    undead: false,
    rating: 2,
    lore: 'It drops from the ceiling without a sound.',
    traits: ['Venom Fang poisons you for 3 turns.', 'Web Spit weakens your attacks for 2 turns.'],
    moves: {
      bite: attack('Bite'),
      venom: {
        name: 'Venom Fang',
        icon: 'poison',
        hint: 'Poisons you: 4 damage per turn for 3 turns.',
        power: 0.6,
        poison: { dmg: 4, turns: 3 },
      },
      web: {
        name: 'Web Spit',
        icon: 'debuff',
        hint: 'Weakens you: -25% damage for 2 turns.',
        power: 0,
        weak: 2,
      },
    },
    pattern: ['bite', 'venom', 'bite', 'web'],
  },
  orc: {
    id: 'orc',
    name: 'Orc Brute',
    eliteName: 'Orc Warchief',
    tier: 'strong',
    cost: 150,
    eliteCost: 190,
    hp: 66,
    atk: 13,
    def: 6,
    gold: 30,
    undead: false,
    rating: 3,
    lore: 'All muscle, no patience.',
    traits: ['Telegraphs a Crushing Blow: Defend to cut it by 75%.'],
    moves: {
      club: attack('Club'),
      windup: {
        name: 'Raises its club',
        icon: 'windup',
        hint: 'Winding up. A Crushing Blow comes next turn.',
        power: 0,
        windup: true,
        followUp: 'smash',
      },
      smash: {
        name: 'CRUSHING BLOW',
        icon: 'heavy',
        hint: 'A massive hit. Defend or raise a Shield Wall!',
        power: 2.2,
        heavy: true,
      },
    },
    pattern: ['club', 'windup'],
  },
  darkMage: {
    id: 'darkMage',
    name: 'Dark Mage',
    eliteName: 'Dark Archmage',
    tier: 'strong',
    cost: 160,
    eliteCost: 200,
    hp: 50,
    atk: 13,
    def: 3,
    gold: 35,
    undead: false,
    rating: 3,
    lore: 'A scholar who read one forbidden book too many.',
    traits: ['Shadow Bolts ignore armor.', 'Hex weakens you.', 'Dark Mend heals itself when wounded.'],
    moves: {
      bolt: {
        name: 'Shadow Bolt',
        icon: 'sword',
        hint: 'Magic that ignores armor.',
        power: 1,
        pierce: true,
      },
      hex: {
        name: 'Hex',
        icon: 'debuff',
        hint: 'Weakens you for 2 turns.',
        power: 0.5,
        pierce: true,
        weak: 2,
      },
      mend: {
        name: 'Dark Mend',
        icon: 'heal',
        hint: 'Heals 20% of its HP.',
        power: 0,
        healPct: 0.2,
        substitute: 'bolt',
      },
    },
    pattern: ['bolt', 'hex', 'bolt', 'mend'],
  },
  guardian: {
    id: 'guardian',
    name: 'Elite Guardian',
    eliteName: 'Elite Guardian',
    tier: 'elite',
    cost: 200,
    eliteCost: 200,
    hp: 100,
    atk: 14,
    def: 9,
    gold: 60,
    undead: false,
    rating: 4,
    lore: 'An animated suit of temple armor that never tires.',
    traits: [
      'Stone Aegis cuts your next hit by 60%: use that turn to heal or defend.',
      'Telegraphs JUDGMENT: Defend!',
    ],
    moves: {
      strike: attack('Halberd Strike'),
      aegis: {
        name: 'Stone Aegis',
        icon: 'shield',
        hint: 'Your next hit deals 60% less.',
        power: 0,
        guard: 0.6,
      },
      windup: {
        name: 'Gathers judgment',
        icon: 'windup',
        hint: 'Winding up. JUDGMENT comes next turn.',
        power: 0,
        windup: true,
        followUp: 'judgment',
      },
      judgment: {
        name: 'JUDGMENT',
        icon: 'heavy',
        hint: 'A devastating blow. Defend!',
        power: 2,
        heavy: true,
      },
    },
    pattern: ['strike', 'aegis', 'strike', 'windup'],
  },
  boneTyrant: {
    id: 'boneTyrant',
    name: 'The Bone Tyrant',
    eliteName: 'The Bone Tyrant',
    tier: 'boss',
    cost: 280,
    eliteCost: 280,
    hp: 175,
    atk: 15,
    def: 7,
    gold: 100,
    undead: true,
    rating: 5,
    lore: 'A lich-king who refuses to stay buried.',
    traits: [
      'Undead.',
      'Soul Drain heals it for half the damage dealt.',
      'Telegraphs DOOM: Defend!',
      'Enrages below 50% HP.',
    ],
    moves: {
      scythe: attack('Scythe'),
      drain: {
        name: 'Soul Drain',
        icon: 'drain',
        hint: 'Heals itself for half the damage dealt.',
        power: 1.1,
        lifesteal: 0.4,
      },
      chill: {
        name: 'Grave Chill',
        icon: 'debuff',
        hint: 'Weakens you and drains 10 MP.',
        power: 0,
        weak: 2,
        mpDrain: 10,
      },
      windup: {
        name: 'Chants a death rite',
        icon: 'windup',
        hint: 'Winding up. DOOM comes next turn.',
        power: 0,
        windup: true,
        followUp: 'doom',
      },
      doom: {
        name: 'DOOM',
        icon: 'heavy',
        hint: 'Certain death for the unprepared. Defend!',
        power: 2.6,
        heavy: true,
      },
    },
    pattern: ['scythe', 'drain', 'chill', 'windup'],
    enragedPattern: ['drain', 'scythe', 'windup'],
    enrageAtkMult: 1.2,
    enrageDefBonus: 0,
  },
  infernalWyrm: {
    id: 'infernalWyrm',
    name: 'The Infernal Wyrm',
    eliteName: 'The Infernal Wyrm',
    tier: 'boss',
    cost: 300,
    eliteCost: 300,
    hp: 165,
    atk: 15,
    def: 6,
    gold: 110,
    undead: false,
    rating: 5,
    lore: 'Its breath turned the caverns to glass.',
    traits: [
      'Inhales before INFERNO: Defend, then expect burns.',
      'Enrages below 50% HP: molten scales add armor.',
    ],
    moves: {
      claw: attack('Rending Claw'),
      tail: {
        name: 'Tail Sweep',
        icon: 'sword',
        hint: 'A heavy sweep of its tail.',
        power: 1.2,
      },
      inhale: {
        name: 'Inhales deeply',
        icon: 'windup',
        hint: 'Winding up. INFERNO comes next turn.',
        power: 0,
        windup: true,
        followUp: 'inferno',
      },
      inferno: {
        name: 'INFERNO',
        icon: 'heavy',
        hint: 'Scorching breath that also burns. Defend!',
        power: 2,
        heavy: true,
        burn: { dmg: 4, turns: 2 },
      },
    },
    pattern: ['claw', 'tail', 'inhale'],
    enragedPattern: ['tail', 'claw', 'inhale'],
    enrageAtkMult: 1.1,
    enrageDefBonus: 2,
  },
  voidArchon: {
    id: 'voidArchon',
    name: 'The Void Archon',
    eliteName: 'The Void Archon',
    tier: 'boss',
    cost: 260,
    eliteCost: 260,
    hp: 185,
    atk: 17,
    def: 5,
    gold: 90,
    undead: false,
    rating: 5,
    lore: 'A shard of the space between stars.',
    traits: [
      'Void Lance ignores armor.',
      'Void Mirror reflects 60% of your next attack back at you: do not attack into it.',
      'Telegraphs CATACLYSM: Defend!',
      'Enrages below 50% HP.',
    ],
    moves: {
      lance: {
        name: 'Void Lance',
        icon: 'sword',
        hint: 'Ignores armor.',
        power: 1,
        pierce: true,
      },
      mirror: {
        name: 'Void Mirror',
        icon: 'mirror',
        hint: 'Reflects 60% of your next attack back at you.',
        power: 0,
        mirror: 0.6,
      },
      siphon: {
        name: 'Mind Siphon',
        icon: 'drain',
        hint: 'Drains 15 MP and stings.',
        power: 0.6,
        pierce: true,
        mpDrain: 15,
      },
      gather: {
        name: 'Gathers the void',
        icon: 'windup',
        hint: 'Winding up. CATACLYSM comes next turn.',
        power: 0,
        windup: true,
        followUp: 'cataclysm',
      },
      cataclysm: {
        name: 'CATACLYSM',
        icon: 'heavy',
        hint: 'Reality tears open. Defend!',
        power: 2.5,
        heavy: true,
        pierce: true,
      },
    },
    pattern: ['lance', 'mirror', 'siphon', 'gather'],
    enragedPattern: ['lance', 'gather', 'mirror'],
    enrageAtkMult: 1.2,
    enrageDefBonus: 0,
  },
};

export const ENCOUNTER_MONSTERS: MonsterId[] = [
  'goblin',
  'skeleton',
  'spider',
  'orc',
  'darkMage',
];
export const ELITE_MONSTERS: MonsterId[] = ['orc', 'darkMage', 'guardian'];
export const BOSS_MONSTERS: MonsterId[] = [
  'boneTyrant',
  'infernalWyrm',
  'voidArchon',
];
export const ALL_MONSTERS: MonsterId[] = [
  'goblin',
  'skeleton',
  'spider',
  'orc',
  'darkMage',
  'guardian',
  'boneTyrant',
  'infernalWyrm',
  'voidArchon',
];

/** Multipliers applied when a strong monster is placed in the elite room. */
export const ELITE_SCALING = { hp: 1.4, atk: 1.15, gold: 1.5 };

// ---------------------------------------------------------------------------
// Difficulty
// ---------------------------------------------------------------------------

export const DIFFICULTIES: Record<
  DifficultyId,
  { name: string; mult: number; skulls: number; desc: string }
> = {
  novice: {
    name: 'Novice',
    mult: 0.85,
    skulls: 1,
    desc: 'Monsters and traps are 15% weaker.',
  },
  adept: {
    name: 'Adept',
    mult: 1,
    skulls: 2,
    desc: 'The standard challenge.',
  },
  veteran: {
    name: 'Veteran',
    mult: 1.12,
    skulls: 3,
    desc: 'Monsters and traps are 12% stronger.',
  },
  nightmare: {
    name: 'Nightmare',
    mult: 1.25,
    skulls: 4,
    desc: 'Monsters and traps are 25% stronger.',
  },
};

export const DIFFICULTY_IDS: DifficultyId[] = [
  'novice',
  'adept',
  'veteran',
  'nightmare',
];

// ---------------------------------------------------------------------------
// Traps
// ---------------------------------------------------------------------------

export type TrapDef = {
  id: TrapId;
  name: string;
  cost: number;
  dmg: number;
  poison?: { dmg: number; turns: number };
  mpDrain?: number;
  desc: string;
};

export const TRAPS: Record<TrapId, TrapDef> = {
  spikes: {
    id: 'spikes',
    name: 'Spike Plate',
    cost: 60,
    dmg: 14,
    desc: 'Iron spikes burst from the floor: 14 damage.',
  },
  darts: {
    id: 'darts',
    name: 'Poison Darts',
    cost: 70,
    dmg: 6,
    poison: { dmg: 3, turns: 4 },
    desc: '6 damage and poison (3 per step/turn for 4 turns).',
  },
  flame: {
    id: 'flame',
    name: 'Flame Vent',
    cost: 90,
    dmg: 20,
    desc: 'A jet of fire: 20 damage.',
  },
  rocks: {
    id: 'rocks',
    name: 'Falling Rocks',
    cost: 80,
    dmg: 16,
    desc: 'The ceiling gives way: 16 damage.',
  },
  rune: {
    id: 'rune',
    name: 'Arcane Rune',
    cost: 100,
    dmg: 10,
    mpDrain: 15,
    desc: '10 damage and drains 15 MP.',
  },
};

export const TRAP_IDS: TrapId[] = ['spikes', 'darts', 'flame', 'rocks', 'rune'];
export const PIT_COST = 30;

// ---------------------------------------------------------------------------
// Items and rewards
// ---------------------------------------------------------------------------

export type ItemDef = {
  id: ItemId;
  name: string;
  kind: 'consumable' | 'weapon' | 'shield' | 'artifact';
  desc: string;
  atk?: number;
  mag?: number;
  def?: number;
};

export const ITEMS: Record<ItemId, ItemDef> = {
  hpPotion: {
    id: 'hpPotion',
    name: 'Health Potion',
    kind: 'consumable',
    desc: 'Restore 45 HP and cure poison.',
  },
  mpPotion: {
    id: 'mpPotion',
    name: 'Mana Potion',
    kind: 'consumable',
    desc: 'Restore 30 MP.',
  },
  elixir: {
    id: 'elixir',
    name: 'Elixir',
    kind: 'consumable',
    desc: 'Fully restore HP and MP and cleanse all ailments.',
  },
  fireBomb: {
    id: 'fireBomb',
    name: 'Fire Bomb',
    kind: 'consumable',
    desc: 'Hurl it for 30 fire damage that ignores armor.',
  },
  smokeBomb: {
    id: 'smokeBomb',
    name: 'Smoke Bomb',
    kind: 'consumable',
    desc: 'Escape a non-boss fight for free.',
  },
  runedBlade: {
    id: 'runedBlade',
    name: 'Runed Blade',
    kind: 'weapon',
    desc: '+4 attack.',
    atk: 4,
  },
  emberStaff: {
    id: 'emberStaff',
    name: 'Staff of Embers',
    kind: 'weapon',
    desc: '+5 magic power.',
    mag: 5,
  },
  oakBuckler: {
    id: 'oakBuckler',
    name: 'Oak Buckler',
    kind: 'shield',
    desc: '+2 defense.',
    def: 2,
  },
  towerShield: {
    id: 'towerShield',
    name: 'Tower Shield',
    kind: 'shield',
    desc: '+4 defense.',
    def: 4,
  },
  phoenixFeather: {
    id: 'phoenixFeather',
    name: 'Phoenix Feather',
    kind: 'artifact',
    desc: 'Rare artifact. The first time you fall, rise again with 40% HP.',
  },
  amuletOfVigor: {
    id: 'amuletOfVigor',
    name: 'Amulet of Vigor',
    kind: 'artifact',
    desc: 'Rare artifact. +25 max HP and heals 25 HP.',
  },
  dragonscaleCharm: {
    id: 'dragonscaleCharm',
    name: 'Dragonscale Charm',
    kind: 'artifact',
    desc: 'Rare artifact. Elite and boss attacks deal 25% less damage.',
  },
};

export const CONSUMABLE_IDS: ConsumableId[] = [
  'hpPotion',
  'mpPotion',
  'elixir',
  'fireBomb',
  'smokeBomb',
];

export const HP_POTION_HEAL = 45;
export const MP_POTION_RESTORE = 30;
export const FIRE_BOMB_DAMAGE = 30;

export type RewardDef = {
  id: RewardId;
  name: string;
  cost: number;
  gold: number;
  item: ItemId | null;
  qty: number;
  artifact: boolean;
  secretAllowed: boolean;
  desc: string;
};

export const REWARDS: Record<RewardId, RewardDef> = {
  goldSmall: {
    id: 'goldSmall',
    name: 'Gold Pouch',
    cost: 30,
    gold: 60,
    item: null,
    qty: 0,
    artifact: false,
    secretAllowed: true,
    desc: '60 gold coins.',
  },
  goldLarge: {
    id: 'goldLarge',
    name: 'Gold Hoard',
    cost: 70,
    gold: 140,
    item: null,
    qty: 0,
    artifact: false,
    secretAllowed: true,
    desc: '140 gold coins.',
  },
  hpPotions: {
    id: 'hpPotions',
    name: '2 Health Potions',
    cost: 45,
    gold: 0,
    item: 'hpPotion',
    qty: 2,
    artifact: false,
    secretAllowed: true,
    desc: 'Two potions that restore 45 HP each.',
  },
  mpPotions: {
    id: 'mpPotions',
    name: '2 Mana Potions',
    cost: 40,
    gold: 0,
    item: 'mpPotion',
    qty: 2,
    artifact: false,
    secretAllowed: true,
    desc: 'Two potions that restore 30 MP each.',
  },
  elixir: {
    id: 'elixir',
    name: 'Elixir',
    cost: 55,
    gold: 0,
    item: 'elixir',
    qty: 1,
    artifact: false,
    secretAllowed: true,
    desc: 'Full HP and MP restore.',
  },
  fireBombs: {
    id: 'fireBombs',
    name: '2 Fire Bombs',
    cost: 50,
    gold: 0,
    item: 'fireBomb',
    qty: 2,
    artifact: false,
    secretAllowed: true,
    desc: '30 armor-piercing fire damage each.',
  },
  smokeBomb: {
    id: 'smokeBomb',
    name: 'Smoke Bomb',
    cost: 25,
    gold: 0,
    item: 'smokeBomb',
    qty: 1,
    artifact: false,
    secretAllowed: false,
    desc: 'A free escape from a non-boss fight.',
  },
  runedBlade: {
    id: 'runedBlade',
    name: 'Runed Blade',
    cost: 70,
    gold: 0,
    item: 'runedBlade',
    qty: 1,
    artifact: false,
    secretAllowed: false,
    desc: 'Weapon: +4 attack.',
  },
  emberStaff: {
    id: 'emberStaff',
    name: 'Staff of Embers',
    cost: 70,
    gold: 0,
    item: 'emberStaff',
    qty: 1,
    artifact: false,
    secretAllowed: false,
    desc: 'Weapon: +5 magic power.',
  },
  oakBuckler: {
    id: 'oakBuckler',
    name: 'Oak Buckler',
    cost: 40,
    gold: 0,
    item: 'oakBuckler',
    qty: 1,
    artifact: false,
    secretAllowed: false,
    desc: 'Shield: +2 defense.',
  },
  towerShield: {
    id: 'towerShield',
    name: 'Tower Shield',
    cost: 70,
    gold: 0,
    item: 'towerShield',
    qty: 1,
    artifact: false,
    secretAllowed: false,
    desc: 'Shield: +4 defense.',
  },
  phoenixFeather: {
    id: 'phoenixFeather',
    name: 'Phoenix Feather',
    cost: 140,
    gold: 0,
    item: 'phoenixFeather',
    qty: 1,
    artifact: true,
    secretAllowed: false,
    desc: 'Rare artifact: revive once with 40% HP.',
  },
  amuletOfVigor: {
    id: 'amuletOfVigor',
    name: 'Amulet of Vigor',
    cost: 100,
    gold: 0,
    item: 'amuletOfVigor',
    qty: 1,
    artifact: true,
    secretAllowed: false,
    desc: 'Rare artifact: +25 max HP.',
  },
  dragonscaleCharm: {
    id: 'dragonscaleCharm',
    name: 'Dragonscale Charm',
    cost: 110,
    gold: 0,
    item: 'dragonscaleCharm',
    qty: 1,
    artifact: true,
    secretAllowed: false,
    desc: 'Rare artifact: -25% damage from elites and bosses.',
  },
};

export const REWARD_IDS: RewardId[] = [
  'goldSmall',
  'goldLarge',
  'hpPotions',
  'mpPotions',
  'elixir',
  'fireBombs',
  'smokeBomb',
  'runedBlade',
  'emberStaff',
  'oakBuckler',
  'towerShield',
  'phoenixFeather',
  'amuletOfVigor',
  'dragonscaleCharm',
];

export const SECRET_REWARD_IDS: RewardId[] = REWARD_IDS.filter(
  (id) => REWARDS[id].secretAllowed
);

export const isArtifact = (id: ItemId): id is ArtifactId =>
  ITEMS[id].kind === 'artifact';
export const isEquipment = (id: ItemId): id is EquipmentId =>
  ITEMS[id].kind === 'weapon' || ITEMS[id].kind === 'shield';
export const isConsumable = (id: ItemId): id is ConsumableId =>
  ITEMS[id].kind === 'consumable';

/** Boss bounty options (gold) and their budget cost. */
export const BOUNTIES: { gold: number; cost: number }[] = [
  { gold: 50, cost: 0 },
  { gold: 100, cost: 20 },
  { gold: 150, cost: 40 },
  { gold: 200, cost: 60 },
];

// ---------------------------------------------------------------------------
// Themes
// ---------------------------------------------------------------------------

export const THEMES: Record<ThemeId, { name: string; blurb: string }> = {
  crypt: {
    name: 'Forgotten Crypt',
    blurb: 'Dust, bones and candlelight.',
  },
  forest: {
    name: 'Haunted Forest',
    blurb: 'Twisted roots and whispering fog.',
  },
  volcano: {
    name: 'Volcanic Caverns',
    blurb: 'Rivers of magma and choking ash.',
  },
  frozen: {
    name: 'Frozen Fortress',
    blurb: 'Ice-bound halls of a fallen kingdom.',
  },
  temple: {
    name: 'Ancient Temple',
    blurb: 'Golden idols and patient traps.',
  },
  shadow: {
    name: 'Shadow Realm',
    blurb: 'Where light goes to die.',
  },
};

export const THEME_IDS: ThemeId[] = [
  'crypt',
  'forest',
  'volcano',
  'frozen',
  'temple',
  'shadow',
];

// ---------------------------------------------------------------------------
// Community ratings and Dungeon Master titles
// ---------------------------------------------------------------------------

export const RATINGS: Record<RatingId, { name: string }> = {
  easy: { name: 'Easy' },
  balanced: { name: 'Balanced' },
  brutal: { name: 'Brutal' },
  impossible: { name: 'Impossible' },
};

export const RATING_IDS: RatingId[] = [
  'easy',
  'balanced',
  'brutal',
  'impossible',
];
