// The daily cycle state machine:
//   open -> (close) finalize winner -> champion forges -> (deadline) fallback if needed
//   -> (end) activate the next day with the forged dungeon.
// Every step is idempotent so the scheduler and lazy request-time advancement
// can both drive it, even concurrently.

import { scoreRun } from '../../shared/game/engine.ts';
import { generateDungeon } from '../../shared/game/generator.ts';
import { hashString } from '../../shared/game/rng.ts';
import {
  FINALIZE_GRACE_MS,
  utcDate,
  windowAt,
  type DayWindow,
  type ScheduleConfig,
} from '../../shared/game/schedule.ts';
import { awardTitles, type DungeonOutcome } from '../../shared/game/titles.ts';
import { dungeonCost } from '../../shared/game/validate.ts';
import { K, type KV } from './kv.ts';
import { awardTitlesInProfile, crownInProfile } from './profile.ts';
import {
  getDay,
  num,
  readChampion,
  readForged,
  readLeaderboardRecord,
  readRatings,
  readRun,
  type ChampionRecord,
  type DayRecord,
  type Deps,
  type ForgedDungeon,
  type HallRecord,
} from './records.ts';

const CLAIM_STALE_MS = 120_000;

/**
 * Takes a named one-time claim. Returns true if this caller owns it. A claim
 * older than `staleMs` (work that crashed midway) may be retaken.
 */
export const claim = async (kv: KV, name: string, now: number, staleMs = CLAIM_STALE_MS): Promise<boolean> => {
  if ((await kv.hSetNX(K.claims, name, String(now))) === 1) return true;
  if (staleMs <= 0) return false;
  const at = num(await kv.hGet(K.claims, name));
  if (now - at > staleMs) {
    await kv.hSet(K.claims, { [name]: String(now) });
    return true;
  }
  return false;
};

export const releaseClaim = async (kv: KV, name: string): Promise<void> => {
  await kv.hDel(K.claims, [name]);
};

/** The most recently activated day (the current one). */
export const latestDay = async (kv: KV): Promise<DayRecord | null> => {
  const top = await kv.zRange(K.dayIndex, 0, 0, { by: 'rank', reverse: true });
  const key = top[0]?.member;
  return key ? getDay(kv, key) : null;
};

export const neighborDays = async (
  kv: KV,
  key: string
): Promise<{ prev: string | null; next: string | null }> => {
  const rank = await kv.zRank(K.dayIndex, key);
  if (rank === undefined) return { prev: null, next: null };
  const [prev] = rank > 0 ? await kv.zRange(K.dayIndex, rank - 1, rank - 1, { by: 'rank' }) : [];
  const [next] = await kv.zRange(K.dayIndex, rank + 1, rank + 1, { by: 'rank' });
  return { prev: prev?.member ?? null, next: next?.member ?? null };
};

export const getChampion = async (kv: KV, day: string): Promise<ChampionRecord | null> =>
  readChampion(await kv.hGet(K.dayState(day), 'champion'));

export const isFinalized = async (kv: KV, day: string): Promise<boolean> =>
  (await kv.hGet(K.dayState(day), 'finalized')) === '1';

export const getForged = async (kv: KV, day: string): Promise<ForgedDungeon | null> =>
  readForged(await kv.hGet(K.forge(day), 'lair'));

const buildDay = (
  w: DayWindow,
  seq: number,
  forged: ForgedDungeon,
  prevKey: string | null,
  now: number
): DayRecord => ({
  v: 1,
  key: w.key,
  seq,
  start: w.start,
  close: w.close,
  deadline: w.deadline,
  end: w.end,
  dungeonId: `dng-${w.key}`,
  dungeon: forged.config,
  dmUserId: forged.dmUserId,
  dmUsername: forged.dmUsername,
  generated: forged.generated,
  cost: forged.cost,
  createdAt: now,
  prevKey,
});

export const fallbackForged = (
  seedKey: string,
  champion: ChampionRecord | null,
  now: number
): ForgedDungeon => {
  const { dungeon } = generateDungeon(hashString(`lair-cycle:${seedKey}`));
  return {
    config: dungeon,
    dmUserId: champion?.userId ?? null,
    dmUsername: champion?.username ?? null,
    generated: true,
    submittedAt: now,
    cost: dungeonCost(dungeon).total,
  };
};

export const ensureDailyPost = async (deps: Deps, day: DayRecord): Promise<void> => {
  const create = deps.hooks.createDailyPost;
  if (!create) return;
  if (await deps.kv.hGet(K.posts, day.key)) return;
  const name = `post:${day.key}`;
  if (!(await claim(deps.kv, name, deps.now()))) return;
  try {
    const created = await create(day);
    if (!created) return;
    await deps.kv.hSet(K.posts, { [day.key]: created.postId });
    if (created.stickyId) await deps.kv.hSet(K.stickies, { [day.key]: created.stickyId });
    deps.hooks.log?.(`Day ${day.seq} (${day.key}) post created: ${created.postId}`);
  } catch (error) {
    console.error(`Creating the post for day ${day.key} failed`, error);
    await releaseClaim(deps.kv, name);
  }
};

const storeDay = async (deps: Deps, record: DayRecord): Promise<DayRecord> => {
  if ((await deps.kv.hSetNX(K.days, record.key, JSON.stringify(record))) === 1) {
    deps.hooks.log?.(`Day ${record.seq} (${record.key}) began: "${record.dungeon.name}"`);
  }
  const stored = (await getDay(deps.kv, record.key)) ?? record;
  await deps.kv.zAdd(K.dayIndex, { member: stored.key, score: stored.start });
  return stored;
};

const bootstrap = async (deps: Deps, now: number, cfg: ScheduleConfig): Promise<DayRecord> => {
  const w = windowAt(now, cfg);
  const existing = await getDay(deps.kv, w.key);
  if (existing) {
    await deps.kv.zAdd(K.dayIndex, { member: existing.key, score: existing.start });
    return existing;
  }
  return storeDay(deps, buildDay(w, 1, fallbackForged(`bootstrap:${w.key}`, null, now), null, now));
};

/**
 * Returns the dungeon forged during `day`, generating the fallback if the
 * champion did not submit one. The first writer wins (HSETNX), so a late DM
 * submission and the fallback can never both become tomorrow's dungeon.
 */
export const ensureForgedDungeon = async (deps: Deps, day: DayRecord): Promise<ForgedDungeon> => {
  const existing = await getForged(deps.kv, day.key);
  if (existing) return existing;
  const champion = await getChampion(deps.kv, day.key);
  const forged = fallbackForged(`fallback:${day.key}`, champion, deps.now());
  if ((await deps.kv.hSetNX(K.forge(day.key), 'lair', JSON.stringify(forged))) === 1) {
    deps.hooks.log?.(`Day ${day.seq + 1}'s lair was generated by the Ancient Spirits: "${forged.config.name}"`);
  }
  return (await getForged(deps.kv, day.key)) ?? forged;
};

/** Highest eligible, server-verified score of a day. */
const pickChampion = async (deps: Deps, day: DayRecord): Promise<ChampionRecord | null> => {
  const top = await deps.kv.zRange(K.lb(day.key), 0, 49, { by: 'rank', reverse: true });
  for (const entry of top) {
    const userId = entry.member;
    if (userId === day.dmUserId) continue;
    const info = readLeaderboardRecord(await deps.kv.hGet(K.lbInfo(day.key), userId));
    if (!info || info.userId !== userId) continue;
    const run = readRun(await deps.kv.get(K.run(info.runId)));
    if (!run || run.userId !== userId || run.day !== day.key || run.mode !== 'scored') continue;
    if (run.status !== 'victory' && run.status !== 'defeat') continue;
    if (run.endedAt === null || run.endedAt > day.close) continue;
    if (scoreRun(run).total !== info.score) continue;
    return {
      userId,
      username: info.username,
      score: info.score,
      classId: info.classId,
      bossDefeated: info.bossDefeated,
      crownedAt: deps.now(),
    };
  }
  return null;
};

export const dayOutcome = async (kv: KV, day: string): Promise<DungeonOutcome> => {
  const stats = await kv.hGetAll(K.stats(day));
  return {
    finishers: num(stats.finishers),
    victories: num(stats.victories),
    totalGold: num(stats.gold),
    trapVictims: num(stats.trapVictims),
    secretFinders: num(stats.secretFinders),
    ratings: readRatings(await kv.hGetAll(K.ratings(day))),
  };
};

const recordHall = async (deps: Deps, day: DayRecord): Promise<void> => {
  const kv = deps.kv;
  const outcome = await dayOutcome(kv, day.key);
  const stats = await kv.hGetAll(K.stats(day.key));
  const titles = day.generated || !day.dmUserId ? [] : awardTitles(outcome);
  const boss = day.dungeon.rooms.find((r) => r.type === 'boss');
  const record: HallRecord = {
    day: day.key,
    seq: day.seq,
    start: day.start,
    dmUserId: day.dmUserId,
    dmUsername: day.dmUsername,
    generated: day.generated,
    dungeonName: day.dungeon.name,
    theme: day.dungeon.theme,
    difficulty: day.dungeon.difficulty,
    bossId: boss?.type === 'boss' ? boss.boss : 'boneTyrant',
    players: await kv.hLen(K.entrants(day.key)),
    finishers: outcome.finishers,
    victories: outcome.victories,
    totalScore: num(stats.totalScore),
    totalGold: outcome.totalGold,
    titles,
    champion: await getChampion(kv, day.key),
  };
  await kv.hSet(K.hall, { [day.key]: JSON.stringify(record) });
  await kv.zAdd(K.hallIndex, { member: day.key, score: day.start });
  if (titles.length > 0 && day.dmUserId) {
    const first = await kv.hSetNX(K.dayState(day.key), 'titlesAwarded', titles.join(','));
    if (first === 1) await awardTitlesInProfile(kv, day.dmUserId, titles);
  }
};

/**
 * Closes a day: picks the champion (exactly once), writes the hall entry and
 * awards Dungeon Master titles. Safe to call repeatedly and concurrently.
 */
export const finalizeDay = async (deps: Deps, day: DayRecord): Promise<void> => {
  const kv = deps.kv;
  if (await isFinalized(kv, day.key)) return;
  const now = deps.now();
  const claimName = `finalize:${day.key}`;
  if (!(await claim(kv, claimName, now))) return;
  try {
    const champion = await pickChampion(deps, day);
    if (champion) {
      const first = await kv.hSetNX(K.dayState(day.key), 'champion', JSON.stringify(champion));
      if (first === 1) {
        await crownInProfile(kv, { userId: champion.userId, username: champion.username }, utcDate(day.end));
        deps.hooks.log?.(`Day ${day.seq} closed: u/${champion.username} is champion with ${champion.score} points`);
      }
    } else {
      // Nobody can forge tomorrow's dungeon, so generate it right away.
      deps.hooks.log?.(`Day ${day.seq} closed with no finished scored runs`);
      await ensureForgedDungeon(deps, day);
    }
    await recordHall(deps, day);
    await kv.hSet(K.dayState(day.key), { finalized: '1', finalizedAt: String(now) });
  } catch (error) {
    await releaseClaim(kv, claimName);
    throw error;
  }
  const crowned = await getChampion(kv, day.key);
  if (crowned && deps.hooks.notifyChampion && (await claim(kv, `notify:${day.key}`, now, 0))) {
    try {
      await deps.hooks.notifyChampion(day, crowned);
    } catch (error) {
      console.error(`Notifying champion of ${day.key} failed`, error);
    }
  }
};

const activateNext = async (
  deps: Deps,
  prev: DayRecord,
  now: number,
  cfg: ScheduleConfig
): Promise<DayRecord> => {
  const forged = await ensureForgedDungeon(deps, prev);
  let w = windowAt(now, cfg);
  const existing = await getDay(deps.kv, w.key);
  if (existing && existing.key !== prev.key && existing.start >= prev.start) {
    // Another request already activated it.
    await deps.kv.zAdd(K.dayIndex, { member: existing.key, score: existing.start });
    return existing;
  }
  if (existing || w.start < prev.start) {
    // Schedule settings changed mid-cycle; keep keys unique and time moving forward.
    w = { ...w, key: `${w.key}~${prev.seq + 1}`, start: Math.max(w.start, prev.end) };
  }
  return storeDay(deps, buildDay(w, prev.seq + 1, forged, prev.key, now));
};

/**
 * Advances the cycle to `now` and returns the current day. Called by the
 * scheduler every minute and lazily by API requests, so the game keeps
 * working even if scheduled jobs fail.
 */
export const ensureCycle = async (deps: Deps): Promise<DayRecord> => {
  const now = deps.now();
  const cfg = await deps.schedule();
  let current = (await latestDay(deps.kv)) ?? (await bootstrap(deps, now, cfg));
  for (let hop = 0; hop < 3; hop++) {
    const over = now >= current.end;
    if (over || now >= current.close + FINALIZE_GRACE_MS) await finalizeDay(deps, current);
    const finalized = await isFinalized(deps.kv, current.key);
    if (finalized && (over || now >= current.deadline)) await ensureForgedDungeon(deps, current);
    if (!over || !finalized) break;
    current = await activateNext(deps, current, now, cfg);
  }
  await ensureDailyPost(deps, current);
  return current;
};
