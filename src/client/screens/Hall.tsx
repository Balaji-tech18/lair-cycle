import { useEffect, useState } from 'react';
import type { HallEntry } from '../../shared/api';
import { DIFFICULTIES, MONSTERS, RATINGS, RATING_IDS, THEMES } from '../../shared/game/content';
import { TITLES, TITLE_IDS } from '../../shared/game/titles';
import type { RatingId } from '../../shared/game/types';
import { ErrorNote, Loading, ScreenHeader, Skulls, Sprite } from '../components/ui';
import { api, errorMessage } from '../lib/api';
import { formatDayKey, formatNumber } from '../lib/time';

const RATING_COLORS: Record<RatingId, string> = {
  easy: '#7dff7a',
  balanced: '#5ee3f0',
  brutal: '#ffb04a',
  impossible: '#d63a44',
};

const RatingBar = ({ entry }: { entry: HallEntry }) => {
  const total = RATING_IDS.reduce((sum, r) => sum + entry.ratings[r], 0);
  if (total === 0) return <p className="text-xs text-stone">No community ratings yet.</p>;
  return (
    <div>
      <div className="flex h-3 overflow-hidden rounded-sm" role="img" aria-label={`Community rating: ${RATING_IDS.map((r) => `${entry.ratings[r]} ${RATINGS[r].name}`).join(', ')}`}>
        {RATING_IDS.map((r) =>
          entry.ratings[r] > 0 ? (
            <span key={r} style={{ width: `${(entry.ratings[r] / total) * 100}%`, background: RATING_COLORS[r] }} />
          ) : null
        )}
      </div>
      <p className="mt-1 text-xs text-mist">
        Community says: <span className="font-bold text-bone">{entry.majority ? RATINGS[entry.majority].name : 'Divided'}</span> ({total} vote
        {total === 1 ? '' : 's'})
      </p>
    </div>
  );
};

const HallCard = ({ entry }: { entry: HallEntry }) => (
  <li className="panel p-3">
    <div className="flex items-start gap-3">
      <Sprite id={`monster:${entry.bossId}`} scale={1} label={MONSTERS[entry.bossId].name} />
      <div className="min-w-0 flex-1">
        <p className="font-pixel text-xs uppercase tracking-wider text-stone">
          Day {entry.dayNumber} · {formatDayKey(entry.day)} · {THEMES[entry.theme].name}
        </p>
        <h3 className="font-fantasy text-lg font-bold text-bone">{entry.dungeonName}</h3>
        <p className="text-sm text-mist">
          {entry.dmUsername && !entry.generated ? (
            <>
              Warden <span className="font-pixel font-bold text-gold">u/{entry.dmUsername}</span>
            </>
          ) : entry.dmUsername ? (
            <>
              Fallback for <span className="font-pixel font-bold text-gold">u/{entry.dmUsername}</span> (forged by the Ancient Spirits)
            </>
          ) : (
            'Forged by the Ancient Spirits'
          )}
        </p>
        <div className="mt-1 flex items-center gap-2 text-xs text-mist">
          <Skulls difficulty={entry.difficulty} />
          {DIFFICULTIES[entry.difficulty].name}
        </div>
      </div>
    </div>
    {entry.titles.length > 0 ? (
      <ul className="mt-2 flex flex-wrap gap-1.5">
        {entry.titles.map((t) => (
          <li key={t} className="rounded bg-[#3a2e14] px-2 py-0.5 font-pixel text-xs font-bold text-gold ring-1 ring-gold-dark">
            {TITLES[t].name}
          </li>
        ))}
      </ul>
    ) : null}
    <dl className="mt-3 grid grid-cols-4 gap-2 text-center text-xs text-mist">
      <div>
        <dt>Players</dt>
        <dd className="font-pixel text-sm text-bone">{formatNumber(entry.players)}</dd>
      </div>
      <div>
        <dt>Finished</dt>
        <dd className="font-pixel text-sm text-bone">{formatNumber(entry.finishers)}</dd>
      </div>
      <div>
        <dt>Clear rate</dt>
        <dd className="font-pixel text-sm text-bone">{Math.round(entry.clearRate * 100)}%</dd>
      </div>
      <div>
        <dt>Avg score</dt>
        <dd className="font-pixel text-sm text-bone">{formatNumber(entry.avgScore)}</dd>
      </div>
    </dl>
    <div className="mt-3">
      <RatingBar entry={entry} />
    </div>
    {entry.champion ? (
      <p className="mt-2 flex items-center gap-2 text-xs text-mist">
        <Sprite id="icon:crown" scale={2} /> Champion u/{entry.champion.username} ({formatNumber(entry.champion.score)} pts) forged the next lair.
      </p>
    ) : null}
  </li>
);

export const HallScreen = ({ onBack }: { onBack: () => void }) => {
  const [entries, setEntries] = useState<HallEntry[] | null>(null);
  const [cursor, setCursor] = useState<number | null>(0);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);

  useEffect(() => {
    let cancelled = false;
    api
      .hall(0)
      .then((res) => {
        if (cancelled) return;
        setEntries(res.entries);
        setCursor(res.nextCursor);
        setError(null);
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(errorMessage(e));
      });
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  const more = async () => {
    if (cursor === null) return;
    setLoadingMore(true);
    try {
      const res = await api.hall(cursor);
      setEntries((prev) => [...(prev ?? []), ...res.entries]);
      setCursor(res.nextCursor);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLoadingMore(false);
    }
  };

  return (
    <div className="mx-auto flex max-w-xl flex-col gap-3 pb-12">
      <ScreenHeader title="Hall of Wardens" onBack={onBack} />
      <div className="flex flex-col gap-3 px-3">
        <details className="panel p-3 text-sm">
          <summary className="cursor-pointer font-pixel font-bold text-gold">How Warden titles are earned</summary>
          <ul className="mt-2 space-y-2">
            {TITLE_IDS.map((t) => (
              <li key={t}>
                <span className="font-pixel font-bold text-bone">{TITLES[t].name}:</span> <span className="text-mist">{TITLES[t].criteria}</span>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-stone">Titles are awarded when the lair&apos;s day closes. Fallback lairs earn no titles.</p>
        </details>
        {error ? <ErrorNote message={error} onRetry={() => setAttempt((a) => a + 1)} /> : null}
        {!entries && !error ? <Loading label="Unrolling the scrolls..." /> : null}
        {entries && entries.length === 0 ? (
          <p className="panel p-4 text-center text-sm text-mist">
            The Hall is empty. The first champion will be crowned when today&apos;s leaderboard closes.
          </p>
        ) : null}
        {entries ? (
          <ol className="flex flex-col gap-3">
            {entries.map((e) => (
              <HallCard key={e.day} entry={e} />
            ))}
          </ol>
        ) : null}
        {cursor !== null && entries && entries.length > 0 ? (
          <button type="button" className="btn btn-ghost" disabled={loadingMore} onClick={() => void more()}>
            {loadingMore ? 'Loading...' : 'Older lairs'}
          </button>
        ) : null}
      </div>
    </div>
  );
};
