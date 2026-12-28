/**
 * Website management (phase2plan.md 4.10): home banners, the homepage manager (draft → preview → publish),
 * collections, policy pages with every published version kept, and help articles. Every procedure needs
 * marketing.manage; every change is audited. Markdown is cleaned before it is stored (lib/markdown-clean.ts).
 */
import { ORPCError } from "@orpc/server";
import { sql } from "drizzle-orm";
import { can } from "@toumun/auth";
import {
  BANNER_STATES,
  HELP_STATES,
  type AdminBannerRow,
  type AdminCollectionRow,
  type AdminHelpArticle,
  type AdminHomeSection,
  type AdminHomepage,
  type AdminPageDetail,
  type AdminPageRow,
  type BannerState,
  type HomeSectionDraft,
} from "@toumun/contracts";
import type { Db, Tx } from "../../db";
import { ACCEPTABLE_PAGES, inForce } from "../../lib/legal-versions";
import { cleanMarkdown } from "../../lib/markdown-clean";
import { badRequest, conflict, notFound, os, requireStaff } from "../../orpc";
import {
  defaultDraft,
  deleteDraft,
  ensureHomeLayout,
  invalidateHomeCache,
  layoutMeta,
  overlayDraft,
  publishDraft,
  readDraft,
  readSections,
  signPreview,
  toDraft,
  writeDraft,
  type HomeSectionRow,
} from "../catalog/home-layout";
import { audit, history, iso, isoOrNull } from "./audit";
import { liveProductIds, pickedProducts } from "./marketing";

type Exec = Db | Tx;
const STAFF = requireStaff("marketing.manage");
const uuidArray = (ids: string[]) => sql`${`{${ids.join(",")}}`}::uuid[]`;
const counts = <K extends string>(keys: readonly K[], states: string[]) =>
  Object.fromEntries(keys.map((k) => [k, states.filter((s) => s === k).length])) as Record<K, number>;

// Banners -------------------------------------------------------------------------------------------------------

type BannerDb = {
  id: string;
  title: string;
  subtitle: string | null;
  href: string;
  image_key: string | null;
  alt: string;
  is_sponsored: boolean;
  has_live_ad: boolean;
  targeting: { pincodes?: string[]; localities?: string[] } | null;
  active_from: Date;
  active_to: Date | null;
  sort: number;
  archived_at: Date | null;
  updated_at: Date;
  state: BannerState;
};

const bannerSelect = sql`
  select b.id, b.title, b.subtitle, b.href, b.image_key, b.alt, b.is_sponsored, b.targeting, b.active_from, b.active_to, b.sort,
    b.archived_at, b.updated_at,
    exists (select 1 from ad_placements a where a.banner_id = b.id and a.status in ('scheduled', 'active')
      and a.starts_at <= now() and a.ends_at > now()) as has_live_ad,
    case when b.archived_at is not null then 'archived'
      when b.active_to is not null and b.active_to <= now() then 'ended'
      when b.active_from > now() then 'scheduled'
      else 'live' end as state
  from banners b`;

const toBanner = (b: BannerDb): AdminBannerRow => ({
  id: b.id,
  title: b.title,
  subtitle: b.subtitle,
  href: b.href,
  imageKey: b.image_key,
  alt: b.alt,
  isSponsored: b.is_sponsored,
  hasLiveAd: b.has_live_ad,
  pincodes: b.targeting?.pincodes ?? [],
  localities: b.targeting?.localities ?? [],
  activeFrom: iso(b.active_from),
  activeTo: isoOrNull(b.active_to),
  sort: b.sort,
  state: b.state,
  archivedAt: isoOrNull(b.archived_at),
  updatedAt: iso(b.updated_at),
});

async function loadBanner(db: Exec, id: string) {
  const r = await db.execute<BannerDb>(sql`${bannerSelect} where b.id = ${id}`);
  if (!r.rows[0]) throw notFound("Banner");
  return toBanner(r.rows[0]);
}

const banners = os.admin.banners.use(STAFF).handler(async ({ input, context: { db } }) => {
  const r = await db.execute<BannerDb>(sql`${bannerSelect} where b.placement = 'home_top' order by b.sort, b.created_at, b.id`);
  const all = r.rows;
  return {
    items: all.filter((b) => (input.state ? b.state === input.state : b.state !== "archived")).map(toBanner),
    counts: counts(BANNER_STATES, all.map((b) => b.state)),
  };
});

const bannerSave = os.admin.bannerSave.use(STAFF).handler(async ({ input, context }) => {
  const b = input.banner;
  const current = input.id
    ? (await context.db.execute<{ image_key: string | null }>(sql`select image_key from banners where id = ${input.id}`)).rows[0]?.image_key
    : null;
  if (b.imageKey && b.imageKey !== current) {
    const m = await context.db.execute(sql`select 1 from media where storage_key = ${b.imageKey} and owner_type = 'banner' and status = 'ready'`);
    if (!m.rows.length) throw badRequest("Upload the banner photo again: it must be a banner-sized photo (at least 1200 × 400).");
  }
  const targeting = b.pincodes.length || b.localities.length ? { pincodes: [...new Set(b.pincodes)], localities: [...new Set(b.localities)] } : null;
  const out = await context.db.transaction(async (tx) => {
    if (!input.id) {
      const r = await tx.execute<{ id: string }>(sql`
        insert into banners (placement, title, subtitle, image_key, alt, href, is_sponsored, targeting, sort, active_from, active_to, created_by)
        values ('home_top', ${b.title}, ${b.subtitle}, ${b.imageKey}, ${b.alt}, ${b.href}, ${b.isSponsored},
          ${targeting ? JSON.stringify(targeting) : null}::jsonb,
          (select coalesce(max(sort), 0) + 1 from banners where placement = 'home_top'), ${b.activeFrom}, ${b.activeTo}, ${context.user.id})
        returning id`);
      const row = await loadBanner(tx, r.rows[0]!.id);
      await audit(tx, context, { action: "banner.create", entityType: "banner", entityId: row.id, after: row });
      return row;
    }
    const before = await loadBanner(tx, input.id);
    if (before.archivedAt) throw conflict("Restore the banner from the archive before editing it.");
    await tx.execute(sql`
      update banners set title = ${b.title}, subtitle = ${b.subtitle}, image_key = ${b.imageKey}, alt = ${b.alt}, href = ${b.href},
        is_sponsored = ${b.isSponsored}, targeting = ${targeting ? JSON.stringify(targeting) : null}::jsonb,
        active_from = ${b.activeFrom}, active_to = ${b.activeTo}, updated_at = now()
      where id = ${input.id}`);
    const after = await loadBanner(tx, input.id);
    await audit(tx, context, { action: "banner.update", entityType: "banner", entityId: input.id, before, after });
    return after;
  });
  invalidateHomeCache();
  return out;
});

const bannerArchive = os.admin.bannerArchive.use(STAFF).handler(async ({ input, context }) => {
  const out = await context.db.transaction(async (tx) => {
    const before = await loadBanner(tx, input.id);
    if (input.archived && before.hasLiveAd) throw conflict("A live advert uses this banner. Pause or cancel the advert first.");
    await tx.execute(sql`update banners set archived_at = ${input.archived ? sql`now()` : sql`null`}, updated_at = now() where id = ${input.id}`);
    const after = await loadBanner(tx, input.id);
    await audit(tx, context, {
      action: input.archived ? "banner.archive" : "banner.restore",
      entityType: "banner",
      entityId: input.id,
      before: { archivedAt: before.archivedAt },
      after: { archivedAt: after.archivedAt },
    });
    return after;
  });
  invalidateHomeCache();
  return out;
});

const bannerReorder = os.admin.bannerReorder.use(STAFF).handler(async ({ input, context }) => {
  const ids = [...new Set(input.ids)];
  await context.db.transaction(async (tx) => {
    const r = await tx.execute<{ id: string }>(sql`select id from banners where id = any(${uuidArray(ids)}) and archived_at is null`);
    if (r.rows.length !== ids.length) throw conflict("The banners changed while you were sorting. Refresh and try again.");
    for (const [i, id] of ids.entries()) await tx.execute(sql`update banners set sort = ${i + 1}, updated_at = now() where id = ${id}`);
    await audit(tx, context, { action: "banner.reorder", entityType: "banner", entityId: "home_top", after: { ids } });
  });
  invalidateHomeCache();
  return { ok: true as const };
});

// Homepage ------------------------------------------------------------------------------------------------------

async function toAdminSections(db: Exec, rows: HomeSectionRow[]): Promise<AdminHomeSection[]> {
  const productIds = [...new Set(rows.flatMap((r) => [...r.pinnedProductIds, ...r.hiddenProductIds]))];
  const sellerIds = [...new Set(rows.flatMap((r) => r.config.sellerIds ?? []))];
  const collectionIds = rows.flatMap((r) => (r.config.collectionId ? [r.config.collectionId] : []));
  const [products, sellers, cols] = await Promise.all([
    pickedProducts(db, productIds),
    sellerIds.length
      ? db.execute<{ id: string; name: string; locality: string }>(sql`
          select se.id, s.name, s.locality from sellers se join stores s on s.seller_id = se.id and s.deleted_at is null
          where se.id = any(${uuidArray(sellerIds)})`)
      : Promise.resolve({ rows: [] as { id: string; name: string; locality: string }[] }),
    collectionIds.length
      ? db.execute<{ id: string; title: string; slug: string }>(sql`select id, title, slug from collections where id = any(${uuidArray(collectionIds)})`)
      : Promise.resolve({ rows: [] as { id: string; title: string; slug: string }[] }),
  ]);
  const p = new Map(products.map((x) => [x.id, x]));
  const s = new Map(sellers.rows.map((x) => [x.id, x]));
  const c = new Map(cols.rows.map((x) => [x.id, x]));
  const pick = (ids: string[]) => ids.flatMap((id) => (p.has(id) ? [p.get(id)!] : []));
  return rows.map((r) => {
    const d = toDraft(r);
    return {
      id: r.id,
      key: r.key,
      kind: r.kind,
      title: r.config.collectionId ? (c.get(r.config.collectionId)?.title ?? r.title) : r.title,
      enabled: r.enabled,
      position: r.position,
      limit: d.limit,
      pinned: pick(r.pinnedProductIds),
      hidden: pick(r.hiddenProductIds),
      sellers: d.sellerIds.flatMap((id) => (s.has(id) ? [s.get(id)!] : [])),
      collection: r.config.collectionId ? (c.get(r.config.collectionId) ?? null) : null,
    };
  });
}

async function homepageView(db: Db): Promise<AdminHomepage> {
  await ensureHomeLayout(db);
  const [rows, draft, meta, hist] = await Promise.all([readSections(db), readDraft(db), layoutMeta(db), history(db, "homepage", "home")]);
  const names = await db.execute<{ id: string; name: string }>(sql`
    select id, name from users where id = any(${uuidArray([draft?.updatedBy, meta.publishedBy].filter((x): x is string => !!x))})`);
  const name = (id: string | null | undefined) => (id ? (names.rows.find((n) => n.id === id)?.name ?? null) : null);
  return {
    published: await toAdminSections(db, rows),
    draft: draft ? await toAdminSections(db, overlayDraft(rows, draft.sections)) : null,
    draftUpdatedAt: draft?.updatedAt ?? null,
    draftUpdatedBy: name(draft?.updatedBy),
    publishedAt: meta.publishedAt,
    history: hist,
  };
}

/** Checks a draft against the real sections and the picks against live products and shops; returns it cleaned. */
async function cleanDraft(db: Db, sections: HomeSectionDraft[]): Promise<HomeSectionDraft[]> {
  const rows = await readSections(db);
  const keys = new Set(rows.map((r) => r.key));
  const seen = new Set<string>();
  for (const s of sections) {
    if (!keys.has(s.key)) throw badRequest("The homepage changed while you were editing. Refresh and try again.");
    if (seen.has(s.key)) throw badRequest("A section appears twice.");
    seen.add(s.key);
  }
  const productIds = [...new Set(sections.flatMap((s) => s.pinnedProductIds))];
  const live = new Set(productIds.length ? await liveProductIds(db, productIds) : []);
  const sellerIds = [...new Set(sections.flatMap((s) => s.sellerIds))];
  if (sellerIds.length) {
    const r = await db.execute<{ id: string }>(sql`select id from sellers where id = any(${uuidArray(sellerIds)}) and status = 'active'`);
    if (r.rows.length !== sellerIds.length) throw badRequest("One shop you picked isn't active any more. Remove it and try again.");
  }
  // Sections left out of the list keep their place after the rest, switched off.
  const missing = rows.filter((r) => !seen.has(r.key)).map((r) => ({ ...toDraft(r), enabled: false }));
  return [
    ...sections.map((s) => ({
      ...s,
      pinnedProductIds: [...new Set(s.pinnedProductIds)].filter((id) => live.has(id)),
      hiddenProductIds: [...new Set(s.hiddenProductIds)],
      sellerIds: [...new Set(s.sellerIds)],
    })),
    ...missing,
  ];
}

const homepage = os.admin.homepage.use(STAFF).handler(async ({ context: { db } }) => homepageView(db));

const homepageSaveDraft = os.admin.homepageSaveDraft.use(STAFF).handler(async ({ input, context }) => {
  await ensureHomeLayout(context.db);
  const sections = await cleanDraft(context.db, input.sections);
  await context.db.transaction(async (tx) => {
    const before = await readDraft(tx);
    await writeDraft(tx, sections, context.user.id);
    await audit(tx, context, {
      action: "homepage.save_draft",
      entityType: "homepage",
      entityId: "home",
      before: before?.sections.map((s) => ({ key: s.key, enabled: s.enabled })),
      after: sections.map((s) => ({ key: s.key, enabled: s.enabled })),
    });
  });
  return homepageView(context.db);
});

const homepageDiscardDraft = os.admin.homepageDiscardDraft.use(STAFF).handler(async ({ context }) => {
  await context.db.transaction(async (tx) => {
    await deleteDraft(tx);
    await audit(tx, context, { action: "homepage.discard_draft", entityType: "homepage", entityId: "home" });
  });
  return homepageView(context.db);
});

const homepageResetDraft = os.admin.homepageResetDraft.use(STAFF).handler(async ({ context }) => {
  await ensureHomeLayout(context.db);
  const rows = await readSections(context.db);
  await context.db.transaction(async (tx) => {
    await writeDraft(tx, defaultDraft(rows), context.user.id);
    await audit(tx, context, { action: "homepage.reset_draft", entityType: "homepage", entityId: "home" });
  });
  return homepageView(context.db);
});

const homepagePublish = os.admin.homepagePublish.use(STAFF).handler(async ({ input, context }) => {
  await ensureHomeLayout(context.db);
  const draft = await readDraft(context.db);
  if (!draft) throw conflict("There are no changes to publish.");
  // Re-check: a product or shop may have gone since the draft was saved.
  const sections = await cleanDraft(context.db, draft.sections).catch(() => {
    throw conflict("Something in the draft isn't available any more (a product or shop). Open it, fix it and save again.");
  });
  const before = (await readSections(context.db)).map((r) => ({ key: r.key, enabled: r.enabled }));
  await context.db.transaction(async (tx) => {
    await publishDraft(tx, sections, context.user.id);
    await audit(tx, context, {
      action: "homepage.publish",
      entityType: "homepage",
      entityId: "home",
      before,
      after: sections.map((s) => ({ key: s.key, enabled: s.enabled })),
      reason: input.note || null,
    });
  });
  return homepageView(context.db);
});

const homepagePreviewLink = os.admin.homepagePreviewLink.use(STAFF).handler(async () => signPreview());

// Collections ---------------------------------------------------------------------------------------------------

type CollectionDb = {
  id: string;
  title: string;
  slug: string;
  description: string | null;
  is_active: boolean;
  starts_at: Date | null;
  ends_at: Date | null;
  archived_at: Date | null;
  updated_at: Date;
  product_ids: string[] | null;
  home: "no" | "on" | "off";
};

const collectionSelect = sql`
  select c.id, c.title, c.slug, c.description, c.is_active, c.starts_at, c.ends_at, c.archived_at, c.updated_at,
    (select array_agg(ci.product_id order by ci.sort, ci.created_at) from collection_items ci where ci.collection_id = c.id) as product_ids,
    coalesce((select case when h.enabled then 'on' else 'off' end from home_sections h where h.key = 'collection:' || c.id), 'no') as home
  from collections c`;

async function toCollections(db: Exec, rows: CollectionDb[]): Promise<AdminCollectionRow[]> {
  const previews = await pickedProducts(db, [...new Set(rows.flatMap((r) => (r.product_ids ?? []).slice(0, 6)))]);
  const by = new Map(previews.map((p) => [p.id, p]));
  return rows.map((c) => ({
    id: c.id,
    title: c.title,
    slug: c.slug,
    description: c.description,
    isActive: c.is_active,
    startsAt: isoOrNull(c.starts_at),
    endsAt: isoOrNull(c.ends_at),
    archivedAt: isoOrNull(c.archived_at),
    productCount: c.product_ids?.length ?? 0,
    preview: (c.product_ids ?? []).slice(0, 6).flatMap((id) => (by.has(id) ? [by.get(id)!] : [])),
    onHomepage: c.home,
    updatedAt: iso(c.updated_at),
  }));
}

async function loadCollection(db: Exec, id: string) {
  const r = await db.execute<CollectionDb>(sql`${collectionSelect} where c.id = ${id}`);
  if (!r.rows[0]) throw notFound("Collection");
  return { row: (await toCollections(db, [r.rows[0]]))[0]!, productIds: r.rows[0].product_ids ?? [] };
}

const collections = os.admin.collections.use(STAFF).handler(async ({ input, context: { db } }) => {
  const q = input.q?.trim();
  const like = q ? `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%` : null;
  const r = await db.execute<CollectionDb>(sql`${collectionSelect}
    where (c.archived_at is not null) = ${input.archived} and (${like}::text is null or c.title ilike ${like} or c.slug ilike ${like})
    order by c.updated_at desc limit 200`);
  return toCollections(db, r.rows);
});

const collection = os.admin.collection.use(STAFF).handler(async ({ input, context: { db } }) => {
  const { row, productIds } = await loadCollection(db, input.id);
  return { ...row, products: await pickedProducts(db, productIds), history: await history(db, "collection", input.id) };
});

const collectionSave = os.admin.collectionSave.use(STAFF).handler(async ({ input, context }) => {
  const c = input.collection;
  const productIds = await liveProductIds(context.db, c.productIds);
  const out = await context.db.transaction(async (tx) => {
    const dupe = await tx.execute<{ id: string }>(sql`select id from collections where slug = ${c.slug}`);
    if (dupe.rows[0] && dupe.rows[0].id !== input.id) throw conflict("Another collection already uses this web address. Change the slug.");
    let id = input.id;
    let before: AdminCollectionRow | undefined;
    if (!id) {
      const r = await tx.execute<{ id: string }>(sql`
        insert into collections (title, slug, description, is_active, starts_at, ends_at, created_by)
        values (${c.title}, ${c.slug}, ${c.description}, ${c.isActive}, ${c.startsAt}, ${c.endsAt}, ${context.user.id}) returning id`);
      id = r.rows[0]!.id;
    } else {
      before = (await loadCollection(tx, id)).row;
      if (before.archivedAt) throw conflict("Restore the collection from the archive before editing it.");
      await tx.execute(sql`
        update collections set title = ${c.title}, slug = ${c.slug}, description = ${c.description}, is_active = ${c.isActive},
          starts_at = ${c.startsAt}, ends_at = ${c.endsAt}, updated_at = now() where id = ${id}`);
      await tx.execute(sql`delete from collection_items where collection_id = ${id}`);
    }
    for (const [i, pid] of productIds.entries())
      await tx.execute(sql`insert into collection_items (collection_id, product_id, sort) values (${id}, ${pid}, ${i})`);
    await tx.execute(sql`update home_sections set title = ${c.title}, updated_at = now() where key = ${`collection:${id}`}`);
    const after = (await loadCollection(tx, id)).row;
    await audit(tx, context, {
      action: before ? "collection.update" : "collection.create",
      entityType: "collection",
      entityId: id,
      before,
      after: { ...after, productIds },
    });
    return after;
  });
  invalidateHomeCache();
  return out;
});

const collectionArchive = os.admin.collectionArchive.use(STAFF).handler(async ({ input, context }) => {
  const out = await context.db.transaction(async (tx) => {
    const before = (await loadCollection(tx, input.id)).row;
    await tx.execute(sql`update collections set archived_at = ${input.archived ? sql`now()` : sql`null`}, updated_at = now() where id = ${input.id}`);
    // An archived collection never shows on the homepage (restore keeps it off until switched on again).
    if (input.archived) await tx.execute(sql`update home_sections set enabled = false, updated_at = now() where key = ${`collection:${input.id}`}`);
    const after = (await loadCollection(tx, input.id)).row;
    await audit(tx, context, {
      action: input.archived ? "collection.archive" : "collection.restore",
      entityType: "collection",
      entityId: input.id,
      before: { archivedAt: before.archivedAt },
      after: { archivedAt: after.archivedAt },
    });
    return after;
  });
  invalidateHomeCache();
  return out;
});

const collectionHomepage = os.admin.collectionHomepage.use(STAFF).handler(async ({ input, context }) => {
  const { row } = await loadCollection(context.db, input.id);
  if (input.show && (row.archivedAt || !row.isActive)) throw conflict("Switch the collection on (and restore it) before adding it to the homepage.");
  await ensureHomeLayout(context.db);
  const key = `collection:${input.id}`;
  await context.db.transaction(async (tx) => {
    // The section exists (switched off) on the live page; it only shows once the draft is published.
    const inserted = await tx.execute(sql`
      insert into home_sections (key, kind, title, enabled, position, config)
      values (${key}, 'collection', ${row.title}, false, (select coalesce(max(position), 0) + 10 from home_sections),
        ${JSON.stringify({ collectionId: input.id, limit: 12 })}::jsonb)
      on conflict (key) do nothing returning id`);
    const rows = await readSections(tx);
    // Without a draft, start from the live page as it was: a section created just now is placed below, like a new one.
    const draft =
      (await readDraft(tx))?.sections ?? rows.filter((r) => !(inserted.rows.length && r.key === key)).map(toDraft);
    const has = draft.some((s) => s.key === key);
    const section = rows.find((r) => r.key === key)!;
    let next = has ? draft.map((s) => (s.key === key ? { ...s, enabled: input.show } : s)) : [...draft, { ...toDraft(section), enabled: input.show }];
    // A new collection row goes just before "Latest products", where a curated row reads naturally.
    if (!has && input.show) {
      const item = next.pop()!;
      const at = next.findIndex((s) => s.key === "new_arrivals");
      next = at >= 0 ? [...next.slice(0, at), item, ...next.slice(at)] : [...next, item];
    }
    await writeDraft(tx, next, context.user.id);
    await audit(tx, context, {
      action: input.show ? "collection.homepage_add" : "collection.homepage_remove",
      entityType: "collection",
      entityId: input.id,
      after: { section: key, enabled: input.show },
    });
  });
  return homepageView(context.db);
});

// Pages & policies ----------------------------------------------------------------------------------------------

type PageDb = {
  id: string;
  slug: string;
  title: string;
  body_md: string;
  version: number;
  published_at: Date | null;
  draft_title: string | null;
  draft_body_md: string | null;
  draft_updated_at: Date | null;
  draft_updated_by: string | null;
  draft_by_name: string | null;
  versions: number;
};

const pageSelect = sql`
  select p.id, p.slug, p.title, p.body_md, p.version, p.published_at, p.draft_title, p.draft_body_md, p.draft_updated_at,
    p.draft_updated_by, u.name as draft_by_name,
    (select count(*)::int from cms_page_versions v where v.page_id = p.id) as versions
  from cms_pages p left join users u on u.id = p.draft_updated_by`;

async function toPageRow(db: Exec, p: PageDb): Promise<AdminPageRow> {
  return {
    id: p.id,
    slug: p.slug,
    title: p.title,
    version: p.version,
    publishedAt: isoOrNull(p.published_at),
    inForce: await inForce(db, p.slug),
    hasDraft: p.draft_body_md != null,
    draftUpdatedAt: isoOrNull(p.draft_updated_at),
    versions: p.versions,
    href: `/legal/${p.slug}`,
  };
}

const isAcceptable = (slug: string) => (ACCEPTABLE_PAGES as readonly string[]).includes(slug);
/** Publishing a page people accept (it can make everyone accept again) is the owner's call, not marketing's. */
const OWNER_PUBLISH = "Only the owner can publish this page. Save your changes as a draft and ask the owner to publish it.";

async function loadPage(db: Exec, id: string, role: string): Promise<AdminPageDetail> {
  const r = await db.execute<PageDb>(sql`${pageSelect} where p.id = ${id}`);
  const p = r.rows[0];
  if (!p) throw notFound("Page");
  const v = await db.execute<{
    version: number;
    title: string;
    change_note: string | null;
    requires_reaccept: boolean;
    name: string | null;
    published_at: Date;
  }>(sql`
    select v.version, v.title, v.change_note, v.requires_reaccept, u.name, v.published_at
    from cms_page_versions v left join users u on u.id = v.published_by where v.page_id = ${id} order by v.version desc`);
  return {
    ...(await toPageRow(db, p)),
    bodyMd: p.body_md,
    draftTitle: p.draft_title,
    draftBodyMd: p.draft_body_md,
    draftUpdatedBy: p.draft_by_name,
    acceptable: isAcceptable(p.slug),
    mayPublish: !isAcceptable(p.slug) || can(role, "settings.manage"),
    versionList: v.rows.map((x) => ({
      version: x.version,
      title: x.title,
      changeNote: x.change_note,
      requiresReaccept: x.requires_reaccept,
      publishedBy: x.name,
      publishedAt: iso(x.published_at),
    })),
    history: await history(db, "cms_page", id),
  };
}

const pages = os.admin.pages.use(STAFF).handler(async ({ context: { db } }) => {
  const r = await db.execute<PageDb>(sql`${pageSelect} order by p.slug`);
  return Promise.all(r.rows.map((p) => toPageRow(db, p)));
});

const page = os.admin.page.use(STAFF).handler(async ({ input, context: { db, adminRole } }) => loadPage(db, input.id, adminRole));

const pageVersion = os.admin.pageVersion.use(STAFF).handler(async ({ input, context: { db } }) => {
  const r = await db.execute<{
    version: number;
    title: string;
    body_md: string;
    change_note: string | null;
    requires_reaccept: boolean;
    name: string | null;
    published_at: Date;
  }>(sql`
    select v.version, v.title, v.body_md, v.change_note, v.requires_reaccept, u.name, v.published_at
    from cms_page_versions v left join users u on u.id = v.published_by where v.page_id = ${input.id} and v.version = ${input.version}`);
  const x = r.rows[0];
  if (!x) throw notFound("Version");
  return {
    version: x.version,
    title: x.title,
    bodyMd: x.body_md,
    changeNote: x.change_note,
    requiresReaccept: x.requires_reaccept,
    publishedBy: x.name,
    publishedAt: iso(x.published_at),
  };
});

const pageSaveDraft = os.admin.pageSaveDraft.use(STAFF).handler(async ({ input, context }) => {
  const body = cleanMarkdown(input.bodyMd);
  if (body.length < 20) throw badRequest("The page needs some text (at least 20 characters).");
  await context.db.transaction(async (tx) => {
    const r = await tx.execute<{ draft_body_md: string | null }>(sql`select draft_body_md from cms_pages where id = ${input.id} for update`);
    if (!r.rows[0]) throw notFound("Page");
    await tx.execute(sql`
      update cms_pages set draft_title = ${input.title}, draft_body_md = ${body}, draft_updated_at = now(), draft_updated_by = ${context.user.id}
      where id = ${input.id}`);
    await audit(tx, context, {
      action: "cms_page.save_draft",
      entityType: "cms_page",
      entityId: input.id,
      after: { title: input.title, length: body.length },
    });
  });
  return loadPage(context.db, input.id, context.adminRole);
});

const pageDiscardDraft = os.admin.pageDiscardDraft.use(STAFF).handler(async ({ input, context }) => {
  await context.db.transaction(async (tx) => {
    const r = await tx.execute(sql`
      update cms_pages set draft_title = null, draft_body_md = null, draft_updated_at = null, draft_updated_by = null
      where id = ${input.id} returning id`);
    if (!r.rows.length) throw notFound("Page");
    await audit(tx, context, { action: "cms_page.discard_draft", entityType: "cms_page", entityId: input.id });
  });
  return loadPage(context.db, input.id, context.adminRole);
});

const pagePublish = os.admin.pagePublish.use(STAFF).handler(async ({ input, context }) => {
  await context.db.transaction(async (tx) => {
    const r = await tx.execute<{ slug: string; version: number; title: string; draft_title: string | null; draft_body_md: string | null }>(sql`
      select slug, version, title, draft_title, draft_body_md from cms_pages where id = ${input.id} for update`);
    const p = r.rows[0];
    if (!p) throw notFound("Page");
    if (p.version !== input.expectedVersion)
      throw conflict(`Someone published version ${p.version} while you were editing. Refresh, check their change, then publish again.`);
    if (isAcceptable(p.slug) && !can(context.adminRole, "settings.manage")) throw new ORPCError("FORBIDDEN", { message: OWNER_PUBLISH });
    if (p.draft_body_md == null) throw conflict("There are no changes to publish. Save a draft first.");
    // Never reuse a version number already on file (versions are kept forever, even if a page's counter was moved).
    const onFile = await tx.execute<{ max: number | null }>(sql`select max(version)::int as max from cms_page_versions where page_id = ${input.id}`);
    const next = Math.max(p.version, onFile.rows[0]?.max ?? 0) + 1;
    const title = p.draft_title ?? p.title;
    const reaccept = input.requiresReaccept && isAcceptable(p.slug);
    // The version row first, with who published it and why; the cms_pages trigger then finds it and adds nothing.
    await tx.execute(sql`
      insert into cms_page_versions (page_id, version, title, body_md, change_note, requires_reaccept, published_by, published_at)
      values (${input.id}, ${next}, ${title}, ${p.draft_body_md}, ${input.changeNote}, ${reaccept}, ${context.user.id}, now())`);
    await tx.execute(sql`
      update cms_pages set title = ${title}, body_md = ${p.draft_body_md}, version = ${next}, published_at = now(),
        draft_title = null, draft_body_md = null, draft_updated_at = null, draft_updated_by = null, updated_at = now()
      where id = ${input.id}`);
    await audit(tx, context, {
      action: "cms_page.publish",
      entityType: "cms_page",
      entityId: input.id,
      before: { version: p.version },
      after: { version: next, requiresReaccept: reaccept },
      reason: input.changeNote,
    });
  });
  return loadPage(context.db, input.id, context.adminRole);
});

// Help articles -------------------------------------------------------------------------------------------------

type HelpDb = {
  id: string;
  audience: "customer" | "seller";
  slug: string;
  title: string;
  category: string | null;
  body_md: string;
  sort: number;
  is_published: boolean;
  published_at: Date | null;
  archived_at: Date | null;
  updated_at: Date;
};

const helpState = (h: HelpDb) => (h.archived_at ? "archived" : h.is_published ? "published" : "draft");
const toHelp = (h: HelpDb): AdminHelpArticle => ({
  id: h.id,
  audience: h.audience,
  slug: h.slug,
  title: h.title,
  category: h.category ?? "General",
  bodyMd: h.body_md,
  sort: h.sort,
  isPublished: h.is_published,
  publishedAt: isoOrNull(h.published_at),
  archivedAt: isoOrNull(h.archived_at),
  updatedAt: iso(h.updated_at),
  href: h.is_published && !h.archived_at ? (h.audience === "customer" ? `/help/${h.slug}` : `/help/${h.slug}?for=seller`) : null,
});

async function loadHelp(db: Exec, id: string) {
  const r = await db.execute<HelpDb>(sql`select * from help_articles where id = ${id} and audience in ('customer', 'seller')`);
  if (!r.rows[0]) throw notFound("Article");
  return toHelp(r.rows[0]);
}

const helpArticles = os.admin.helpArticles.use(STAFF).handler(async ({ input, context: { db } }) => {
  const q = input.q?.trim();
  const like = q ? `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%` : null;
  const r = await db.execute<HelpDb>(sql`
    select * from help_articles where audience in ('customer', 'seller')
      and (${input.audience ?? null}::text is null or audience = ${input.audience ?? null})
      and (${like}::text is null or title ilike ${like} or slug ilike ${like} or category ilike ${like})
    order by audience, sort, title`);
  const all = r.rows;
  const cats = await db.execute<{ category: string }>(sql`
    select distinct category from help_articles where category is not null and audience in ('customer', 'seller') order by category`);
  return {
    items: all.filter((h) => (input.state ? helpState(h) === input.state : helpState(h) !== "archived")).map(toHelp),
    counts: counts(HELP_STATES, all.map(helpState)),
    categories: cats.rows.map((c) => c.category),
  };
});

const helpArticleSave = os.admin.helpArticleSave.use(STAFF).handler(async ({ input, context }) => {
  const a = input.article;
  const body = cleanMarkdown(a.bodyMd);
  if (body.length < 20) throw badRequest("The article needs some text (at least 20 characters).");
  return context.db.transaction(async (tx) => {
    const dupe = await tx.execute<{ id: string }>(sql`select id from help_articles where audience = ${a.audience} and slug = ${a.slug}`);
    if (dupe.rows[0] && dupe.rows[0].id !== input.id) throw conflict("Another article for these readers already uses this web address. Change the slug.");
    if (!input.id) {
      const r = await tx.execute<{ id: string }>(sql`
        insert into help_articles (slug, audience, title, body_md, category, sort, is_published, published_at, updated_by)
        values (${a.slug}, ${a.audience}, ${a.title}, ${body}, ${a.category},
          (select coalesce(max(sort), 0) + 1 from help_articles where audience = ${a.audience}),
          ${a.isPublished}, ${a.isPublished ? sql`now()` : sql`null`}, ${context.user.id})
        returning id`);
      const row = await loadHelp(tx, r.rows[0]!.id);
      await audit(tx, context, { action: "help_article.create", entityType: "help_article", entityId: row.id, after: { ...row, bodyMd: undefined } });
      return row;
    }
    const before = await loadHelp(tx, input.id);
    if (before.archivedAt) throw conflict("Restore the article from the archive before editing it.");
    await tx.execute(sql`
      update help_articles set slug = ${a.slug}, audience = ${a.audience}, title = ${a.title}, body_md = ${body}, category = ${a.category},
        is_published = ${a.isPublished}, published_at = case when ${a.isPublished} then coalesce(published_at, now()) else null end,
        updated_by = ${context.user.id}, updated_at = now()
      where id = ${input.id}`);
    const after = await loadHelp(tx, input.id);
    await audit(tx, context, {
      action: "help_article.update",
      entityType: "help_article",
      entityId: input.id,
      before: { ...before, bodyMd: undefined },
      after: { ...after, bodyMd: undefined },
    });
    return after;
  });
});

const helpArticleArchive = os.admin.helpArticleArchive.use(STAFF).handler(async ({ input, context }) =>
  context.db.transaction(async (tx) => {
    const before = await loadHelp(tx, input.id);
    await tx.execute(sql`update help_articles set archived_at = ${input.archived ? sql`now()` : sql`null`}, updated_at = now() where id = ${input.id}`);
    const after = await loadHelp(tx, input.id);
    await audit(tx, context, {
      action: input.archived ? "help_article.archive" : "help_article.restore",
      entityType: "help_article",
      entityId: input.id,
      before: { archivedAt: before.archivedAt },
      after: { archivedAt: after.archivedAt },
    });
    return after;
  }),
);

const helpArticleReorder = os.admin.helpArticleReorder.use(STAFF).handler(async ({ input, context }) => {
  const ids = [...new Set(input.ids)];
  await context.db.transaction(async (tx) => {
    const r = await tx.execute<{ id: string }>(sql`select id from help_articles where id = any(${uuidArray(ids)}) and audience = ${input.audience}`);
    if (r.rows.length !== ids.length) throw conflict("The articles changed while you were sorting. Refresh and try again.");
    // The ones listed take the first places in this order; any others keep their order after them.
    for (const [i, id] of ids.entries()) await tx.execute(sql`update help_articles set sort = ${i + 1} where id = ${id}`);
    await tx.execute(sql`
      update help_articles h set sort = ${ids.length} + x.rn from (
        select id, row_number() over (order by sort, title) as rn from help_articles
        where audience = ${input.audience} and id <> all(${uuidArray(ids)})) x
      where h.id = x.id`);
    await audit(tx, context, { action: "help_article.reorder", entityType: "help_article", entityId: input.audience, after: { ids } });
  });
  return { ok: true as const };
});

export const adminWebsiteRouter = {
  banners,
  bannerSave,
  bannerArchive,
  bannerReorder,
  homepage,
  homepageSaveDraft,
  homepageDiscardDraft,
  homepageResetDraft,
  homepagePublish,
  homepagePreviewLink,
  collections,
  collection,
  collectionSave,
  collectionArchive,
  collectionHomepage,
  pages,
  page,
  pageVersion,
  pageSaveDraft,
  pageDiscardDraft,
  pagePublish,
  helpArticles,
  helpArticleSave,
  helpArticleArchive,
  helpArticleReorder,
};
