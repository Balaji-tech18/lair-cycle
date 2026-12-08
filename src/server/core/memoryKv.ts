// In-memory KV with Redis semantics for the commands the game uses.
// Used by unit tests to exercise the server logic, including concurrency.

import type { KV, ZMember, ZRangeOpts } from './kv.ts';

type Entry =
  | { type: 'string'; value: string; expiresAt: number | null }
  | { type: 'hash'; value: Map<string, string>; expiresAt: number | null }
  | { type: 'zset'; value: Map<string, number>; expiresAt: number | null };

const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

export class MemoryKV implements KV {
  private data = new Map<string, Entry>();
  now: () => number;

  constructor(now: () => number = () => Date.now()) {
    this.now = now;
  }

  private live(key: string): Entry | undefined {
    const entry = this.data.get(key);
    if (entry && entry.expiresAt !== null && entry.expiresAt <= this.now()) {
      this.data.delete(key);
      return undefined;
    }
    return entry;
  }

  private hash(key: string, create: boolean): Map<string, string> | undefined {
    const entry = this.live(key);
    if (entry) {
      if (entry.type !== 'hash') throw new Error(`WRONGTYPE ${key}`);
      return entry.value;
    }
    if (!create) return undefined;
    const value = new Map<string, string>();
    this.data.set(key, { type: 'hash', value, expiresAt: null });
    return value;
  }

  private zset(key: string, create: boolean): Map<string, number> | undefined {
    const entry = this.live(key);
    if (entry) {
      if (entry.type !== 'zset') throw new Error(`WRONGTYPE ${key}`);
      return entry.value;
    }
    if (!create) return undefined;
    const value = new Map<string, number>();
    this.data.set(key, { type: 'zset', value, expiresAt: null });
    return value;
  }

  /** Number of keys currently stored (for assertions). */
  size(): number {
    return this.data.size;
  }

  async get(key: string): Promise<string | undefined> {
    await tick();
    const entry = this.live(key);
    if (!entry) return undefined;
    if (entry.type !== 'string') throw new Error(`WRONGTYPE ${key}`);
    return entry.value;
  }

  async set(key: string, value: string, options?: { nx?: boolean; expiration?: Date }): Promise<string> {
    await tick();
    if (options?.nx && this.live(key)) return '';
    this.data.set(key, {
      type: 'string',
      value,
      expiresAt: options?.expiration ? options.expiration.getTime() : null,
    });
    return 'OK';
  }

  async del(...keys: string[]): Promise<void> {
    await tick();
    for (const key of keys) this.data.delete(key);
  }

  async expire(key: string, seconds: number): Promise<void> {
    await tick();
    const entry = this.live(key);
    if (entry) entry.expiresAt = this.now() + seconds * 1000;
  }

  async incrBy(key: string, value: number): Promise<number> {
    await tick();
    const entry = this.live(key);
    const current = entry && entry.type === 'string' ? Number(entry.value) : 0;
    const next = current + value;
    this.data.set(key, { type: 'string', value: String(next), expiresAt: entry?.expiresAt ?? null });
    return next;
  }

  async hGet(key: string, field: string): Promise<string | undefined> {
    await tick();
    return this.hash(key, false)?.get(field);
  }

  async hSet(key: string, fieldValues: { [field: string]: string }): Promise<number> {
    await tick();
    const h = this.hash(key, true);
    if (!h) return 0;
    let added = 0;
    for (const [field, value] of Object.entries(fieldValues)) {
      if (!h.has(field)) added++;
      h.set(field, value);
    }
    return added;
  }

  async hSetNX(key: string, field: string, value: string): Promise<number> {
    await tick();
    const h = this.hash(key, true);
    if (!h || h.has(field)) return 0;
    h.set(field, value);
    return 1;
  }

  async hGetAll(key: string): Promise<Record<string, string>> {
    await tick();
    return Object.fromEntries(this.hash(key, false) ?? new Map<string, string>());
  }

  async hMGet(key: string, fields: string[]): Promise<(string | null)[]> {
    await tick();
    const h = this.hash(key, false);
    return fields.map((f) => h?.get(f) ?? null);
  }

  async hIncrBy(key: string, field: string, value: number): Promise<number> {
    await tick();
    const h = this.hash(key, true);
    if (!h) return 0;
    const next = Number(h.get(field) ?? '0') + value;
    h.set(field, String(next));
    return next;
  }

  async hDel(key: string, fields: string[]): Promise<number> {
    await tick();
    const h = this.hash(key, false);
    if (!h) return 0;
    let removed = 0;
    for (const field of fields) if (h.delete(field)) removed++;
    return removed;
  }

  async hLen(key: string): Promise<number> {
    await tick();
    return this.hash(key, false)?.size ?? 0;
  }

  async zAdd(key: string, ...members: ZMember[]): Promise<number> {
    await tick();
    const z = this.zset(key, true);
    if (!z) return 0;
    let added = 0;
    for (const m of members) {
      if (!z.has(m.member)) added++;
      z.set(m.member, m.score);
    }
    return added;
  }

  private sorted(key: string): ZMember[] {
    const z = this.zset(key, false);
    if (!z) return [];
    return [...z.entries()]
      .map(([member, score]) => ({ member, score }))
      .sort((a, b) => a.score - b.score || (a.member < b.member ? -1 : a.member > b.member ? 1 : 0));
  }

  async zRange(
    key: string,
    start: number | string,
    stop: number | string,
    options?: ZRangeOpts
  ): Promise<ZMember[]> {
    await tick();
    const all = this.sorted(key);
    const by = options?.by ?? 'rank';
    if (by === 'score') {
      const parse = (v: number | string): number =>
        v === '-inf' ? -Infinity : v === '+inf' || v === 'inf' ? Infinity : Number(v);
      const lo = parse(start);
      const hi = parse(stop);
      let list = all.filter((m) => m.score >= lo && m.score <= hi);
      if (options?.reverse) list = list.reverse();
      if (options?.limit) list = list.slice(options.limit.offset, options.limit.offset + options.limit.count);
      return list;
    }
    const list = options?.reverse ? [...all].reverse() : all;
    const n = list.length;
    const norm = (v: number) => (v < 0 ? n + v : v);
    const s = Math.max(0, norm(Number(start)));
    const e = Math.min(n - 1, norm(Number(stop)));
    return s > e ? [] : list.slice(s, e + 1);
  }

  async zScore(key: string, member: string): Promise<number | undefined> {
    await tick();
    return this.zset(key, false)?.get(member);
  }

  async zRank(key: string, member: string): Promise<number | undefined> {
    await tick();
    const index = this.sorted(key).findIndex((m) => m.member === member);
    return index < 0 ? undefined : index;
  }

  async zCard(key: string): Promise<number> {
    await tick();
    return this.zset(key, false)?.size ?? 0;
  }
}
