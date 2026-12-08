// Read models for the menu, splash, leaderboard and Dungeon Master Hall.

import {
  DM_COOLDOWN_MESSAGE,
  type ChampionInfo,
  type DayInfo,
  type DungeonSummary,
  type HallEntry,
  type HallResponse,
  type InitResponse,
  type LeaderboardEntry,
  type LeaderboardResponse,
  type MyStatus,
  type SplashResponse,
} from '../../shared/api.ts';
import { scoreRun } from '../../shared/game/engine.ts';
import { phaseAt } from '../../shared/game/schedule.ts';
import { majorityRating } from '../../shared/game/titles.ts';
import type { DungeonConfig, RatingId } from '../../shared/game/types.ts';
import { dungeonCost } from '../../shared/game/validate.ts';
import { ensureCycle, getChampion, getForged, isFinalized, neighborDays } from './cycle.ts';
import { K, type KV } from './kv.ts';
import { readProfile } from './profile.ts';
import {
  fail,
  getDay,
  num,
  readHall,
  readLeaderboardRecord,
  readRatings,
  readRun,
  type ChampionRecord,
  type DayRecord,
  type Deps,
  type Identity,
  type LeaderboardRecord,
  type Result,
} from './records.ts';

export const summarizeDungeon = (
  d: DungeonConfig,
  meta: { dmUsername: string | null; generated: boolean }
): DungeonSummary => {
  const boss = d.rooms.find((r) => r.type === 'boss');
  return {
    name: d.name,
    description: d.description,
    theme: d.theme,
    difficulty: d.difficulty,
    rooms: d.rooms.map((r) => ({
      type: r.type,
      monsters:
        r.type === 'encounter' ? [...r.monsters] : r.type === 'elite' ? [r.monster] : r.type === 'boss' ? [r.boss] : [],
      traps: r.type === 'trap' ? r.grid.flat().filter((c) => c !== 'empty' && c !== 'pit').length : 0,
      pits: r.type === 'trap' ? r.grid.flat().filter((c) => c === 'pit').length : 0,
      chests: r.type === 'treasure' ? r.chests.length : 0,
    })),
    bossId: boss?.type === 'boss' ? boss.boss : 'boneTyrant',
    dmUsername: meta.dmUsername,
    generated: meta.generated,
    hasSecret: d.secret !== null,
    cost: dungeonCost(d).total,
  };
};

const championInfo = (c: ChampionRecord | null): ChampionInfo | null =>
  c ? { username: c.username, score: c.score, classId: c.classId } : null;

export const dayInfo = async (kv: KV, day: DayRecord, now: number): Promise<DayInfo> => {
  const [finalized, champion, entrants, stats, ratings] = await Promise.all([
    isFinalized(kv, day.key),
    getChampion(kv, day.key),
    kv.hLen(K.entrants(day.key)),
    kv.hGetAll(K.stats(day.key)),
    kv.hGetAll(K.ratings(day.key)),
  ]);
  return {
    key: day.key,
    dayNumber: day.seq,
    phase: phaseAt(day, now),
    start: day.start,
    close: day.close,
    deadline: day.deadline,
    end: day.end,
    finalized,
    entrants,
    finishers: num(stats.finishers),
    victories: num(stats.victories),
    dungeon: summarizeDungeon(day.dungeon, { dmUsername: day.dmUsername, generated: day.generated }),
    champion: championInfo(champion),
    ratings: readRatings(ratings),
  };
};

const ratingOf = (v: string | undefined): RatingId | null =>
  v === 'easy' || v === 'balanced' || v === 'brutal' || v === 'impossible' ? v : null;

const myStatus = async (deps: Deps, ident: Identity, day: DayRecord, now: number): Promise<MyStatus> => {
  const kv = deps.kv;
  const [runId, practiceId, rated, completed, practiced, commented, champion, finalized, forged] = await Promise.all([
    kv.hGet(K.entrants(day.key), ident.userId),
    kv.get(K.practice(ident.userId)),
    kv.hGet(K.raters(day.key), ident.userId),
    kv.hGet(K.completed(day.key), ident.userId),
    kv.hGet(K.practiceDone(day.key), ident.userId),
    kv.hGet(K.commenters(day.key), ident.userId),
    getChampion(kv, day.key),
    isFinalized(kv, day.key),
    getForged(kv, day.key),
  ]);
  const run = runId ? readRun(await kv.get(K.run(runId))) : null;
  const isDm = day.dmUserId === ident.userId;
  const closed = now >= day.close;
  const finished = run !== null && run.status !== 'active';
  let blockReason: MyStatus['blockReason'] = null;
  if (isDm) blockReason = 'dmCooldown';
  else if (finished) blockReason = 'played';
  else if (closed) blockReason = 'closed';
  const practiceRun = practiceId ? readRun(await kv.get(K.run(practiceId))) : null;
  const isChampion = champion !== null && champion.userId === ident.userId;
  return {
    scored: run ? { runId: run.runId, status: run.status, score: scoreRun(run).total } : null,
    canPlayScored: blockReason === null,
    blockReason,
    blockMessage:
      blockReason === 'dmCooldown'
        ? DM_COOLDOWN_MESSAGE
        : blockReason === 'played'
          ? 'You have already made your scored attempt today.'
          : blockReason === 'closed'
            ? 'Scored runs are closed for today.'
            : null,
    isTodaysDm: isDm,
    practiceRunId: practiceRun && practiceRun.status === 'active' && practiceRun.day === day.key ? practiceRun.runId : null,
    canRate: !isDm && !rated && (completed !== undefined || practiced !== undefined),
    myRating: ratingOf(rated),
    forge: isChampion
      ? {
          canForge: finalized && now < day.deadline && forged === null,
          deadline: day.deadline,
          submitted: forged !== null && !forged.generated && forged.dmUserId === ident.userId,
        }
      : null,
    hasCommented: commented !== undefined,
  };
};

export const init = async (
  deps: Deps,
  ident: Identity | null,
  snoovatarUrl: string | null
): Promise<InitResponse> => {
  const day = await ensureCycle(deps);
  const now = deps.now();
  const kv = deps.kv;
  const info = await dayInfo(kv, day, now);
  const prevDay = day.prevKey ? await getDay(kv, day.prevKey) : null;
  const me: MyStatus = ident
    ? await myStatus(deps, ident, day, now)
    : {
        scored: null,
        canPlayScored: false,
        blockReason: 'loggedOut',
        blockMessage: 'Log in to Reddit to enter the lair.',
        isTodaysDm: false,
        practiceRunId: null,
        canRate: false,
        myRating: null,
        forge: null,
        hasCommented: false,
      };
  return {
    ok: true,
    serverNow: now,
    loggedIn: ident !== null,
    username: ident?.username ?? null,
    snoovatarUrl,
    profile: ident ? await readProfile(kv, ident.userId, now) : null,
    day: info,
    me,
    previous: prevDay
      ? {
          key: prevDay.key,
          dayNumber: prevDay.seq,
          champion: championInfo(await getChampion(kv, prevDay.key)),
        }
      : null,
    schedule: await deps.schedule(),
  };
};

export const splash = async (deps: Deps, username: string | null): Promise<SplashResponse> => {
  const day = await ensureCycle(deps);
  const now = deps.now();
  const champion = await getChampion(deps.kv, day.key);
  const boss = day.dungeon.rooms.find((r) => r.type === 'boss');
  return {
    ok: true,
    serverNow: now,
    dayNumber: day.seq,
    dungeonName: day.dungeon.name,
    theme: day.dungeon.theme,
    difficulty: day.dungeon.difficulty,
    bossId: boss?.type === 'boss' ? boss.boss : 'boneTyrant',
    dmUsername: day.dmUsername,
    generated: day.generated,
    entrants: await deps.kv.hLen(K.entrants(day.key)),
    phase: phaseAt(day, now),
    close: day.close,
    end: day.end,
    championUsername: champion?.username ?? null,
    username,
  };
};

const toEntry = (rank: number, r: LeaderboardRecord, me: string | null): LeaderboardEntry => ({
  rank,
  username: r.username,
  classId: r.classId,
  score: r.score,
  bossDefeated: r.bossDefeated,
  hp: r.hp,
  maxHp: r.maxHp,
  durationMs: r.durationMs,
  status: r.status,
  isMe: r.userId === me,
});

const isDayKey = (v: unknown): v is string =>
  typeof v === 'string' && v.length > 0 && v.length <= 40 && /^[0-9A-Za-z:~T-]+$/.test(v);

export const leaderboard = async (
  deps: Deps,
  ident: Identity | null,
  dayParam: unknown,
  offsetParam: unknown
): Promise<Result<LeaderboardResponse>> => {
  const kv = deps.kv;
  const current = await ensureCycle(deps);
  const key = isDayKey(dayParam) ? dayParam : current.key;
  const day = key === current.key ? current : await getDay(kv, key);
  if (!day) return fail(404, 'not_found', 'No lair was played that day.');
  const offsetNum = Number(offsetParam ?? 0);
  const offset = Number.isInteger(offsetNum) && offsetNum >= 0 && offsetNum < 10_000 ? offsetNum : 0;
  const limit = 25;
  const lbKey = K.lb(day.key);
  const [top, total, finalized, champion, neighbors] = await Promise.all([
    kv.zRange(lbKey, offset, offset + limit - 1, { by: 'rank', reverse: true }),
    kv.zCard(lbKey),
    isFinalized(kv, day.key),
    getChampion(kv, day.key),
    neighborDays(kv, day.key),
  ]);
  const raw = top.length > 0 ? await kv.hMGet(K.lbInfo(day.key), top.map((t) => t.member)) : [];
  const meId = ident?.userId ?? null;
  const entries: LeaderboardEntry[] = [];
  raw.forEach((value, i) => {
    const record = readLeaderboardRecord(value);
    if (record) entries.push(toEntry(offset + i + 1, record, meId));
  });
  let me: LeaderboardEntry | null = null;
  if (meId) {
    const ascending = await kv.zRank(lbKey, meId);
    if (ascending !== undefined) {
      const record = readLeaderboardRecord(await kv.hGet(K.lbInfo(day.key), meId));
      if (record) me = toEntry(total - ascending, record, meId);
    }
  }
  return {
    ok: true,
    day: day.key,
    dayNumber: day.seq,
    dungeonName: day.dungeon.name,
    finalized,
    isCurrent: day.key === current.key,
    total,
    entries,
    me,
    champion: championInfo(champion),
    prevDay: neighbors.prev,
    nextDay: neighbors.next,
  };
};

export const hall = async (deps: Deps, cursorParam: unknown): Promise<HallResponse> => {
  const kv = deps.kv;
  await ensureCycle(deps);
  const cursorNum = Number(cursorParam ?? 0);
  const cursor = Number.isInteger(cursorNum) && cursorNum >= 0 ? cursorNum : 0;
  const limit = 10;
  const members = await kv.zRange(K.hallIndex, cursor, cursor + limit - 1, { by: 'rank', reverse: true });
  const raw = members.length > 0 ? await kv.hMGet(K.hall, members.map((m) => m.member)) : [];
  const entries: HallEntry[] = [];
  for (const value of raw) {
    const record = readHall(value ?? undefined);
    if (!record) continue;
    const ratings = readRatings(await kv.hGetAll(K.ratings(record.day)));
    entries.push({
      day: record.day,
      dayNumber: record.seq,
      dmUsername: record.dmUsername,
      generated: record.generated,
      dungeonName: record.dungeonName,
      theme: record.theme,
      difficulty: record.difficulty,
      bossId: record.bossId === 'infernalWyrm' || record.bossId === 'voidArchon' ? record.bossId : 'boneTyrant',
      players: record.players,
      finishers: record.finishers,
      victories: record.victories,
      clearRate: record.finishers > 0 ? record.victories / record.finishers : 0,
      avgScore: record.finishers > 0 ? Math.round(record.totalScore / record.finishers) : 0,
      ratings,
      majority: majorityRating(ratings),
      titles: record.titles,
      champion: championInfo(record.champion),
    });
  }
  return { ok: true, entries, nextCursor: members.length === limit ? cursor + limit : null };
};
