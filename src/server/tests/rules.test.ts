import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { BUDGET } from '../../shared/game/content.ts';
import { generateDungeon, SAFE_FALLBACK, starterDraft } from '../../shared/game/generator.ts';
import { rankValue } from '../../shared/game/scoring.ts';
import { normalizeSchedule, phaseAt, windowAt } from '../../shared/game/schedule.ts';
import { awardTitles, majorityRating } from '../../shared/game/titles.ts';
import type { CellId, DungeonConfig } from '../../shared/game/types.ts';
import { dungeonCost, sanitizeText, trapPathExists, validateDungeon } from '../../shared/game/validate.ts';

const named = (): DungeonConfig => ({ ...starterDraft(), name: 'The Test Vault' });

void describe('lair validation', () => {
  void it('accepts the starter blueprint once it has a name', () => {
    const result = validateDungeon(named(), { simulate: true, seeds: 4 });
    assert.deepEqual(result.errors, []);
    assert.equal(result.ok, true);
    assert.ok(result.cost <= BUDGET);
    assert.ok(result.sim && result.sim.bestWinRate > 0);
  });

  void it('rejects malformed input without throwing', () => {
    for (const input of [null, 42, 'x', [], { rooms: 'nope' }, { name: 'abc', rooms: [{ type: 'lava' }] }]) {
      const result = validateDungeon(input, { simulate: false });
      assert.equal(result.ok, false);
      assert.ok(result.errors.length > 0);
    }
  });

  void it('enforces the budget', () => {
    const d = named();
    d.rooms[0] = { type: 'encounter', monsters: ['darkMage', 'darkMage', 'orc'] };
    const result = validateDungeon(d, { simulate: false });
    assert.ok(dungeonCost(d).total > BUDGET);
    assert.ok(result.errors.some((e) => e.startsWith('Over budget')));
  });

  void it('requires all five room types with the boss last', () => {
    const d = named();
    const boss = d.rooms[4];
    const lair = d.rooms[0];
    if (!boss || !lair) throw new Error('bad starter');
    d.rooms[4] = lair;
    d.rooms[0] = boss;
    assert.ok(validateDungeon(d, { simulate: false }).errors.some((e) => e.includes('last room')));
    const missing = named();
    missing.rooms[1] = { type: 'encounter', monsters: ['goblin'] };
    const errors = validateDungeon(missing, { simulate: false }).errors;
    assert.ok(errors.some((e) => e.includes('Missing a mandatory room')));
    const short = named();
    short.rooms = short.rooms.slice(0, 4);
    assert.ok(validateDungeon(short, { simulate: false }).errors.some((e) => e.includes('exactly 5 rooms')));
  });

  void it('rejects trap floors with no path to the exit', () => {
    const blocked: CellId[][] = [
      ['spikes', 'empty', 'empty'],
      ['pit', 'pit', 'pit'],
      ['empty', 'empty', 'empty'],
      ['empty', 'empty', 'empty'],
    ];
    assert.equal(trapPathExists(blocked), false);
    const diagonal: CellId[][] = [
      ['pit', 'empty', 'pit'],
      ['empty', 'pit', 'pit'],
      ['pit', 'empty', 'pit'],
      ['pit', 'pit', 'empty'],
    ];
    assert.equal(trapPathExists(diagonal), true);
    const d = named();
    d.rooms[1] = { type: 'trap', grid: blocked };
    assert.ok(validateDungeon(d, { simulate: false }).errors.some((e) => e.includes('block every path')));
  });

  void it('limits artifacts, sealed chests and gold', () => {
    const d = named();
    d.rooms[2] = {
      type: 'treasure',
      chests: [
        { reward: 'phoenixFeather', sealed: true },
        { reward: 'amuletOfVigor', sealed: true },
        { reward: 'goldLarge', sealed: false },
      ],
    };
    const errors = validateDungeon(d, { simulate: false }).errors;
    assert.ok(errors.some((e) => e.includes('rare artifact')));
    assert.ok(errors.some((e) => e.includes('may be sealed')));
    const rich = named();
    rich.rooms[2] = {
      type: 'treasure',
      chests: [
        { reward: 'goldLarge', sealed: false },
        { reward: 'goldLarge', sealed: false },
        { reward: 'goldLarge', sealed: false },
      ],
    };
    assert.ok(validateDungeon(rich, { simulate: false }).errors.some((e) => e.startsWith('Too much gold')));
  });

  void it('rejects monsters placed in the wrong room and impossible bounties', () => {
    const d = named();
    d.rooms[0] = { type: 'encounter', monsters: ['voidArchon'] };
    d.rooms[4] = { type: 'boss', boss: 'boneTyrant', bounty: 9_999 };
    const errors = validateDungeon(d, { simulate: false }).errors;
    assert.ok(errors.some((e) => e.includes('cannot be placed')));
    assert.ok(errors.some((e) => e.includes('bounty')));
  });

  void it('rejects in-budget lairs that no simulated adventurer can survive', () => {
    const d = named();
    d.difficulty = 'nightmare';
    d.rooms[0] = { type: 'encounter', monsters: ['orc', 'darkMage'] };
    d.rooms[1] = {
      type: 'trap',
      grid: [
        ['empty', 'flame', 'empty'],
        ['empty', 'empty', 'empty'],
        ['empty', 'darts', 'empty'],
        ['empty', 'empty', 'empty'],
      ],
    };
    d.rooms[2] = { type: 'treasure', chests: [{ reward: 'goldSmall', sealed: false }] };
    d.rooms[3] = { type: 'elite', monster: 'darkMage' };
    d.rooms[4] = { type: 'boss', boss: 'infernalWyrm', bounty: 50 };
    assert.ok(dungeonCost(d).total <= BUDGET);
    const result = validateDungeon(d, { simulate: true, seeds: 8 });
    assert.ok(result.errors.some((e) => e.startsWith('Too deadly')), result.errors.join(' | '));
  });

  void it('sanitizes user text', () => {
    assert.equal(sanitizeText('  <b>Hi</b>\u0000 there\u202e  ', 40), 'b Hi /b there');
    assert.equal(sanitizeText('x'.repeat(100), 10).length, 10);
  });
});

void describe('fallback generator', () => {
  void it('is deterministic for a seed', () => {
    assert.deepEqual(generateDungeon(12345).dungeon, generateDungeon(12345).dungeon);
  });

  void it('always produces valid, in-budget lairs', () => {
    for (let i = 0; i < 6; i++) {
      const { dungeon } = generateDungeon(9_000 + i * 977);
      const result = validateDungeon(dungeon, { simulate: false });
      assert.deepEqual(result.errors, [], dungeon.name);
      assert.ok(result.cost <= BUDGET);
      assert.equal(dungeon.rooms.at(-1)?.type, 'boss');
    }
  });

  void it('keeps a valid hand-built last resort', () => {
    assert.equal(validateDungeon(SAFE_FALLBACK, { simulate: true, seeds: 4 }).ok, true);
  });
});

void describe('schedule', () => {
  void it('splits a UTC day into open, forging and sealing phases', () => {
    const cfg = normalizeSchedule({});
    const w = windowAt(Date.UTC(2026, 11, 6, 15, 30), cfg);
    assert.equal(w.key, '2026-12-06');
    assert.equal(w.start, Date.UTC(2026, 11, 6));
    assert.equal(w.close, Date.UTC(2026, 11, 6, 20));
    assert.equal(w.deadline, Date.UTC(2026, 11, 6, 23));
    assert.equal(w.end, Date.UTC(2026, 11, 7));
    assert.equal(phaseAt(w, Date.UTC(2026, 11, 6, 19, 59)), 'open');
    assert.equal(phaseAt(w, Date.UTC(2026, 11, 6, 21)), 'forging');
    assert.equal(phaseAt(w, Date.UTC(2026, 11, 6, 23, 30)), 'sealing');
  });

  void it('supports compressed demo cycles and clamps bad settings', () => {
    const demo = normalizeSchedule({ demoCycleMinutes: 30 });
    const w = windowAt(Date.UTC(2026, 11, 6, 10, 40), demo);
    assert.equal(w.key, '2026-12-06T1030');
    assert.equal(w.end - w.start, 30 * 60_000);
    const fixed = normalizeSchedule({ closeHourUtc: 99, deadlineHourUtc: -3, demoCycleMinutes: 'x' });
    assert.ok(fixed.closeHourUtc < fixed.deadlineHourUtc);
    assert.equal(fixed.demoCycleMinutes, 0);
  });
});

void describe('leaderboard ordering', () => {
  void it('ranks by score, then boss defeated, remaining HP, then faster time', () => {
    const byScore = rankValue(800, false, 0, 600_000) > rankValue(799, true, 200, 1_000);
    const byBoss = rankValue(500, true, 0, 900_000) > rankValue(500, false, 120, 1_000);
    const byHp = rankValue(500, true, 60, 900_000) > rankValue(500, true, 59, 1_000);
    const byTime = rankValue(500, true, 60, 200_000) > rankValue(500, true, 60, 300_000);
    assert.ok(byScore && byBoss && byHp && byTime);
  });
});

void describe('warden titles', () => {
  const ratings = { easy: 0, balanced: 0, brutal: 0, impossible: 0 };

  void it('awards titles from measurable results', () => {
    assert.deepEqual(
      awardTitles({ finishers: 10, victories: 5, totalGold: 1500, trapVictims: 7, secretFinders: 2, ratings }),
      ['architect', 'treasureLord', 'mastermind']
    );
    assert.deepEqual(
      awardTitles({ finishers: 10, victories: 1, totalGold: 100, trapVictims: 2, secretFinders: 0, ratings }),
      ['merciless']
    );
    assert.deepEqual(awardTitles({ finishers: 1, victories: 1, totalGold: 900, trapVictims: 1, secretFinders: 1, ratings }), []);
  });

  void it('uses the community rating majority for The Merciless', () => {
    const harsh = { ...ratings, brutal: 3, balanced: 1 };
    assert.equal(majorityRating(harsh), 'brutal');
    assert.ok(
      awardTitles({ finishers: 4, victories: 3, totalGold: 0, trapVictims: 0, secretFinders: 0, ratings: harsh }).includes('merciless')
    );
  });
});
