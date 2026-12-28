/**
 * Which version of a policy people must have accepted (phase1plan.md 9.9, phase2plan.md 4.10).
 *
 * Every published version is kept (cms_page_versions). A version asks everyone to accept again when it was
 * published with "Ask everyone to accept again" (requires_reaccept), or when it came from the developers' legal sync
 * (no publisher: those always counted). A small fix published from the admin panel without that box keeps the
 * accepted version as it was, so nobody is asked again for a typo.
 */
import { sql } from "drizzle-orm";
import type { Db, Tx } from "../db";

type Exec = Db | Tx;

/** Pages people accept. Publishing one of these can ask for acceptance again. */
export const ACCEPTABLE_PAGES = ["terms", "privacy", "seller-terms", "rider-terms"] as const;

/**
 * Pages that are a draft, not in force, until someone publishes them from the admin panel (phase2plan.md 4.10: the
 * terms are the client's own text; until it is published the page says "Draft, not yet in force").
 */
export const DRAFT_UNTIL_PUBLISHED = ["terms"] as const;

/** The version to accept for each slug (missing page → 1). */
export async function acceptVersions(db: Exec, slugs: readonly string[]): Promise<Record<string, number>> {
  const r = await db.execute<{ slug: string; v: number | null; current: number }>(sql`
    select p.slug, p.version as current,
      (select max(v.version) from cms_page_versions v where v.page_id = p.id and (v.requires_reaccept or v.published_by is null)) as v
    from cms_pages p where p.slug = any(${`{${slugs.join(",")}}`}::text[])`);
  const out: Record<string, number> = {};
  for (const s of slugs) {
    const row = r.rows.find((x) => x.slug === s);
    out[s] = row ? (row.v ?? row.current) : 1;
  }
  return out;
}

/** "terms:privacy" style version string stored on consents (unchanged format). */
export async function acceptVersionString(db: Exec, first: string, second = "privacy"): Promise<string> {
  const v = await acceptVersions(db, [first, second]);
  return `${v[first]}:${v[second]}`;
}

/** Whether a published page is in force (false only for a draft-until-published page nobody has published yet). */
export async function inForce(db: Exec, slug: string): Promise<boolean> {
  if (!(DRAFT_UNTIL_PUBLISHED as readonly string[]).includes(slug)) return true;
  const r = await db.execute(sql`
    select 1 from cms_page_versions v join cms_pages p on p.id = v.page_id where p.slug = ${slug} and v.published_by is not null limit 1`);
  return r.rows.length > 0;
}
