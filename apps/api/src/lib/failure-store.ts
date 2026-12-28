import { randomUUID } from "node:crypto";
import type { Valkey } from "./valkey";

/**
 * Sliding-window failure counters for lockouts (admin sign-in): `max` failures inside `windowMs` lock
 * a key until the oldest of those failures leaves the window.
 */
export interface FailureStore {
  /** Milliseconds until every key is usable again (0 when none is locked). */
  lockedFor(keys: string[], now?: number): Promise<number>;
  fail(keys: string[], now?: number): Promise<void>;
  clear(key: string): Promise<void>;
  reset(): Promise<void>;
}

interface Limits {
  windowMs: number;
  max: number;
}

export function memoryFailureStore({ windowMs, max }: Limits): FailureStore {
  const fails = new Map<string, number[]>();
  const recent = (key: string, now: number) => (fails.get(key) ?? []).filter((t) => now - t < windowMs);
  return {
    async lockedFor(keys, now = Date.now()) {
      let wait = 0;
      for (const k of keys) {
        const list = recent(k, now);
        if (list.length >= max) wait = Math.max(wait, windowMs - (now - list[list.length - max]!));
      }
      return wait;
    },
    async fail(keys, now = Date.now()) {
      for (const k of keys) fails.set(k, [...recent(k, now), now]);
    },
    async clear(key) {
      fails.delete(key);
    },
    async reset() {
      fails.clear();
    },
  };
}

// One sorted set per key: member = one failure, score = its time. Both scripts trim the window first.
const LOCKED_LUA = `
local now, win, max = tonumber(ARGV[1]), tonumber(ARGV[2]), tonumber(ARGV[3])
local wait = 0
for _, k in ipairs(KEYS) do
  redis.call('ZREMRANGEBYSCORE', k, '-inf', now - win)
  local n = redis.call('ZCARD', k)
  if n >= max then
    local oldest = redis.call('ZRANGE', k, n - max, n - max, 'WITHSCORES')
    local w = tonumber(oldest[2]) + win - now
    if w > wait then wait = w end
  end
end
return math.floor(wait)`;

const FAIL_LUA = `
local now, win, id = tonumber(ARGV[1]), tonumber(ARGV[2]), ARGV[3]
for _, k in ipairs(KEYS) do
  redis.call('ZREMRANGEBYSCORE', k, '-inf', now - win)
  redis.call('ZADD', k, now, id)
  redis.call('PEXPIRE', k, win)
end
return 1`;

/**
 * Valkey-backed store shared by every API process. If Valkey can't be reached the request still gets
 * an answer: the store falls back to in-memory counting (and says so in the log) until Valkey is back.
 */
export function valkeyFailureStore(client: Valkey, prefix: string, limits: Limits): FailureStore {
  const memory = memoryFailureStore(limits);
  let warned = false;
  const fallback = <T>(e: unknown, run: () => Promise<T>): Promise<T> => {
    if (!warned) console.warn("[failure-store] Valkey unavailable, counting in memory:", e instanceof Error ? e.message : e);
    warned = true;
    return run();
  };
  const ok = () => {
    warned = false;
  };
  const k = (keys: string[]) => keys.map((x) => `${prefix}${x}`);
  return {
    async lockedFor(keys, now = Date.now()) {
      try {
        const wait = await client.command("EVAL", LOCKED_LUA, keys.length, ...k(keys), now, limits.windowMs, limits.max);
        ok();
        // Failures counted in memory during an outage still count.
        return Math.max(Number(wait) || 0, await memory.lockedFor(keys, now));
      } catch (e) {
        return fallback(e, () => memory.lockedFor(keys, now));
      }
    },
    async fail(keys, now = Date.now()) {
      try {
        await client.command("EVAL", FAIL_LUA, keys.length, ...k(keys), now, limits.windowMs, `${now}-${randomUUID()}`);
        ok();
      } catch (e) {
        await fallback(e, () => memory.fail(keys, now));
      }
    },
    async clear(key) {
      await memory.clear(key);
      try {
        await client.command("DEL", `${prefix}${key}`);
      } catch (e) {
        await fallback(e, async () => undefined);
      }
    },
    async reset() {
      await memory.reset();
      try {
        let cursor = "0";
        do {
          const r = (await client.command("SCAN", cursor, "MATCH", `${prefix}*`, "COUNT", 500)) as [string, string[]];
          cursor = r[0];
          if (r[1].length) await client.command("DEL", ...r[1]);
        } while (cursor !== "0");
      } catch (e) {
        await fallback(e, async () => undefined);
      }
    },
  };
}
