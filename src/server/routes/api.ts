import { Hono, type Context } from 'hono';
import type { ApiError } from '../../shared/api.ts';
import { commentResult, rateDungeon } from '../core/community.ts';
import { forgeState, saveDraft, submitForge, testForge, validateForge } from '../core/forge.ts';
import { hall, init, leaderboard, splash } from '../core/info.ts';
import type { Identity, Result } from '../core/records.ts';
import { act, getRun, startRun } from '../core/runs.ts';
import { createDeps, currentIdentity, currentSnoovatar } from '../devvit.ts';

export const api = new Hono();

const send = <T extends object>(c: Context, result: Result<T>) => {
  if (result.ok) return c.json(result, 200);
  const payload: ApiError = { ok: false, code: result.code, error: result.error };
  if (result.view) payload.view = result.view;
  return c.json(payload, result.status);
};

const readBody = async (c: Context): Promise<unknown> => {
  try {
    const body: unknown = await c.req.json();
    return body;
  } catch {
    return undefined;
  }
};

const unauthenticated = (c: Context) =>
  c.json<ApiError>({ ok: false, code: 'unauthenticated', error: 'Log in to Reddit to play.' }, 401);

/** Runs a handler that requires a logged-in Reddit account. */
const withUser = async (c: Context, handler: (ident: Identity) => Promise<Response>): Promise<Response> => {
  const ident = await currentIdentity();
  if (!ident) return unauthenticated(c);
  return handler(ident);
};

api.get('/splash', async (c) => {
  const ident = await currentIdentity();
  return c.json(await splash(await createDeps(), ident?.username ?? null), 200);
});

api.get('/init', async (c) => {
  const ident = await currentIdentity();
  return c.json(await init(await createDeps(), ident, ident ? currentSnoovatar() : null), 200);
});

api.post('/run/start', (c) =>
  withUser(c, async (ident) => send(c, await startRun(await createDeps(), ident, await readBody(c))))
);

api.get('/run/:runId', (c) =>
  withUser(c, async (ident) => send(c, await getRun(await createDeps(), ident, c.req.param('runId'))))
);

api.post('/run/action', (c) =>
  withUser(c, async (ident) => send(c, await act(await createDeps(), ident, await readBody(c))))
);

api.get('/leaderboard', async (c) => {
  const ident = await currentIdentity();
  return send(c, await leaderboard(await createDeps(), ident, c.req.query('day'), c.req.query('offset')));
});

api.get('/hall', async (c) => c.json(await hall(await createDeps(), c.req.query('cursor')), 200));

api.post('/rate', (c) =>
  withUser(c, async (ident) => send(c, await rateDungeon(await createDeps(), ident, await readBody(c))))
);

api.get('/forge', (c) => withUser(c, async (ident) => send(c, await forgeState(await createDeps(), ident))));

api.post('/forge/draft', (c) =>
  withUser(c, async (ident) => send(c, await saveDraft(await createDeps(), ident, await readBody(c))))
);

api.post('/forge/validate', (c) =>
  withUser(c, async (ident) => send(c, await validateForge(await createDeps(), ident, await readBody(c))))
);

api.post('/forge/test', (c) =>
  withUser(c, async (ident) => send(c, await testForge(await createDeps(), ident, await readBody(c))))
);

api.post('/forge/submit', (c) =>
  withUser(c, async (ident) => send(c, await submitForge(await createDeps(), ident, await readBody(c))))
);

api.post('/comment', (c) =>
  withUser(c, async (ident) => send(c, await commentResult(await createDeps(), ident, await readBody(c))))
);

api.onError((error, c) => {
  console.error('API error', error);
  return c.json<ApiError>(
    { ok: false, code: 'server_error', error: 'The lair trembles. Something went wrong, please try again.' },
    500
  );
});
