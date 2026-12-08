import { useCallback, useEffect } from 'react';
import { showLoginPrompt } from '@devvit/web/client';
import type { InitResponse } from '../../shared/api';
import { DIFFICULTIES, MONSTERS, ROOM_INFO, THEMES } from '../../shared/game/content';
import type { RoomType } from '../../shared/game/types';
import { Bar, Skulls, SoundToggle, Sprite, Stat } from '../components/ui';
import { SceneCanvas } from '../components/SceneCanvas';
import { sound } from '../lib/sound';
import { formatCountdown, formatNumber, formatUtcTime, useServerNow } from '../lib/time';
import type { Scene } from '../render/scene';

const ROOM_ICONS: Record<RoomType, string> = {
  encounter: 'icon:sword',
  trap: 'trap:spikes',
  treasure: 'prop:chestClosed',
  elite: 'icon:shield',
  boss: 'icon:skull',
};

export type MenuActions = {
  play: () => void;
  practice: () => void;
  resume: (runId: string) => void;
  leaderboard: () => void;
  hall: () => void;
  howTo: () => void;
  forge: () => void;
  refresh: () => void;
};

const click = (fn: () => void) => () => {
  sound.play('click');
  fn();
};

export const Logo = ({ compact = false }: { compact?: boolean }) => (
  <div className="flex flex-col items-center text-center">
    <div className="flex items-center gap-3">
      <Sprite id="prop:emblem" scale={compact ? 2 : 3} />
      <h1
        className={`logo-text font-pixel font-bold leading-none ${compact ? 'text-3xl' : 'text-4xl sm:text-5xl'}`}
      >
        LAIR
        <br />
        CYCLE
      </h1>
    </div>
    {!compact ? (
      <p className="mt-2 font-fantasy text-sm font-bold tracking-wide text-mist">
        The champion builds. The community survives.
      </p>
    ) : null}
  </div>
);

export const MenuScreen = ({ init, actions }: { init: InitResponse; actions: MenuActions }) => {
  const now = useServerNow();
  const { day, me, profile } = init;
  const dungeon = day.dungeon;
  const theme = dungeon.theme;

  const onScene = useCallback(
    (scene: Scene | null) => {
      scene?.showGate(theme);
    },
    [theme]
  );

  // Refresh when a phase boundary passes while the menu is open.
  const boundary = day.phase === 'open' ? day.close + 61_000 : day.phase === 'forging' ? day.deadline : day.end;
  const crossed = now >= boundary;
  const { refresh } = actions;
  useEffect(() => {
    if (!crossed) return;
    const id = setTimeout(refresh, 1500);
    return () => clearTimeout(id);
  }, [crossed, refresh]);

  const boss = MONSTERS[dungeon.bossId];
  const forgedBy = dungeon.dmUsername
    ? dungeon.generated
      ? `Ancient Spirits, for u/${dungeon.dmUsername}`
      : `u/${dungeon.dmUsername}`
    : 'the Ancient Spirits';
  const scored = me.scored;
  const forge = me.forge;

  const countdownLabel =
    day.phase === 'open'
      ? 'Scored runs close in'
      : day.phase === 'forging'
        ? 'Leaderboard closed · next lair in'
        : 'Sealed · next lair in';
  const countdownTarget = day.phase === 'open' ? day.close : day.end;

  return (
    <div className="mx-auto flex max-w-xl flex-col gap-4 px-3 pb-12">
      <div className="relative -mx-3 overflow-hidden">
        <SceneCanvas onReady={onScene} className="max-h-[38vh] object-cover" />
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-end bg-gradient-to-b from-transparent via-transparent to-ink pb-2">
          <Logo />
        </div>
        <div className="absolute right-2 top-2">
          <SoundToggle />
        </div>
      </div>

      {forge?.canForge ? (
        <button
          type="button"
          className="panel panel-gold pulse-gold enter flex items-center gap-3 p-3 text-left"
          onClick={click(actions.forge)}
        >
          <Sprite id="icon:crown" scale={4} />
          <span className="flex-1">
            <span className="block font-pixel text-base font-bold text-gold">You are the Champion!</span>
            <span className="block text-sm text-bone">
              Forge tomorrow&apos;s lair before {formatUtcTime(forge.deadline)} ({formatCountdown(forge.deadline - now)} left).
            </span>
          </span>
          <span className="btn btn-gold btn-sm">Forge</span>
        </button>
      ) : forge ? (
        <div className="panel panel-gold enter flex items-center gap-3 p-3">
          <Sprite id="icon:crown" scale={3} />
          <p className="flex-1 text-sm text-bone">
            {forge.submitted
              ? 'Your lair is sealed. It opens to challengers when the next day begins.'
              : now < forge.deadline
                ? 'You topped today. The Lair Forge opens once results are final.'
                : 'The forging window closed, so the Ancient Spirits built a fallback in your name.'}
          </p>
          <button type="button" className="btn btn-sm" onClick={click(actions.forge)}>
            View
          </button>
        </div>
      ) : null}

      {me.isTodaysDm ? (
        <div className="panel panel-crimson enter p-3 text-center">
          <p className="font-pixel text-base font-bold text-crimson">{me.blockMessage}</p>
          <p className="mt-1 text-sm text-mist">
            You are today&apos;s Warden. Preview your lair in practice mode and watch the leaderboard.
          </p>
        </div>
      ) : null}

      <section className="panel enter p-4" aria-labelledby="today-heading">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="font-pixel text-xs uppercase tracking-widest text-stone">
              Day {day.dayNumber} · Today&apos;s lair · {THEMES[theme].name}
            </p>
            <h2 id="today-heading" className="font-fantasy text-2xl font-bold text-bone">
              {dungeon.name}
            </h2>
            {dungeon.description ? <p className="mt-1 text-sm italic text-mist">“{dungeon.description}”</p> : null}
            <p className="mt-2 text-sm text-mist">
              Forged by <span className="font-bold text-gold">{forgedBy}</span>
            </p>
          </div>
          <div className="shrink-0 text-center">
            <Sprite id={`monster:${dungeon.bossId}`} scale={2} label={boss.name} />
          </div>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
          <span className="flex items-center gap-2">
            <Skulls difficulty={dungeon.difficulty} />
            <span className="text-mist">{DIFFICULTIES[dungeon.difficulty].name}</span>
          </span>
          <span className="text-mist">
            <span className="font-bold text-bone">{formatNumber(day.entrants)}</span> entered
          </span>
          <span className="text-mist">
            <span className="font-bold text-bone">{formatNumber(day.victories)}</span> conquered
          </span>
        </div>
        <ol className="mt-3 grid grid-cols-5 gap-1.5" aria-label="Rooms">
          {dungeon.rooms.map((room, i) => (
            <li key={i} className="flex flex-col items-center gap-1 rounded bg-night/80 px-1 py-2" title={ROOM_INFO[room.type].desc}>
              <Sprite id={ROOM_ICONS[room.type]} scale={room.type === 'treasure' || room.type === 'trap' ? 2 : 3} />
              <span className="font-pixel text-[0.65rem] uppercase text-stone">{ROOM_INFO[room.type].short}</span>
            </li>
          ))}
        </ol>
        <div className="mt-3 flex items-center justify-between rounded bg-night/80 px-3 py-2">
          <span className="text-xs uppercase tracking-wider text-stone">{countdownLabel}</span>
          <span className="font-pixel text-lg font-bold text-gold" aria-live="off">
            {formatCountdown(countdownTarget - now)}
          </span>
        </div>
        {day.phase !== 'open' && day.champion ? (
          <p className="mt-2 text-center text-sm text-mist">
            Today&apos;s champion: <span className="font-bold text-gold">u/{day.champion.username}</span> ({formatNumber(day.champion.score)} pts) is
            forging tomorrow&apos;s lair.
          </p>
        ) : null}
      </section>

      <div className="flex flex-col gap-3">
        {!init.loggedIn ? (
          <button type="button" className="btn btn-gold w-full text-lg" onClick={click(() => showLoginPrompt())}>
            Log in to play
          </button>
        ) : scored && scored.status === 'active' && day.phase === 'open' ? (
          <button type="button" className="btn btn-gold w-full text-lg" onClick={click(() => actions.resume(scored.runId))}>
            Continue your run
          </button>
        ) : me.canPlayScored ? (
          <button type="button" className="btn btn-gold w-full text-lg" onClick={click(actions.play)}>
            ⚔ Enter the lair
          </button>
        ) : scored ? (
          <button type="button" className="btn btn-gold w-full text-lg" onClick={click(() => actions.resume(scored.runId))}>
            View your result · {formatNumber(scored.score)} pts
          </button>
        ) : me.isTodaysDm ? null : (
          <div className="panel p-3 text-center text-sm text-mist">{me.blockMessage}</div>
        )}
        {init.loggedIn ? (
          <button
            type="button"
            className={`btn w-full ${me.isTodaysDm ? 'btn-gold text-lg' : ''}`}
            onClick={click(() => (me.practiceRunId ? actions.resume(me.practiceRunId) : actions.practice()))}
          >
            {me.practiceRunId ? 'Continue practice' : me.isTodaysDm ? 'Preview your lair (practice)' : 'Practice run (unranked)'}
          </button>
        ) : null}
        <div className="grid grid-cols-2 gap-3">
          <button type="button" className="btn px-2 text-sm" onClick={click(actions.leaderboard)}>
            🏆 Leaderboard
          </button>
          <button type="button" className="btn px-2 text-sm" onClick={click(actions.hall)}>
            👑 Wardens
          </button>
        </div>
        <button type="button" className="btn btn-ghost w-full" onClick={click(actions.howTo)}>
          How to play
        </button>
      </div>

      {profile ? (
        <section className="panel p-3" aria-label="Your hero">
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="flex items-center gap-2 font-pixel text-sm font-bold text-bone">
              {init.snoovatarUrl ? (
                <img
                  src={init.snoovatarUrl}
                  alt=""
                  className="h-9 w-9 rounded-full bg-night object-cover"
                  onError={(e) => {
                    e.currentTarget.style.display = 'none';
                  }}
                />
              ) : null}
              u/{profile.username} · Level {profile.level}
            </span>
            <span className="text-xs text-stone">
              {formatNumber(profile.xpIntoLevel)} / {formatNumber(profile.xpForNext)} XP
            </span>
          </div>
          <Bar value={profile.xpIntoLevel} max={profile.xpForNext} color="#6a46a8" label="Experience" />
          <div className="mt-3 grid grid-cols-4 gap-2">
            <Stat label="Victories" value={formatNumber(profile.victories)} icon="icon:sword" />
            <Stat label="Gold" value={formatNumber(profile.totalGold)} icon="icon:coin" />
            <Stat label="Titles" value={profile.titleCount} icon="icon:crown" />
            <Stat label="Streak" value={profile.streak} icon="icon:star" />
          </div>
        </section>
      ) : null}

      {init.previous?.champion ? (
        <p className="text-center text-sm text-mist">
          Day {init.previous.dayNumber} champion: <span className="font-bold text-gold">u/{init.previous.champion.username}</span> with{' '}
          {formatNumber(init.previous.champion.score)} pts
        </p>
      ) : null}

      <section className="panel p-4" aria-label="The cycle">
        <ol className="flex items-center justify-between gap-1 text-center font-pixel text-[0.7rem] uppercase text-mist">
          {[
            ['hero:warrior', 'Player'],
            ['icon:crown', 'Champion'],
            ['prop:emblem', 'Warden'],
            ['icon:skull', 'Challenge'],
          ].map(([icon, label], i) => (
            <li key={label} className="flex flex-1 items-center gap-1">
              <span className="flex flex-1 flex-col items-center gap-1">
                <Sprite id={icon ?? 'icon:star'} scale={icon === 'prop:emblem' ? 1 : 2} />
                {label}
              </span>
              {i < 3 ? <span className="text-gold">→</span> : null}
            </li>
          ))}
        </ol>
        <p className="mt-3 text-center text-sm text-mist">
          The top score at {formatUtcTime(day.close)} becomes tomorrow&apos;s Warden and builds the next lair.
          They sit out the day their lair runs.
        </p>
      </section>
    </div>
  );
};
