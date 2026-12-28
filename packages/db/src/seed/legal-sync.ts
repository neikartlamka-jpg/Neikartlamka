import { sql } from "drizzle-orm";
import type { Database } from "../index";
import { LEGAL_PAGES, type LegalPage } from "./legal";

export interface LegalSyncResult {
  slug: string;
  version: number;
  action: "inserted" | "updated" | "unchanged";
}

/**
 * Puts the policy pages from legal.ts into cms_pages, idempotently: a missing page is inserted at its version;
 * a page whose title or text changed is updated and its version raised (to the version in legal.ts, or one above
 * the database's, whichever is higher); an unchanged page is left alone. Used by the demo seed and by
 * `pnpm --filter @toumun/db legal:sync` for a database that is already running. No migration needed.
 *
 * A raised terms or privacy version asks every customer to accept again (account.me → consentRequired), as the
 * consent log requires for a changed notice; seller and rider terms work the same way.
 */
export async function syncLegalPages(
  db: Database,
  pages: LegalPage[] = LEGAL_PAGES,
): Promise<LegalSyncResult[]> {
  const out: LegalSyncResult[] = [];
  for (const p of pages) {
    const r = await db.execute<{ version: number; inserted: boolean }>(sql`
      insert into cms_pages (slug, title, body_md, version, published_at)
      values (${p.slug}, ${p.title}, ${p.bodyMd}, ${p.version}, now())
      on conflict (slug) do update set
        title = excluded.title,
        body_md = excluded.body_md,
        version = greatest(cms_pages.version + 1, excluded.version),
        published_at = now(),
        updated_at = now()
      where cms_pages.body_md is distinct from excluded.body_md or cms_pages.title is distinct from excluded.title
      returning version, (xmax = 0) as inserted`);
    const row = r.rows[0];
    if (row)
      out.push({
        slug: p.slug,
        version: row.version,
        action: row.inserted ? "inserted" : "updated",
      });
    else {
      const cur = await db.execute<{ version: number }>(
        sql`select version from cms_pages where slug = ${p.slug}`,
      );
      out.push({ slug: p.slug, version: cur.rows[0]?.version ?? p.version, action: "unchanged" });
    }
  }
  return out;
}
