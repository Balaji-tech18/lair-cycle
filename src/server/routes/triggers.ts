import { Hono } from 'hono';
import type { TriggerResponse } from '@devvit/web/shared';
import { ensureCycle } from '../core/cycle.ts';
import { createDeps } from '../devvit.ts';

export const triggers = new Hono();

// Installing or upgrading the app starts (or resumes) the daily cycle. The
// first day uses a generated dungeon and gets its own post.
const startCycle = async (label: string) => {
  try {
    const day = await ensureCycle(await createDeps());
    console.log(`${label}: cycle at day ${day.seq} (${day.key})`);
  } catch (error) {
    console.error(`${label}: starting the cycle failed`, error);
  }
};

triggers.post('/on-app-install', async (c) => {
  await startCycle('App install');
  return c.json<TriggerResponse>({}, 200);
});

triggers.post('/on-app-upgrade', async (c) => {
  await startCycle('App upgrade');
  return c.json<TriggerResponse>({}, 200);
});
