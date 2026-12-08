// Binds the game's server core to Devvit: Redis, settings, the Reddit API and
// the authenticated request context.

import { randomInt, randomUUID } from 'node:crypto';
import { context, reddit, redis, settings } from '@devvit/web/server';
import { isT1, isT3 } from '@devvit/web/shared';
import { DEFAULT_SCHEDULE, normalizeSchedule, type ScheduleConfig } from '../shared/game/schedule.ts';
import { K, type KV } from './core/kv.ts';
import { dailyPostTitle, resultsThreadText } from './core/posts.ts';
import type { DayRecord, Deps, Identity } from './core/records.ts';

const kv: KV = redis;

const readSchedule = async (): Promise<ScheduleConfig> => {
  try {
    const [closeHourUtc, deadlineHourUtc, demoCycleMinutes] = await Promise.all([
      settings.get('closeHourUtc'),
      settings.get('deadlineHourUtc'),
      settings.get('demoCycleMinutes'),
    ]);
    return normalizeSchedule({ closeHourUtc, deadlineHourUtc, demoCycleMinutes });
  } catch (error) {
    console.error('Reading schedule settings failed; using defaults', error);
    return DEFAULT_SCHEDULE;
  }
};

const dailyPostsEnabled = async (): Promise<boolean> => {
  try {
    return (await settings.get('autoDailyPost')) !== false;
  } catch {
    return true;
  }
};

export const subredditName = (): string | undefined => context.subredditName;

export const createGamePost = async (title = 'Lair Cycle: enter the daily lair') =>
  reddit.submitCustomPost({
    title,
    entry: 'default',
    textFallback: {
      text: 'Lair Cycle is a daily community roguelike. Open this post on new Reddit or in the Reddit app to play.',
    },
  });

const createDailyPost = async (day: DayRecord): Promise<{ postId: string; stickyId: string | null } | null> => {
  if (!(await dailyPostsEnabled())) return null;
  const post = await createGamePost(dailyPostTitle(day));
  let stickyId: string | null = null;
  try {
    const comment = await reddit.submitComment({
      id: post.id,
      text: resultsThreadText(day),
      runAs: 'APP',
    });
    stickyId = comment.id;
    await comment.distinguish(true);
  } catch (error) {
    console.error('Creating the results thread comment failed', error);
  }
  return { postId: post.id, stickyId };
};

const notifyChampion: NonNullable<Deps['hooks']['notifyChampion']> = async (day, champion) => {
  const where = context.subredditName ? ` in r/${context.subredditName}` : '';
  await reddit.sendPrivateMessage({
    to: champion.username,
    subject: 'You are the Lair Cycle champion!',
    text:
      `You topped Day ${day.seq} of Lair Cycle${where} with ${champion.score} points.\n\n` +
      `Open the Lair Cycle post and enter the **Lair Forge** before ${new Date(day.deadline).toUTCString()} ` +
      'to build tomorrow\'s lair. If you do not, the Ancient Spirits will build a fallback lair in your name.',
  });
};

const submitUserComment = async (parentId: string, text: string): Promise<string | null> => {
  const id = isT1(parentId) || isT3(parentId) ? parentId : null;
  if (!id) throw new Error(`Cannot comment on ${parentId}`);
  const comment = await reddit.submitComment({ id, text, runAs: 'USER' });
  return comment.permalink ? `https://www.reddit.com${comment.permalink}` : null;
};

/** Testing only: how far a moderator has moved this installation's game clock forward. */
export const readClockOffset = async (): Promise<number> => {
  try {
    const value = Number((await redis.get(K.clockOffset)) ?? 0);
    return Number.isFinite(value) ? value : 0;
  } catch {
    return 0;
  }
};

/** The time skip is limited to playtest subreddits (r/..._dev) unless a moderator opts in. */
export const testingToolsAllowed = async (): Promise<boolean> => {
  if ((context.subredditName ?? '').toLowerCase().endsWith('_dev')) return true;
  try {
    return (await settings.get('testingTools')) === true;
  } catch {
    return false;
  }
};

export const createDeps = async (): Promise<Deps> => {
  const offset = await readClockOffset();
  let schedule: Promise<ScheduleConfig> | null = null;
  return {
    kv,
    now: () => Date.now() + offset,
    schedule: () => (schedule ??= readSchedule()),
    seed: () => randomInt(0, 0xffffffff),
    id: () => randomUUID().replace(/-/g, ''),
    hooks: {
      createDailyPost,
      notifyChampion,
      submitUserComment,
      log: (message) => console.log(`Lair Cycle: ${message}`),
    },
  };
};

/** The authenticated Reddit account making this request, or null when logged out. */
export const currentIdentity = async (): Promise<Identity | null> => {
  const userId = context.userId;
  if (!userId) return null;
  const username = context.username ?? (await reddit.getCurrentUsername()) ?? 'adventurer';
  return { userId, username };
};

export const currentSnoovatar = (): string | null => context.snoovatar ?? null;
