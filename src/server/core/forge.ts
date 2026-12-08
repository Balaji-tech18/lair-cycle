// The Dungeon Forge: only the reigning champion, only between the close and
// the deadline, and only once. Validation always runs on the server.

import type {
  ForgeStateResponse,
  ForgeValidateResponse,
  RunResponse,
  ValidationSummary,
} from '../../shared/api.ts';
import { starterDraft } from '../../shared/game/generator.ts';
import type { DungeonConfig } from '../../shared/game/types.ts';
import { checkRules, parseDraft, validateDungeon, type ValidationResult } from '../../shared/game/validate.ts';
import { ensureCycle, getChampion, getForged, isFinalized } from './cycle.ts';
import { K, isRecord, parseJson } from './kv.ts';
import { recordDungeonBuilt } from './profile.ts';
import {
  fail,
  type DayRecord,
  type Deps,
  type Failure,
  type ForgedDungeon,
  type Identity,
  type Result,
} from './records.ts';
import { parseClass, startPreviewRun, withinRateLimit } from './runs.ts';

const MAX_DRAFT_BYTES = 20_000;

type ForgeContext = {
  day: DayRecord;
  forged: ForgedDungeon | null;
  isChampion: boolean;
  canForge: boolean;
  reason: string | null;
};

const forgeContext = async (deps: Deps, ident: Identity): Promise<ForgeContext> => {
  const kv = deps.kv;
  const day = await ensureCycle(deps);
  const now = deps.now();
  const [finalized, champion, forged] = await Promise.all([
    isFinalized(kv, day.key),
    getChampion(kv, day.key),
    getForged(kv, day.key),
  ]);
  const isChampion = champion !== null && champion.userId === ident.userId;
  let reason: string | null = null;
  if (!isChampion) reason = "Only today's champion can forge tomorrow's lair.";
  else if (!finalized) reason = "The forge opens once today's results are final.";
  else if (forged) {
    reason = forged.generated
      ? 'The deadline passed, so the Ancient Spirits forged a fallback lair in your name.'
      : 'Your lair is sealed. It opens to challengers when the next day begins.';
  } else if (now >= day.deadline) reason = 'The forging window has closed.';
  return { day, forged, isChampion, canForge: reason === null, reason };
};

const summary = (r: ValidationResult): ValidationSummary => ({
  ok: r.ok,
  errors: r.errors,
  warnings: r.warnings,
  cost: r.cost,
  breakdown: r.breakdown,
  sim: r.sim,
});

const denied = (ctx: ForgeContext): Failure =>
  fail(403, ctx.isChampion ? (ctx.forged ? 'locked' : 'deadline') : 'not_champion', ctx.reason ?? 'The forge is closed.');

const draftFrom = (body: unknown): { raw: unknown; tooBig: boolean } => {
  const raw = isRecord(body) ? body.draft : undefined;
  const size = JSON.stringify(raw ?? null).length;
  return { raw, tooBig: size > MAX_DRAFT_BYTES };
};

export const forgeState = async (deps: Deps, ident: Identity): Promise<Result<ForgeStateResponse>> => {
  const ctx = await forgeContext(deps, ident);
  const saved = parseDraft(parseJson(await deps.kv.hGet(K.forge(ctx.day.key), `draft:${ident.userId}`)));
  const draft: DungeonConfig = saved.dungeon ?? starterDraft();
  return {
    ok: true,
    canForge: ctx.canForge,
    reason: ctx.reason,
    deadline: ctx.day.deadline,
    dayNumber: ctx.day.seq + 1,
    draft,
    submitted:
      ctx.forged && ctx.forged.dmUserId === ident.userId
        ? { config: ctx.forged.config, generated: ctx.forged.generated }
        : null,
  };
};

export const saveDraft = async (deps: Deps, ident: Identity, body: unknown): Promise<Result<{ saved: true }>> => {
  const ctx = await forgeContext(deps, ident);
  if (!ctx.canForge) return denied(ctx);
  const { raw, tooBig } = draftFrom(body);
  if (tooBig) return fail(400, 'invalid_lair', 'That blueprint is too large.');
  const parsed = parseDraft(raw);
  if (!parsed.dungeon) return fail(400, 'invalid_lair', parsed.errors[0] ?? 'The blueprint is unreadable.');
  await deps.kv.hSet(K.forge(ctx.day.key), { [`draft:${ident.userId}`]: JSON.stringify(parsed.dungeon) });
  return { ok: true, saved: true };
};

export const validateForge = async (
  deps: Deps,
  ident: Identity,
  body: unknown
): Promise<Result<ForgeValidateResponse>> => {
  const ctx = await forgeContext(deps, ident);
  if (!ctx.canForge) return denied(ctx);
  if (!(await withinRateLimit(deps.kv, ident.userId, deps.now(), 10, 60_000, 'forge'))) {
    return fail(429, 'rate_limited', 'The forge needs a moment to cool. Try again shortly.');
  }
  const { raw, tooBig } = draftFrom(body);
  if (tooBig) return fail(400, 'invalid_lair', 'That blueprint is too large.');
  return { ok: true, result: summary(validateDungeon(raw, { simulate: true, seeds: 8 })) };
};

export const submitForge = async (
  deps: Deps,
  ident: Identity,
  body: unknown
): Promise<Result<{ result: ValidationSummary; submitted: boolean }>> => {
  const ctx = await forgeContext(deps, ident);
  if (!ctx.canForge) return denied(ctx);
  if (!(await withinRateLimit(deps.kv, ident.userId, deps.now(), 10, 60_000, 'forge'))) {
    return fail(429, 'rate_limited', 'The forge needs a moment to cool. Try again shortly.');
  }
  const { raw, tooBig } = draftFrom(body);
  if (tooBig) return fail(400, 'invalid_lair', 'That blueprint is too large.');
  const result = validateDungeon(raw, { simulate: true, seeds: 10 });
  if (!result.ok || !result.dungeon) return { ok: true, result: summary(result), submitted: false };
  if (deps.now() >= ctx.day.deadline) return fail(403, 'deadline', 'The forging window has closed.');
  const forged: ForgedDungeon = {
    config: result.dungeon,
    dmUserId: ident.userId,
    dmUsername: ident.username,
    generated: false,
    submittedAt: deps.now(),
    cost: result.cost,
  };
  // HSETNX makes the submission atomic: once set, the dungeon is locked and
  // neither a second submission nor the fallback generator can replace it.
  if ((await deps.kv.hSetNX(K.forge(ctx.day.key), 'lair', JSON.stringify(forged))) !== 1) {
    return fail(409, 'locked', "Tomorrow's lair is already sealed.");
  }
  await deps.kv.hSet(K.forge(ctx.day.key), { [`draft:${ident.userId}`]: JSON.stringify(result.dungeon) });
  await recordDungeonBuilt(deps.kv, ident);
  deps.hooks.log?.(`u/${ident.username} sealed Day ${ctx.day.seq + 1}'s lair: "${result.dungeon.name}"`);
  return { ok: true, result: summary(result), submitted: true };
};

/** Test-run a draft as a practice preview. Never scored. */
export const testForge = async (deps: Deps, ident: Identity, body: unknown): Promise<Result<RunResponse>> => {
  const ctx = await forgeContext(deps, ident);
  if (!ctx.isChampion) return denied(ctx);
  const classId = isRecord(body) ? parseClass(body.classId) : null;
  if (!classId) return fail(400, 'bad_request', 'Choose a class for the test run.');
  const { raw, tooBig } = draftFrom(body);
  if (tooBig) return fail(400, 'invalid_lair', 'That blueprint is too large.');
  const parsed = parseDraft(raw);
  if (!parsed.dungeon) return fail(400, 'invalid_lair', parsed.errors[0] ?? 'The blueprint is unreadable.');
  const ruleErrors = checkRules(parsed.dungeon).errors.filter((e) => !e.startsWith('Over budget'));
  const errors = [...parsed.errors.filter((e) => !e.startsWith('Name your lair')), ...ruleErrors];
  if (errors.length > 0) return fail(400, 'invalid_lair', errors[0] ?? 'Fix the blueprint first.');
  const dungeon = { ...parsed.dungeon, name: parsed.dungeon.name || 'Untitled Lair' };
  return startPreviewRun(deps, ident, dungeon, classId);
};
