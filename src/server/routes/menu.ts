import { Hono } from 'hono';
import type { UiResponse } from '@devvit/web/shared';
import { phaseAt } from '../../shared/game/schedule.ts';
import { ensureCycle } from '../core/cycle.ts';
import { skipToNextPhase } from '../core/testing.ts';
import { createDeps, createGamePost, subredditName, testingToolsAllowed } from '../devvit.ts';

export const menu = new Hono();

menu.post('/post-create', async (c) => {
  try {
    const post = await createGamePost();
    return c.json<UiResponse>(
      { navigateTo: `https://reddit.com/r/${subredditName()}/comments/${post.id}` },
      200
    );
  } catch (error) {
    console.error(`Error creating post: ${error}`);
    return c.json<UiResponse>({ showToast: 'Failed to create the Lair Cycle post' }, 400);
  }
});

menu.post('/run-maintenance', async (c) => {
  try {
    const deps = await createDeps();
    const day = await ensureCycle(deps);
    return c.json<UiResponse>(
      {
        showToast: {
          text: `Lair Cycle is on day ${day.seq} (${phaseAt(day, deps.now())}).`,
          appearance: 'success',
        },
      },
      200
    );
  } catch (error) {
    console.error('Maintenance failed', error);
    return c.json<UiResponse>({ showToast: 'Daily maintenance failed. Check the logs.' }, 400);
  }
});

// Testing only: jump to the next close, Forge deadline or new day.
menu.post('/skip-phase', async (c) => {
  try {
    if (!(await testingToolsAllowed())) {
      return c.json<UiResponse>(
        {
          showToast:
            'Testing tools are off here. They are always on in playtest subreddits (names ending in _dev), or a moderator can turn them on in the app settings.',
        },
        200
      );
    }
    const result = await skipToNextPhase(await createDeps());
    console.log(`Time skip: ${result.message}`);
    const sub = subredditName();
    const newPost =
      result.day.key !== result.previousKey && result.postId && sub
        ? { navigateTo: `https://www.reddit.com/r/${sub}/comments/${result.postId.replace(/^t3_/, '')}` }
        : {};
    return c.json<UiResponse>({ showToast: { text: result.message, appearance: 'success' }, ...newPost }, 200);
  } catch (error) {
    console.error('Time skip failed', error);
    return c.json<UiResponse>({ showToast: 'The time skip failed. Check the playtest logs.' }, 400);
  }
});
