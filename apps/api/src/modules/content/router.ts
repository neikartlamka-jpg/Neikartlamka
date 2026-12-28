import { sql } from "drizzle-orm";
import { inForce } from "../../lib/legal-versions";
import { excerptOf } from "../../lib/markdown-clean";
import { notFound, os } from "../../orpc";

const page = os.content.page.handler(async ({ input, context: { db } }) => {
  const r = await db.execute<{ slug: string; title: string; body_md: string; version: number; updated_at: Date | string }>(sql`
    select slug, title, body_md, version, updated_at from cms_pages
    where slug = ${input.slug} and published_at is not null and published_at <= now()`);
  const row = r.rows[0];
  if (!row) throw notFound("Page");
  return {
    slug: row.slug,
    title: row.title,
    bodyMd: row.body_md,
    version: row.version,
    updatedAt: new Date(row.updated_at).toISOString(),
    inForce: await inForce(db, row.slug),
  };
});

type HelpRow = { slug: string; title: string; category: string | null; body_md: string; updated_at: Date };

const summary = (h: HelpRow) => ({ slug: h.slug, title: h.title, category: h.category ?? "General", excerpt: excerptOf(h.body_md) });

/** Published help articles, categories in the order of their first article (the admin's order). */
const helpArticles = os.content.helpArticles.handler(async ({ input, context: { db } }) => {
  const r = await db.execute<HelpRow>(sql`
    select slug, title, category, body_md, updated_at from help_articles
    where audience = ${input.audience} and is_published and archived_at is null order by sort, title limit 200`);
  const groups = new Map<string, ReturnType<typeof summary>[]>();
  for (const h of r.rows) {
    const s = summary(h);
    groups.set(s.category, [...(groups.get(s.category) ?? []), s]);
  }
  return [...groups].map(([category, articles]) => ({ category, articles }));
});

const helpArticle = os.content.helpArticle.handler(async ({ input, context: { db } }) => {
  const r = await db.execute<HelpRow>(sql`
    select slug, title, category, body_md, updated_at from help_articles
    where audience = ${input.audience} and slug = ${input.slug} and is_published and archived_at is null`);
  const h = r.rows[0];
  if (!h) throw notFound("Article");
  const rel = await db.execute<HelpRow>(sql`
    select slug, title, category, body_md, updated_at from help_articles
    where audience = ${input.audience} and is_published and archived_at is null and slug <> ${h.slug}
      and coalesce(category, 'General') = ${h.category ?? "General"} order by sort, title limit 5`);
  return {
    slug: h.slug,
    title: h.title,
    category: h.category ?? "General",
    bodyMd: h.body_md,
    updatedAt: new Date(h.updated_at).toISOString(),
    related: rel.rows.map(summary),
  };
});

export const contentRouter = { page, helpArticles, helpArticle };
