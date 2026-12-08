import type {
  ActionRequest,
  CommentResponse,
  ErrorCode,
  ForgeStateResponse,
  ForgeSubmitResponse,
  ForgeValidateResponse,
  HallResponse,
  InitResponse,
  LeaderboardResponse,
  RateRequest,
  RateResponse,
  RunResponse,
  SplashResponse,
  StartRunRequest,
} from '../../shared/api';
import type { ClassId, DungeonConfig, RunView } from '../../shared/game/types';

export class ApiFailure extends Error {
  readonly code: ErrorCode | 'network';
  readonly status: number;
  readonly view: RunView | undefined;

  constructor(code: ErrorCode | 'network', message: string, status: number, view?: RunView) {
    super(message);
    this.code = code;
    this.status = status;
    this.view = view;
  }
}

const request = async <T>(path: string, init?: RequestInit): Promise<T> => {
  let res: Response;
  try {
    res = await fetch(path, {
      ...init,
      headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    });
  } catch {
    throw new ApiFailure('network', 'Lost contact with the lair. Check your connection and try again.', 0);
  }
  const body = await res.json().catch(() => null);
  if (!res.ok || !body || body.ok !== true) {
    const message =
      body && typeof body.error === 'string' ? body.error : `The lair did not answer (HTTP ${res.status}).`;
    const code = body && typeof body.code === 'string' ? body.code : 'server_error';
    const view = body && typeof body.view === 'object' && body.view ? body.view : undefined;
    throw new ApiFailure(code, message, res.status, view);
  }
  const value: T = body;
  return value;
};

const get = <T>(path: string) => request<T>(path);
const post = <T>(path: string, body: unknown) => request<T>(path, { method: 'POST', body: JSON.stringify(body) });

export const api = {
  init: () => get<InitResponse>('/api/init'),
  splash: () => get<SplashResponse>('/api/splash'),
  startRun: (body: StartRunRequest) => post<RunResponse>('/api/run/start', body),
  getRun: (runId: string) => get<RunResponse>(`/api/run/${encodeURIComponent(runId)}`),
  act: (body: ActionRequest) => post<RunResponse>('/api/run/action', body),
  leaderboard: (day?: string, offset = 0) => {
    const params = new URLSearchParams();
    if (day) params.set('day', day);
    if (offset) params.set('offset', String(offset));
    const qs = params.toString();
    return get<LeaderboardResponse>(`/api/leaderboard${qs ? `?${qs}` : ''}`);
  },
  hall: (cursor = 0) => get<HallResponse>(`/api/hall?cursor=${cursor}`),
  rate: (body: RateRequest) => post<RateResponse>('/api/rate', body),
  forge: () => get<ForgeStateResponse>('/api/forge'),
  saveDraft: (draft: DungeonConfig) => post<{ ok: true; saved: true }>('/api/forge/draft', { draft }),
  validate: (draft: DungeonConfig) => post<ForgeValidateResponse>('/api/forge/validate', { draft }),
  testRun: (draft: DungeonConfig, classId: ClassId) => post<RunResponse>('/api/forge/test', { draft, classId }),
  submit: (draft: DungeonConfig) => post<ForgeSubmitResponse>('/api/forge/submit', { draft }),
  comment: (message: string) => post<CommentResponse>('/api/comment', { message }),
};

export const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : 'Something went wrong in the dark.';
