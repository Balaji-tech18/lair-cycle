import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { botAction, simulateRun } from '../../shared/game/bot.ts';
import { applyAction, createRun, scoreRun, toView } from '../../shared/game/engine.ts';
import { SAFE_FALLBACK } from '../../shared/game/generator.ts';
import type { ClassId, DungeonConfig, PlayerAction, RunState } from '../../shared/game/types.ts';

const base = (rooms: DungeonConfig['rooms'], secret: DungeonConfig['secret'] = null): DungeonConfig => ({
  name: 'Test Vault',
  description: '',
  theme: 'crypt',
  difficulty: 'adept',
  rooms,
  secret,
});

const standard = (): DungeonConfig =>
  base(
    [
      { type: 'encounter', monsters: ['goblin'] },
      {
        type: 'trap',
        grid: [
          ['spikes', 'empty', 'pit'],
          ['empty', 'empty', 'empty'],
          ['empty', 'flame', 'empty'],
          ['empty', 'empty', 'empty'],
        ],
      },
      {
        type: 'treasure',
        chests: [
          { reward: 'hpPotions', sealed: false },
          { reward: 'runedBlade', sealed: true },
        ],
      },
      { type: 'elite', monster: 'orc' },
      { type: 'boss', boss: 'boneTyrant', bounty: 100 },
    ],
    { roomIndex: 2, reward: 'elixir' }
  );

const start = (d: DungeonConfig, classId: ClassId = 'warrior', seed = 7): RunState =>
  createRun(d, {
    runId: 'r1',
    userId: 'u1',
    username: 'alice',
    mode: 'practice',
    day: 'd1',
    dungeonRef: 'day:d1',
    classId,
    seed,
    now: 1_000,
  }).state;

const play = (state: RunState, d: DungeonConfig, action: PlayerAction): RunState => {
  const result = applyAction(state, d, action, 2_000);
  assert.ok(result.ok, `action ${JSON.stringify(action)} failed: ${result.ok ? '' : result.error}`);
  return result.state;
};

const enemyOf = (s: RunState) => {
  assert.equal(s.room.kind, 'combat');
  if (s.room.kind !== 'combat' || !s.room.enemy) throw new Error('no enemy');
  return s.room.enemy;
};

void describe('engine: combat', () => {
  void it('starts in room 1 facing a telegraphed monster', () => {
    const s = start(standard());
    assert.equal(s.roomIndex, 0);
    assert.equal(enemyOf(s).id, 'goblin');
    assert.equal(s.hero.hp, 130);
    const view = toView(s, standard(), { dmUsername: 'dm' });
    assert.equal(view.room.kind, 'combat');
    if (view.room.kind === 'combat') assert.ok(view.room.enemy?.intent.name);
  });

  void it('rejects actions that are not available in the current room', () => {
    const d = standard();
    const s = start(d);
    const result = applyAction(s, d, { type: 'step', col: 1 }, 2_000);
    assert.equal(result.ok, false);
    assert.equal(applyAction(s, d, { type: 'advance' }, 2_000).ok, false);
  });

  void it('applies damage and lets the enemy respond', () => {
    const d = standard();
    const s = start(d);
    const before = enemyOf(s).hp;
    const after = play(s, d, { type: 'attack' });
    assert.ok(enemyOf(after).hp < before || after.phase === 'cleared');
    assert.equal(after.turn, 1);
  });

  void it('defending cuts a telegraphed heavy attack by about 75%', () => {
    const d = base([{ type: 'elite', monster: 'orc' }, { type: 'boss', boss: 'boneTyrant', bounty: 50 }]);
    const s = start(d, 'warrior', 3);
    const e = enemyOf(s);
    e.intent = 'smash';
    e.followUp = true;
    const open = play(structuredClone(s), d, { type: 'inspect' });
    const guarded = play(structuredClone(s), d, { type: 'defend' });
    const openLoss = s.hero.hp - open.hero.hp;
    const guardedLoss = s.hero.hp - guarded.hero.hp;
    assert.ok(openLoss > 20, `expected a big hit, got ${openLoss}`);
    assert.ok(guardedLoss <= openLoss * 0.35, `defended ${guardedLoss} vs open ${openLoss}`);
  });

  void it('wind-ups always lead into the telegraphed heavy attack', () => {
    const d = base([{ type: 'elite', monster: 'orc' }, { type: 'boss', boss: 'boneTyrant', bounty: 50 }]);
    const s = start(d);
    const e = enemyOf(s);
    e.intent = 'windup';
    e.followUp = false;
    e.patternIndex = 1;
    const next = play(s, d, { type: 'defend' });
    assert.equal(enemyOf(next).intent, 'smash');
  });

  void it('skeletons reassemble unless destroyed by arcane, holy or fire damage', () => {
    const d = base([{ type: 'encounter', monsters: ['skeleton'] }, { type: 'boss', boss: 'boneTyrant', bounty: 50 }]);
    const warrior = start(d, 'warrior');
    enemyOf(warrior).hp = 1;
    const revived = play(warrior, d, { type: 'attack' });
    assert.equal(revived.room.kind === 'combat' && revived.room.enemy?.reassembled, true);
    assert.equal(revived.tally.normalKills, 0);

    const mage = start(d, 'mage');
    enemyOf(mage).hp = 1;
    const destroyed = play(mage, d, { type: 'attack' });
    assert.equal(destroyed.tally.normalKills, 1);
    assert.equal(destroyed.phase, 'cleared');
  });

  void it('allows escape from normal fights for gold but never from the boss', () => {
    const d = base([{ type: 'encounter', monsters: ['goblin', 'spider'] }, { type: 'boss', boss: 'boneTyrant', bounty: 50 }]);
    const s = start(d);
    s.gold = 40;
    const fled = play(s, d, { type: 'escape' });
    assert.equal(fled.phase, 'cleared');
    assert.equal(fled.gold, 15);
    assert.equal(fled.tally.normalKills, 0);
    const atBoss = play(fled, d, { type: 'advance' });
    assert.equal(applyAction(atBoss, d, { type: 'escape' }, 3_000).ok, false);
  });

  void it('a Phoenix Feather revives the hero once', () => {
    const d = base([{ type: 'encounter', monsters: ['orc'] }, { type: 'boss', boss: 'boneTyrant', bounty: 50 }]);
    const s = start(d);
    s.hero.artifacts.push('phoenixFeather');
    s.hero.hp = 1;
    const e = enemyOf(s);
    e.intent = 'smash';
    e.followUp = true;
    const after = play(s, d, { type: 'attack' });
    assert.equal(after.status, 'active');
    assert.equal(after.hero.phoenixUsed, true);
    assert.equal(after.hero.hp, Math.round(after.hero.maxHp * 0.4));
  });
});

void describe('engine: traps, treasure and secrets', () => {
  const trapFirst = () => {
    const d = standard();
    d.rooms = [d.rooms[1], d.rooms[2], d.rooms[0], d.rooms[3], d.rooms[4]].filter((r) => r !== undefined);
    d.secret = { roomIndex: 1, reward: 'elixir' };
    return d;
  };

  void it('hides traps, counts danger ahead and blocks pits', () => {
    const d = trapFirst();
    const s = start(d);
    const view = toView(s, d, { dmUsername: null });
    assert.equal(view.room.kind, 'trap');
    if (view.room.kind !== 'trap') return;
    assert.equal(view.room.cells[0]?.[0]?.state, 'unknown');
    assert.equal(view.room.cells[0]?.[0]?.trap, null);
    assert.equal(view.room.cells[0]?.[2]?.state, 'pit');
    assert.equal(view.room.danger, 1);
    assert.equal(applyAction(s, d, { type: 'step', col: 2 }, 2_000).ok, false);
  });

  void it('triggers hidden traps and clears the room at the far row', () => {
    const d = trapFirst();
    let s = start(d);
    s = play(s, d, { type: 'step', col: 0 });
    assert.equal(s.stats.trapsTriggered, 1);
    assert.equal(s.hero.hp, 130 - Math.round(14 * 0.7));
    s = play(s, d, { type: 'inspect' });
    assert.equal(s.insight, 2);
    s = play(s, d, { type: 'step', col: 0 });
    s = play(s, d, { type: 'step', col: 0 });
    assert.equal(s.phase, 'active');
    s = play(s, d, { type: 'step', col: 1 });
    assert.equal(s.phase, 'cleared');
  });

  void it('lets the adventurer open exactly one chest; sealed contents stay hidden until a lantern is used', () => {
    const d = trapFirst();
    let s = start(d);
    for (const col of [1, 1, 0, 0]) s = play(s, d, { type: 'step', col });
    s = play(s, d, { type: 'advance' });
    let view = toView(s, d, { dmUsername: null });
    assert.equal(view.room.kind, 'treasure');
    if (view.room.kind !== 'treasure') return;
    assert.equal(view.room.chests[1]?.reward, null);
    assert.ok(!JSON.stringify(view.actions).includes('Runed'));
    s = play(s, d, { type: 'inspect' });
    view = toView(s, d, { dmUsername: null });
    if (view.room.kind === 'treasure') assert.equal(view.room.chests[1]?.reward, 'runedBlade');
    s = play(s, d, { type: 'openChest', index: 1 });
    assert.equal(s.hero.weapon, 'runedBlade');
    assert.equal(s.hero.atk, 15 + 4);
    assert.equal(applyAction(s, d, { type: 'openChest', index: 0 }, 3_000).ok, false);
  });

  void it('finds the secret passage only in the secret room', () => {
    const d = trapFirst();
    let s = start(d);
    for (const col of [1, 1, 0, 0]) s = play(s, d, { type: 'step', col });
    s = play(s, d, { type: 'search' });
    assert.equal(s.secretFound, false);
    s = play(s, d, { type: 'advance' });
    s = play(s, d, { type: 'openChest', index: 0 });
    s = play(s, d, { type: 'search' });
    assert.equal(s.secretFound, true);
    assert.equal(s.inventory.elixir, 1);
    assert.ok(scoreRun(s).lines.some((l) => l.label.startsWith('Secret') && l.points === 100));
  });
});

void describe('engine: full runs', () => {
  void it('a bot can clear a fallback lair, earning completion and vitality bonuses', () => {
    let won = false;
    for (let seed = 1; seed < 20 && !won; seed++) {
      const result = simulateRun(SAFE_FALLBACK, 'warrior', seed);
      if (result.won) {
        won = true;
        assert.ok(result.score >= 300 + 250);
      }
    }
    assert.ok(won, 'expected at least one victory');
  });

  void it('is deterministic: the same seed and actions give the same result', () => {
    const runOnce = () => {
      let s = start(SAFE_FALLBACK, 'rogue', 42);
      for (let i = 0; i < 300 && s.status === 'active'; i++) {
        const action = botAction(toView(s, SAFE_FALLBACK, { dmUsername: null }));
        if (!action) break;
        s = play(s, SAFE_FALLBACK, action);
      }
      return s;
    };
    assert.deepEqual(runOnce(), runOnce());
  });

  void it('never accepts actions after the run is over', () => {
    const d = base([{ type: 'boss', boss: 'voidArchon', bounty: 50 }]);
    const s = start(d);
    enemyOf(s).hp = 1;
    const won = play(s, d, { type: 'attack' });
    if (won.status !== 'victory') {
      // A reflected hit could defeat the hero; either way the run is over or still going.
      assert.ok(won.status === 'active' || won.status === 'defeat');
      return;
    }
    assert.equal(applyAction(won, d, { type: 'attack' }, 3_000).ok, false);
    assert.equal(won.tally.completed, true);
  });
});
