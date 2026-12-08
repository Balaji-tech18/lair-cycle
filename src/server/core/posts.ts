// Text for the posts and comments the app account creates.

import { THEMES } from '../../shared/game/content.ts';
import type { DayRecord } from './records.ts';

export const dailyPostTitle = (day: DayRecord): string => {
  const theme = THEMES[day.dungeon.theme].name;
  const forgedBy = day.dmUsername
    ? day.generated
      ? ` · forged by the Ancient Spirits for u/${day.dmUsername}`
      : ` · forged by u/${day.dmUsername}`
    : '';
  return `Lair Cycle · Day ${day.seq} · ${theme}${forgedBy}`;
};

export const resultsThreadText = (day: DayRecord): string =>
  `**Day ${day.seq} results thread.** Finish your run, then use "Comment my result" in the game to reply here.\n\n` +
  "Today's top scorer becomes tomorrow's Warden and builds the next lair.";
