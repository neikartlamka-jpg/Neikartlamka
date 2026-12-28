import { connect, type Socket } from "node:net";

/**
 * A very small Valkey (Redis-protocol, RESP2) client on node:net — enough for counters and scripts,
 * without adding a dependency. One connection per client, commands pipelined in order, lazy
 * reconnect after an error. Every command has a timeout so a dead server can't hang a request.
 */

export type Reply = string | number | null | Reply[];

export class ValkeyError extends Error {}

interface Pending {
  resolve: (v: Reply) => void;
  reject: (e: Error) => void;
  timer: NodeJS.Timeout;
}

/** Parses one reply starting at `pos`; returns undefined when the buffer doesn't hold a whole reply yet. */
function parse(buf: Buffer, pos: number): { value: Reply | ValkeyError; end: number } | undefined {
  const nl = buf.indexOf("\r\n", pos);
  if (nl === -1) return undefined;
  const type = String.fromCharCode(buf[pos]!);
  const line = buf.toString("utf8", pos + 1, nl);
  const next = nl + 2;
  switch (type) {
    case "+":
      return { value: line, end: next };
    case "-":
      return { value: new ValkeyError(line), end: next };
    case ":":
      return { value: Number(line), end: next };
    case "$": {
      const len = Number(line);
      if (len < 0) return { value: null, end: next };
      if (buf.length < next + len + 2) return undefined;
      return { value: buf.toString("utf8", next, next + len), end: next + len + 2 };
    }
    case "*": {
      const n = Number(line);
      if (n < 0) return { value: null, end: next };
      const out: Reply[] = [];
      let at = next;
      for (let i = 0; i < n; i++) {
        const item = parse(buf, at);
        if (!item) return undefined;
        out.push(item.value instanceof ValkeyError ? null : item.value);
        at = item.end;
      }
      return { value: out, end: at };
    }
    default:
      return { value: new ValkeyError(`Unexpected reply type ${type}`), end: buf.length };
  }
}

const encode = (args: (string | number)[]): string =>
  `*${args.length}\r\n${args
    .map((a) => {
      const s = String(a);
      return `$${Buffer.byteLength(s)}\r\n${s}\r\n`;
    })
    .join("")}`;

export class Valkey {
  private socket: Socket | null = null;
  private ready: Promise<void> | null = null;
  private buf: Buffer = Buffer.alloc(0);
  private queue: Pending[] = [];
  private readonly url: URL;

  constructor(
    url: string,
    private readonly timeoutMs = 1_000,
  ) {
    this.url = new URL(url);
  }

  private open(): Promise<void> {
    if (this.ready) return this.ready;
    this.ready = new Promise<void>((resolve, reject) => {
      const socket = connect({
        host: this.url.hostname || "127.0.0.1",
        port: Number(this.url.port || 6379),
      });
      socket.setNoDelay(true);
      const timer = setTimeout(
        () => socket.destroy(new Error("Valkey connect timeout")),
        this.timeoutMs,
      );
      socket.once("connect", () => {
        clearTimeout(timer);
        this.socket = socket;
        resolve();
      });
      socket.on("data", (chunk: Buffer | string) =>
        this.onData(typeof chunk === "string" ? Buffer.from(chunk) : chunk),
      );
      socket.on("error", (e) => {
        clearTimeout(timer);
        reject(e);
        this.reset(e);
      });
      socket.on("close", () => this.reset(new Error("Valkey connection closed")));
    });
    const auth = async () => {
      const pass = decodeURIComponent(this.url.password);
      const user = decodeURIComponent(this.url.username);
      if (pass) await this.send(user ? ["AUTH", user, pass] : ["AUTH", pass]);
      const dbIndex = this.url.pathname.replace("/", "");
      if (dbIndex && dbIndex !== "0") await this.send(["SELECT", dbIndex]);
    };
    this.ready = this.ready.then(auth).catch((e: unknown) => {
      this.ready = null;
      throw e;
    });
    return this.ready;
  }

  private reset(e: Error) {
    this.socket?.destroy();
    this.socket = null;
    this.ready = null;
    this.buf = Buffer.alloc(0);
    for (const p of this.queue.splice(0)) {
      clearTimeout(p.timer);
      p.reject(e);
    }
  }

  private onData(chunk: Buffer) {
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk;
    let pos = 0;
    while (pos < this.buf.length) {
      const r = parse(this.buf, pos);
      if (!r) break;
      pos = r.end;
      const p = this.queue.shift();
      if (!p) continue;
      clearTimeout(p.timer);
      if (r.value instanceof ValkeyError) p.reject(r.value);
      else p.resolve(r.value);
    }
    this.buf = pos >= this.buf.length ? Buffer.alloc(0) : this.buf.subarray(pos);
  }

  private send(args: (string | number)[]): Promise<Reply> {
    const socket = this.socket;
    if (!socket) return Promise.reject(new Error("Valkey not connected"));
    return new Promise<Reply>((resolve, reject) => {
      const timer = setTimeout(
        () => this.reset(new Error("Valkey command timeout")),
        this.timeoutMs,
      );
      this.queue.push({ resolve, reject, timer });
      socket.write(encode(args));
    });
  }

  async command(...args: (string | number)[]): Promise<Reply> {
    await this.open();
    return this.send(args);
  }

  close() {
    this.reset(new Error("Valkey client closed"));
  }
}

/* -------------------------------------------------------------------------------------------------
 * Short-lived keys (counters, one-time codes, "alert once" markers) shared by every API process.
 * Each call falls back to an in-process map while Valkey isn't configured or can't be reached, so a
 * Valkey outage degrades to per-process limits instead of failing sign-in.
 * ----------------------------------------------------------------------------------------------- */

export interface ShortStore {
  /** Adds `by` to a counter that expires `ttlMs` after its first hit (fixed window). Returns the new value. */
  incr(key: string, ttlMs: number, by?: number): Promise<number>;
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlMs: number): Promise<void>;
  /** Sets only when the key is absent. True when this call set it. */
  setIfAbsent(key: string, value: string, ttlMs: number): Promise<boolean>;
  del(key: string): Promise<void>;
  /** Test helper: forgets everything under this store's prefix. */
  reset(): Promise<void>;
}

export function memoryShortStore(): ShortStore {
  const items = new Map<string, { value: string; expires: number }>();
  const live = (key: string) => {
    const hit = items.get(key);
    if (hit && hit.expires <= Date.now()) {
      items.delete(key);
      return undefined;
    }
    return hit;
  };
  return {
    async incr(key, ttlMs, by = 1) {
      const hit = live(key);
      const n = Number(hit?.value ?? 0) + by;
      items.set(key, { value: String(n), expires: hit?.expires ?? Date.now() + ttlMs });
      return n;
    },
    async get(key) {
      return live(key)?.value ?? null;
    },
    async set(key, value, ttlMs) {
      items.set(key, { value, expires: Date.now() + ttlMs });
    },
    async setIfAbsent(key, value, ttlMs) {
      if (live(key)) return false;
      items.set(key, { value, expires: Date.now() + ttlMs });
      return true;
    },
    async del(key) {
      items.delete(key);
    },
    async reset() {
      items.clear();
    },
  };
}

const INCR_LUA = `
local n = redis.call('INCRBY', KEYS[1], ARGV[1])
if redis.call('PTTL', KEYS[1]) < 0 then redis.call('PEXPIRE', KEYS[1], ARGV[2]) end
return n`;

export function valkeyShortStore(client: Valkey | null, prefix: string): ShortStore {
  const memory = memoryShortStore();
  if (!client) return memory;
  let warned = false;
  const fallback = <T>(e: unknown, run: () => Promise<T>): Promise<T> => {
    if (!warned)
      console.warn(
        `[valkey] ${prefix} unavailable, using memory:`,
        e instanceof Error ? e.message : e,
      );
    warned = true;
    return run();
  };
  const k = (key: string) => `${prefix}${key}`;
  return {
    async incr(key, ttlMs, by = 1) {
      try {
        const n = Number(await client.command("EVAL", INCR_LUA, 1, k(key), by, ttlMs));
        warned = false;
        return n;
      } catch (e) {
        return fallback(e, () => memory.incr(key, ttlMs, by));
      }
    },
    async get(key) {
      const local = await memory.get(key);
      if (local !== null) return local;
      try {
        const v = await client.command("GET", k(key));
        return typeof v === "string" ? v : null;
      } catch (e) {
        return fallback(e, async () => null);
      }
    },
    async set(key, value, ttlMs) {
      try {
        await client.command("SET", k(key), value, "PX", ttlMs);
      } catch (e) {
        await fallback(e, () => memory.set(key, value, ttlMs));
      }
    },
    async setIfAbsent(key, value, ttlMs) {
      try {
        return (await client.command("SET", k(key), value, "PX", ttlMs, "NX")) === "OK";
      } catch (e) {
        return fallback(e, () => memory.setIfAbsent(key, value, ttlMs));
      }
    },
    async del(key) {
      await memory.del(key);
      try {
        await client.command("DEL", k(key));
      } catch (e) {
        await fallback(e, async () => undefined);
      }
    },
    async reset() {
      await memory.reset();
      try {
        let cursor = "0";
        do {
          const r = (await client.command("SCAN", cursor, "MATCH", `${prefix}*`, "COUNT", 500)) as [
            string,
            string[],
          ];
          cursor = r[0];
          if (r[1].length) await client.command("DEL", ...r[1]);
        } while (cursor !== "0");
      } catch (e) {
        await fallback(e, async () => undefined);
      }
    },
  };
}

let shared: Valkey | null | undefined;
/** One connection for the short-lived stores (null when VALKEY_URL isn't set). */
export function sharedValkey(url: string | undefined): Valkey | null {
  if (shared === undefined) shared = url ? new Valkey(url) : null;
  return shared;
}
