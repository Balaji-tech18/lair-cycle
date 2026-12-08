// Leaderboard ordering. Redis sorted sets rank by one number, so the score and
// the tie-breakers (boss defeated, remaining HP, faster time) are packed into it.

const MAX_HP = 999;
const MAX_SECONDS = 99_999;

export const rankValue = (score: number, bossDefeated: boolean, hp: number, durationMs: number): number => {
  const seconds = Math.min(MAX_SECONDS, Math.max(0, Math.round(durationMs / 1000)));
  return (
    Math.max(0, Math.round(score)) * 1e9 +
    (bossDefeated ? 1 : 0) * 1e8 +
    Math.min(MAX_HP, Math.max(0, Math.round(hp))) * 1e5 +
    (MAX_SECONDS - seconds)
  );
};

/** Inverse of rankValue's score component (used for display and validation). */
export const scoreFromRank = (value: number): number => Math.floor(value / 1e9);
