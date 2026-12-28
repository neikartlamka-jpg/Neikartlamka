/**
 * The homepage layout (phase2plan.md 4.10 "Homepage manager"): which blocks the home page shows, in what order and
 * with what in them. Published = the home_sections rows; the unpublished draft lives in settings 'home_draft' until
 * an admin publishes it. The default is the home page the client approved in phase 1 — categories, hero, banners,
 * Popular near you, Made in Lamka, Shops near you, Recently viewed, Buy again, Latest products, help — so a fresh
 * database (or "Reset to the approved layout") shows exactly that page.
 *
 * The published layout is read on every home request, so it is cached in memory for a few seconds (and dropped at
 * once when this process publishes).
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { sql } from "drizzle-orm";
import type { HomeBlockKind, HomeSectionDraft } from "@toumun/contracts";
import type { Db, Tx } from "../../db";
import { env } from "../../env";

type Exec = Db | Tx;

export interface HomeSectionRow {
  id: string;
  key: string;
  kind: HomeBlockKind;
  title: string;
  enabled: boolean;
  position: number;
  config: { limit?: number; sellerIds?: string[]; collectionId?: string; days?: number };
  pinnedProductIds: string[];
  hiddenProductIds: string[];
}

/** The approved home page, top to bottom, then the client's other sections (off until switched on). */
export const DEFAULT_HOME_SECTIONS: { key: string; kind: HomeBlockKind; title: string; enabled: boolean; limit: number }[] = [
  { key: "categories", kind: "categories", title: "Shop by category", enabled: true, limit: 12 },
  { key: "hero", kind: "hero", title: "Welcome and delivery promise", enabled: true, limit: 4 },
  { key: "banners", kind: "banners", title: "Offers for you", enabled: true, limit: 8 },
  { key: "recommended", kind: "recommended", title: "Popular near you", enabled: true, limit: 10 },
  { key: "made_in_lamka", kind: "made_in_lamka", title: "Made in Lamka", enabled: true, limit: 6 },
  { key: "shops_near", kind: "shops_near", title: "Shops near you", enabled: true, limit: 8 },
  { key: "recently_viewed", kind: "recently_viewed", title: "Recently viewed", enabled: true, limit: 12 },
  { key: "buy_again", kind: "buy_again", title: "Buy again", enabled: true, limit: 12 },
  { key: "new_arrivals", kind: "new_arrivals", title: "Latest products", enabled: true, limit: 12 },
  { key: "customer_support", kind: "customer_support", title: "Need help?", enabled: true, limit: 4 },
  { key: "featured_products", kind: "featured_products", title: "Featured products", enabled: false, limit: 12 },
  { key: "best_selling", kind: "best_selling", title: "Best sellers", enabled: false, limit: 12 },
  { key: "special_offers", kind: "special_offers", title: "Special offers", enabled: false, limit: 12 },
  { key: "trusted_sellers", kind: "trusted_sellers", title: "Trusted sellers", enabled: false, limit: 8 },
];

/** Settings rows: the layout version applied to home_sections, and the draft. */
const LAYOUT_KEY = "home_layout";
const DRAFT_KEY = "home_draft";
const LAYOUT_VERSION = 1;

let ensured = false;

/**
 * Brings home_sections to the approved default once (migration 0016 seeded the client's list in a different order,
 * which would have changed the approved page). Idempotent and safe with several API processes (advisory lock).
 */
export async function ensureHomeLayout(db: Db): Promise<void> {
  if (ensured) return;
  await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('home_layout'))`);
    const done = await tx.execute<{ value: { version?: number } }>(sql`select value from settings where key = ${LAYOUT_KEY}`);
    if ((done.rows[0]?.value?.version ?? 0) >= LAYOUT_VERSION) return;
    await applyDefaults(tx);
    await tx.execute(sql`
      insert into settings (key, value) values (${LAYOUT_KEY}, ${JSON.stringify({ version: LAYOUT_VERSION, publishedAt: new Date().toISOString(), publishedBy: null })}::jsonb)
      on conflict (key) do update set value = settings.value || jsonb_build_object('version', ${LAYOUT_VERSION}::int), updated_at = now()`);
  });
  ensured = true;
}

/** Writes the default order and switches; keeps hand-picked items and collection sections (moved after the defaults). */
async function applyDefaults(tx: Tx) {
  for (const [i, d] of DEFAULT_HOME_SECTIONS.entries()) {
    await tx.execute(sql`
      insert into home_sections (key, kind, title, enabled, position, config)
      values (${d.key}, ${d.kind}, ${d.title}, ${d.enabled}, ${(i + 1) * 10}, ${JSON.stringify({ limit: d.limit })}::jsonb)
      on conflict (key) do update set kind = excluded.kind, title = excluded.title, enabled = excluded.enabled,
        position = excluded.position, config = home_sections.config || jsonb_build_object('limit', ${d.limit}::int), updated_at = now()`);
  }
  // The pre-0016 seed row keys that no longer exist in the default list (none today) and collections go last.
  await tx.execute(sql`
    update home_sections set position = 1000 + position, enabled = false, updated_at = now()
    where key <> all(${`{${DEFAULT_HOME_SECTIONS.map((d) => d.key).join(",")}}`}::text[]) and position < 1000`);
}

export const defaultDraft = (rows: HomeSectionRow[]): HomeSectionDraft[] => {
  const byKey = new Map(rows.map((r) => [r.key, r]));
  const out: HomeSectionDraft[] = DEFAULT_HOME_SECTIONS.map((d) => {
    const r = byKey.get(d.key);
    return {
      key: d.key,
      enabled: d.enabled,
      pinnedProductIds: r?.pinnedProductIds ?? [],
      hiddenProductIds: r?.hiddenProductIds ?? [],
      sellerIds: r?.config.sellerIds ?? [],
      limit: d.limit,
    };
  });
  for (const r of rows) if (!DEFAULT_HOME_SECTIONS.some((d) => d.key === r.key)) out.push({ ...toDraft(r), enabled: false });
  return out;
};

const clampLimit = (n: unknown, fallback: number) =>
  typeof n === "number" && Number.isInteger(n) ? Math.max(4, Math.min(24, n)) : fallback;

export const toDraft = (r: HomeSectionRow): HomeSectionDraft => ({
  key: r.key,
  enabled: r.enabled,
  pinnedProductIds: r.pinnedProductIds,
  hiddenProductIds: r.hiddenProductIds,
  sellerIds: Array.isArray(r.config.sellerIds) ? r.config.sellerIds.filter((x) => typeof x === "string") : [],
  limit: clampLimit(r.config.limit, 12),
});

export async function readSections(db: Exec): Promise<HomeSectionRow[]> {
  const r = await db.execute<{
    id: string;
    key: string;
    kind: HomeBlockKind;
    title: string;
    enabled: boolean;
    position: number;
    config: HomeSectionRow["config"];
    pinned_product_ids: string[];
    hidden_product_ids: string[];
  }>(sql`select id, key, kind, title, enabled, position, config, pinned_product_ids, hidden_product_ids from home_sections order by position, key`);
  return r.rows.map((x) => ({
    id: x.id,
    key: x.key,
    kind: x.kind,
    title: x.title,
    enabled: x.enabled,
    position: x.position,
    config: x.config ?? {},
    pinnedProductIds: x.pinned_product_ids ?? [],
    hiddenProductIds: x.hidden_product_ids ?? [],
  }));
}

let cache: { at: number; rows: HomeSectionRow[] } | null = null;
const TTL_MS = 15_000;

/** The published layout (cached briefly). */
export async function publishedSections(db: Db): Promise<HomeSectionRow[]> {
  await ensureHomeLayout(db);
  if (cache && Date.now() - cache.at < TTL_MS) return cache.rows;
  const rows = await readSections(db);
  cache = { at: Date.now(), rows };
  return rows;
}

/** Drops the cached layout (after a publish, or a change to what fills it). */
export function invalidateHomeCache() {
  cache = null;
}

/** Test hook: forget that the default was applied (each test database starts empty). */
export function resetHomeLayoutForTests() {
  ensured = false;
  cache = null;
}

export interface StoredDraft {
  sections: HomeSectionDraft[];
  updatedAt: string;
  updatedBy: string | null;
}

export async function readDraft(db: Exec): Promise<StoredDraft | null> {
  const r = await db.execute<{ value: StoredDraft | null }>(sql`select value from settings where key = ${DRAFT_KEY}`);
  const v = r.rows[0]?.value;
  return v && Array.isArray(v.sections) ? v : null;
}

export async function writeDraft(db: Exec, sections: HomeSectionDraft[], userId: string) {
  const value: StoredDraft = { sections, updatedAt: new Date().toISOString(), updatedBy: userId };
  await db.execute(sql`
    insert into settings (key, value, updated_by) values (${DRAFT_KEY}, ${JSON.stringify(value)}::jsonb, ${userId})
    on conflict (key) do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = now()`);
}

export async function deleteDraft(db: Exec) {
  await db.execute(sql`delete from settings where key = ${DRAFT_KEY}`);
}

export async function layoutMeta(db: Exec): Promise<{ publishedAt: string | null; publishedBy: string | null }> {
  const r = await db.execute<{ value: { publishedAt?: string; publishedBy?: string | null } }>(
    sql`select value from settings where key = ${LAYOUT_KEY}`,
  );
  return { publishedAt: r.rows[0]?.value?.publishedAt ?? null, publishedBy: r.rows[0]?.value?.publishedBy ?? null };
}

/** Writes a draft into home_sections (in a transaction): order, switches, picks. Unknown keys are ignored. */
export async function publishDraft(tx: Tx, sections: HomeSectionDraft[], userId: string) {
  for (const [i, s] of sections.entries()) {
    await tx.execute(sql`
      update home_sections set enabled = ${s.enabled}, position = ${(i + 1) * 10},
        pinned_product_ids = ${`{${s.pinnedProductIds.join(",")}}`}::uuid[],
        hidden_product_ids = ${`{${s.hiddenProductIds.join(",")}}`}::uuid[],
        config = config || jsonb_build_object('limit', ${s.limit}::int, 'sellerIds', ${JSON.stringify(s.sellerIds)}::jsonb),
        updated_by = ${userId}, updated_at = now()
      where key = ${s.key}`);
  }
  // Sections missing from the draft (a collection added meanwhile) keep their switch but go after the rest.
  await tx.execute(sql`
    update home_sections set position = 1000 + position where key <> all(${`{${sections.map((s) => s.key).join(",")}}`}::text[]) and position < 1000`);
  await tx.execute(sql`
    insert into settings (key, value, updated_by) values (${LAYOUT_KEY}, ${JSON.stringify({ version: LAYOUT_VERSION, publishedAt: new Date().toISOString(), publishedBy: userId })}::jsonb, ${userId})
    on conflict (key) do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = now()`);
  // Featured products are also read by older code through the "home_featured" setting: keep it in step.
  const featured = sections.find((s) => s.key === "featured_products");
  if (featured)
    await tx.execute(sql`
      insert into settings (key, value, updated_by) values ('home_featured', ${JSON.stringify({ productIds: featured.pinnedProductIds })}::jsonb, ${userId})
      on conflict (key) do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = now()`);
  await tx.execute(sql`delete from settings where key = ${DRAFT_KEY}`);
  invalidateHomeCache();
}

/** Applies a draft to the published rows in memory (for the preview). */
export function overlayDraft(rows: HomeSectionRow[], draft: HomeSectionDraft[]): HomeSectionRow[] {
  const byKey = new Map(rows.map((r) => [r.key, r]));
  const out: HomeSectionRow[] = [];
  for (const [i, d] of draft.entries()) {
    const r = byKey.get(d.key);
    if (!r) continue;
    out.push({
      ...r,
      enabled: d.enabled,
      position: (i + 1) * 10,
      pinnedProductIds: d.pinnedProductIds,
      hiddenProductIds: d.hiddenProductIds,
      config: { ...r.config, limit: d.limit, sellerIds: d.sellerIds },
    });
    byKey.delete(d.key);
  }
  return [...out, ...[...byKey.values()].map((r) => ({ ...r, position: 1000 + r.position }))];
}

// Preview links -------------------------------------------------------------------------------------------------

const PREVIEW_MS = 30 * 60_000;
const previewKey = () => createHmac("sha256", env.BETTER_AUTH_SECRET).update("neikart:home-preview:v1").digest();

/** A signed, expiring token that lets the customer site show the current draft (no other power). */
export function signPreview(now = Date.now()): { token: string; expiresAt: string } {
  const exp = now + PREVIEW_MS;
  const body = Buffer.from(JSON.stringify({ exp })).toString("base64url");
  const sig = createHmac("sha256", previewKey()).update(body).digest("base64url");
  return { token: `${body}.${sig}`, expiresAt: new Date(exp).toISOString() };
}

export function verifyPreview(token: string | undefined, now = Date.now()): boolean {
  if (!token) return false;
  const [body, sig] = token.split(".");
  if (!body || !sig) return false;
  const want = createHmac("sha256", previewKey()).update(body).digest();
  const got = Buffer.from(sig, "base64url");
  if (got.length !== want.length || !timingSafeEqual(got, want)) return false;
  try {
    const { exp } = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as { exp?: number };
    return typeof exp === "number" && exp > now;
  } catch {
    return false;
  }
}
