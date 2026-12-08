// Persistent record shapes stored in Redis, plus tolerant readers.

import type { ErrorCode } from '../../shared/api.ts';
import type { ScheduleConfig } from '../../shared/game/schedule.ts';
import type {
  ClassId,
  DungeonConfig,
  RatingId,
  RunState,
  RunView,
  TitleId,
} from '../../shared/game/types.ts';
import { K, isRecord, parseJson, type KV } from './kv.ts';

export type DayRecord = {
  v: 1;
  key: string;
  /** 1-based day number since the cycle began. */
  seq: number;
  start: number;
  close: number;
  deadline: number;
  end: number;
  dungeonId: string;
  dungeon: DungeonConfig;
  dmUserId: string | null;
  dmUsername: string | null;
  generated: boolean;
  cost: number;
  createdAt: number;
  prevKey: string | null;
};

export type ForgedDungeon = {
  config: DungeonConfig;
  dmUserId: string | null;
  dmUsername: string | null;
  generated: boolean;
  submittedAt: number;
  cost: number;
};

export type ChampionRecord = {
  userId: string;
  username: string;
  score: number;
  classId: ClassId;
  bossDefeated: boolean;
  crownedAt: number;
};

export type LeaderboardRecord = {
  userId: string;
  username: string;
  runId: string;
  classId: ClassId;
  score: number;
  bossDefeated: boolean;
  hp: number;
  maxHp: number;
  durationMs: number;
  status: 'victory' | 'defeat';
  finishedAt: number;
};

export type HallRecord = {
  day: string;
  seq: number;
  start: number;
  dmUserId: string | null;
  dmUsername: string | null;
  generated: boolean;
  dungeonName: string;
  theme: DungeonConfig['theme'];
  difficulty: DungeonConfig['difficulty'];
  bossId: string;
  players: number;
  finishers: number;
  victories: number;
  totalScore: number;
  totalGold: number;
  titles: TitleId[];
  champion: ChampionRecord | null;
};

export type Hooks = {
  /** Creates the Reddit post for a newly activated day. Returns null when daily posts are disabled. */
  createDailyPost?: (day: DayRecord) => Promise<{ postId: string; stickyId: string | null } | null>;
  /** Tells the new champion they can forge tomorrow's dungeon. */
  notifyChampion?: (day: DayRecord, champion: ChampionRecord) => Promise<void>;
  /** Posts a comment as the current user. Returns the permalink if known. */
  submitUserComment?: (parentId: string, text: string) => Promise<string | null>;
  /** Records a cycle event (new day, post, champion, fallback, sealed lair) in the app logs. */
  log?: (message: string) => void;
};

export type Deps = {
  kv: KV;
  now: () => number;
  schedule: () => Promise<ScheduleConfig>;
  /** Random 32-bit seed source (crypto in production, deterministic in tests). */
  seed: () => number;
  /** Unique id source. */
  id: () => string;
  hooks: Hooks;
};

export type Identity = { userId: string; username: string };

export type Failure = {
  ok: false;
  status: 400 | 401 | 403 | 404 | 409 | 429 | 500;
  code: ErrorCode;
  error: string;
  view?: RunView;
};

export type Result<T> = ({ ok: true } & T) | Failure;

export const fail = (
  status: Failure['status'],
  code: Failure['code'],
  error: string,
  extra?: Pick<Failure, 'view'>
): Failure => ({ ok: false, status, code, error, ...extra });

// ---------------------------------------------------------------------------
// Readers. Data was written by this server, so checks are shallow but they
// keep a corrupt or legacy value from crashing a request.
// ---------------------------------------------------------------------------

const isDayRecord = (v: unknown): v is DayRecord =>
  isRecord(v) && v.v === 1 && typeof v.key === 'string' && isRecord(v.dungeon) && typeof v.end === 'number';

const isForged = (v: unknown): v is ForgedDungeon =>
  isRecord(v) && isRecord(v.config) && typeof v.generated === 'boolean';

const isChampion = (v: unknown): v is ChampionRecord =>
  isRecord(v) && typeof v.userId === 'string' && typeof v.score === 'number';

const isLeaderboardRecord = (v: unknown): v is LeaderboardRecord =>
  isRecord(v) && typeof v.userId === 'string' && typeof v.runId === 'string' && typeof v.score === 'number';

const isHallRecord = (v: unknown): v is HallRecord =>
  isRecord(v) && typeof v.day === 'string' && typeof v.dungeonName === 'string';

const isRunState = (v: unknown): v is RunState =>
  isRecord(v) && v.v === 1 && typeof v.runId === 'string' && isRecord(v.hero) && isRecord(v.room);

export const readDay = (raw: string | undefined): DayRecord | null => {
  const v = parseJson(raw);
  return isDayRecord(v) ? v : null;
};
export const readForged = (raw: string | undefined): ForgedDungeon | null => {
  const v = parseJson(raw);
  return isForged(v) ? v : null;
};
export const readChampion = (raw: string | undefined): ChampionRecord | null => {
  const v = parseJson(raw);
  return isChampion(v) ? v : null;
};
export const readLeaderboardRecord = (raw: string | null | undefined): LeaderboardRecord | null => {
  const v = parseJson(raw);
  return isLeaderboardRecord(v) ? v : null;
};
export const readHall = (raw: string | undefined): HallRecord | null => {
  const v = parseJson(raw);
  return isHallRecord(v) ? v : null;
};
export const readRun = (raw: string | undefined): RunState | null => {
  const v = parseJson(raw);
  return isRunState(v) ? v : null;
};

export const getDay = async (kv: KV, key: string): Promise<DayRecord | null> =>
  readDay(await kv.hGet(K.days, key));

export const emptyRatings = (): Record<RatingId, number> => ({
  easy: 0,
  balanced: 0,
  brutal: 0,
  impossible: 0,
});

export const readRatings = (raw: Record<string, string>): Record<RatingId, number> => ({
  easy: Number(raw.easy ?? 0) || 0,
  balanced: Number(raw.balanced ?? 0) || 0,
  brutal: Number(raw.brutal ?? 0) || 0,
  impossible: Number(raw.impossible ?? 0) || 0,
});

export const num = (raw: string | undefined): number => {
  const n = Number(raw ?? 0);
  return Number.isFinite(n) ? n : 0;
};
