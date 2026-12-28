import { createHash, randomBytes } from "node:crypto";
import type { Context } from "hono";
import { sql } from "drizzle-orm";
import { db } from "../db";
import { env } from "../env";
import { requestIp } from "./client-ip";
import { takeRateLimit } from "./rate-limit";

/**
 * Views and clicks on paid placements (phase2plan.md 4.9 Advertisements), counted the cheap, privacy-friendly way.
 * A view counts once half the card has been on screen for a second (@toumun/utils/ad-viewability, on the website
 * and in the apps); a click when the card is opened.
 *  - Website: the view is a 1×1 image (GET /ads/:id/v.gif) fetched by the card once seen; a click goes through
 *    GET /ads/:id/c?to=/path, which counts it and redirects to a path on our own site only.
 *  - Customer app (iOS, Android, web): POST /ads/:id/v and /ads/:id/c with the install's ad token, always 204.
 *
 * Nothing about the person is stored: a salted hash (the salt changes daily and lives in memory only) drops repeats
 * for 30 minutes, obvious bots and prefetches are ignored, and each address has a rate limit (lib/rate-limit.ts).
 * Only placements live right now are counted (a set of their ids, refreshed every minute), so made-up ids cost
 * nothing; the counts go to ad_placements in one UPDATE every few seconds, never two at once.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BOT = /bot|crawl|spider|slurp|preview|facebookexternalhit|curl|wget|python|httpclient|headless|lighthouse|pingdom|monitor/i;
const GIF = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");
const SEEN_MS = 30 * 60_000;
const SEEN_MAX = 50_000;
let seenMax = SEEN_MAX;
const FLUSH_MS = 5_000;
const LIVE_MS = 60_000;
/** More distinct placements than this waiting for a flush is not real traffic: further ones wait for the next. */
const PENDING_MAX = 2_000;
/** The rate-limit bucket for every /ads/* request from one address (the "read" allowance, per minute). */
const RATE_PATH = "ads.events";

let salt = { day: "", value: Buffer.alloc(0) };
const pending = new Map<string, { views: number; clicks: number }>();
let timer: NodeJS.Timeout | null = null;
let flushing: Promise<void> | null = null;

function daySalt(): Buffer {
  const day = new Date().toISOString().slice(0, 10);
  if (salt.day !== day) salt = { day, value: randomBytes(16) };
  return salt.value;
}
const hashed = (key: string) => createHash("sha256").update(daySalt()).update(key).digest("base64url");

// Live placements ------------------------------------------------------------------------------------------------

let live: { ids: Set<string>; at: number } = { ids: new Set(), at: 0 };
let loading: Promise<Set<string>> | null = null;

/** Ids of placements running now (one query a minute at most, shared by concurrent requests). */
async function liveIds(): Promise<Set<string>> {
  if (Date.now() - live.at < LIVE_MS) return live.ids;
  loading ??= db
    .execute<{ id: string }>(
      sql`select id from ad_placements where status in ('scheduled', 'active') and starts_at <= now() and ends_at > now()`,
    )
    .then((r) => {
      live = { ids: new Set(r.rows.map((x) => x.id)), at: Date.now() };
      return live.ids;
    })
    .catch((e: unknown) => {
      console.warn("ad events: live list failed", e instanceof Error ? e.message : "unknown error");
      return live.ids;
    })
    .finally(() => {
      loading = null;
    });
  return loading;
}

/** An advert was saved, paused, resumed or cancelled (admin/marketing.ts): read the live list again next time. */
export function forgetLiveAds() {
  live = { ids: live.ids, at: 0 };
}

// Repeats --------------------------------------------------------------------------------------------------------

/**
 * A map that forgets entries after SEEN_MS and, when full, the oldest first (Map keeps insertion order and entries
 * are never refreshed in place), so a flood of new keys can only push out the oldest, never wipe everything.
 */
function boundedPut<V>(map: Map<string, V>, key: string, value: V, at: (v: V) => number, now: number) {
  map.delete(key);
  for (const [k, v] of map) {
    if (map.size < seenMax && now - at(v) < SEEN_MS) break;
    map.delete(k);
  }
  map.set(key, value);
}

const seen = new Map<string, number>();
/** True the first time in 30 minutes this key (salted and hashed, never kept as is) is seen. */
function firstTimeFor(key: string): boolean {
  const h = hashed(key);
  const now = Date.now();
  const at = seen.get(h);
  if (at !== undefined && now - at < SEEN_MS) return false;
  boundedPut(seen, h, now, (t) => t, now);
  return true;
}

/**
 * The apps can make up a new install token at will, so one network address may add at most APP_PER_IP events per
 * placement and kind in 30 minutes (generous for a shared mobile-network address, useless for inflating counts).
 */
const APP_PER_IP = 30;
const perIp = new Map<string, { n: number; at: number }>();
function underIpCap(ip: string, id: string, kind: "v" | "c"): boolean {
  const h = hashed(`${ip}|${id}|${kind}`);
  const now = Date.now();
  const e = perIp.get(h);
  if (!e || now - e.at >= SEEN_MS) {
    boundedPut(perIp, h, { n: 1, at: now }, (v) => v.at, now);
    return true;
  }
  if (e.n >= APP_PER_IP) return false;
  e.n += 1;
  return true;
}

function looksAutomated(c: Context): boolean {
  const ua = c.req.header("user-agent") ?? "";
  const purpose = `${c.req.header("purpose") ?? ""} ${c.req.header("sec-purpose") ?? ""}`.toLowerCase();
  return !ua || BOT.test(ua) || purpose.includes("prefetch") || purpose.includes("prerender");
}

/** The checks every event passes before it is counted: rate limit, real id of a live placement, not a bot. */
async function admit(c: Context, id: string): Promise<{ ok: boolean; limited: number }> {
  const limited = await takeRateLimit({ path: RATE_PATH, userId: null, ip: requestIp(c) });
  if (limited > 0) return { ok: false, limited };
  if (!UUID.test(id) || looksAutomated(c)) return { ok: false, limited: 0 };
  return { ok: (await liveIds()).has(id.toLowerCase()), limited: 0 };
}

function count(id: string, kind: "views" | "clicks") {
  const p = pending.get(id);
  if (!p && pending.size >= PENDING_MAX) return;
  const row = p ?? { views: 0, clicks: 0 };
  row[kind] += 1;
  pending.set(id, row);
  timer ??= setTimeout(() => void flushAdEvents(), FLUSH_MS);
}

/**
 * Writes the counted events now (the timer calls it; tests call it directly) in one UPDATE. Flushes never overlap:
 * a call while one is running waits for it, then writes what came in meanwhile. Only live placements gain counts.
 */
export async function flushAdEvents(): Promise<void> {
  while (flushing) await flushing;
  if (timer) clearTimeout(timer);
  timer = null;
  if (pending.size === 0) return;
  const batch = [...pending];
  pending.clear();
  const arr = (xs: (string | number)[]) => `{${xs.join(",")}}`;
  flushing = db
    .execute(
      sql`update ad_placements a set views = a.views + x.v, clicks = a.clicks + x.c
        from unnest(${arr(batch.map(([id]) => id))}::uuid[], ${arr(batch.map(([, n]) => n.views))}::bigint[],
          ${arr(batch.map(([, n]) => n.clicks))}::bigint[]) as x(id, v, c)
        where a.id = x.id and a.status in ('scheduled', 'active') and a.starts_at <= now() and a.ends_at > now()`,
    )
    .then(() => undefined)
    .catch((e: unknown) => {
      console.warn("ad events: flush failed", e instanceof Error ? e.message : "unknown error");
    });
  try {
    await flushing;
  } finally {
    flushing = null;
  }
}

/** Test hook: forget who was seen, what is waiting and which placements are live. */
export function resetAdEventsForTests() {
  seen.clear();
  pending.clear();
  perIp.clear();
  live = { ids: new Set(), at: 0 };
  seenMax = SEEN_MAX;
}

/** Test hook: a smaller memory for repeats, to show a flood only pushes out the oldest. */
export function setAdSeenMaxForTests(n: number) {
  seenMax = n;
}

/** Test hook: how many placements wait for the next flush. */
export const pendingAdEventsForTests = () => pending.size;

// Routes ---------------------------------------------------------------------------------------------------------

/** GET /ads/:id/v.gif — a view from the website. Answers with the pixel (429 once an address sends too many). */
export async function adView(c: Context) {
  const id = (c.req.param("id") ?? "").replace(/\.gif$/, "");
  const ip = requestIp(c) ?? "";
  const a = await admit(c, id);
  if (a.ok && firstTimeFor(`${ip}|${c.req.header("user-agent") ?? ""}|${id}|v`)) count(id.toLowerCase(), "views");
  const headers = {
    "content-type": "image/gif",
    "cache-control": "no-store, private",
    "cross-origin-resource-policy": "cross-origin",
  };
  if (a.limited) return c.body(GIF, 429, { ...headers, "retry-after": String(a.limited) });
  return c.body(GIF, 200, headers);
}

/**
 * GET /ads/:id/c?to=/path — a click from the website, then on to that page of our own site (never anywhere else).
 * The person always gets where they were going, even when the click isn't counted.
 */
export async function adClick(c: Context) {
  const id = c.req.param("id") ?? "";
  const to = c.req.query("to") ?? "/";
  const safe = /^\/(?![/\\])[^\s]*$/.test(to) ? to : "/";
  const ip = requestIp(c) ?? "";
  const a = await admit(c, id);
  if (a.ok && firstTimeFor(`${ip}|${c.req.header("user-agent") ?? ""}|${id}|c`)) count(id.toLowerCase(), "clicks");
  c.header("cache-control", "no-store");
  c.header("x-robots-tag", "noindex, nofollow");
  return c.redirect(`${env.WEB_URL}${safe}`, 302);
}

const INSTALL_TOKEN = /^[A-Za-z0-9_-]{16,64}$/;

/**
 * POST /ads/:id/v and POST /ads/:id/c: a view or a click from the customer app (iOS, Android and the app on the
 * web), which has no image pixel or redirect to go through. The app decides when a view counts and sends a click
 * as the card opens, without waiting. The body is the install's ad token: a hash the app makes from its random
 * install id, never the id itself; it is hashed again here with the daily salt and only kept in memory. Plain
 * text, so the app on the web sends it without a preflight. 204 whether counted or not (429 over the rate limit).
 */
export async function adAppEvent(c: Context) {
  const id = c.req.param("id") ?? "";
  const kind = c.req.path.endsWith("/v") ? "v" : c.req.path.endsWith("/c") ? "c" : null;
  const token = (await c.req.text().catch(() => "")).slice(0, 128).trim();
  const ip = requestIp(c) ?? "";
  const a = await admit(c, id);
  if (
    a.ok &&
    kind &&
    INSTALL_TOKEN.test(token) &&
    firstTimeFor(`app|${token}|${id}|${kind}`) &&
    underIpCap(ip, id.toLowerCase(), kind)
  )
    count(id.toLowerCase(), kind === "v" ? "views" : "clicks");
  c.header("cache-control", "no-store");
  c.header("access-control-allow-origin", "*");
  if (a.limited) {
    c.header("retry-after", String(a.limited));
    return c.body(null, 429);
  }
  return c.body(null, 204);
}
