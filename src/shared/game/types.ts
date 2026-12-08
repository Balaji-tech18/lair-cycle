// Core data types shared by the server (authoritative engine) and the client (rendering, editor).

export type ClassId = 'warrior' | 'rogue' | 'mage' | 'cleric';

export type MonsterId =
  | 'goblin'
  | 'skeleton'
  | 'spider'
  | 'orc'
  | 'darkMage'
  | 'guardian'
  | 'boneTyrant'
  | 'infernalWyrm'
  | 'voidArchon';

export type MonsterTier = 'normal' | 'strong' | 'elite' | 'boss';

export type ThemeId =
  | 'crypt'
  | 'forest'
  | 'volcano'
  | 'frozen'
  | 'temple'
  | 'shadow';

export type DifficultyId = 'novice' | 'adept' | 'veteran' | 'nightmare';

export type RoomType = 'encounter' | 'trap' | 'treasure' | 'elite' | 'boss';

export type TrapId = 'spikes' | 'darts' | 'flame' | 'rocks' | 'rune';

/** Content of one trap-room floor plate. */
export type CellId = TrapId | 'pit' | 'empty';

export type ConsumableId =
  | 'hpPotion'
  | 'mpPotion'
  | 'elixir'
  | 'fireBomb'
  | 'smokeBomb';

export type EquipmentId =
  | 'runedBlade'
  | 'emberStaff'
  | 'oakBuckler'
  | 'towerShield';

export type ArtifactId = 'phoenixFeather' | 'amuletOfVigor' | 'dragonscaleCharm';

export type ItemId = ConsumableId | EquipmentId | ArtifactId;

export type RewardId =
  | 'goldSmall'
  | 'goldLarge'
  | 'hpPotions'
  | 'mpPotions'
  | 'elixir'
  | 'fireBombs'
  | 'smokeBomb'
  | 'runedBlade'
  | 'emberStaff'
  | 'oakBuckler'
  | 'towerShield'
  | 'phoenixFeather'
  | 'amuletOfVigor'
  | 'dragonscaleCharm';

export type RatingId = 'easy' | 'balanced' | 'brutal' | 'impossible';

export type TitleId = 'architect' | 'merciless' | 'treasureLord' | 'mastermind';

// ---------------------------------------------------------------------------
// Dungeon configuration (what a Dungeon Master builds)
// ---------------------------------------------------------------------------

export type EncounterRoom = { type: 'encounter'; monsters: MonsterId[] };
/** 4 rows x 3 columns. Row 0 is next to the entrance, row 3 next to the exit. */
export type TrapRoom = { type: 'trap'; grid: CellId[][] };
export type Chest = { reward: RewardId; sealed: boolean };
export type TreasureRoom = { type: 'treasure'; chests: Chest[] };
export type EliteRoom = { type: 'elite'; monster: MonsterId };
export type BossRoom = { type: 'boss'; boss: MonsterId; bounty: number };

export type RoomConfig =
  | EncounterRoom
  | TrapRoom
  | TreasureRoom
  | EliteRoom
  | BossRoom;

export type SecretConfig = { roomIndex: number; reward: RewardId };

export type DungeonConfig = {
  name: string;
  description: string;
  theme: ThemeId;
  difficulty: DifficultyId;
  rooms: RoomConfig[];
  secret: SecretConfig | null;
};

// ---------------------------------------------------------------------------
// Run state (server-side only; never sent to the client as-is)
// ---------------------------------------------------------------------------

export type HeroStatusId =
  | 'poison'
  | 'burn'
  | 'weak'
  | 'shieldWall'
  | 'empowered'
  | 'brace'
  | 'defending';

export type HeroStatus = { id: HeroStatusId; turns: number; power: number };

export type HeroState = {
  classId: ClassId;
  hp: number;
  maxHp: number;
  mp: number;
  maxMp: number;
  atk: number;
  def: number;
  mag: number;
  crit: number;
  critMult: number;
  dodge: number;
  statuses: HeroStatus[];
  weapon: EquipmentId | null;
  shield: EquipmentId | null;
  artifacts: ArtifactId[];
  phoenixUsed: boolean;
};

export type EnemyStatusId = 'guard' | 'mirror' | 'studied';

export type EnemyStatus = { id: EnemyStatusId; turns: number; power: number };

export type EnemyState = {
  id: MonsterId;
  name: string;
  tier: MonsterTier;
  elite: boolean;
  hp: number;
  maxHp: number;
  atk: number;
  def: number;
  gold: number;
  undead: boolean;
  patternIndex: number;
  /** Move the enemy will perform at the end of this round (shown to the player). */
  intent: string;
  /** True when `intent` is a wind-up follow-up rather than a pattern entry. */
  followUp: boolean;
  enraged: boolean;
  statuses: EnemyStatus[];
  reassembled: boolean;
  stolenGold: number;
  inspected: boolean;
};

export type CombatRuntime = {
  kind: 'combat';
  queue: MonsterId[];
  enemy: EnemyState | null;
  defeated: number;
  escaped: boolean;
  rounds: number;
};

export type TrapRuntime = {
  kind: 'trap';
  /** -1 = standing at the entrance. */
  row: number;
  col: number;
  revealed: boolean[][];
  visited: boolean[][];
  triggered: boolean[][];
};

export type TreasureRuntime = {
  kind: 'treasure';
  opened: number | null;
  revealedSealed: boolean;
};

export type RoomRuntime = CombatRuntime | TrapRuntime | TreasureRuntime;

export type RoomPhase = 'active' | 'cleared';

export type ScoreTally = {
  normalKills: number;
  eliteKills: number;
  bossKills: number;
  treasures: number;
  secret: boolean;
  completed: boolean;
};

export type RunStats = {
  trapsTriggered: number;
  damageDealt: number;
  damageTaken: number;
  potionsUsed: number;
  escapes: number;
  actions: number;
  goldEarned: number;
  abilityUses: number;
};

export type RunMode = 'scored' | 'practice' | 'preview';

export type RunStatus = 'active' | 'victory' | 'defeat' | 'expired';

export type Tone = 'info' | 'good' | 'bad' | 'loot' | 'crit' | 'boss';

export type LogLine = { text: string; tone: Tone };

export type RunState = {
  v: 1;
  runId: string;
  userId: string;
  username: string;
  mode: RunMode;
  day: string;
  dungeonRef: string;
  classId: ClassId;
  status: RunStatus;
  turn: number;
  startedAt: number;
  endedAt: number | null;
  rng: number;
  hero: HeroState;
  inventory: Partial<Record<ConsumableId, number>>;
  gold: number;
  insight: number;
  roomIndex: number;
  phase: RoomPhase;
  room: RoomRuntime;
  searched: boolean[];
  secretFound: boolean;
  tally: ScoreTally;
  stats: RunStats;
  log: LogLine[];
};

// ---------------------------------------------------------------------------
// Player actions (the only thing the client is allowed to send for a run)
// ---------------------------------------------------------------------------

export type PlayerAction =
  | { type: 'attack' }
  | { type: 'defend' }
  | { type: 'ability' }
  | { type: 'useItem'; item: ConsumableId }
  | { type: 'inspect' }
  | { type: 'escape' }
  | { type: 'step'; col: number }
  | { type: 'openChest'; index: number }
  | { type: 'search' }
  | { type: 'advance' };

export type ActionType = PlayerAction['type'];

// ---------------------------------------------------------------------------
// Events produced by the engine, used by the client to animate a turn
// ---------------------------------------------------------------------------

export type Element = 'phys' | 'arcane' | 'holy' | 'fire';

export type GameEvent =
  | { t: 'log'; text: string; tone: Tone }
  | {
      t: 'heroStrike';
      dmg: number;
      crit: boolean;
      element: Element;
      reflected: number;
    }
  | { t: 'enemyStrike'; dmg: number; heavy: boolean; dodged: boolean }
  | { t: 'heroHeal'; amount: number }
  | { t: 'heroMana'; amount: number }
  | { t: 'heroHurt'; amount: number; source: 'poison' | 'burn' | 'flee' }
  | { t: 'enemyHeal'; amount: number }
  | { t: 'enemyGuard'; kind: 'guard' | 'mirror' }
  | { t: 'enemyWindup' }
  | { t: 'enemyDebuff' }
  | { t: 'enemyDefeated'; monster: MonsterId }
  | { t: 'enemyAppears'; monster: MonsterId }
  | { t: 'enemyRevive' }
  | { t: 'enemyEnrage' }
  | { t: 'heroDefend' }
  | { t: 'ability'; classId: ClassId }
  | { t: 'item'; item: ConsumableId }
  | { t: 'inspect' }
  | { t: 'escape' }
  | { t: 'step'; row: number; col: number }
  | {
      t: 'trap';
      trap: TrapId;
      row: number;
      col: number;
      dmg: number;
      negated: boolean;
    }
  | { t: 'reveal'; cells: { row: number; col: number; cell: CellId }[] }
  | { t: 'chest'; index: number; reward: RewardId }
  | { t: 'gold'; amount: number }
  | { t: 'search'; found: boolean }
  | { t: 'roomEnter'; index: number; roomType: RoomType }
  | { t: 'roomCleared' }
  | { t: 'revive' }
  | { t: 'victory' }
  | { t: 'defeat' };

// ---------------------------------------------------------------------------
// Sanitized view sent to the client
// ---------------------------------------------------------------------------

export type IntentIcon =
  | 'sword'
  | 'heavy'
  | 'windup'
  | 'shield'
  | 'mirror'
  | 'heal'
  | 'debuff'
  | 'drain'
  | 'steal'
  | 'poison';

export type IntentView = {
  name: string;
  icon: IntentIcon;
  hint: string;
  /** Expected damage before your defenses; null when the move deals no direct damage. */
  estimate: number | null;
};

export type EnemyView = {
  id: MonsterId;
  name: string;
  tier: MonsterTier;
  elite: boolean;
  hp: number;
  maxHp: number;
  atk: number;
  def: number;
  undead: boolean;
  statuses: EnemyStatus[];
  intent: IntentView;
  inspected: boolean;
  /** Only filled in after the player spends a turn to inspect the enemy. */
  details: { pattern: string[]; traits: string[] } | null;
};

export type CellView = {
  state: 'unknown' | 'safe' | 'trap' | 'pit';
  trap: TrapId | null;
  triggered: boolean;
  visited: boolean;
  reachable: boolean;
};

export type ChestView = {
  index: number;
  sealed: boolean;
  reward: RewardId | null;
  opened: boolean;
};

export type RoomView =
  | {
      kind: 'combat';
      enemy: EnemyView | null;
      remaining: number;
      canEscape: boolean;
      escapeCost: string;
    }
  | {
      kind: 'trap';
      row: number;
      col: number;
      cells: CellView[][];
      danger: number | null;
    }
  | {
      kind: 'treasure';
      chests: ChestView[];
      opened: number | null;
    };

export type ScoreLine = { label: string; points: number };

export type ScoreBreakdown = { lines: ScoreLine[]; total: number };

export type ActionOption = {
  type: ActionType;
  label: string;
  enabled: boolean;
  hint: string;
  /** For step actions: the target column. */
  col?: number;
  /** For openChest actions: the chest index. */
  index?: number;
  /** For useItem actions: the item. */
  item?: ConsumableId;
};

export type RunView = {
  runId: string;
  mode: RunMode;
  status: RunStatus;
  turn: number;
  classId: ClassId;
  day: string;
  startedAt: number;
  endedAt: number | null;
  dungeon: {
    name: string;
    theme: ThemeId;
    difficulty: DifficultyId;
    rooms: RoomType[];
    dmUsername: string | null;
  };
  hero: Omit<HeroState, 'phoenixUsed'> & { phoenixReady: boolean };
  inventory: { id: ConsumableId; qty: number }[];
  gold: number;
  insight: number;
  roomIndex: number;
  phase: RoomPhase;
  room: RoomView;
  searched: boolean;
  /** A subtle environmental clue that this room hides a secret passage. */
  clue: boolean;
  secretFound: boolean;
  score: ScoreBreakdown;
  stats: RunStats;
  log: LogLine[];
  actions: ActionOption[];
};
