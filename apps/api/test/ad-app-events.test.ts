import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { app } from "../src/app";
import {
  flushAdEvents,
  pendingAdEventsForTests,
  resetAdEventsForTests,
  setAdSeenMaxForTests,
} from "../src/lib/ad-events";
import { RATE_LIMITS, useRateLimitForTests } from "../src/lib/rate-limit";
import { q } from "./helpers";

// The customer app's view and click counters (POST /ads/:id/v and /ads/:id/c). Same counting, bot filter and live-only
// rule as the website's pixel and redirect (lib/ad-events.ts); repeats are dropped per install token.

const APP_UA = "NEIKart/58 CFNetwork/1568 Darwin/24.0.0";
const token = () => randomBytes(32).toString("hex");

function send(id: string, kind: "v" | "c", body: string, headers: Record<string, string> = {}) {
  return app.request(`/ads/${id}/${kind}`, {
    method: "POST",
    headers: { "content-type": "text/plain", "user-agent": APP_UA, "x-forwarded-for": "203.0.113.7", ...headers },
    body,
  });
}

async function newAd(status: "active" | "paused"): Promise<string> {
  const [p] = await q<{ id: string }>(`select id from products where status = 'active' and deleted_at is null limit 1`);
  const [ad] = await q<{ id: string }>(
    `insert into ad_placements (kind, title, placement, product_id, starts_at, ends_at, status)
     values ('featured_product', 'App counter test', 'home_mid', $1, now() - interval '1 hour', now() + interval '1 day', $2) returning id`,
    [p!.id, status],
  );
  return ad!.id;
}

const counts = async (id: string) =>
  (await q<{ views: string; clicks: string }>(`select views, clicks from ad_placements where id = $1`, [id])).map((r) => ({
    views: Number(r.views),
    clicks: Number(r.clicks),
  }))[0];

describe("app ad counters", () => {
  let live: string;
  let paused: string;
  const made: string[] = [];

  beforeAll(async () => {
    live = await newAd("active");
    paused = await newAd("paused");
    made.push(live, paused);
  });
  beforeEach(() => resetAdEventsForTests());
  afterAll(async () => {
    await q(`delete from ad_placements where id = any($1::uuid[])`, [made]);
  });

  it("counts a view and a click once per install in half an hour; always answers 204 with no body", async () => {
    const a = token();
    const r = await send(live, "v", a);
    expect(r.status).toBe(204);
    expect(await r.text()).toBe("");
    expect(r.headers.get("access-control-allow-origin")).toBe("*");
    await send(live, "v", a); // same install again: dropped
    await send(live, "v", token()); // another install: counted
    await send(live, "c", a);
    await send(live, "c", a); // repeat click: dropped
    await flushAdEvents();
    expect(await counts(live)).toEqual({ views: 2, clicks: 1 });
  });

  it("unknown, paused and malformed adverts answer 204 and count nothing", async () => {
    const a = token();
    expect((await send(paused, "v", a)).status).toBe(204);
    expect((await send(paused, "c", a)).status).toBe(204);
    expect((await send(randomUUID(), "v", a)).status).toBe(204);
    expect((await send("not-a-uuid", "v", a)).status).toBe(204);
    await flushAdEvents();
    expect(await counts(paused)).toEqual({ views: 0, clicks: 0 });
  });

  it("ignores bots, missing or malformed install tokens", async () => {
    const before = await counts(live);
    await send(live, "v", token(), { "user-agent": "Mozilla/5.0 (compatible; Googlebot/2.1)" });
    await send(live, "v", token(), { "user-agent": "curl/8.4.0" });
    await send(live, "v", token(), { "user-agent": "" });
    await send(live, "v", token(), { "sec-purpose": "prefetch" });
    await send(live, "v", "");
    await send(live, "v", "short");
    await send(live, "v", "has spaces and <script> in it, not a token");
    await flushAdEvents();
    expect(await counts(live)).toEqual(before);
  });

  it("one network address can't inflate counts by making up new install tokens", async () => {
    const before = await counts(live);
    for (let i = 0; i < 45; i++) await send(live, "v", token(), { "x-forwarded-for": "198.51.100.9" });
    await send(live, "v", token(), { "x-forwarded-for": "198.51.100.10" }); // a different address still counts
    await flushAdEvents();
    expect(await counts(live)).toEqual({ views: before!.views + 31, clicks: before!.clicks });
  });

  it("the website's GET pixel and redirect keep working beside the app routes", async () => {
    const r = await app.request(`/ads/${live}/v.gif`, { headers: { "user-agent": "Mozilla/5.0 (Pixel check)" } });
    expect(r.headers.get("content-type")).toBe("image/gif");
    const c = await app.request(`/ads/${live}/c?to=%2F`, { headers: { "user-agent": "Mozilla/5.0 (Pixel check)" }, redirect: "manual" });
    expect(c.status).toBe(302);
  });
});

describe("ad counters: hardening", () => {
  let live: string;
  const pixel = (id: string, ua: string, ip = "203.0.113.20") =>
    app.request(`/ads/${id}/v.gif`, { headers: { "user-agent": ua, "x-forwarded-for": ip } });

  beforeAll(async () => {
    live = await newAd("active");
  });
  beforeEach(() => resetAdEventsForTests());
  afterEach(() => useRateLimitForTests(null));
  afterAll(async () => {
    await q(`delete from ad_placements where id = $1`, [live]);
  });

  it("made-up ids never reach the write queue", async () => {
    for (let i = 0; i < 50; i++) {
      await pixel(randomUUID(), `Mozilla/5.0 (Fake ${i})`);
      await send(randomUUID(), "v", token());
    }
    expect(pendingAdEventsForTests()).toBe(0);
    await pixel(live, "Mozilla/5.0 (Real)");
    expect(pendingAdEventsForTests()).toBe(1);
    await flushAdEvents();
  });

  it("a flood of new visitors only pushes out the oldest repeats, never all of them", async () => {
    setAdSeenMaxForTests(10);
    const before = await counts(live);
    for (let i = 0; i < 8; i++) await pixel(live, `Mozilla/5.0 (Early ${i})`);
    await pixel(live, "Mozilla/5.0 (Kept)"); // 9th entry
    await pixel(live, "Mozilla/5.0 (Flood 1)"); // 10th
    await pixel(live, "Mozilla/5.0 (Flood 2)"); // pushes out only "Early 0"
    await pixel(live, "Mozilla/5.0 (Kept)"); // still remembered: dropped
    await pixel(live, "Mozilla/5.0 (Early 0)"); // the oldest was forgotten: counts again
    await flushAdEvents();
    expect((await counts(live))!.views).toBe(before!.views + 12);
  });

  it("repeats are told apart by the visitor's address, not only the browser", async () => {
    const before = await counts(live);
    await pixel(live, "Mozilla/5.0 (Same browser)", "198.51.100.1");
    await pixel(live, "Mozilla/5.0 (Same browser)", "198.51.100.1");
    await pixel(live, "Mozilla/5.0 (Same browser)", "198.51.100.2");
    await flushAdEvents();
    expect((await counts(live))!.views).toBe(before!.views + 2);
  });

  it("each address has a rate limit on /ads/*; a limited click still goes through to the page", async () => {
    useRateLimitForTests({
      limits: { ...RATE_LIMITS, perProcedure: { ...RATE_LIMITS.perProcedure, read: { user: 3, ip: 3 } } },
    });
    const before = await counts(live);
    const ip = "198.51.100.77";
    for (let i = 0; i < 3; i++) expect((await pixel(live, `Mozilla/5.0 (Limited ${i})`, ip)).status).toBe(200);
    const over = await pixel(live, "Mozilla/5.0 (Limited 9)", ip);
    expect(over.status).toBe(429);
    expect(over.headers.get("retry-after")).toBeTruthy();
    expect((await send(live, "v", token(), { "x-forwarded-for": ip })).status).toBe(429);
    const click = await app.request(`/ads/${live}/c?to=%2Fsearch`, {
      headers: { "user-agent": "Mozilla/5.0 (Limited click)", "x-forwarded-for": ip },
      redirect: "manual",
    });
    expect(click.status).toBe(302);
    expect(click.headers.get("location")).toBe("http://localhost:3000/search");
    // Another address is not affected.
    expect((await pixel(live, "Mozilla/5.0 (Other)", "198.51.100.78")).status).toBe(200);
    await flushAdEvents();
    expect(await counts(live)).toEqual({ views: before!.views + 4, clicks: before!.clicks });
  });

  it("flushes never overlap or count twice: one UPDATE for many placements", async () => {
    const other = await newAd("active");
    resetAdEventsForTests();
    const before = [await counts(live), await counts(other)];
    for (let i = 0; i < 5; i++) {
      await pixel(live, `Mozilla/5.0 (Batch ${i})`);
      await send(other, "c", token());
    }
    await Promise.all([flushAdEvents(), flushAdEvents(), flushAdEvents()]);
    await pixel(live, "Mozilla/5.0 (After)");
    await Promise.all([flushAdEvents(), flushAdEvents()]);
    expect(await counts(live)).toEqual({ views: before[0]!.views + 6, clicks: before[0]!.clicks });
    expect(await counts(other)).toEqual({ views: before[1]!.views, clicks: before[1]!.clicks + 5 });
    await q(`delete from ad_placements where id = $1`, [other]);
  });
});
