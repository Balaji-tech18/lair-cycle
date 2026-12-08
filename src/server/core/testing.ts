// Moderator testing tool for playtest subreddits: moves this installation's
// game clock to the next transition of the daily cycle (leaderboard close,
// Forge deadline, next day), so a whole cycle can be checked without waiting
// a real day. The skip is permanent for the installation: its clock stays
// ahead of real time by the total skipped amount.

import { FINALIZE_GRACE_MS, phaseAt, type Phase } from '../../shared/game/schedule.ts';
import { ensureCycle, getChampion, getForged, isFinalized } from './cycle.ts';
import { K } from './kv.ts';
import type { DayRecord, Deps } from './records.ts';

export const PHASE_TEXT: Record<Phase, string> = {
  open: 'open for scored runs',
  forging: 'in the Forge window',
  sealing: 'sealed until the next day',
};

/** A server time just past the next transition of `day`, always later than `now`. */
export const nextPhaseTarget = (day: DayRecord, now: number, finalized: boolean): number => {
  const finalizeAt = day.close + FINALIZE_GRACE_MS + 1_000;
  const target =
    !finalized && now < finalizeAt ? finalizeAt : now < day.deadline ? day.deadline + 1_000 : day.end + 1_000;
  return Math.max(target, now + 1_000);
};

export type SkipResult = {
  day: DayRecord;
  previousKey: string;
  message: string;
  /** Post of the new day, when the skip started one. */
  postId: string | null;
};

export const skipToNextPhase = async (deps: Deps): Promise<SkipResult> => {
  const kv = deps.kv;
  const before = await ensureCycle(deps);
  const now = deps.now();
  const delta = Math.round(nextPhaseTarget(before, now, await isFinalized(kv, before.key)) - now);
  // INCRBY keeps the stored offset consistent if two moderators skip at once.
  await kv.incrBy(K.clockOffset, delta);
  const shifted: Deps = { ...deps, now: () => deps.now() + delta };
  const day = await ensureCycle(shifted);
  const phase = phaseAt(day, shifted.now());

  if (day.key !== before.key) {
    const by = day.dmUsername
      ? day.generated
        ? `the Ancient Spirits for u/${day.dmUsername}`
        : `u/${day.dmUsername}`
      : 'the Ancient Spirits';
    return {
      day,
      previousKey: before.key,
      message: `Day ${day.seq} has begun: "${day.dungeon.name}", forged by ${by}.`,
      postId: (await kv.hGet(K.posts, day.key)) ?? null,
    };
  }
  let message = `Day ${day.seq} is ${PHASE_TEXT[phase]}.`;
  if (phase === 'forging') {
    const champion = await getChampion(kv, day.key);
    message = champion
      ? `Day ${day.seq} is closed. u/${champion.username} won with ${champion.score} points and can now build tomorrow's lair in the Lair Forge.`
      : `Day ${day.seq} is closed with no finished scored runs, so the Ancient Spirits built tomorrow's lair.`;
  } else if (phase === 'sealing') {
    const forged = await getForged(kv, day.key);
    if (forged) {
      message = `The Forge window closed. Day ${day.seq + 1}'s lair is sealed: "${forged.config.name}"${
        forged.generated ? ', built by the Ancient Spirits' : ''
      }.`;
    }
  }
  return { day, previousKey: before.key, message, postId: null };
};
