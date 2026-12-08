import { useState } from 'react';
import { showShareSheet, showToast } from '@devvit/web/client';
import type { MyStatus, RunResponse } from '../../shared/api';
import { CLASSES, RATINGS, RATING_IDS } from '../../shared/game/content';
import type { RatingId } from '../../shared/game/types';
import { CountUp, Modal, ScreenHeader, Sprite } from '../components/ui';
import { api, errorMessage } from '../lib/api';
import { sound } from '../lib/sound';
import { formatDuration, formatNumber } from '../lib/time';

export const ResultsScreen = ({
  response,
  me,
  dayNumber,
  onMenu,
  onLeaderboard,
  onPractice,
  onForge,
  onRated,
}: {
  response: RunResponse;
  me: MyStatus | null;
  dayNumber: number;
  onMenu: () => void;
  onLeaderboard: () => void;
  onPractice: () => void;
  onForge: (() => void) | null;
  onRated: () => void;
}) => {
  const { view, result } = response;
  const breakdown = result?.breakdown ?? view.score;
  const total = result?.score ?? view.score.total;
  const cls = CLASSES[view.classId];
  const won = view.status === 'victory';
  const sealed = view.status === 'expired';
  const [rating, setRating] = useState<RatingId | null>(me?.myRating ?? null);
  const [rateError, setRateError] = useState<string | null>(null);
  const [commentOpen, setCommentOpen] = useState(false);
  const [message, setMessage] = useState('');
  const [posting, setPosting] = useState(false);
  const [posted, setPosted] = useState(me?.hasCommented ?? false);
  const canRate = view.mode !== 'preview' && (me?.canRate ?? false) && rating === null;

  const rate = async (r: RatingId) => {
    sound.play('click');
    setRateError(null);
    try {
      await api.rate({ day: view.day, rating: r });
      setRating(r);
      onRated();
    } catch (error) {
      setRateError(errorMessage(error));
    }
  };

  const summary = `${won ? 'I conquered' : sealed ? 'I ran out of time in' : 'I fell in'} Lair Cycle Day ${dayNumber} (${view.dungeon.name}) as a ${cls.name}: ${total} points${result?.rank ? `, rank #${result.rank}` : ''}.`;

  const share = async () => {
    sound.play('click');
    try {
      await showShareSheet({ title: 'Lair Cycle', text: summary });
    } catch {
      try {
        await navigator.clipboard.writeText(summary);
        showToast('Result copied to clipboard');
      } catch {
        showToast('Sharing is not available here');
      }
    }
  };

  const postComment = async () => {
    setPosting(true);
    try {
      await api.comment(message);
      setPosted(true);
      setCommentOpen(false);
      showToast({ text: 'Your result was posted to the discussion.', appearance: 'success' });
    } catch (error) {
      showToast(errorMessage(error));
    } finally {
      setPosting(false);
    }
  };

  return (
    <div className="mx-auto flex max-w-xl flex-col gap-3 px-3 pb-12">
      <ScreenHeader title={view.mode === 'scored' ? 'Run complete' : view.mode === 'preview' ? 'Forge test complete' : 'Practice complete'} />
      <section className={`panel enter flex flex-col items-center gap-2 p-5 text-center ${won ? 'panel-gold' : 'panel-crimson'}`}>
        <Sprite id={won ? 'icon:crown' : 'icon:skull'} scale={4} />
        <h2 className={`title-glow font-pixel text-4xl font-bold ${won ? 'text-gold' : 'text-crimson'}`}>
          {won ? 'VICTORY' : sealed ? 'SEALED' : 'DEFEATED'}
        </h2>
        <p className="text-sm text-mist">
          {won
            ? `Your ${cls.name} conquered ${view.dungeon.name}.`
            : sealed
              ? 'The lair closed before you finished. This run was not scored.'
              : `Your ${cls.name} fell in room ${view.roomIndex + 1} of 5.`}
        </p>
        <p className="font-pixel text-5xl font-bold text-bone">
          <CountUp value={total} />
        </p>
        <p className="font-pixel text-sm text-gold">
          {view.mode === 'scored'
            ? result?.rank
              ? `Rank #${result.rank} of ${formatNumber(result.finishers)}`
              : sealed
                ? 'Not ranked'
                : 'Recording your score...'
            : 'Unranked'}
        </p>
      </section>

      <section className="panel p-4" aria-label="Score breakdown">
        <h3 className="font-pixel text-base font-bold text-gold">Score breakdown</h3>
        <table className="mt-2 w-full text-sm">
          <tbody>
            {breakdown.lines.map((line) => (
              <tr key={line.label} className={line.points === 0 ? 'text-stone' : 'text-bone'}>
                <td className="py-0.5">{line.label}</td>
                <td className="py-0.5 text-right font-pixel">+{line.points}</td>
              </tr>
            ))}
            <tr className="border-t border-edge font-bold text-gold">
              <td className="pt-1.5">Total</td>
              <td className="pt-1.5 text-right font-pixel">{total}</td>
            </tr>
          </tbody>
        </table>
        <dl className="mt-3 grid grid-cols-3 gap-2 text-center text-xs text-mist">
          <div>
            <dt>Time</dt>
            <dd className="font-pixel text-sm text-bone">{formatDuration((view.endedAt ?? view.startedAt) - view.startedAt)}</dd>
          </div>
          <div>
            <dt>HP left</dt>
            <dd className="font-pixel text-sm text-bone">
              {view.hero.hp}/{view.hero.maxHp}
            </dd>
          </div>
          <div>
            <dt>Gold</dt>
            <dd className="font-pixel text-sm text-bone">{view.gold}</dd>
          </div>
          <div>
            <dt>Damage dealt</dt>
            <dd className="font-pixel text-sm text-bone">{view.stats.damageDealt}</dd>
          </div>
          <div>
            <dt>Traps hit</dt>
            <dd className="font-pixel text-sm text-bone">{view.stats.trapsTriggered}</dd>
          </div>
          <div>
            <dt>Secret</dt>
            <dd className="font-pixel text-sm text-bone">{view.secretFound ? 'Found' : 'Missed'}</dd>
          </div>
        </dl>
      </section>

      {view.mode !== 'preview' ? (
        <section className="panel p-4" aria-label="Rate this lair">
          <h3 className="font-pixel text-base font-bold text-gold">Rate this lair</h3>
          <p className="text-xs text-mist">Ratings shape the Hall of Wardens. They never change scores.</p>
          <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
            {RATING_IDS.map((r) => (
              <button
                key={r}
                type="button"
                className="chip justify-center"
                aria-pressed={rating === r}
                disabled={!canRate && rating !== r}
                onClick={() => void rate(r)}
              >
                {RATINGS[r].name}
              </button>
            ))}
          </div>
          {rating ? <p className="mt-2 text-xs text-venom">Thanks! Your rating is recorded.</p> : null}
          {!rating && !canRate ? <p className="mt-2 text-xs text-stone">Finish a run here to rate it (one vote per account).</p> : null}
          {rateError ? <p className="mt-2 text-xs text-crimson">{rateError}</p> : null}
        </section>
      ) : null}

      <div className="grid grid-cols-2 gap-3">
        <button type="button" className="btn" onClick={() => void share()}>
          Share result
        </button>
        {view.mode === 'scored' && !sealed ? (
          <button type="button" className="btn" disabled={posted} onClick={() => setCommentOpen(true)}>
            {posted ? 'Comment posted' : 'Comment my result'}
          </button>
        ) : (
          <button type="button" className="btn" onClick={onLeaderboard}>
            Leaderboard
          </button>
        )}
      </div>
      {onForge ? (
        <button type="button" className="btn btn-gold w-full" onClick={onForge}>
          Back to the Lair Forge
        </button>
      ) : (
        <div className="grid grid-cols-2 gap-3">
          <button type="button" className="btn btn-gold" onClick={onLeaderboard}>
            Leaderboard
          </button>
          <button type="button" className="btn" onClick={onPractice}>
            Practice again
          </button>
        </div>
      )}
      <button type="button" className="btn btn-ghost w-full" onClick={onMenu}>
        Main menu
      </button>

      <Modal open={commentOpen} title="Comment my result" onClose={() => setCommentOpen(false)}>
        <p className="text-sm text-mist">
          This posts a comment <span className="font-bold text-bone">from your Reddit account</span> on today&apos;s Lair Cycle post.
          Without a message it replies to the pinned results thread.
        </p>
        <p className="mt-2 rounded bg-night p-2 text-sm text-bone">{summary}</p>
        <label className="mt-3 block text-sm text-mist" htmlFor="comment-message">
          Add a message (optional)
        </label>
        <textarea
          id="comment-message"
          className="mt-1 w-full rounded bg-night p-2 text-sm text-bone outline-none ring-2 ring-edge focus:ring-cyan"
          maxLength={280}
          rows={3}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
        />
        <div className="mt-3 grid grid-cols-2 gap-3">
          <button type="button" className="btn" onClick={() => setCommentOpen(false)}>
            Cancel
          </button>
          <button type="button" className="btn btn-gold" disabled={posting} onClick={() => void postComment()}>
            {posting ? 'Posting...' : 'Post comment'}
          </button>
        </div>
      </Modal>
    </div>
  );
};
