import { env } from "../env";
import { memoryShortStore, sharedValkey, valkeyShortStore, type ShortStore } from "./valkey";

/**
 * A rate-limit bucket on every oRPC procedure (phase1plan.md section 5: "Every procedure: … rate-limit bucket";
 * gaps P12). Applied to the whole router by the `rateLimit` middleware in orpc.ts, before input parsing.
 *
 * Who is counted:
 *  - signed-in people by their user id (one person on several phones shares one count);
 *  - everyone else by their client address (mobile networks put many people behind one address, so these are loose);
 *  - requests with neither (our websites rendering pages on the server over the private network) share one
 *    generous bucket.
 *
 * Each procedure belongs to one class (`read`, `write` or `sensitive`); a caller gets that class's allowance per
 * procedure per minute, plus an overall allowance across all procedures. Counted in Valkey so every API process
 * shares the count; in memory only while Valkey isn't configured or reachable. Sign-in codes keep their own,
 * tighter limits (lib/otp-guard.ts, Better Auth's limiter, the admin sign-in lockout).
 *
 * Off under NODE_ENV=test (tests switch it on with `useRateLimitForTests`) and when RATE_LIMIT=off.
 */

export type RateClass = "read" | "write" | "sensitive";
type Who = "user" | "ip";

export interface RateLimits {
  /** Calls per minute to one procedure. */
  perProcedure: Record<RateClass, Record<Who, number>>;
  /** Calls per minute across every procedure. */
  total: Record<Who, number>;
  /** Server-side callers without a client address get this many times the client-address allowance. */
  serverMultiplier: number;
}

export const RATE_LIMITS: RateLimits = {
  perProcedure: {
    read: { user: 300, ip: 600 },
    write: { user: 120, ip: 60 },
    sensitive: { user: 10, ip: 10 },
  },
  total: { user: 1_200, ip: 2_400 },
  serverMultiplier: 20,
};

const WINDOW_MS = 60_000;

/**
 * Procedures that send messages, create orders or do heavy work: a handful a minute is plenty for a person.
 * (Their own checks, such as step-up and phone-change code limits, still apply on top.)
 */
const SENSITIVE = new Set([
  "checkout.place",
  "orders.payOnlineLink",
  "account.exportData",
  "account.requestDeletion",
  "account.stepUpStart",
  "account.phoneChangeStart",
  "account.phoneChangeConfirm",
  "account.changePassword",
  "account.reportReview",
  "reviews.report",
  "support.report",
  "staff.invite",
  "admin.security.regenerateBackupCodes",
]);

/** Procedure names that change something start with one of these verbs (followed by a capital or nothing). */
const WRITE_VERB =
  /^(accept|add|assign|cancel|change|claim|clear|confirm|create|delete|deliver|fail|finish|invite|mark|merge|pause|pay|phoneChange|pickup|place|reattempt|record|register|remove|rename|reply|report|request|return|save|set|signOut|simulate|start|stepUp|submit|unlink|unregister|update|withdraw)(?=[A-Z]|$)/;
/** …or end with one of these (admin and seller decisions). */
const WRITE_SUFFIX = /(Action|Decision|Transition|Update|Visibility|Override)$/;

/** "account.updateName" → "write". Anything not recognised as a change counts as a read. */
export function rateClassOf(path: string): RateClass {
  if (SENSITIVE.has(path)) return "sensitive";
  const name = path.split(".").pop() ?? "";
  return WRITE_VERB.test(name) || WRITE_SUFFIX.test(name) ? "write" : "read";
}

const isTest = env.NODE_ENV === "test";
let enabled = !isTest && env.RATE_LIMIT === "on";
let limits = RATE_LIMITS;
let store: ShortStore = isTest
  ? memoryShortStore()
  : valkeyShortStore(sharedValkey(env.VALKEY_URL), `tb:${env.NODE_ENV}:rl:`);

/**
 * Test helper: switch the limiter on (with an empty in-memory count and, optionally, smaller limits),
 * or back off with `null`.
 */
export function useRateLimitForTests(options: { limits?: RateLimits } | null) {
  enabled = options !== null;
  limits = options?.limits ?? RATE_LIMITS;
  store = memoryShortStore();
}

/** Client addresses come from headers; keep keys short and plain whatever was sent. */
const cleanIp = (ip: string) => ip.replace(/[^0-9A-Fa-f:.]/g, "").slice(0, 45) || "invalid";

export interface RateRequest {
  /** "catalog.product". */
  path: string;
  userId: string | null;
  ip: string | null;
}

/**
 * Counts one call. Returns 0 when it may go ahead, otherwise the seconds until the current window ends
 * (for Retry-After).
 */
export async function takeRateLimit(req: RateRequest, now = Date.now()): Promise<number> {
  if (!enabled) return 0;
  const cls = rateClassOf(req.path);
  const who: Who = req.userId ? "user" : "ip";
  const subject = req.userId ? `u:${req.userId}` : req.ip ? `ip:${cleanIp(req.ip)}` : "srv";
  const scale = !req.userId && !req.ip ? limits.serverMultiplier : 1;
  const window = Math.floor(now / WINDOW_MS);
  const [one, all] = await Promise.all([
    store.incr(`${subject}:${req.path}:${window}`, WINDOW_MS),
    store.incr(`${subject}:*:${window}`, WINDOW_MS),
  ]);
  if (one <= limits.perProcedure[cls][who] * scale && all <= limits.total[who] * scale) return 0;
  return Math.max(1, Math.ceil(((window + 1) * WINDOW_MS - now) / 1000));
}

export const rateLimitMessage = (seconds: number) =>
  seconds <= 1
    ? "You're doing that a little too often. Please try again in a moment."
    : `You're doing that a little too often. Please try again in ${seconds} seconds.`;
