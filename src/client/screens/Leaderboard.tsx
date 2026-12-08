import { useEffect, useState } from 'react';
import type { LeaderboardEntry, LeaderboardResponse } from '../../shared/api';
import { CLASSES } from '../../shared/game/content';
import { ErrorNote, Loading, ScreenHeader, Sprite } from '../components/ui';
import { api, errorMessage } from '../lib/api';
import { formatDayKey, formatDuration, formatNumber } from '../lib/time';

const Row = ({ e }: { e: LeaderboardEntry }) => {
  const first = e.rank === 1;
  return (
    <li
      className={`grid grid-cols-[2.2rem_1fr_auto] items-center gap-2 rounded px-2 py-2 ${first ? 'panel panel-gold' : e.isMe ? 'bg-[#13303a] ring-2 ring-cyan' : 'bg-night/80'}`}
    >
      <span className={`text-center font-pixel text-lg font-bold ${first ? 'text-gold' : e.rank <= 3 ? 'text-bone' : 'text-stone'}`}>
        {first ? <Sprite id="icon:crown" scale={2} label="First place" /> : `#${e.rank}`}
      </span>
      <span className="flex min-w-0 items-center gap-2">
        <Sprite id={`hero:${e.classId}`} scale={2} label={CLASSES[e.classId].name} />
        <span className="min-w-0">
          <span className={`block truncate font-pixel text-sm font-bold ${first ? 'text-gold' : 'text-bone'}`}>
            u/{e.username}
            {e.isMe ? <span className="ml-1 text-cyan">(you)</span> : null}
          </span>
          <span className="block text-[0.7rem] text-stone">
            {CLASSES[e.classId].name} · {e.bossDefeated ? 'Boss slain' : 'Boss lives'} · {e.hp}/{e.maxHp} HP · {formatDuration(e.durationMs)}
          </span>
        </span>
      </span>
      <span className="text-right">
        <span className="block font-pixel text-lg font-bold text-bone">{formatNumber(e.score)}</span>
        <span className={`block text-[0.65rem] uppercase ${e.status === 'victory' ? 'text-venom' : 'text-crimson'}`}>{e.status}</span>
      </span>
    </li>
  );
};

export const LeaderboardScreen = ({ initialDay, onBack }: { initialDay: string | null; onBack: () => void }) => {
  const [day, setDay] = useState<string | null>(initialDay);
  const [data, setData] = useState<LeaderboardResponse | null>(null);
  const [extra, setExtra] = useState<LeaderboardEntry[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);

  useEffect(() => {
    let cancelled = false;
    api
      .leaderboard(day ?? undefined)
      .then((res) => {
        if (cancelled) return;
        setData(res);
        setExtra([]);
        setError(null);
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(errorMessage(e));
      });
    return () => {
      cancelled = true;
    };
  }, [day, attempt]);

  const loadMore = async () => {
    if (!data) return;
    setLoadingMore(true);
    try {
      const res = await api.leaderboard(data.day, data.entries.length + extra.length);
      setExtra((prev) => [...prev, ...res.entries]);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLoadingMore(false);
    }
  };

  const entries = data ? [...data.entries, ...extra] : [];
  const meVisible = data?.me ? entries.some((e) => e.isMe) : true;

  return (
    <div className="mx-auto flex max-w-xl flex-col gap-3 pb-12">
      <ScreenHeader title="Leaderboard" onBack={onBack} />
      <div className="flex flex-col gap-3 px-3">
        {error ? <ErrorNote message={error} onRetry={() => setAttempt((a) => a + 1)} /> : null}
        {!data && !error ? <Loading label="Counting the fallen..." /> : null}
        {data ? (
          <>
            <nav className="flex items-center justify-between gap-2" aria-label="Choose a day">
              <button
                type="button"
                className="btn btn-sm"
                disabled={!data.prevDay}
                onClick={() => data.prevDay && setDay(data.prevDay)}
                aria-label="Previous day"
              >
                ◀
              </button>
              <div className="text-center">
                <p className="font-pixel text-base font-bold text-bone">
                  Day {data.dayNumber} · {formatDayKey(data.day)}
                </p>
                <p className="text-xs text-mist">
                  {data.dungeonName} · {data.isCurrent && !data.finalized ? 'Live' : data.finalized ? 'Final results' : 'Finalizing'}
                </p>
              </div>
              <button
                type="button"
                className="btn btn-sm"
                disabled={!data.nextDay}
                onClick={() => data.nextDay && setDay(data.nextDay)}
                aria-label="Next day"
              >
                ▶
              </button>
            </nav>

            {data.champion ? (
              <div className="panel panel-gold flex items-center gap-3 p-3">
                <Sprite id="icon:crown" scale={3} />
                <p className="text-sm text-bone">
                  Champion <span className="font-pixel font-bold text-gold">u/{data.champion.username}</span> with{' '}
                  {formatNumber(data.champion.score)} points became the next Warden.
                </p>
              </div>
            ) : null}

            <p className="text-xs text-stone">
              Ranked by score, then boss defeated, remaining HP, and faster time. {formatNumber(data.total)} finished runs.
            </p>

            {entries.length === 0 ? (
              <p className="panel p-4 text-center text-sm text-mist">No one has finished a scored run yet. Be the first!</p>
            ) : (
              <ol className="flex flex-col gap-2">
                {entries.map((e) => (
                  <Row key={`${e.rank}-${e.username}`} e={e} />
                ))}
              </ol>
            )}
            {entries.length < data.total ? (
              <button type="button" className="btn btn-ghost" disabled={loadingMore} onClick={() => void loadMore()}>
                {loadingMore ? 'Loading...' : 'Show more'}
              </button>
            ) : null}
            {!meVisible && data.me ? (
              <div className="sticky bottom-2">
                <p className="mb-1 text-xs text-stone">Your rank</p>
                <ol>
                  <Row e={data.me} />
                </ol>
              </div>
            ) : null}
          </>
        ) : null}
      </div>
    </div>
  );
};
