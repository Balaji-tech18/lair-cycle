// UTC daily cycle math. All times are server timestamps in milliseconds.
//
// A cycle "day" is split into three phases:
//   open     [start, close)     scored runs allowed
//   forging  [close, deadline)  winner finalized, champion builds tomorrow's dungeon
//   sealing  [deadline, end)    fallback generated if needed, next day prepared

export type ScheduleConfig = {
  /** Hour (UTC, 1-23) when scored runs close and the winner is decided. */
  closeHourUtc: number;
  /** Hour (UTC) when the champion's forging window ends. Must be after closeHourUtc. */
  deadlineHourUtc: number;
  /** When > 0, a whole "day" lasts this many minutes (for playtesting). */
  demoCycleMinutes: number;
};

export const DEFAULT_SCHEDULE: ScheduleConfig = {
  closeHourUtc: 20,
  deadlineHourUtc: 23,
  demoCycleMinutes: 0,
};

export type DayWindow = {
  key: string;
  start: number;
  close: number;
  deadline: number;
  end: number;
};

export type Phase = 'open' | 'forging' | 'sealing';

const DAY_MS = 86_400_000;

const clampInt = (value: number, min: number, max: number, fallback: number): number =>
  Number.isFinite(value) ? Math.min(max, Math.max(min, Math.round(value))) : fallback;

/** Coerces raw (possibly misconfigured) settings into a valid schedule. */
export const normalizeSchedule = (raw: Partial<Record<keyof ScheduleConfig, unknown>>): ScheduleConfig => {
  const num = (v: unknown): number => (typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN);
  const close = clampInt(num(raw.closeHourUtc), 1, 22, DEFAULT_SCHEDULE.closeHourUtc);
  let deadline = clampInt(num(raw.deadlineHourUtc), 2, 23, DEFAULT_SCHEDULE.deadlineHourUtc);
  if (deadline <= close) deadline = Math.min(23, close + 1);
  const demoRaw = num(raw.demoCycleMinutes);
  const demo = Number.isFinite(demoRaw) && demoRaw > 0 ? clampInt(demoRaw, 10, 720, 0) : 0;
  return { closeHourUtc: close, deadlineHourUtc: deadline, demoCycleMinutes: demo };
};

export const cycleLengthMs = (cfg: ScheduleConfig): number =>
  cfg.demoCycleMinutes > 0 ? cfg.demoCycleMinutes * 60_000 : DAY_MS;

const pad = (n: number): string => String(n).padStart(2, '0');

export const dayKeyFor = (start: number, cfg: ScheduleConfig): string => {
  const d = new Date(start);
  const date = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  return cfg.demoCycleMinutes > 0 ? `${date}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}` : date;
};

/** The cycle window containing `now`. Day boundaries are aligned to UTC midnight. */
export const windowAt = (now: number, cfg: ScheduleConfig): DayWindow => {
  const length = cycleLengthMs(cfg);
  const start = Math.floor(now / length) * length;
  return {
    key: dayKeyFor(start, cfg),
    start,
    close: start + Math.round((length * cfg.closeHourUtc) / 24),
    deadline: start + Math.round((length * cfg.deadlineHourUtc) / 24),
    end: start + length,
  };
};

export const phaseAt = (w: DayWindow, now: number): Phase =>
  now < w.close ? 'open' : now < w.deadline ? 'forging' : 'sealing';

/** Grace period after close before results are finalized, so in-flight runs settle. */
export const FINALIZE_GRACE_MS = 60_000;

/** "Today" (UTC) as YYYY-MM-DD, used for streaks independent of demo cycles. */
export const utcDate = (now: number): string => {
  const d = new Date(now);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
};

export const previousUtcDate = (date: string): string => {
  const t = Date.parse(`${date}T00:00:00Z`);
  return Number.isFinite(t) ? utcDate(t - DAY_MS) : date;
};

export const nextUtcDate = (date: string): string => {
  const t = Date.parse(`${date}T00:00:00Z`);
  return Number.isFinite(t) ? utcDate(t + DAY_MS) : date;
};
