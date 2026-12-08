// Request/response contract between the web view and the Devvit server.

import type { SimReport } from './game/bot.ts';
import type { Phase, ScheduleConfig } from './game/schedule.ts';
import type {
  ClassId,
  DifficultyId,
  DungeonConfig,
  GameEvent,
  MonsterId,
  PlayerAction,
  RatingId,
  RoomType,
  RunStatus,
  RunView,
  ScoreBreakdown,
  ThemeId,
  TitleId,
} from './game/types.ts';
import type { CostLine } from './game/validate.ts';

export type ErrorCode =
  | 'unauthenticated'
  | 'bad_request'
  | 'not_found'
  | 'forbidden'
  | 'dm_cooldown'
  | 'closed'
  | 'already_played'
  | 'conflict'
  | 'rate_limited'
  | 'not_champion'
  | 'deadline'
  | 'locked'
  | 'invalid_lair'
  | 'already_rated'
  | 'server_error';

export type ApiError = {
  ok: false;
  code: ErrorCode;
  error: string;
  /** Latest run state, sent with conflicts so the client can resync. */
  view?: RunView;
};

export const DM_COOLDOWN_MESSAGE = 'YOU BUILT THIS LAIR. NOW LET THE OTHERS FACE IT.';

export type RoomSummary = {
  type: RoomType;
  monsters: MonsterId[];
  traps: number;
  pits: number;
  chests: number;
};

export type DungeonSummary = {
  name: string;
  description: string;
  theme: ThemeId;
  difficulty: DifficultyId;
  rooms: RoomSummary[];
  bossId: MonsterId;
  dmUsername: string | null;
  generated: boolean;
  hasSecret: boolean;
  cost: number;
};

export type ChampionInfo = { username: string; score: number; classId: ClassId };

export type DayInfo = {
  key: string;
  dayNumber: number;
  phase: Phase;
  start: number;
  close: number;
  deadline: number;
  end: number;
  finalized: boolean;
  entrants: number;
  finishers: number;
  victories: number;
  dungeon: DungeonSummary;
  /** Winner of this day, known once the day is finalized. */
  champion: ChampionInfo | null;
  ratings: Record<RatingId, number>;
};

export type ProfileView = {
  username: string;
  level: number;
  xp: number;
  xpForNext: number;
  xpIntoLevel: number;
  runs: number;
  victories: number;
  totalGold: number;
  bestScore: number;
  streak: number;
  championships: number;
  dungeonsBuilt: number;
  titles: Record<TitleId, number>;
  titleCount: number;
  preferredClass: ClassId | null;
};

export type ForgeStatus = {
  /** The champion may open the Dungeon Forge right now. */
  canForge: boolean;
  deadline: number;
  submitted: boolean;
};

export type MyStatus = {
  scored: { runId: string; status: RunStatus; score: number } | null;
  canPlayScored: boolean;
  blockReason: 'loggedOut' | 'dmCooldown' | 'closed' | 'played' | null;
  blockMessage: string | null;
  isTodaysDm: boolean;
  practiceRunId: string | null;
  canRate: boolean;
  myRating: RatingId | null;
  forge: ForgeStatus | null;
  hasCommented: boolean;
};

export type InitResponse = {
  ok: true;
  serverNow: number;
  loggedIn: boolean;
  username: string | null;
  snoovatarUrl: string | null;
  profile: ProfileView | null;
  day: DayInfo;
  me: MyStatus;
  previous: { key: string; dayNumber: number; champion: ChampionInfo | null } | null;
  schedule: ScheduleConfig;
};

export type SplashResponse = {
  ok: true;
  serverNow: number;
  dayNumber: number;
  dungeonName: string;
  theme: ThemeId;
  difficulty: DifficultyId;
  bossId: MonsterId;
  dmUsername: string | null;
  generated: boolean;
  entrants: number;
  phase: Phase;
  close: number;
  end: number;
  championUsername: string | null;
  username: string | null;
};

export type StartRunRequest = { mode: 'scored' | 'practice'; classId: ClassId };

export type RunResult = {
  score: number;
  breakdown: ScoreBreakdown;
  rank: number | null;
  finishers: number;
  durationMs: number;
  recorded: boolean;
};

export type RunResponse = {
  ok: true;
  view: RunView;
  events: GameEvent[];
  result: RunResult | null;
};

export type ActionRequest = { runId: string; turn: number; action: PlayerAction };

export type LeaderboardEntry = {
  rank: number;
  username: string;
  classId: ClassId;
  score: number;
  bossDefeated: boolean;
  hp: number;
  maxHp: number;
  durationMs: number;
  status: 'victory' | 'defeat';
  isMe: boolean;
};

export type LeaderboardResponse = {
  ok: true;
  day: string;
  dayNumber: number;
  dungeonName: string;
  finalized: boolean;
  isCurrent: boolean;
  total: number;
  entries: LeaderboardEntry[];
  me: LeaderboardEntry | null;
  champion: ChampionInfo | null;
  prevDay: string | null;
  nextDay: string | null;
};

export type HallEntry = {
  day: string;
  dayNumber: number;
  dmUsername: string | null;
  generated: boolean;
  dungeonName: string;
  theme: ThemeId;
  difficulty: DifficultyId;
  bossId: MonsterId;
  players: number;
  finishers: number;
  victories: number;
  clearRate: number;
  avgScore: number;
  ratings: Record<RatingId, number>;
  majority: RatingId | null;
  titles: TitleId[];
  champion: ChampionInfo | null;
};

export type HallResponse = {
  ok: true;
  entries: HallEntry[];
  nextCursor: number | null;
};

export type RateRequest = { day: string; rating: RatingId };
export type RateResponse = { ok: true; ratings: Record<RatingId, number>; mine: RatingId };

export type ValidationSummary = {
  ok: boolean;
  errors: string[];
  warnings: string[];
  cost: number;
  breakdown: CostLine[];
  sim: SimReport | null;
};

export type ForgeStateResponse = {
  ok: true;
  canForge: boolean;
  reason: string | null;
  deadline: number;
  dayNumber: number;
  draft: DungeonConfig;
  submitted: { config: DungeonConfig; generated: boolean } | null;
};

export type ForgeDraftRequest = { draft: unknown };
export type ForgeValidateResponse = { ok: true; result: ValidationSummary };
export type ForgeSubmitResponse = { ok: true; result: ValidationSummary; submitted: boolean };
export type ForgeTestRequest = { draft: unknown; classId: ClassId };

export type CommentRequest = { message: string };
export type CommentResponse = { ok: true; permalink: string | null };

export type OkResponse = { ok: true };
