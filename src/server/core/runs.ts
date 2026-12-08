// Runs: creation, authoritative action processing and score recording.
// The client only ever sends (runId, expected turn, action). Identity comes
// from the authenticated Devvit context; HP, rewards and score are computed here.

import { DM_COOLDOWN_MESSAGE, type RunResponse, type RunResult } from '../../shared/api.ts';
import { CLASS_IDS, CONSUMABLE_IDS, MAX_CHESTS, TRAP_COLS } from '../../shared/game/content.ts';
import {
  applyAction,
  createRun,
  expireRun,
  runDurationMs,
  scoreRun,
  toView,
} from '../../shared/game/engine.ts';
import { rankValue } from '../../shared/game/scoring.ts';
import type {
  ClassId,
  DungeonConfig,
  GameEvent,
  PlayerAction,
  RunMode,
  RunState,
} from '../../shared/game/types.ts';
import { parseDraft } from '../../shared/game/validate.ts';
import { ensureCycle, isFinalized } from './cycle.ts';
import { K, isRecord, parseJson, type KV } from './kv.ts';
import { recordRunInProfile, touchProfile } from './profile.ts';
import {
  fail,
  getDay,
  num,
  readRun,
  type DayRecord,
  type Deps,
  type Identity,
  type LeaderboardRecord,
  type Result,
} from './records.ts';

const DAY_S = 86_400;
const SCORED_TTL_S = 14 * DAY_S;
const PRACTICE_TTL_S = 2 * DAY_S;
const TURN_CLAIM_STALE_MS = 20_000;

export const dayRef = (day: string): string => `day:${day}`;
export const previewRef = (userId: string): string => `preview:${userId}`;

type LoadedDungeon = { config: DungeonConfig; dmUsername: string | null; day: DayRecord | null };

const loadDungeon = async (kv: KV, run: RunState): Promise<LoadedDungeon | null> => {
  if (run.dungeonRef.startsWith('day:')) {
    const day = await getDay(kv, run.dungeonRef.slice(4));
    return day ? { config: day.dungeon, dmUsername: day.dmUsername, day } : null;
  }
  if (run.dungeonRef === previewRef(run.userId)) {
    const { dungeon } = parseDraft(parseJson(await kv.get(K.preview(run.userId))));
    return dungeon ? { config: dungeon, dmUsername: run.username, day: null } : null;
  }
  return null;
};

const ttlFor = (mode: RunMode): number => (mode === 'scored' ? SCORED_TTL_S : PRACTICE_TTL_S);

const saveRun = async (deps: Deps, run: RunState): Promise<void> => {
  await deps.kv.set(K.run(run.runId), JSON.stringify(run), {
    expiration: new Date(deps.now() + ttlFor(run.mode) * 1000),
  });
};

export const loadRun = async (kv: KV, runId: string): Promise<RunState | null> =>
  readRun(await kv.get(K.run(runId)));

const runResult = async (kv: KV, run: RunState): Promise<RunResult | null> => {
  if (run.status === 'active') return null;
  const breakdown = scoreRun(run);
  let rank: number | null = null;
  let finishers = 0;
  let recorded = false;
  if (run.mode === 'scored') {
    const key = K.lb(run.day);
    finishers = await kv.zCard(key);
    const ascending = await kv.zRank(key, run.userId);
    if (ascending !== undefined) {
      rank = finishers - ascending;
      recorded = (await kv.hGet(K.completed(run.day), run.userId)) === run.runId;
    }
  }
  return {
    score: breakdown.total,
    breakdown,
    rank,
    finishers,
    durationMs: runDurationMs(run, run.endedAt ?? run.startedAt),
    recorded,
  };
};

const respond = async (
  kv: KV,
  run: RunState,
  events: GameEvent[],
  loaded: LoadedDungeon
): Promise<Result<RunResponse>> => ({
  ok: true,
  view: toView(run, loaded.config, { dmUsername: loaded.dmUsername }),
  events,
  result: await runResult(kv, run),
});

// ---------------------------------------------------------------------------
// Input parsing (untrusted)
// ---------------------------------------------------------------------------

type SimpleAction = 'attack' | 'defend' | 'ability' | 'inspect' | 'escape' | 'search' | 'advance';
const SIMPLE_ACTIONS: SimpleAction[] = ['attack', 'defend', 'ability', 'inspect', 'escape', 'search', 'advance'];

export const parseAction = (raw: unknown): PlayerAction | null => {
  if (!isRecord(raw)) return null;
  const simple = SIMPLE_ACTIONS.find((t) => t === raw.type);
  if (simple) return { type: simple };
  if (raw.type === 'step') {
    const col = raw.col;
    return typeof col === 'number' && Number.isInteger(col) && col >= 0 && col < TRAP_COLS
      ? { type: 'step', col }
      : null;
  }
  if (raw.type === 'openChest') {
    const index = raw.index;
    return typeof index === 'number' && Number.isInteger(index) && index >= 0 && index < MAX_CHESTS
      ? { type: 'openChest', index }
      : null;
  }
  if (raw.type === 'useItem') {
    const item = CONSUMABLE_IDS.find((c) => c === raw.item);
    return item ? { type: 'useItem', item } : null;
  }
  return null;
};

export const parseClass = (raw: unknown): ClassId | null => CLASS_IDS.find((c) => c === raw) ?? null;

const isRunId = (v: unknown): v is string =>
  typeof v === 'string' && v.length > 0 && v.length <= 64 && /^[A-Za-z0-9_-]+$/.test(v);

// ---------------------------------------------------------------------------
// Rate limiting
// ---------------------------------------------------------------------------

export const withinRateLimit = async (
  kv: KV,
  userId: string,
  now: number,
  limit: number,
  windowMs: number,
  scope = 'a'
): Promise<boolean> => {
  const bucket = Math.floor(now / windowMs);
  const key = K.rate(`${scope}:${userId}`, bucket);
  const count = await kv.incrBy(key, 1);
  if (count === 1) await kv.expire(key, Math.ceil((windowMs * 2) / 1000));
  return count <= limit;
};

// ---------------------------------------------------------------------------
// Completion
// ---------------------------------------------------------------------------

/**
 * Records a finished scored run on the leaderboard and profile. Guarded by a
 * per-user HSETNX so concurrent or repeated calls record it exactly once.
 */
export const recordCompletion = async (
  deps: Deps,
  ident: Identity,
  run: RunState,
  day: DayRecord
): Promise<boolean> => {
  const kv = deps.kv;
  if (run.mode !== 'scored' || (run.status !== 'victory' && run.status !== 'defeat')) return false;
  if (run.userId !== ident.userId || run.day !== day.key) return false;
  if (run.userId === day.dmUserId) return false;
  if (run.endedAt === null || run.endedAt >= day.close) return false;
  if (await isFinalized(kv, day.key)) return false;
  if ((await kv.hSetNX(K.completed(day.key), run.userId, run.runId)) !== 1) return false;

  const score = scoreRun(run).total;
  const durationMs = runDurationMs(run, run.endedAt);
  const bossDefeated = run.tally.bossKills > 0;
  const record: LeaderboardRecord = {
    userId: run.userId,
    username: ident.username,
    runId: run.runId,
    classId: run.classId,
    score,
    bossDefeated,
    hp: Math.max(0, run.hero.hp),
    maxHp: run.hero.maxHp,
    durationMs,
    status: run.status,
    finishedAt: run.endedAt,
  };
  await kv.hSet(K.lbInfo(day.key), { [run.userId]: JSON.stringify(record) });
  await kv.zAdd(K.lb(day.key), {
    member: run.userId,
    score: rankValue(score, bossDefeated, record.hp, durationMs),
  });
  const stats = K.stats(day.key);
  await kv.hIncrBy(stats, 'finishers', 1);
  if (run.status === 'victory') await kv.hIncrBy(stats, 'victories', 1);
  if (run.gold > 0) await kv.hIncrBy(stats, 'gold', run.gold);
  if (run.stats.trapsTriggered > 0) await kv.hIncrBy(stats, 'trapVictims', 1);
  if (run.secretFound) await kv.hIncrBy(stats, 'secretFinders', 1);
  await kv.hIncrBy(stats, 'totalScore', score);
  await recordRunInProfile(kv, ident, run, score, deps.now());
  return true;
};

// ---------------------------------------------------------------------------
// Public operations
// ---------------------------------------------------------------------------

export const startRun = async (deps: Deps, ident: Identity, body: unknown): Promise<Result<RunResponse>> => {
  const kv = deps.kv;
  const mode = isRecord(body) && (body.mode === 'scored' || body.mode === 'practice') ? body.mode : null;
  const classId = isRecord(body) ? parseClass(body.classId) : null;
  if (!mode || !classId) return fail(400, 'bad_request', 'Choose a mode and a class.');

  const day = await ensureCycle(deps);
  const now = deps.now();
  const loaded: LoadedDungeon = { config: day.dungeon, dmUsername: day.dmUsername, day };

  if (mode === 'scored') {
    // Cooldown is enforced on the server: the Dungeon Master never gets a scored run.
    if (ident.userId === day.dmUserId) return fail(403, 'dm_cooldown', DM_COOLDOWN_MESSAGE);
    const existingId = await kv.hGet(K.entrants(day.key), ident.userId);
    if (existingId) {
      const existing = await loadRun(kv, existingId);
      if (existing) {
        if (existing.status === 'active' && now >= day.close) {
          const expired = expireRun(existing, now);
          await saveRun(deps, expired);
          return respond(kv, expired, [], loaded);
        }
        return respond(kv, existing, [], loaded);
      }
    }
    if (now >= day.close) {
      return fail(403, 'closed', "Today's lair has closed for scored runs. Practice is still open.");
    }
    const runId = existingId ?? deps.id();
    if (!existingId && (await kv.hSetNX(K.entrants(day.key), ident.userId, runId)) !== 1) {
      const winner = await kv.hGet(K.entrants(day.key), ident.userId);
      const run = winner ? await loadRun(kv, winner) : null;
      if (run) return respond(kv, run, [], loaded);
      return fail(409, 'conflict', 'Your run is being prepared. Try again in a moment.');
    }
    const { state, events } = createRun(day.dungeon, {
      runId,
      userId: ident.userId,
      username: ident.username,
      mode: 'scored',
      day: day.key,
      dungeonRef: dayRef(day.key),
      classId,
      seed: deps.seed(),
      now,
    });
    await saveRun(deps, state);
    await touchProfile(kv, ident, classId);
    return respond(kv, state, events, loaded);
  }

  const { state, events } = createRun(day.dungeon, {
    runId: deps.id(),
    userId: ident.userId,
    username: ident.username,
    mode: 'practice',
    day: day.key,
    dungeonRef: dayRef(day.key),
    classId,
    seed: deps.seed(),
    now,
  });
  await saveRun(deps, state);
  await kv.set(K.practice(ident.userId), state.runId, {
    expiration: new Date(now + PRACTICE_TTL_S * 1000),
  });
  return respond(kv, state, events, loaded);
};

export const startPreviewRun = async (
  deps: Deps,
  ident: Identity,
  dungeon: DungeonConfig,
  classId: ClassId
): Promise<Result<RunResponse>> => {
  const now = deps.now();
  await deps.kv.set(K.preview(ident.userId), JSON.stringify(dungeon), {
    expiration: new Date(now + DAY_S * 1000),
  });
  const { state, events } = createRun(dungeon, {
    runId: deps.id(),
    userId: ident.userId,
    username: ident.username,
    mode: 'preview',
    day: 'preview',
    dungeonRef: previewRef(ident.userId),
    classId,
    seed: deps.seed(),
    now,
  });
  await saveRun(deps, state);
  return respond(deps.kv, state, events, { config: dungeon, dmUsername: ident.username, day: null });
};

export const getRun = async (deps: Deps, ident: Identity, runIdRaw: unknown): Promise<Result<RunResponse>> => {
  if (!isRunId(runIdRaw)) return fail(400, 'bad_request', 'Unknown run.');
  const run = await loadRun(deps.kv, runIdRaw);
  if (!run) return fail(404, 'not_found', 'That run has expired.');
  if (run.userId !== ident.userId) return fail(403, 'forbidden', 'That run belongs to someone else.');
  const loaded = await loadDungeon(deps.kv, run);
  if (!loaded) return fail(404, 'not_found', 'The lair for this run is gone.');
  const now = deps.now();
  if (run.mode === 'scored' && run.status === 'active' && loaded.day && now >= loaded.day.close) {
    const expired = expireRun(run, now);
    await saveRun(deps, expired);
    return respond(deps.kv, expired, [], loaded);
  }
  return respond(deps.kv, run, [], loaded);
};

export const act = async (deps: Deps, ident: Identity, body: unknown): Promise<Result<RunResponse>> => {
  const kv = deps.kv;
  if (!isRecord(body) || !isRunId(body.runId)) return fail(400, 'bad_request', 'Unknown run.');
  const turn = body.turn;
  if (typeof turn !== 'number' || !Number.isInteger(turn) || turn < 0) {
    return fail(400, 'bad_request', 'Missing turn number.');
  }
  const action = parseAction(body.action);
  if (!action) return fail(400, 'bad_request', 'Unknown action.');

  const now = deps.now();
  if (!(await withinRateLimit(kv, ident.userId, now, 25, 10_000))) {
    return fail(429, 'rate_limited', 'Slow down, adventurer!');
  }

  const run = await loadRun(kv, body.runId);
  if (!run) return fail(404, 'not_found', 'That run has expired.');
  if (run.userId !== ident.userId) return fail(403, 'forbidden', 'That run belongs to someone else.');
  const loaded = await loadDungeon(kv, run);
  if (!loaded) return fail(404, 'not_found', 'The lair for this run is gone.');
  const view = () => toView(run, loaded.config, { dmUsername: loaded.dmUsername });

  if (run.mode === 'scored') {
    const day = loaded.day;
    if (!day) return fail(404, 'not_found', 'That lair is gone.');
    if (ident.userId === day.dmUserId) return fail(403, 'dm_cooldown', DM_COOLDOWN_MESSAGE);
    if (run.status === 'active' && (now >= day.close || (await isFinalized(kv, day.key)))) {
      const expired = expireRun(run, now);
      await saveRun(deps, expired);
      return fail(403, 'closed', 'The lair closed before you finished. This run was sealed and not scored.', {
        view: toView(expired, loaded.config, { dmUsername: loaded.dmUsername }),
      });
    }
  }
  if (run.status !== 'active') return respond(kv, run, [], loaded);
  if (turn !== run.turn) return fail(409, 'conflict', 'Out of sync with the server. Resyncing.', { view: view() });

  const turnKey = K.turns(run.runId);
  const field = String(turn);
  if ((await kv.hSetNX(turnKey, field, String(now))) !== 1) {
    const at = num(await kv.hGet(turnKey, field));
    if (now - at < TURN_CLAIM_STALE_MS) {
      return fail(409, 'conflict', 'That move is already being resolved.', { view: view() });
    }
    await kv.hSet(turnKey, { [field]: String(now) });
  }
  await kv.expire(turnKey, ttlFor(run.mode));

  const result = applyAction(run, loaded.config, action, now);
  if (!result.ok) {
    await kv.hDel(turnKey, [field]);
    return fail(400, 'bad_request', result.error, { view: view() });
  }
  try {
    await saveRun(deps, result.state);
  } catch (error) {
    await kv.hDel(turnKey, [field]);
    throw error;
  }
  const next = result.state;
  if (next.status !== 'active') {
    if (next.mode === 'scored' && loaded.day) await recordCompletion(deps, ident, next, loaded.day);
    if (next.mode === 'practice') await kv.hSet(K.practiceDone(next.day), { [ident.userId]: '1' });
  }
  return respond(kv, next, result.events, loaded);
};
