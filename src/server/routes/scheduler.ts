import { Hono } from 'hono';
import type { TaskResponse } from '@devvit/web/server';
import { phaseAt } from '../../shared/game/schedule.ts';
import { ensureCycle } from '../core/cycle.ts';
import { K } from '../core/kv.ts';
import { PHASE_TEXT } from '../core/testing.ts';
import { createDeps } from '../devvit.ts';

export const scheduler = new Hono();

// Runs every minute (see devvit.json). All transitions are idempotent, so a
// duplicate or late execution cannot crown two champions or create two lairs.
// It logs only when the day or phase changes, so the logs show each transition.
scheduler.post('/cycle-tick', async (c) => {
  try {
    const deps = await createDeps();
    const day = await ensureCycle(deps);
    const phase = phaseAt(day, deps.now());
    const marker = `${day.key}:${phase}`;
    if ((await deps.kv.get(K.tickMarker)) !== marker) {
      await deps.kv.set(K.tickMarker, marker);
      console.log(`Lair Cycle: Day ${day.seq} (${day.key}) is ${PHASE_TEXT[phase]}.`);
    }
  } catch (error) {
    console.error('Cycle tick failed', error);
  }
  return c.json<TaskResponse>({}, 200);
});
