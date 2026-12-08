// Player profiles: one Redis hash per user. Counters use HINCRBY so concurrent
// updates never lose increments.

import type { ProfileView } from '../../shared/api.ts';
import { CLASS_IDS } from '../../shared/game/content.ts';
import { previousUtcDate, utcDate } from '../../shared/game/schedule.ts';
import { TITLE_IDS } from '../../shared/game/titles.ts';
import type { ClassId, RunState, TitleId } from '../../shared/game/types.ts';
import { K, type KV } from './kv.ts';
import { num, type Identity } from './records.ts';

const XP_UNIT = 40;

export const levelForXp = (xp: number): number => Math.floor(Math.sqrt(Math.max(0, xp) / XP_UNIT)) + 1;
export const xpForLevel = (level: number): number => XP_UNIT * (level - 1) ** 2;

/** XP for a finished scored run. */
export const xpForRun = (score: number, victory: boolean): number =>
  Math.round(score / 5) + (victory ? 50 : 10);

const asClass = (v: string | undefined): ClassId | null =>
  CLASS_IDS.find((c) => c === v) ?? null;

export const readProfile = async (kv: KV, userId: string, now: number): Promise<ProfileView | null> => {
  const raw = await kv.hGetAll(K.user(userId));
  if (Object.keys(raw).length === 0) return null;
  const xp = num(raw.xp);
  const level = levelForXp(xp);
  const today = utcDate(now);
  const last = raw.lastActive ?? '';
  const streakAlive = last === today || last >= previousUtcDate(today);
  const titles: Record<TitleId, number> = {
    architect: num(raw.t_architect),
    merciless: num(raw.t_merciless),
    treasureLord: num(raw.t_treasureLord),
    mastermind: num(raw.t_mastermind),
  };
  return {
    username: raw.username ?? 'adventurer',
    level,
    xp,
    xpForNext: xpForLevel(level + 1) - xpForLevel(level),
    xpIntoLevel: xp - xpForLevel(level),
    runs: num(raw.runs),
    victories: num(raw.victories),
    totalGold: num(raw.gold),
    bestScore: num(raw.bestScore),
    streak: streakAlive ? num(raw.streak) : 0,
    championships: num(raw.championships),
    dungeonsBuilt: num(raw.built),
    titles,
    titleCount: TITLE_IDS.reduce((sum, t) => sum + titles[t], 0),
    preferredClass: asClass(raw.preferredClass),
  };
};

export const touchProfile = async (kv: KV, ident: Identity, preferredClass?: ClassId): Promise<void> => {
  const fields: Record<string, string> = { username: ident.username };
  if (preferredClass) fields.preferredClass = preferredClass;
  await kv.hSet(K.user(ident.userId), fields);
};

/** Applies a finished scored run to the player's profile (called exactly once per run). */
export const recordRunInProfile = async (
  kv: KV,
  ident: Identity,
  run: RunState,
  score: number,
  now: number
): Promise<void> => {
  const key = K.user(ident.userId);
  const victory = run.status === 'victory';
  await kv.hSet(key, { username: ident.username });
  await kv.hIncrBy(key, 'xp', xpForRun(score, victory));
  await kv.hIncrBy(key, 'runs', 1);
  if (victory) await kv.hIncrBy(key, 'victories', 1);
  if (run.gold > 0) await kv.hIncrBy(key, 'gold', run.gold);

  const best = num(await kv.hGet(key, 'bestScore'));
  if (score > best) await kv.hSet(key, { bestScore: String(score) });

  const today = utcDate(now);
  const last = (await kv.hGet(key, 'lastActive')) ?? '';
  if (last < today) {
    const streak = num(await kv.hGet(key, 'streak'));
    const next = last === previousUtcDate(today) ? streak + 1 : 1;
    await kv.hSet(key, { streak: String(next), lastActive: today });
  }
};

/**
 * Crowns a champion. Their rest day (when they cannot play the dungeon they
 * build) counts as active so the cooldown never breaks a streak.
 */
export const crownInProfile = async (kv: KV, ident: Identity, restDate: string): Promise<void> => {
  const key = K.user(ident.userId);
  await kv.hSet(key, { username: ident.username });
  await kv.hIncrBy(key, 'championships', 1);
  const last = (await kv.hGet(key, 'lastActive')) ?? '';
  if (restDate > last) {
    const streak = num(await kv.hGet(key, 'streak'));
    await kv.hSet(key, { lastActive: restDate, streak: String(Math.max(1, streak + (last === previousUtcDate(restDate) ? 1 : 0))) });
  }
};

export const awardTitlesInProfile = async (kv: KV, userId: string, titles: TitleId[]): Promise<void> => {
  for (const title of titles) await kv.hIncrBy(K.user(userId), `t_${title}`, 1);
};

export const recordDungeonBuilt = async (kv: KV, ident: Identity): Promise<void> => {
  await kv.hSet(K.user(ident.userId), { username: ident.username });
  await kv.hIncrBy(K.user(ident.userId), 'built', 1);
};
