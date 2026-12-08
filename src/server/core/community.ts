// Community features: dungeon ratings (one vote per account) and opt-in
// "comment my result" posted from the player's own account.

import type { CommentResponse, RateResponse } from '../../shared/api.ts';
import { CLASSES, RATING_IDS } from '../../shared/game/content.ts';
import { scoreRun } from '../../shared/game/engine.ts';
import type { RatingId } from '../../shared/game/types.ts';
import { sanitizeText } from '../../shared/game/validate.ts';
import { ensureCycle } from './cycle.ts';
import { K, isRecord } from './kv.ts';
import { fail, getDay, readRatings, readRun, type Deps, type Identity, type Result } from './records.ts';

export const rateDungeon = async (deps: Deps, ident: Identity, body: unknown): Promise<Result<RateResponse>> => {
  const kv = deps.kv;
  const rating: RatingId | null = isRecord(body) ? (RATING_IDS.find((r) => r === body.rating) ?? null) : null;
  if (!rating) return fail(400, 'bad_request', 'Pick Easy, Balanced, Brutal or Impossible.');
  const current = await ensureCycle(deps);
  const dayKey = isRecord(body) && typeof body.day === 'string' ? body.day : current.key;
  const day = dayKey === current.key ? current : await getDay(kv, dayKey);
  if (!day) return fail(404, 'not_found', 'Unknown lair.');
  if (day.dmUserId === ident.userId) return fail(403, 'forbidden', 'You cannot rate a lair forged in your name.');
  const [completed, practiced] = await Promise.all([
    kv.hGet(K.completed(day.key), ident.userId),
    kv.hGet(K.practiceDone(day.key), ident.userId),
  ]);
  if (completed === undefined && practiced === undefined) {
    return fail(403, 'forbidden', 'Finish a run in this lair before rating it.');
  }
  // HSETNX: the first vote from an account is final, concurrent duplicates are rejected.
  if ((await kv.hSetNX(K.raters(day.key), ident.userId, rating)) !== 1) {
    return fail(409, 'already_rated', 'You already rated this lair.');
  }
  await kv.hIncrBy(K.ratings(day.key), rating, 1);
  return { ok: true, ratings: readRatings(await kv.hGetAll(K.ratings(day.key))), mine: rating };
};

const formatDuration = (ms: number): string => {
  const total = Math.round(ms / 1000);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
};

/**
 * Posts the player's result as a comment from their own account, only after
 * they press the button. Score-only comments reply to the pinned thread;
 * comments with a personal message go top-level (Devvit score-comment rules).
 */
export const commentResult = async (deps: Deps, ident: Identity, body: unknown): Promise<Result<CommentResponse>> => {
  const kv = deps.kv;
  const submit = deps.hooks.submitUserComment;
  if (!submit) return fail(400, 'bad_request', 'Commenting is not available here.');
  const day = await ensureCycle(deps);
  const runId = await kv.hGet(K.entrants(day.key), ident.userId);
  const run = runId ? readRun(await kv.get(K.run(runId))) : null;
  if (!run || run.status === 'active' || run.status === 'expired') {
    return fail(403, 'forbidden', "Finish today's scored run first.");
  }
  const [postId, stickyId] = await Promise.all([kv.hGet(K.posts, day.key), kv.hGet(K.stickies, day.key)]);
  if (!postId) return fail(404, 'not_found', "Today's discussion post is not available.");
  const message = isRecord(body) && typeof body.message === 'string' ? sanitizeText(body.message, 280) : '';
  if ((await kv.hSetNX(K.commenters(day.key), ident.userId, 'pending')) !== 1) {
    return fail(409, 'conflict', 'You already shared your result today.');
  }
  const score = scoreRun(run).total;
  const outcome =
    run.status === 'victory'
      ? `conquered the lair with ${run.hero.hp}/${run.hero.maxHp} HP left`
      : `fell in room ${run.roomIndex + 1} of 5`;
  const line = `**${score} points** in Lair Cycle Day ${day.seq}: my ${CLASSES[run.classId].name} ${outcome} (${formatDuration(
    (run.endedAt ?? run.startedAt) - run.startedAt
  )}).`;
  const text = message ? `${line}\n\n${message}` : line;
  const parentId = message || !stickyId ? postId : stickyId;
  try {
    const permalink = await submit(parentId, text);
    await kv.hSet(K.commenters(day.key), { [ident.userId]: 'done' });
    return { ok: true, permalink };
  } catch (error) {
    await kv.hDel(K.commenters(day.key), [ident.userId]);
    console.error('Posting a result comment failed', error);
    return fail(500, 'server_error', 'Reddit did not accept the comment. Try again later.');
  }
};
