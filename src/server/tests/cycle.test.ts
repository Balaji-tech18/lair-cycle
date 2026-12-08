import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DM_COOLDOWN_MESSAGE } from '../../shared/api.ts';
import { botAction } from '../../shared/game/bot.ts';
import { createRun } from '../../shared/game/engine.ts';
import { starterDraft } from '../../shared/game/generator.ts';
import { DEFAULT_SCHEDULE, phaseAt } from '../../shared/game/schedule.ts';
import type { ClassId, RunState, RunView } from '../../shared/game/types.ts';
import { commentResult, rateDungeon } from '../core/community.ts';
import { ensureCycle, ensureForgedDungeon, finalizeDay, getChampion, getForged } from '../core/cycle.ts';
import { forgeState, saveDraft, submitForge, testForge, validateForge } from '../core/forge.ts';
import { hall, init, leaderboard } from '../core/info.ts';
import { K } from '../core/kv.ts';
import { MemoryKV } from '../core/memoryKv.ts';
import { dailyPostTitle } from '../core/posts.ts';
import { readProfile } from '../core/profile.ts';
import type { Deps, Identity } from '../core/records.ts';
import { act, loadRun, recordCompletion, startRun } from '../core/runs.ts';
import { skipToNextPhase } from '../core/testing.ts';

const harness = () => {
  const clock = { t: Date.UTC(2026, 11, 6, 9, 0) };
  const kv = new MemoryKV(() => clock.t);
  let counter = 0;
  const posts: string[] = [];
  const titles: string[] = [];
  const notified: string[] = [];
  const comments: { parentId: string; text: string }[] = [];
  const deps: Deps = {
    kv,
    now: () => clock.t,
    schedule: async () => DEFAULT_SCHEDULE,
    seed: () => (++counter * 2_654_435_761) >>> 0,
    id: () => `id${++counter}`,
    hooks: {
      createDailyPost: async (day) => {
        posts.push(day.key);
        titles.push(dailyPostTitle(day));
        return { postId: `t3_${day.seq}`, stickyId: `t1_${day.seq}` };
      },
      notifyChampion: async (_day, champion) => {
        notified.push(champion.username);
      },
      submitUserComment: async (parentId, text) => {
        comments.push({ parentId, text });
        return 'https://www.reddit.com/r/test/comments/x';
      },
    },
  };
  /** Sets the clock relative to 2026-12-06 00:00 UTC (hours may exceed 24). */
  const at = (hours: number, minutes = 0, seconds = 0) => {
    clock.t = Date.UTC(2026, 11, 6) + ((hours * 60 + minutes) * 60 + seconds) * 1000;
  };
  /** Deps whose clock includes the moderator time-skip offset, like createDeps() in production. */
  const live = async (): Promise<Deps> => {
    const offset = Number((await kv.get(K.clockOffset)) ?? 0);
    return { ...deps, now: () => clock.t + offset };
  };
  return { deps, kv, clock, posts, titles, notified, comments, at, live };
};

const user = (name: string): Identity => ({ userId: `t2_${name}`, username: name });
const alice = user('alice');
const bob = user('bob');
const carol = user('carol');
const dave = user('dave');
const erin = user('erin');

/** Plays a whole run with the bot, pacing actions like a human (about one per second). */
const playOut = async (
  h: { deps: Deps; clock: { t: number } },
  ident: Identity,
  mode: 'scored' | 'practice',
  classId: ClassId
) => {
  const { deps } = h;
  const started = await startRun(deps, ident, { mode, classId });
  assert.ok(started.ok, started.ok ? '' : started.error);
  let view: RunView = started.view;
  let result = started.result;
  for (let i = 0; i < 400 && view.status === 'active'; i++) {
    const action = botAction(view);
    assert.ok(action, 'bot found no action');
    h.clock.t += 900;
    const res = await act(deps, ident, { runId: view.runId, turn: view.turn, action });
    assert.ok(res.ok, res.ok ? '' : `${res.code}: ${res.error}`);
    view = res.view;
    result = res.result;
  }
  assert.notEqual(view.status, 'active');
  return { view, result };
};

void describe('acceptance: the daily cycle', () => {
  void it('plays a full day: runs, server scores, ranking, champion, forge, cooldown, next day, history', async () => {
    const h = harness();
    const { deps } = h;

    const day1 = await ensureCycle(deps);
    assert.equal(day1.seq, 1);
    assert.equal(day1.generated, true);
    assert.equal(day1.dmUserId, null);
    assert.deepEqual(h.posts, [day1.key]);

    // TEST 1 + 2: full playable runs; the score is computed and saved by the server.
    const runs = [
      await playOut(h, alice, 'scored', 'warrior'),
      await playOut(h, bob, 'scored', 'mage'),
      await playOut(h, carol, 'scored', 'cleric'),
    ];
    for (const r of runs) {
      assert.ok(r.result?.recorded, 'run should be on the leaderboard');
      assert.equal(r.result?.score, r.view.score.total);
    }

    // One scored attempt per account: starting again returns the same run.
    const again = await startRun(deps, alice, { mode: 'scored', classId: 'rogue' });
    assert.ok(again.ok);
    assert.equal(again.view.runId, runs[0]?.view.runId);
    assert.equal(again.view.classId, 'warrior');

    // Practice does not touch the leaderboard.
    await playOut(h, alice, 'practice', 'rogue');

    // TEST 3: the leaderboard is ordered by server-side score.
    const board = await leaderboard(deps, alice, undefined, 0);
    assert.ok(board.ok);
    assert.equal(board.total, 3);
    const scores = board.entries.map((e) => e.score);
    assert.deepEqual(scores, [...scores].sort((x, y) => y - x));
    assert.equal(board.me?.username, 'alice');
    const top = board.entries[0];
    assert.ok(top);

    // A run still going at the close is sealed, not scored.
    h.at(19, 58);
    const late = await startRun(deps, dave, { mode: 'scored', classId: 'rogue' });
    assert.ok(late.ok);
    h.at(20, 0, 30);
    const lateAction = botAction(late.view);
    assert.ok(lateAction);
    const lateAct = await act(deps, dave, { runId: late.view.runId, turn: late.view.turn, action: lateAction });
    assert.equal(lateAct.ok, false);
    if (!lateAct.ok) assert.equal(lateAct.code, 'closed');
    const closedStart = await startRun(deps, erin, { mode: 'scored', classId: 'rogue' });
    assert.equal(closedStart.ok, false);

    // TEST 4: after the close, the highest eligible score becomes champion.
    h.at(20, 2);
    await ensureCycle(deps);
    const champion = await getChampion(h.kv, day1.key);
    assert.equal(champion?.username, top.username);
    assert.deepEqual(h.notified, [top.username]);
    const after = await leaderboard(deps, null, day1.key, 0);
    assert.ok(after.ok);
    assert.equal(after.total, 3);
    assert.equal(after.finalized, true);

    const champ = [alice, bob, carol].find((u) => u.username === top.username);
    assert.ok(champ);
    const others = [alice, bob, carol].filter((u) => u !== champ);
    const outsider = others[0];
    assert.ok(outsider);

    // TEST 5: only the champion can open the forge, validate, preview and submit.
    const outsiderState = await forgeState(deps, outsider);
    assert.ok(outsiderState.ok);
    assert.equal(outsiderState.canForge, false);
    const champState = await forgeState(deps, champ);
    assert.ok(champState.ok);
    assert.equal(champState.canForge, true);
    const draft = { ...starterDraft(), name: 'Vault of Tests', theme: 'volcano' };
    const outsiderSubmit = await submitForge(deps, outsider, { draft });
    assert.equal(outsiderSubmit.ok, false);
    assert.ok((await saveDraft(deps, champ, { draft })).ok);
    const restored = await forgeState(deps, champ);
    assert.ok(restored.ok);
    assert.equal(restored.draft.name, 'Vault of Tests');
    const checked = await validateForge(deps, champ, { draft });
    assert.ok(checked.ok);
    assert.deepEqual(checked.result.errors, []);
    const preview = await testForge(deps, champ, { draft, classId: 'rogue' });
    assert.ok(preview.ok);
    assert.equal(preview.view.mode, 'preview');
    const invalid = await submitForge(deps, champ, { draft: { ...draft, rooms: draft.rooms.slice(0, 4) } });
    assert.ok(invalid.ok);
    assert.equal(invalid.submitted, false);
    const submitted = await submitForge(deps, champ, { draft });
    assert.ok(submitted.ok);
    assert.equal(submitted.submitted, true);
    const changed = await submitForge(deps, champ, { draft: { ...draft, name: 'Sneaky Edit' } });
    assert.equal(changed.ok, false);
    if (!changed.ok) assert.equal(changed.code, 'locked');

    // TEST 8: the next day begins with the champion's dungeon and a new post.
    h.at(24, 1);
    const day2 = await ensureCycle(deps);
    assert.equal(day2.seq, 2);
    assert.equal(day2.prevKey, day1.key);
    assert.equal(day2.dungeon.name, 'Vault of Tests');
    assert.equal(day2.dmUserId, champ.userId);
    assert.equal(day2.generated, false);
    assert.deepEqual(h.posts, [day1.key, day2.key]);

    // TEST 6: the Dungeon Master cannot play their own dungeon, even via direct calls.
    const dmStart = await startRun(deps, champ, { mode: 'scored', classId: 'warrior' });
    assert.equal(dmStart.ok, false);
    if (!dmStart.ok) {
      assert.equal(dmStart.code, 'dm_cooldown');
      assert.equal(dmStart.error, DM_COOLDOWN_MESSAGE);
    }
    const sneaky: RunState = createRun(day2.dungeon, {
      runId: 'sneaky',
      userId: champ.userId,
      username: champ.username,
      mode: 'scored',
      day: day2.key,
      dungeonRef: `day:${day2.key}`,
      classId: 'warrior',
      seed: 1,
      now: h.clock.t,
    }).state;
    await h.kv.set(K.run('sneaky'), JSON.stringify(sneaky));
    const sneakyAct = await act(deps, champ, { runId: 'sneaky', turn: 0, action: { type: 'attack' } });
    assert.equal(sneakyAct.ok, false);
    if (!sneakyAct.ok) assert.equal(sneakyAct.code, 'dm_cooldown');
    assert.equal(await recordCompletion(deps, champ, { ...sneaky, status: 'victory', endedAt: h.clock.t }, day2), false);
    const dmInit = await init(deps, champ, null);
    assert.equal(dmInit.me.blockReason, 'dmCooldown');
    assert.equal(dmInit.me.blockMessage, DM_COOLDOWN_MESSAGE);
    // The DM may still preview their dungeon in practice mode.
    const dmPractice = await startRun(deps, champ, { mode: 'practice', classId: 'mage' });
    assert.ok(dmPractice.ok);
    // Nor can they rate it.
    const dmRate = await rateDungeon(deps, champ, { day: day2.key, rating: 'easy' });
    assert.equal(dmRate.ok, false);

    // TEST 7: another account can play the same dungeon.
    const otherRun = await playOut(h, outsider, 'scored', 'rogue');
    assert.ok(otherRun.result?.recorded);

    // TEST 10: previous scores and Dungeon Masters remain accessible.
    const history = await leaderboard(deps, null, day1.key, 0);
    assert.ok(history.ok);
    assert.equal(history.total, 3);
    assert.equal(history.champion?.username, top.username);
    assert.equal(history.nextDay, day2.key);
    const hallPage = await hall(deps, 0);
    const day1Hall = hallPage.entries.find((e) => e.day === day1.key);
    assert.equal(day1Hall?.champion?.username, top.username);
    assert.equal(day1Hall?.finishers, 3);
    const profile = await readProfile(h.kv, champ.userId, h.clock.t);
    assert.equal(profile?.championships, 1);
    assert.equal(profile?.dungeonsBuilt, 1);
    assert.ok((profile?.runs ?? 0) >= 1);
  });

  void it('TEST 9: generates a fallback lair when the champion does not forge, keeping their champion status', async () => {
    const h = harness();
    const { deps } = h;
    const day1 = await ensureCycle(deps);
    await playOut(h, alice, 'scored', 'warrior');
    h.at(20, 2);
    await ensureCycle(deps);
    assert.equal((await getChampion(h.kv, day1.key))?.userId, alice.userId);
    assert.equal(await getForged(h.kv, day1.key), null);

    h.at(23, 0, 30);
    await ensureCycle(deps);
    const forged = await getForged(h.kv, day1.key);
    assert.ok(forged);
    assert.equal(forged.generated, true);
    assert.equal(forged.dmUserId, alice.userId);
    const late = await submitForge(deps, alice, { draft: { ...starterDraft(), name: 'Too Late' } });
    assert.equal(late.ok, false);

    h.at(24, 1);
    const day2 = await ensureCycle(deps);
    assert.equal(day2.generated, true);
    assert.equal(day2.dmUserId, alice.userId);
    assert.equal(day2.dungeon.name, forged.config.name);
    const blocked = await startRun(deps, alice, { mode: 'scored', classId: 'rogue' });
    assert.equal(blocked.ok, false);
    assert.ok((await playOut(h, bob, 'scored', 'mage')).result?.recorded);
    assert.equal((await readProfile(h.kv, alice.userId, h.clock.t))?.championships, 1);
    assert.equal((await hall(deps, 0)).entries[0]?.champion?.username, 'alice');
  });

  void it('keeps the game available after a day with no players', async () => {
    const h = harness();
    const { deps } = h;
    const day1 = await ensureCycle(deps);
    h.at(24 * 3 + 5);
    const later = await ensureCycle(deps);
    assert.ok(later.seq > day1.seq);
    assert.equal(later.dmUserId, null);
    assert.ok(later.start <= h.clock.t && h.clock.t < later.end);
    assert.ok((await startRun(deps, alice, { mode: 'scored', classId: 'cleric' })).ok);
  });

  void it('counts up one day at a time on consecutive UTC dates: Day 1, 2, 3, 4', async () => {
    const h = harness();
    // Ticks at a few points of each day, like the one-minute scheduler.
    const ticks: [hours: number, minutes: number][] = [
      [0, 1],
      [12, 0],
      [20, 2],
      [23, 1],
    ];
    const seen: string[] = [];
    for (let d = 0; d < 4; d++) {
      for (const [hours, minutes] of ticks) {
        h.at(d * 24 + hours, minutes);
        const day = await ensureCycle(h.deps);
        const label = `Day ${day.seq} ${day.key}`;
        if (seen.at(-1) !== label) seen.push(label);
      }
    }
    assert.deepEqual(seen, ['Day 1 2026-12-06', 'Day 2 2026-12-07', 'Day 3 2026-12-08', 'Day 4 2026-12-09']);
    assert.deepEqual(
      h.titles.map((t) => t.split(' · ').slice(0, 2).join(' · ')),
      ['Lair Cycle · Day 1', 'Lair Cycle · Day 2', 'Lair Cycle · Day 3', 'Lair Cycle · Day 4']
    );
    assert.equal((await ensureCycle(h.deps)).prevKey, '2026-12-08');
  });

  void it('the moderator time skip steps through every phase while the day number counts up', async () => {
    const h = harness();
    const day1 = await ensureCycle(h.deps);
    await playOut(h, alice, 'scored', 'warrior');
    const step = async () => {
      const result = await skipToNextPhase(await h.live());
      return { ...result, phase: phaseAt(result.day, (await h.live()).now()) };
    };

    const closed = await step();
    assert.equal(closed.day.key, day1.key);
    assert.equal(closed.phase, 'forging');
    assert.match(closed.message, /u\/alice won/);
    assert.equal((await getChampion(h.kv, day1.key))?.userId, alice.userId);
    assert.deepEqual(h.notified, ['alice']);

    const sealed = await step();
    assert.equal(sealed.phase, 'sealing');
    assert.match(sealed.message, /Day 2's lair is sealed/);
    assert.equal((await getForged(h.kv, day1.key))?.generated, true);

    const day2 = await step();
    assert.equal(day2.day.seq, 2);
    assert.equal(day2.day.key, '2026-12-07');
    assert.equal(day2.phase, 'open');
    assert.equal(day2.day.dmUserId, alice.userId);
    assert.match(day2.message, /^Day 2 has begun/);
    assert.equal(day2.postId, 't3_2');
    assert.equal((await startRun(await h.live(), alice, { mode: 'scored', classId: 'rogue' })).ok, false);

    // Nobody finishes Day 2, so its close generates Day 3's lair right away.
    const noWinner = await step();
    assert.equal(noWinner.phase, 'forging');
    assert.match(noWinner.message, /no finished scored runs/);
    assert.equal((await step()).phase, 'sealing');
    const day3 = await step();
    assert.equal(day3.day.seq, 3);
    assert.equal(day3.day.key, '2026-12-08');
    assert.equal(day3.day.dmUserId, null);
    assert.match(day3.message, /^Day 3 has begun/);

    assert.deepEqual(h.posts, ['2026-12-06', '2026-12-07', '2026-12-08']);
    assert.ok(h.titles[1]?.startsWith('Lair Cycle · Day 2 · '));
    assert.ok(h.titles[1]?.endsWith('forged by the Ancient Spirits for u/alice'));
    assert.ok(h.titles[2]?.startsWith('Lair Cycle · Day 3 · '));
  });
});

void describe('acceptance: concurrency and fairness (TEST 11)', () => {
  void it('never double-applies actions, double-records runs, double-crowns or double-locks', async () => {
    const h = harness();
    const { deps, kv } = h;
    const day1 = await ensureCycle(deps);
    await playOut(h, alice, 'scored', 'warrior');
    await playOut(h, bob, 'scored', 'rogue');

    // Two copies of the same move race: exactly one is applied.
    const started = await startRun(deps, carol, { mode: 'scored', classId: 'mage' });
    assert.ok(started.ok);
    const move = botAction(started.view);
    assert.ok(move);
    const racing = await Promise.all([
      act(deps, carol, { runId: started.view.runId, turn: 0, action: move }),
      act(deps, carol, { runId: started.view.runId, turn: 0, action: move }),
    ]);
    assert.equal(racing.filter((r) => r.ok).length, 1);
    assert.equal((await loadRun(kv, started.view.runId))?.turn, 1);

    // Simultaneous run starts produce one run.
    const [s1, s2] = await Promise.all([
      startRun(deps, dave, { mode: 'scored', classId: 'rogue' }),
      startRun(deps, dave, { mode: 'scored', classId: 'cleric' }),
    ]);
    assert.ok(s1.ok && s2.ok);
    assert.equal(s1.view.runId, s2.view.runId);

    // Simultaneous completion submissions are recorded once.
    const erinStart = await startRun(deps, erin, { mode: 'scored', classId: 'warrior' });
    assert.ok(erinStart.ok);
    const erinRun = await loadRun(kv, erinStart.view.runId);
    assert.ok(erinRun);
    const finished: RunState = { ...erinRun, status: 'defeat', endedAt: h.clock.t };
    const recorded = await Promise.all([
      recordCompletion(deps, erin, finished, day1),
      recordCompletion(deps, erin, finished, day1),
      recordCompletion(deps, erin, finished, day1),
    ]);
    assert.equal(recorded.filter(Boolean).length, 1);
    assert.equal((await readProfile(kv, erin.userId, h.clock.t))?.runs, 1);

    // Duplicate votes from one account count once.
    const votes = await Promise.all([
      rateDungeon(deps, alice, { day: day1.key, rating: 'balanced' }),
      rateDungeon(deps, alice, { day: day1.key, rating: 'brutal' }),
    ]);
    assert.equal(votes.filter((v) => v.ok).length, 1);
    const tally = await kv.hGetAll(K.ratings(day1.key));
    assert.equal(Object.values(tally).reduce((sum, n) => sum + Number(n), 0), 1);
    assert.equal((await rateDungeon(deps, dave, { day: day1.key, rating: 'easy' })).ok, false);

    // Result sharing is opt-in and once per day; score-only replies go to the pinned thread.
    const shared = await commentResult(deps, alice, { message: '' });
    assert.ok(shared.ok);
    assert.equal(h.comments[0]?.parentId, 't1_1');
    assert.equal((await commentResult(deps, alice, { message: 'gg' })).ok, false);

    // Overlapping scheduler runs and requests crown exactly one champion.
    h.at(20, 2);
    await Promise.all([ensureCycle(deps), ensureCycle(deps), finalizeDay(deps, day1), finalizeDay(deps, day1)]);
    const champion = await getChampion(kv, day1.key);
    assert.ok(champion);
    const crowns = await Promise.all(
      [alice, bob, carol, dave, erin].map(async (u) => (await readProfile(kv, u.userId, h.clock.t))?.championships ?? 0)
    );
    assert.equal(crowns.reduce((a, b) => a + b, 0), 1);
    assert.equal(h.notified.length, 1);

    // A last-second submission racing the fallback generator yields one dungeon.
    const champIdent = [alice, bob, carol, dave, erin].find((u) => u.userId === champion.userId);
    assert.ok(champIdent);
    h.at(22, 59, 59);
    const draft = { ...starterDraft(), name: 'Photo Finish' };
    const [submission] = await Promise.all([
      submitForge(deps, champIdent, { draft }),
      ensureForgedDungeon(deps, day1),
    ]);
    const forged = await getForged(kv, day1.key);
    assert.ok(forged);
    if (submission.ok && submission.submitted) assert.equal(forged.generated, false);
    else assert.equal(forged.generated, true);

    h.at(24, 1);
    const [d2a, d2b] = await Promise.all([ensureCycle(deps), ensureCycle(deps)]);
    assert.equal(d2a.key, d2b.key);
    assert.equal(d2a.dungeon.name, forged.config.name);
    assert.equal(await kv.zCard(K.dayIndex), 2);
    assert.equal(h.posts.length, 2);
  });
});
