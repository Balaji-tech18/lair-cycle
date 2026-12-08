// Dungeon Master titles, awarded from measurable results when a day closes.

import type { RatingId, TitleId } from './types.ts';

export type DungeonOutcome = {
  /** Players who finished a scored run (victory or defeat). */
  finishers: number;
  victories: number;
  /** Gold collected across all finished runs. */
  totalGold: number;
  /** Finishers who triggered at least one trap. */
  trapVictims: number;
  /** Finishers who found the secret passage. */
  secretFinders: number;
  ratings: Record<RatingId, number>;
};

export const TITLE_MIN_FINISHERS = 2;

export const TITLES: Record<TitleId, { name: string; criteria: string }> = {
  architect: {
    name: 'The Architect',
    criteria: `At least ${TITLE_MIN_FINISHERS} finishers, at least one victory, and 25% or more of finishers cleared the lair.`,
  },
  merciless: {
    name: 'The Merciless',
    criteria: `At least ${TITLE_MIN_FINISHERS} finishers and either a clear rate under 25%, or a community rating majority of Brutal/Impossible.`,
  },
  treasureLord: {
    name: 'The Treasure Lord',
    criteria: `At least ${TITLE_MIN_FINISHERS} finishers, who collected 120 gold or more on average.`,
  },
  mastermind: {
    name: 'The Mastermind',
    criteria: `At least ${TITLE_MIN_FINISHERS} finishers, 60% or more of them triggered a trap, and the clear rate stayed at 20% or higher.`,
  },
};

export const TITLE_IDS: TitleId[] = ['architect', 'merciless', 'treasureLord', 'mastermind'];

export const majorityRating = (ratings: Record<RatingId, number>): RatingId | null => {
  let best: RatingId | null = null;
  let bestCount = 0;
  let tie = false;
  const order: RatingId[] = ['easy', 'balanced', 'brutal', 'impossible'];
  for (const id of order) {
    const count = ratings[id];
    if (count > bestCount) {
      best = id;
      bestCount = count;
      tie = false;
    } else if (count === bestCount && count > 0) {
      tie = true;
    }
  }
  return tie ? null : best;
};

export const awardTitles = (o: DungeonOutcome): TitleId[] => {
  if (o.finishers < TITLE_MIN_FINISHERS) return [];
  const clearRate = o.victories / o.finishers;
  const titles: TitleId[] = [];
  if (o.victories >= 1 && clearRate >= 0.25) titles.push('architect');
  const votes = o.ratings.easy + o.ratings.balanced + o.ratings.brutal + o.ratings.impossible;
  const majority = majorityRating(o.ratings);
  const ratedHarsh = votes >= TITLE_MIN_FINISHERS && (majority === 'brutal' || majority === 'impossible');
  if (clearRate < 0.25 || ratedHarsh) titles.push('merciless');
  if (o.totalGold / o.finishers >= 120) titles.push('treasureLord');
  if (o.trapVictims / o.finishers >= 0.6 && clearRate >= 0.2) titles.push('mastermind');
  return titles;
};
