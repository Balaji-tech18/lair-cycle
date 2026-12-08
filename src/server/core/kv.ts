// The subset of the Devvit Redis client used by the game. Devvit's `redis`
// satisfies this type, and tests use the in-memory implementation.

export type ZMember = { member: string; score: number };

export type ZRangeOpts = {
  reverse?: boolean;
  by: 'score' | 'lex' | 'rank';
  limit?: { offset: number; count: number };
};

export type KV = {
  get(key: string): Promise<string | undefined>;
  set(key: string, value: string, options?: { nx?: boolean; expiration?: Date }): Promise<string>;
  del(...keys: string[]): Promise<void>;
  expire(key: string, seconds: number): Promise<void>;
  incrBy(key: string, value: number): Promise<number>;
  hGet(key: string, field: string): Promise<string | undefined>;
  hSet(key: string, fieldValues: { [field: string]: string }): Promise<number>;
  hSetNX(key: string, field: string, value: string): Promise<number>;
  hGetAll(key: string): Promise<Record<string, string>>;
  hMGet(key: string, fields: string[]): Promise<(string | null)[]>;
  hIncrBy(key: string, field: string, value: number): Promise<number>;
  hDel(key: string, fields: string[]): Promise<number>;
  hLen(key: string): Promise<number>;
  zAdd(key: string, ...members: ZMember[]): Promise<number>;
  zRange(key: string, start: number | string, stop: number | string, options?: ZRangeOpts): Promise<ZMember[]>;
  zScore(key: string, member: string): Promise<number | undefined>;
  zRank(key: string, member: string): Promise<number | undefined>;
  zCard(key: string): Promise<number>;
};

const PREFIX = 'dc:';

export const K = {
  /** hash dayKey -> DayRecord JSON (immutable once written). */
  days: `${PREFIX}days`,
  /** zset dayKey -> start ms. Highest score is the current day. */
  dayIndex: `${PREFIX}days:z`,
  /** hash dayKey-scoped mutable state: finalized, champion, titlesAwarded. */
  dayState: (day: string) => `${PREFIX}daystate:${day}`,
  /** hash of one-time claims (idempotency guards for scheduled work). */
  claims: `${PREFIX}claims`,
  /** hash for the dungeon forged during `day` (played the following day). */
  forge: (day: string) => `${PREFIX}forge:${day}`,
  entrants: (day: string) => `${PREFIX}entrants:${day}`,
  completed: (day: string) => `${PREFIX}completed:${day}`,
  practiceDone: (day: string) => `${PREFIX}practicedone:${day}`,
  lb: (day: string) => `${PREFIX}lb:${day}`,
  lbInfo: (day: string) => `${PREFIX}lbinfo:${day}`,
  stats: (day: string) => `${PREFIX}stats:${day}`,
  ratings: (day: string) => `${PREFIX}ratings:${day}`,
  raters: (day: string) => `${PREFIX}raters:${day}`,
  commenters: (day: string) => `${PREFIX}commenters:${day}`,
  run: (runId: string) => `${PREFIX}run:${runId}`,
  turns: (runId: string) => `${PREFIX}turns:${runId}`,
  practice: (userId: string) => `${PREFIX}practice:${userId}`,
  preview: (userId: string) => `${PREFIX}preview:${userId}`,
  user: (userId: string) => `${PREFIX}user:${userId}`,
  /** hash dayKey -> HallRecord JSON. */
  hall: `${PREFIX}hall`,
  hallIndex: `${PREFIX}hall:z`,
  posts: `${PREFIX}posts`,
  stickies: `${PREFIX}stickies`,
  rate: (userId: string, bucket: number) => `${PREFIX}rl:${userId}:${bucket}`,
  /** Testing only: milliseconds added to this installation's clock by the moderator time skip. */
  clockOffset: `${PREFIX}clock:offset`,
  /** Last "day:phase" the scheduler logged, so logs show transitions instead of every tick. */
  tickMarker: `${PREFIX}tick:marker`,
};

/** Parses JSON without throwing; returns undefined on bad input. */
export const parseJson = (raw: string | null | undefined): unknown => {
  if (raw === null || raw === undefined) return undefined;
  try {
    const value: unknown = JSON.parse(raw);
    return value;
  } catch {
    return undefined;
  }
};

export const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
