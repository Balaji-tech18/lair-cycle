import { useSyncExternalStore } from 'react';

// The server clock is the source of truth for the daily cycle; the client only
// keeps an offset so countdowns match it.
let offsetMs = 0;

export const syncServerClock = (serverNow: number): void => {
  offsetMs = serverNow - Date.now();
};

const subscribe = (notify: () => void) => {
  const id = setInterval(notify, 1000);
  return () => clearInterval(id);
};

const snapshot = () => Math.floor((Date.now() + offsetMs) / 1000);

/** Current server time in ms, re-rendering once per second. */
export const useServerNow = (): number => useSyncExternalStore(subscribe, snapshot, snapshot) * 1000;

export const formatCountdown = (ms: number): string => {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
};

export const formatDuration = (ms: number): string => {
  const total = Math.max(0, Math.round(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
};

export const formatUtcTime = (ms: number): string => {
  const d = new Date(ms);
  return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')} UTC`;
};

export const formatNumber = (n: number): string => n.toLocaleString('en-US');

export const formatDayKey = (key: string): string => {
  const date = key.slice(0, 10);
  const t = Date.parse(`${date}T00:00:00Z`);
  if (!Number.isFinite(t)) return key;
  const label = new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  return key.length > 10 ? `${label} ${key.slice(11, 13)}:${key.slice(13, 15)}` : label;
};
