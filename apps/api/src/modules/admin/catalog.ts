/**
 * Catalogue admin (phase2plan.md 4.3): category tree, attributes, brands, prohibited keywords, product search
 * across sellers, the approval queue (new products and changes to live ones, before/after, second-hand
 * checklist, bulk decisions as a background job), hide/restore with a reason, and add/edit a product for a seller.
 * Every procedure needs catalog.manage; every change is audited.
 */
import { randomBytes, randomUUID } from "node:crypto";
import { sql, type SQL } from "drizzle-orm";
import {
  isPhoneCategory,
  isValidImei,
  type AdminCategory,
  type BulkJob,
  CATALOG_PRODUCT_FILTERS,
  type CatalogProductRow,
  type ProductCondition,
  type ProductReview,
  type ProductVersionFull,
  type SECOND_HAND_CHECKS,
  type StaffProductInput,
} from "@toumun/contracts";
import { slugify } from "@toumun/utils/text";
import { z } from "zod";
import type { Db, Tx } from "../../db";
import { cleanBrandName, setProductBrand } from "../../lib/brands";
import { registerExport } from "../../lib/exports";
import { env } from "../../env";
import { sharedValkey, valkeyShortStore, type ShortStore } from "../../lib/valkey";
import { badRequest, conflict, notFound, os, requireStaff } from "../../orpc";
import {
  applyProductChanges,
  checkCategory,
  checkImages,
  checkRequired,
  emptyLegal,
  legalToJson,
  specsToAttrs,
  variantOptions,
} from "../seller/product-edit";
import { audit, iso, num, tellSeller, type AdminActor } from "./audit";

type Exec = Db | Tx;
type Filter = (typeof CATALOG_PRODUCT_FILTERS)[number];
type ShCheck = (typeof SECOND_HAND_CHECKS)[number];
const STAFF = requireStaff("catalog.manage");
const uuidArray = (ids: string[]) => sql`${`{${ids.join(",")}}`}::uuid[]`;
const textArray = (xs: string[]) => sql`${`{${xs.map((x) => `"${x.replace(/["\\]/g, "")}"`).join(",")}}`}::text[]`;

// Prohibited keyword matching -----------------------------------------------------------------------------------------

/** Keywords are letters, digits, spaces and dashes only, so they are safe inside a word-boundary regex. */
const KEYWORD_RE = /^[\p{L}\p{N}][\p{L}\p{N} -]{0,38}[\p{L}\p{N}]$/u;

/** "helmets" → "helmet" (a trailing s after another letter, words over 4 letters; "glass" and "gas" stay). */
const singular = (kw: SQL) => sql`(case when length(${kw}) > 4 and ${kw} ~* '[^s]s$' then left(${kw}, -1) else ${kw} end)`;

/**
 * The Postgres regex for one keyword: whole words, any case, singular or plural, spaces and dashes optional — so one
 * entry covers both forms ("helmet" finds "Helmets"; "sim card" finds "simcard", "SIM-cards"; "medicines" finds
 * "medicine").
 */
const keywordRegex = (kw: SQL) =>
  sql`('\\m' || regexp_replace(${singular(kw)}, '[[:space:]-]+', '[[:space:]-]*', 'g') || '(e?s)?\\M')`;

/** Two keywords that keywordRegex treats as the same ("sim card" = "SIM-cards"). */
const keywordKey = (kw: SQL) => sql`regexp_replace(${singular(sql`lower(${kw})`)}, '[[:space:]-]+', '', 'g')`;

/** Second-hand = the category or any ancestor is flagged. `c` is the product's category alias. */
const shOf = (c: string) =>
  sql.raw(`exists (select 1 from categories a where a.path @> ${c}.path and a.is_second_hand)`);

/** The active keywords a product's words (current and pending) match, as text[]. */
const flagsSql = (p: string, sh: SQL) => {
  // nosemgrep: neikart-no-raw-sql-building -- a table alias written in the code
  const t = sql.raw(p);
  return sql`
  coalesce((select array_agg(distinct k.keyword::text order by k.keyword::text) from prohibited_keywords k
    where k.is_active and (k.scope = 'all' or (k.scope = 'second_hand' and ${sh}))
      and (${t}.title || ' ' || coalesce(${t}.brand, '') || ' ' || ${t}.description || ' ' || ${t}.attrs::text || ' '
        || coalesce(${t}.pending_changes::text, '')) ~* ${keywordRegex(sql`k.keyword::text`)}), '{}')`;
};

// Queue summary -------------------------------------------------------------------------------------------------------

const queueSummary = os.admin.catalog.queueSummary.use(requireStaff(["catalog.manage", "sellers.view"])).handler(async ({ context: { db } }) => {
  const r = await db.execute<{ new: number; changes: number; sh: number; flagged: number; oldest: Date | null }>(sql`
    with b as (
      select p.status, p.pending_changes is not null as has_change, p.updated_at, ${shOf("c")} as sh, ${flagsSql("p", shOf("c"))} as flags
      from products p join categories c on c.id = p.category_id
      where p.deleted_at is null and (p.status in ('pending_review', 'active') or p.pending_changes is not null))
    select count(*) filter (where status = 'pending_review')::int as new,
      count(*) filter (where has_change and status <> 'pending_review')::int as changes,
      count(*) filter (where sh and (status = 'pending_review' or has_change))::int as sh,
      count(*) filter (where cardinality(flags) > 0)::int as flagged,
      min(updated_at) filter (where status = 'pending_review' or has_change) as oldest
    from b`);
  const x = r.rows[0]!;
  return {
    newProducts: x.new,
    changes: x.changes,
    secondHand: x.sh,
    flagged: x.flagged,
    oldestWaitingSince: x.oldest ? iso(x.oldest) : null,
  };
});

// Categories ---------------------------------------------------------------------------------------------------------

type CategoryDb = {
  id: string;
  parent_id: string | null;
  name: string;
  slug: string;
  path: string;
  depth: number;
  sort: number;
  image_key: string | null;
  default_hsn: string | null;
  default_gst_rate_bps: number;
  return_window_days: number;
  requires_legal_metrology: boolean;
  is_second_hand: boolean;
  inherited: boolean;
  is_active: boolean;
  n: number;
  live: number;
  attrs: { attributeId: string; required: boolean }[];
  rule_id: string | null;
  rule_bps: number | null;
  rule_fixed: string | null;
  rule_path: string | null;
};

async function loadCategories(db: Exec, id?: string): Promise<AdminCategory[]> {
  const r = await db.execute<CategoryDb>(sql`
    select c.id, c.parent_id, c.name, c.slug, c.path::text as path, c.depth, c.sort, c.image_key, c.default_hsn, c.default_gst_rate_bps,
      c.return_window_days, c.requires_legal_metrology, c.is_second_hand, c.is_active,
      exists (select 1 from categories a where a.path @> c.path and a.id <> c.id and a.is_second_hand) as inherited,
      (select count(*)::int from products p where p.category_id = c.id and p.deleted_at is null) as n,
      (select count(*)::int from products p where p.category_id = c.id and p.deleted_at is null and p.status = 'active') as live,
      coalesce((select json_agg(json_build_object('attributeId', ca.attribute_id, 'required', ca.required) order by ca.sort)
        from category_attributes ca where ca.category_id = c.id), '[]'::json) as attrs,
      cr.id as rule_id, cr.percent_bps as rule_bps, cr.fixed_paise as rule_fixed, cr.category_path as rule_path
    from categories c
    left join lateral (
      select r.id, r.percent_bps, r.fixed_paise, r.category_path from commission_rules r
      where r.scope = 'category' and r.status = 'active' and r.valid_from <= now() and (r.valid_to is null or r.valid_to > now())
        and c.path <@ r.category_path::ltree
      order by nlevel(r.category_path::ltree) desc limit 1) cr on true
    where ${id ? sql`c.id = ${id}` : sql`true`}
    order by c.depth, c.sort, c.name`);
  return r.rows.map((c) => ({
    id: c.id,
    parentId: c.parent_id,
    name: c.name,
    slug: c.slug,
    depth: c.depth,
    sort: c.sort,
    imageKey: c.image_key,
    defaultHsn: c.default_hsn,
    defaultGstRateBps: c.default_gst_rate_bps,
    returnWindowDays: c.return_window_days,
    requiresLegalMetrology: c.requires_legal_metrology,
    isSecondHand: c.is_second_hand,
    inheritedSecondHand: c.inherited,
    isActive: c.is_active,
    productCount: c.n,
    liveCount: c.live,
    attributes: c.attrs,
    commission: c.rule_id
      ? { ruleId: c.rule_id, percentBps: c.rule_bps ?? 0, fixedPaise: num(c.rule_fixed), inherited: c.rule_path !== c.path }
      : null,
  }));
}

const categories = os.admin.catalog.categories.use(STAFF).handler(({ context }) => loadCategories(context.db));

const label = (slug: string) => slug.replace(/-/g, "_");
const MAX_DEPTH = 3;

/** Products in a category and everything under it whose second-hand status would change. */
async function productsUnder(tx: Tx, path: string): Promise<number> {
  const r = await tx.execute<{ n: number }>(sql`
    select count(*)::int as n from products p join categories c on c.id = p.category_id
    where c.path <@ ${path}::ltree and p.deleted_at is null`);
  return r.rows[0]!.n;
}

/** Moves a subtree from oldPath to newPath (paths and depths). */
async function repath(tx: Tx, oldPath: string, newPath: string) {
  if (oldPath === newPath) return;
  await tx.execute(sql`
    update categories set
      path = case when path = ${oldPath}::ltree then ${newPath}::ltree else ${newPath}::ltree || subpath(path, nlevel(${oldPath}::ltree)) end,
      depth = nlevel(case when path = ${oldPath}::ltree then ${newPath}::ltree else ${newPath}::ltree || subpath(path, nlevel(${oldPath}::ltree)) end),
      updated_at = now()
    where path <@ ${oldPath}::ltree`);
}

async function subtreeHeight(tx: Tx, path: string): Promise<number> {
  const r = await tx.execute<{ h: number }>(sql`
    select coalesce(max(nlevel(path)), 0) - nlevel(${path}::ltree) + 1 as h from categories where path <@ ${path}::ltree`);
  return r.rows[0]!.h;
}

async function ancestorSecondHand(tx: Tx, parentId: string | null): Promise<boolean> {
  if (!parentId) return false;
  const r = await tx.execute<{ sh: boolean }>(sql`
    select exists (select 1 from categories a join categories p on a.path @> p.path where p.id = ${parentId} and a.is_second_hand) as sh`);
  return r.rows[0]!.sh;
}

/** Checks a category or brand image key: a fresh upload by this person, or the image already in use. */
async function checkImageKey(tx: Tx, key: string | null, userId: string, current: string | null) {
  if (!key || key === current || key.startsWith("demo/") || key.startsWith("categories/")) return;
  const r = await tx.execute(sql`select 1 from media where storage_key = ${key} and uploaded_by = ${userId} limit 1`);
  if (!r.rows[0]) throw badRequest("The image didn't upload. Please add it again.");
}

const saveCategory = os.admin.catalog.saveCategory.use(STAFF).handler(async ({ input, context }) => {
  const { db, user } = context;
  const id = await db.transaction(async (tx) => {
    const clash = await tx.execute(sql`select 1 from categories where slug = ${input.slug} and id is distinct from ${input.id ?? null}::uuid`);
    if (clash.rows[0]) throw conflict(`Another category already uses the web name "${input.slug}". Choose another.`);
    let parentPath: string | null = null;
    if (input.parentId) {
      const p = await tx.execute<{ path: string; depth: number }>(sql`select path::text as path, depth from categories where id = ${input.parentId}`);
      if (!p.rows[0]) throw notFound("Parent category");
      parentPath = p.rows[0].path;
    }
    const inherited = await ancestorSecondHand(tx, input.parentId);
    if (inherited && !input.isSecondHand)
      throw badRequest("This category sits inside a second-hand category, so it is second-hand too.");
    const path = parentPath ? `${parentPath}.${label(input.slug)}` : label(input.slug);
    if (path.split(".").length > MAX_DEPTH) throw badRequest("Categories can be at most 3 levels deep.");

    if (!input.id) {
      const sort = await tx.execute<{ n: number }>(
        sql`select coalesce(max(sort) + 1, 0)::int as n from categories where parent_id is not distinct from ${input.parentId}::uuid`,
      );
      await checkImageKey(tx, input.imageKey, user.id, null);
      const r = await tx.execute<{ id: string }>(sql`
        insert into categories (parent_id, name, slug, path, depth, image_key, default_hsn, default_gst_rate_bps, return_window_days,
          requires_legal_metrology, is_second_hand, sort, is_active)
        values (${input.parentId}, ${input.name}, ${input.slug}, ${path}::ltree, ${path.split(".").length}, ${input.imageKey}, ${input.defaultHsn},
          ${input.defaultGstRateBps}, ${input.returnWindowDays}, ${input.requiresLegalMetrology}, ${input.isSecondHand}, ${sort.rows[0]!.n}, ${input.isActive})
        returning id`);
      const newId = r.rows[0]!.id;
      if (input.imageKey)
        await tx.execute(sql`update media set owner_type = 'category', owner_id = ${newId} where storage_key = ${input.imageKey} and owner_id is null`);
      await audit(tx, context, { action: "category.create", entityType: "category", entityId: newId, after: input });
      return newId;
    }

    const cur = await tx.execute<CategoryDb & { path: string }>(sql`
      select id, parent_id, name, slug, path::text as path, image_key, default_hsn, default_gst_rate_bps, return_window_days,
        requires_legal_metrology, is_second_hand, is_active from categories where id = ${input.id} for update`);
    const c = cur.rows[0];
    if (!c) throw notFound("Category");
    if (c.parent_id !== input.parentId) throw badRequest("Use Move to put a category somewhere else.");
    await checkImageKey(tx, input.imageKey, user.id, c.image_key);
    if (c.is_second_hand !== input.isSecondHand) {
      const n = await productsUnder(tx, c.path);
      if (n > 0)
        throw conflict(
          `${n} product${n === 1 ? " is" : "s are"} listed in this category. Second-hand and new items have different rules, so move them to another category first.`,
        );
    }
    await repath(tx, c.path, path);
    await tx.execute(sql`
      update categories set name = ${input.name}, slug = ${input.slug}, image_key = ${input.imageKey}, default_hsn = ${input.defaultHsn},
        default_gst_rate_bps = ${input.defaultGstRateBps}, return_window_days = ${input.returnWindowDays},
        requires_legal_metrology = ${input.requiresLegalMetrology}, is_second_hand = ${input.isSecondHand}, is_active = ${input.isActive}, updated_at = now()
      where id = ${input.id}`);
    // Everything under a second-hand category is second-hand (sellers' checks read the category and its parent).
    if (c.is_second_hand !== input.isSecondHand)
      await tx.execute(sql`update categories set is_second_hand = ${input.isSecondHand}, updated_at = now() where path <@ ${path}::ltree and id <> ${input.id}`);
    if (input.imageKey && input.imageKey !== c.image_key)
      await tx.execute(sql`update media set owner_type = 'category', owner_id = ${input.id} where storage_key = ${input.imageKey} and owner_id is null`);
    await audit(tx, context, {
      action: "category.update",
      entityType: "category",
      entityId: input.id,
      before: {
        name: c.name,
        slug: c.slug,
        imageKey: c.image_key,
        defaultHsn: c.default_hsn,
        defaultGstRateBps: c.default_gst_rate_bps,
        returnWindowDays: c.return_window_days,
        requiresLegalMetrology: c.requires_legal_metrology,
        isSecondHand: c.is_second_hand,
        isActive: c.is_active,
      },
      after: input,
    });
    return input.id;
  });
  return (await loadCategories(db, id))[0]!;
});

const moveCategory = os.admin.catalog.moveCategory.use(STAFF).handler(async ({ input, context }) => {
  const { db } = context;
  await db.transaction(async (tx) => {
    // One move at a time: sort numbers and paths are rewritten together.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('categories.move'))`);
    const cur = await tx.execute<{ parent_id: string | null; path: string; slug: string; is_second_hand: boolean }>(
      sql`select parent_id, path::text as path, slug, is_second_hand from categories where id = ${input.id} for update`,
    );
    const c = cur.rows[0];
    if (!c) throw notFound("Category");
    let newPath = label(c.slug);
    if (input.parentId) {
      const p = await tx.execute<{ path: string }>(sql`select path::text as path from categories where id = ${input.parentId}`);
      const parent = p.rows[0];
      if (!parent) throw notFound("Parent category");
      if (parent.path === c.path || parent.path.startsWith(`${c.path}.`))
        throw badRequest("A category can't go inside itself or one of its own sub-categories.");
      newPath = `${parent.path}.${label(c.slug)}`;
    }
    const depth = newPath.split(".").length;
    if (depth - 1 + (await subtreeHeight(tx, c.path)) > MAX_DEPTH) throw badRequest("Categories can be at most 3 levels deep.");
    if (input.parentId !== c.parent_id) {
      const wasSh = c.is_second_hand || (await ancestorSecondHand(tx, c.parent_id));
      const willSh = c.is_second_hand ? (await ancestorSecondHand(tx, input.parentId)) || c.is_second_hand : await ancestorSecondHand(tx, input.parentId);
      if (wasSh !== willSh) {
        const n = await productsUnder(tx, c.path);
        if (n > 0)
          throw conflict(
            `${n} product${n === 1 ? " is" : "s are"} listed here. Moving ${willSh ? "into" : "out of"} a second-hand category changes their rules, so move the products first.`,
          );
      }
      await repath(tx, c.path, newPath);
      await tx.execute(sql`update categories set parent_id = ${input.parentId} where id = ${input.id}`);
      if (willSh) await tx.execute(sql`update categories set is_second_hand = true where path <@ ${newPath}::ltree`);
      else if (wasSh) await tx.execute(sql`update categories set is_second_hand = false where path <@ ${newPath}::ltree`);
    }
    // Sort among the new siblings: the moved one goes to `index` (counted without itself).
    const sib = await tx.execute<{ id: string }>(sql`
      select id from categories where parent_id is not distinct from ${input.parentId}::uuid and id <> ${input.id} order by sort, name`);
    const ids = sib.rows.map((s) => s.id);
    ids.splice(Math.min(input.index, ids.length), 0, input.id);
    await tx.execute(sql`
      update categories c set sort = x.i - 1, updated_at = now() from unnest(${uuidArray(ids)}) with ordinality as x(id, i) where c.id = x.id`);
    if (c.parent_id !== input.parentId) {
      const old = await tx.execute<{ id: string }>(
        sql`select id from categories where parent_id is not distinct from ${c.parent_id}::uuid order by sort, name`,
      );
      if (old.rows.length)
        await tx.execute(sql`
          update categories c set sort = x.i - 1 from unnest(${uuidArray(old.rows.map((o) => o.id))}) with ordinality as x(id, i) where c.id = x.id`);
    }
    await audit(tx, context, {
      action: "category.move",
      entityType: "category",
      entityId: input.id,
      before: { parentId: c.parent_id, path: c.path },
      after: { parentId: input.parentId, path: newPath, index: input.index },
    });
  });
  return loadCategories(db);
});

const deleteCategory = os.admin.catalog.deleteCategory.use(STAFF).handler(async ({ input, context }) =>
  context.db.transaction(async (tx) => {
    const cur = await tx.execute<{ name: string; path: string; parent_id: string | null }>(
      sql`select name, path::text as path, parent_id from categories where id = ${input.id} for update`,
    );
    const c = cur.rows[0];
    if (!c) throw notFound("Category");
    const kids = await tx.execute(sql`select 1 from categories where parent_id = ${input.id} limit 1`);
    if (kids.rows[0]) throw conflict("Move or delete its sub-categories first.");
    const used = await tx.execute(sql`
      select 1 from products where category_id = ${input.id} union all select 1 from order_items oi join products p on p.id = oi.product_id where p.category_id = ${input.id} limit 1`);
    if (used.rows[0]) throw conflict("Products use this category. Hide it instead (switch off Active).");
    await tx.execute(sql`delete from categories where id = ${input.id}`);
    await tx.execute(sql`
      update categories c set sort = x.i - 1 from (select id, row_number() over (order by sort, name) as i from categories where parent_id is not distinct from ${c.parent_id}::uuid) x
      where c.id = x.id`);
    await audit(tx, context, { action: "category.delete", entityType: "category", entityId: input.id, before: { name: c.name, path: c.path } });
    return { removed: true as const };
  }),
);

const setCategoryAttributes = os.admin.catalog.setCategoryAttributes.use(STAFF).handler(async ({ input, context }) => {
  const { db } = context;
  const ids = input.items.map((i) => i.attributeId);
  if (new Set(ids).size !== ids.length) throw badRequest("Each detail can be added once.");
  await db.transaction(async (tx) => {
    const c = await tx.execute(sql`select 1 from categories where id = ${input.categoryId} for update`);
    if (!c.rows[0]) throw notFound("Category");
    if (ids.length) {
      const known = await tx.execute<{ n: number }>(sql`select count(*)::int as n from attributes where id = any(${uuidArray(ids)})`);
      if (known.rows[0]!.n !== ids.length) throw badRequest("One of the details no longer exists. Refresh and try again.");
    }
    const before = await tx.execute<{ attribute_id: string; required: boolean }>(
      sql`select attribute_id, required from category_attributes where category_id = ${input.categoryId} order by sort`,
    );
    await tx.execute(sql`delete from category_attributes where category_id = ${input.categoryId}`);
    for (const [i, it] of input.items.entries())
      await tx.execute(sql`
        insert into category_attributes (category_id, attribute_id, required, sort) values (${input.categoryId}, ${it.attributeId}, ${it.required}, ${i})`);
    await audit(tx, context, {
      action: "category.attributes",
      entityType: "category",
      entityId: input.categoryId,
      before: before.rows,
      after: input.items,
    });
  });
  return (await loadCategories(db, input.categoryId))[0]!;
});

// Attributes ---------------------------------------------------------------------------------------------------------

type AttrDb = {
  id: string;
  code: string;
  name: string;
  type: "text" | "number" | "enum" | "bool";
  unit: string | null;
  is_variant_axis: boolean;
  is_filterable: boolean;
  options: string[] | null;
  n: number;
};
const toAttr = (a: AttrDb) => ({
  id: a.id,
  code: a.code,
  name: a.name,
  type: a.type,
  unit: a.unit,
  isVariantAxis: a.is_variant_axis,
  isFilterable: a.is_filterable,
  options: a.options ?? [],
  categoryCount: a.n,
});
const attrCols = sql`a.id, a.code, a.name, a.type, a.unit, a.is_variant_axis, a.is_filterable, a.options,
  (select count(*)::int from category_attributes ca where ca.attribute_id = a.id) as n`;

const attributes = os.admin.catalog.attributes.use(STAFF).handler(async ({ context: { db } }) => {
  const r = await db.execute<AttrDb>(sql`select ${attrCols} from attributes a order by a.name`);
  return r.rows.map(toAttr);
});

const saveAttribute = os.admin.catalog.saveAttribute.use(STAFF).handler(async ({ input, context }) => {
  const { db } = context;
  return db.transaction(async (tx) => {
    const clash = await tx.execute(sql`select 1 from attributes where code = ${input.code} and id is distinct from ${input.id ?? null}::uuid`);
    if (clash.rows[0]) throw conflict(`Another detail already uses the code "${input.code}".`);
    const options = input.type === "enum" ? JSON.stringify(input.options) : null;
    let id = input.id;
    if (!id) {
      const r = await tx.execute<{ id: string }>(sql`
        insert into attributes (code, name, type, unit, is_variant_axis, is_filterable, options)
        values (${input.code}, ${input.name}, ${input.type}, ${input.unit}, ${input.isVariantAxis}, ${input.isFilterable}, ${options}::jsonb) returning id`);
      id = r.rows[0]!.id;
      await audit(tx, context, { action: "attribute.create", entityType: "attribute", entityId: id, after: input });
    } else {
      const cur = await tx.execute<AttrDb>(sql`select ${attrCols} from attributes a where a.id = ${id} for update`);
      const a = cur.rows[0];
      if (!a) throw notFound("Detail");
      if (a.code !== input.code) throw badRequest("The code can't change once the detail exists.");
      await tx.execute(sql`
        update attributes set name = ${input.name}, type = ${input.type}, unit = ${input.unit}, is_variant_axis = ${input.isVariantAxis},
          is_filterable = ${input.isFilterable}, options = ${options}::jsonb where id = ${id}`);
      await audit(tx, context, { action: "attribute.update", entityType: "attribute", entityId: id, before: toAttr(a), after: input });
    }
    const out = await tx.execute<AttrDb>(sql`select ${attrCols} from attributes a where a.id = ${id}`);
    return toAttr(out.rows[0]!);
  });
});

const removeAttribute = os.admin.catalog.removeAttribute.use(STAFF).handler(async ({ input, context }) => {
  const { db } = context;
  return db.transaction(async (tx) => {
    const cur = await tx.execute<AttrDb>(sql`select ${attrCols} from attributes a where a.id = ${input.id} for update`);
    if (!cur.rows[0]) throw notFound("Detail");
    await tx.execute(sql`delete from attributes where id = ${input.id}`);
    await audit(tx, context, { action: "attribute.remove", entityType: "attribute", entityId: input.id, before: toAttr(cur.rows[0]) });
    return { removed: true as const };
  });
});

// Brands --------------------------------------------------------------------------------------------------------------

type BrandDb = {
  id: string;
  name: string;
  slug: string;
  logo_key: string | null;
  n: number;
  created_at: Date;
  lookalikes: { id: string; name: string; productCount: number }[];
  total?: number;
};
const norm = (col: string) => sql.raw(`lower(regexp_replace(${col}, '[^[:alnum:]]', '', 'g'))`);
const lookalikesSql = sql`coalesce((select json_agg(json_build_object('id', o.id, 'name', o.name,
    'productCount', (select count(*)::int from products p where p.brand_id = o.id and p.deleted_at is null)) order by o.name)
  from (select o.id, o.name from brands o where o.id <> b.id
    and (${norm("o.name")} = ${norm("b.name")} or similarity(o.name, b.name) >= 0.55) order by similarity(o.name, b.name) desc limit 5) o), '[]'::json)`;
const brandSelect = sql`b.id, b.name, b.slug, b.logo_key, b.created_at,
  (select count(*)::int from products p where p.brand_id = b.id and p.deleted_at is null) as n, ${lookalikesSql} as lookalikes`;
const toBrand = (b: BrandDb) => ({
  id: b.id,
  name: b.name,
  slug: b.slug,
  logoKey: b.logo_key,
  productCount: b.n,
  createdAt: iso(b.created_at),
  lookalikes: b.lookalikes,
});

async function brandById(db: Exec, id: string) {
  const r = await db.execute<BrandDb>(sql`select ${brandSelect} from brands b where b.id = ${id}`);
  if (!r.rows[0]) throw notFound("Brand");
  return toBrand(r.rows[0]);
}

const brands = os.admin.catalog.brands.use(STAFF).handler(async ({ input, context: { db } }) => {
  const like = input.q ? `%${input.q}%` : null;
  const where = sql`(${like}::text is null or b.name ilike ${like})
    and (not ${input.duplicatesOnly} or exists (select 1 from brands o where o.id <> b.id
      and (${norm("o.name")} = ${norm("b.name")} or similarity(o.name, b.name) >= 0.55)))`;
  const r = await db.execute<BrandDb>(sql`
    select ${brandSelect}, count(*) over()::int as total from brands b where ${where}
    order by b.name limit ${input.pageSize} offset ${(input.page - 1) * input.pageSize}`);
  let total = r.rows[0]?.total ?? 0;
  if (!r.rows.length && input.page > 1) {
    const t = await db.execute<{ n: number }>(sql`select count(*)::int as n from brands b where ${where}`);
    total = t.rows[0]!.n;
  }
  return { items: r.rows.map(toBrand), total, page: input.page, pageSize: input.pageSize };
});

const createBrand = os.admin.catalog.createBrand.use(STAFF).handler(async ({ input, context }) => {
  const { db, user } = context;
  const name = cleanBrandName(input.name);
  if (!name) throw badRequest("Enter a brand name.");
  const id = await db.transaction(async (tx) => {
    const clash = await tx.execute(sql`select 1 from brands where lower(name) = lower(${name})`);
    if (clash.rows[0]) throw conflict(`A brand called "${name}" already exists.`);
    await checkImageKey(tx, input.logoKey, user.id, null);
    let slug = slugify(name) || "brand";
    const taken = await tx.execute(sql`select 1 from brands where slug = ${slug}`);
    if (taken.rows[0]) slug = `${slug}-${randomBytes(3).toString("hex")}`;
    const r = await tx.execute<{ id: string }>(
      sql`insert into brands (name, slug, logo_key) values (${name}, ${slug}, ${input.logoKey}) returning id`,
    );
    await audit(tx, context, { action: "brand.create", entityType: "brand", entityId: r.rows[0]!.id, after: { name, logoKey: input.logoKey } });
    return r.rows[0]!.id;
  });
  return brandById(db, id);
});

const setBrandLogo = os.admin.catalog.setBrandLogo.use(STAFF).handler(async ({ input, context }) => {
  const { db, user } = context;
  await db.transaction(async (tx) => {
    const cur = await tx.execute<{ logo_key: string | null }>(sql`select logo_key from brands where id = ${input.id} for update`);
    if (!cur.rows[0]) throw notFound("Brand");
    await checkImageKey(tx, input.logoKey, user.id, cur.rows[0].logo_key);
    await tx.execute(sql`update brands set logo_key = ${input.logoKey} where id = ${input.id}`);
    await audit(tx, context, {
      action: "brand.logo",
      entityType: "brand",
      entityId: input.id,
      before: { logoKey: cur.rows[0].logo_key },
      after: { logoKey: input.logoKey },
    });
  });
  return brandById(db, input.id);
});

// Prohibited keywords ---------------------------------------------------------------------------------------------------

type ProhibitedDb = {
  id: string;
  keyword: string;
  scope: "all" | "second_hand";
  reason: string | null;
  is_active: boolean;
  created_at: Date;
  matches: number;
};
const prohibitedSelect = sql`k.id, k.keyword::text as keyword, k.scope, k.reason, k.is_active, k.created_at,
  (select count(*)::int from products p join categories c on c.id = p.category_id
    where p.deleted_at is null and (p.status in ('active', 'pending_review') or p.pending_changes is not null)
      and (k.scope = 'all' or ${shOf("c")})
      and (p.title || ' ' || coalesce(p.brand, '') || ' ' || p.description || ' ' || p.attrs::text || ' ' || coalesce(p.pending_changes::text, ''))
        ~* ${keywordRegex(sql`k.keyword::text`)}) as matches`;
const toProhibited = (k: ProhibitedDb) => ({
  id: k.id,
  keyword: k.keyword,
  scope: k.scope,
  reason: k.reason,
  isActive: k.is_active,
  createdAt: iso(k.created_at),
  matches: k.matches,
});

const prohibited = os.admin.catalog.prohibited.use(STAFF).handler(async ({ context: { db } }) => {
  const r = await db.execute<ProhibitedDb>(sql`select ${prohibitedSelect} from prohibited_keywords k where k.scope in ('all', 'second_hand') order by k.scope, k.keyword`);
  return r.rows.map(toProhibited);
});

const saveProhibited = os.admin.catalog.saveProhibited.use(STAFF).handler(async ({ input, context }) => {
  const { db, user } = context;
  const keyword = input.keyword.replace(/\s+/g, " ").trim();
  if (!KEYWORD_RE.test(keyword)) throw badRequest("Use letters, numbers, spaces and dashes only.");
  return db.transaction(async (tx) => {
    const clash = await tx.execute(sql`
      select keyword::text as keyword from prohibited_keywords
      where ${keywordKey(sql`keyword::text`)} = ${keywordKey(sql`${keyword}::text`)} and scope = ${input.scope} and id is distinct from ${input.id ?? null}::uuid`);
    const same = (clash.rows[0] as { keyword: string } | undefined)?.keyword;
    if (same)
      throw conflict(
        same.toLowerCase() === keyword.toLowerCase()
          ? `"${keyword}" is already on this list.`
          : `"${same}" is already on this list and covers "${keyword}" (plurals and spaces are matched too).`,
      );
    let id = input.id;
    if (!id) {
      const r = await tx.execute<{ id: string }>(sql`
        insert into prohibited_keywords (keyword, scope, reason, is_active, created_by) values (${keyword}, ${input.scope}, ${input.reason}, ${input.isActive}, ${user.id}) returning id`);
      id = r.rows[0]!.id;
      await audit(tx, context, { action: "prohibited.create", entityType: "prohibited_keyword", entityId: id, after: { ...input, keyword } });
    } else {
      const cur = await tx.execute<ProhibitedDb>(sql`select ${prohibitedSelect} from prohibited_keywords k where k.id = ${id} and k.scope in ('all', 'second_hand') for update of k`);
      if (!cur.rows[0]) throw notFound("Keyword");
      await tx.execute(sql`
        update prohibited_keywords set keyword = ${keyword}, scope = ${input.scope}, reason = ${input.reason}, is_active = ${input.isActive} where id = ${id}`);
      await audit(tx, context, {
        action: "prohibited.update",
        entityType: "prohibited_keyword",
        entityId: id,
        before: toProhibited(cur.rows[0]),
        after: { ...input, keyword },
      });
    }
    const out = await tx.execute<ProhibitedDb>(sql`select ${prohibitedSelect} from prohibited_keywords k where k.id = ${id}`);
    return toProhibited(out.rows[0]!);
  });
});

const removeProhibited = os.admin.catalog.removeProhibited.use(STAFF).handler(async ({ input, context }) => {
  const { db } = context;
  return db.transaction(async (tx) => {
    const cur = await tx.execute<{ keyword: string; scope: string }>(
      sql`delete from prohibited_keywords where id = ${input.id} and scope in ('all', 'second_hand') returning keyword::text as keyword, scope`,
    );
    if (!cur.rows[0]) throw notFound("Keyword");
    await audit(tx, context, { action: "prohibited.remove", entityType: "prohibited_keyword", entityId: input.id, before: cur.rows[0] });
    return { removed: true as const };
  });
});

// Products: shared row data ------------------------------------------------------------------------------------------

type Pending = Parameters<typeof applyProductChanges>[2];

type BaseDb = {
  id: string;
  title: string;
  slug: string;
  status: string;
  description: string;
  brand: string | null;
  category_id: string;
  category_name: string;
  attrs: Record<string, string | number | boolean>;
  legal: Record<string, string> | null;
  country_of_origin: string;
  pending_changes: Pending | null;
  image_keys: string[];
  store_id: string;
  store_name: string;
  seller_id: string;
  seller_status: string;
  is_platform_owned: boolean;
  sh: boolean;
  flags: string[];
  price: string | null;
  mrp: string | null;
  on_hand: number;
  sold_count: number;
  reject_reason: string | null;
  condition: string | null;
  updated_at: Date;
  total: number;
};

/** One row per product with everything lists need; `where` filters it. */
const baseSql = (where: SQL, order: SQL, limit: number, offset: number) => sql`
  with b as (
    select p.id, p.title, p.slug, p.status, p.description, p.brand, p.category_id, c.name as category_name, p.attrs, p.legal, p.country_of_origin,
      p.pending_changes, p.store_id, st.name as store_name, st.seller_id, se.status as seller_status, se.is_platform_owned, p.condition,
      ${shOf("c")} as sh, ${flagsSql("p", shOf("c"))} as flags, p.sold_count, p.reject_reason, p.updated_at,
      coalesce((select array_agg(m.storage_key order by m.sort) from media m where m.owner_type = 'product' and m.owner_id = p.id), '{}') as image_keys,
      (select min(v.price_paise) from product_variants v where v.product_id = p.id and v.deleted_at is null and v.is_active) as price,
      (select min(v.mrp_paise) from product_variants v where v.product_id = p.id and v.deleted_at is null and v.is_active) as mrp,
      (select coalesce(sum(i.on_hand), 0)::int from inventory i join product_variants v on v.id = i.variant_id where v.product_id = p.id and v.deleted_at is null) as on_hand
    from products p join categories c on c.id = p.category_id join stores st on st.id = p.store_id join sellers se on se.id = st.seller_id
    where p.deleted_at is null)
  select b.*, count(*) over()::int as total from b where ${where} order by ${order} limit ${limit} offset ${offset}`;

const FILTER_SQL: Record<Filter, SQL> = {
  all: sql`true`,
  live: sql`b.status = 'active'`,
  waiting: sql`b.status = 'pending_review'`,
  changes: sql`b.pending_changes is not null`,
  hidden: sql`b.status = 'archived'`,
  rejected: sql`b.status = 'rejected'`,
  draft: sql`b.status = 'draft'`,
  flagged: sql`cardinality(b.flags) > 0 and (b.status in ('active', 'pending_review') or b.pending_changes is not null)`,
};

const sameJson = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** Which parts a pending change alters, in the queue's words. */
function changedParts(cur: Pick<BaseDb, "title" | "description" | "category_id" | "brand" | "legal" | "country_of_origin" | "image_keys" | "condition"> & { attrs: BaseDb["attrs"] | null }, ch: Pending): string[] {
  const out: string[] = [];
  if (ch.title !== cur.title) out.push("title");
  if ((ch.description ?? "") !== (cur.description ?? "")) out.push("description");
  if (!sameJson(ch.imageKeys, cur.image_keys)) out.push("photos");
  if (ch.categoryId !== cur.category_id) out.push("category");
  if (ch.brand !== undefined && (ch.brand || null) !== (cur.brand || null)) out.push("brand");
  if (ch.specs && !sameJson(specsToAttrs(ch.specs), Object.fromEntries(Object.entries(cur.attrs ?? {}).map(([k, v]) => [k, String(v)]))))
    out.push("specs");
  if (ch.legal && !sameJson(legalToJson(ch.legal), cur.legal ?? {})) out.push("legal");
  if (ch.countryOfOrigin && ch.countryOfOrigin !== cur.country_of_origin) out.push("countryOfOrigin");
  if (ch.secondHand || cur.condition) out.push("condition");
  return out;
}

const SORT_SQL = {
  updated: sql`b.updated_at`,
  title: sql`lower(b.title)`,
  price: sql`b.price`,
  sold: sql`b.sold_count`,
  stock: sql`b.on_hand`,
} as const;

type ProductFilters = { q?: string; sellerId?: string; categoryId?: string; secondHand?: boolean };

/** The search box and filters of /products (also its download). */
function productWhere(f: ProductFilters): SQL {
  const like = f.q ? `%${f.q}%` : null;
  return sql`(${like}::text is null or b.title ilike ${like} or b.store_name ilike ${like} or b.brand ilike ${like} or ${f.q ?? ""} = any(b.flags))
    and (${f.sellerId ?? null}::uuid is null or b.seller_id = ${f.sellerId ?? null}::uuid)
    and (${f.categoryId ?? null}::uuid is null or b.category_id in (select x.id from categories x join categories y on x.path <@ y.path where y.id = ${f.categoryId ?? null}::uuid))
    and (${f.secondHand ?? null}::boolean is null or b.sh = ${f.secondHand ?? null}::boolean)`;
}

const products = os.admin.catalog.products.use(STAFF).handler(async ({ input, context: { db } }) => {
  const common = productWhere(input);
  const dir = input.dir === "asc" ? sql`asc nulls last` : sql`desc nulls last`;
  const r = await db.execute<BaseDb>(
    baseSql(sql`${common} and ${FILTER_SQL[input.filter]}`, sql`${SORT_SQL[input.sort]} ${dir}, b.id`, input.pageSize, (input.page - 1) * input.pageSize),
  );
  const counts = await db.execute<Record<Filter, number>>(sql`
    with b0 as (${baseSql(common, sql`b.id`, 100000, 0)})
    select ${sql.join(
      // nosemgrep: neikart-no-raw-sql-building -- table aliases and filter SQL from constant maps keyed by a validated enum
      (Object.keys(FILTER_SQL) as Filter[]).map((f) => sql`count(*) filter (where ${sql.raw(FILTER_SQL_RAW[f])})::int as ${sql.raw(`"${f}"`)}`),
      sql`, `,
    )} from b0 b`);
  return {
    items: r.rows.map(
      (p): CatalogProductRow => ({
        id: p.id,
        title: p.title,
        slug: p.slug,
        status: p.status,
        hasPendingChanges: Boolean(p.pending_changes),
        imageKey: p.image_keys[0] ?? null,
        storeName: p.store_name,
        storeId: p.store_id,
        sellerId: p.seller_id,
        sellerStatus: p.seller_status,
        isPlatformOwned: p.is_platform_owned,
        categoryName: p.category_name,
        brand: p.brand,
        isSecondHand: p.sh,
        pricePaise: p.price === null ? null : num(p.price),
        mrpPaise: p.mrp === null ? null : num(p.mrp),
        onHand: p.on_hand,
        soldCount: p.sold_count,
        flags: p.flags,
        rejectReason: p.reject_reason,
        updatedAt: iso(p.updated_at),
      }),
    ),
    total: r.rows[0]?.total ?? 0,
    page: input.page,
    pageSize: input.pageSize,
    counts: counts.rows[0]!,
  };
});

/** The same filters as FILTER_SQL, as plain SQL text for the counts query. */
const FILTER_SQL_RAW: Record<Filter, string> = {
  all: "true",
  live: "b.status = 'active'",
  waiting: "b.status = 'pending_review'",
  changes: "b.pending_changes is not null",
  hidden: "b.status = 'archived'",
  rejected: "b.status = 'rejected'",
  draft: "b.status = 'draft'",
  flagged: "cardinality(b.flags) > 0 and (b.status in ('active', 'pending_review') or b.pending_changes is not null)",
};

// Approval queue ---------------------------------------------------------------------------------------------------------

const QUEUE_KIND: Record<"all" | "new" | "change" | "second_hand" | "flagged", string> = {
  all: "true",
  new: "b.status = 'pending_review'",
  change: "b.status <> 'pending_review' and b.pending_changes is not null",
  second_hand: "b.sh",
  flagged: "cardinality(b.flags) > 0",
};
const WAITING = sql`(b.status = 'pending_review' or b.pending_changes is not null)`;

const reviewQueue = os.admin.catalog.reviewQueue.use(STAFF).handler(async ({ input, context: { db } }) => {
  const like = input.q ? `%${input.q}%` : null;
  const common = sql`${WAITING} and (${like}::text is null or b.title ilike ${like} or b.store_name ilike ${like})`;
  const r = await db.execute<BaseDb>(
    // nosemgrep: neikart-no-raw-sql-building -- table aliases and filter SQL from constant maps keyed by a validated enum
    baseSql(sql`${common} and ${sql.raw(QUEUE_KIND[input.kind])}`, sql`b.updated_at asc, b.id`, input.pageSize, (input.page - 1) * input.pageSize),
  );
  const c = await db.execute<Record<keyof typeof QUEUE_KIND, number>>(sql`
    with b0 as (${baseSql(common, sql`b.id`, 100000, 0)})
    select ${sql.join(
      // nosemgrep: neikart-no-raw-sql-building -- table aliases and filter SQL from constant maps keyed by a validated enum
      (Object.keys(QUEUE_KIND) as (keyof typeof QUEUE_KIND)[]).map((k) => sql`count(*) filter (where ${sql.raw(QUEUE_KIND[k])})::int as ${sql.raw(`"${k}"`)}`),
      sql`, `,
    )} from b0 b`);
  return {
    items: r.rows.map((p) => {
      const isNew = p.status === "pending_review";
      return {
        id: p.id,
        kind: isNew ? ("new" as const) : ("change" as const),
        title: isNew ? p.title : (p.pending_changes?.title ?? p.title),
        imageKey: (isNew ? p.image_keys[0] : p.pending_changes?.imageKeys[0]) ?? p.image_keys[0] ?? null,
        storeName: p.store_name,
        sellerId: p.seller_id,
        categoryName: p.category_name,
        isSecondHand: p.sh,
        pricePaise: p.price === null ? null : num(p.price),
        flags: p.flags,
        submittedAt: iso(p.updated_at),
        changed: !isNew && p.pending_changes ? changedParts(p, p.pending_changes) : [],
      };
    }),
    total: r.rows[0]?.total ?? 0,
    page: input.page,
    pageSize: input.pageSize,
    counts: c.rows[0]!,
  };
});

// Review one product --------------------------------------------------------------------------------------------------

type ProductDb = {
  id: string;
  slug: string;
  status: string;
  reject_reason: string | null;
  updated_at: Date;
  title: string;
  description: string;
  brand: string | null;
  category_id: string;
  category_name: string;
  parent_name: string | null;
  sh: boolean;
  condition: ProductCondition | null;
  condition_note: string | null;
  price_when_new_paise: string | null;
  has_bill_and_box: boolean;
  used_age: string | null;
  warranty_left: string | null;
  imei: string | null;
  ownership_declared: boolean;
  attrs: Record<string, string | number | boolean> | null;
  legal: Record<string, string> | null;
  country_of_origin: string;
  pending_changes: Pending | null;
  image_keys: string[];
  store_id: string;
  store_name: string;
  store_slug: string;
  seller_id: string;
  seller_status: string;
};

async function loadProduct(db: Exec, id: string, lock = false): Promise<ProductDb> {
  const r = await db.execute<ProductDb>(sql`
    select p.id, p.slug, p.status, p.reject_reason, p.updated_at, p.title, p.description, p.brand, p.category_id, c.name as category_name,
      pc.name as parent_name, ${shOf("c")} as sh, p.condition, p.condition_note, p.price_when_new_paise, p.has_bill_and_box, p.used_age,
      p.warranty_left, p.imei, p.ownership_declared, p.attrs, p.legal, p.country_of_origin, p.pending_changes,
      coalesce((select array_agg(m.storage_key order by m.sort) from media m where m.owner_type = 'product' and m.owner_id = p.id), '{}') as image_keys,
      st.id as store_id, st.name as store_name, st.slug as store_slug, st.seller_id, se.status as seller_status
    from products p join categories c on c.id = p.category_id left join categories pc on pc.id = c.parent_id
      join stores st on st.id = p.store_id join sellers se on se.id = st.seller_id
    where p.id = ${id} and p.deleted_at is null ${lock ? sql`for update of p` : sql``}`);
  if (!r.rows[0]) throw notFound("Product");
  return r.rows[0];
}

const maskImei = (imei: string | null | undefined) => (imei ? `•••••••••••${imei.slice(-4)}` : "");

async function categoryNames(db: Exec, ids: string[]) {
  if (!ids.length) return new Map<string, { name: string; parent: string | null; sh: boolean }>();
  const r = await db.execute<{ id: string; name: string; parent: string | null; sh: boolean }>(sql`
    select c.id, c.name, pc.name as parent, ${shOf("c")} as sh from categories c left join categories pc on pc.id = c.parent_id where c.id = any(${uuidArray(ids)})`);
  return new Map(r.rows.map((x) => [x.id, x]));
}

function currentVersion(p: ProductDb): ProductVersionFull {
  return {
    title: p.title,
    description: p.description ?? "",
    categoryId: p.category_id,
    categoryName: p.category_name,
    brand: p.brand ?? "",
    imageKeys: p.image_keys,
    specs: Object.entries(p.attrs ?? {}).map(([key, value]) => ({ key, value: String(value) })),
    legal: p.legal ?? {},
    countryOfOrigin: p.country_of_origin,
    secondHand: p.condition
      ? {
          condition: p.condition,
          conditionNote: p.condition_note ?? "",
          priceWhenNewPaise: p.price_when_new_paise === null ? null : num(p.price_when_new_paise),
          hasBillAndBox: p.has_bill_and_box,
          usedAge: p.used_age ?? "",
          warrantyLeft: p.warranty_left ?? "",
          imeiMasked: maskImei(p.imei),
          ownershipDeclared: p.ownership_declared,
        }
      : null,
  };
}

function pendingVersion(p: ProductDb, ch: Pending, categoryName: string): ProductVersionFull {
  const cur = currentVersion(p);
  const sh = ch.secondHand;
  return {
    title: ch.title,
    description: ch.description ?? "",
    categoryId: ch.categoryId,
    categoryName,
    brand: ch.brand ?? cur.brand,
    imageKeys: ch.imageKeys,
    specs: ch.specs ?? cur.specs,
    legal: ch.legal ? legalToJson(ch.legal) : cur.legal,
    countryOfOrigin: ch.countryOfOrigin ?? cur.countryOfOrigin,
    secondHand: sh
      ? {
          condition: sh.condition,
          conditionNote: sh.conditionNote,
          priceWhenNewPaise: sh.priceWhenNewPaise ?? null,
          hasBillAndBox: sh.hasBillAndBox,
          usedAge: sh.usedAge ?? "",
          warrantyLeft: sh.warrantyLeft ?? "",
          imeiMasked: maskImei(sh.imei),
          ownershipDeclared: Boolean(sh.ownershipDeclared),
        }
      : null,
  };
}

type ShResult = { key: ShCheck; state: "pass" | "fail" | "warn" | "manual" | "na"; detail: string };

/** The second-hand checklist (phase2plan.md 4.3, phase1plan.md 9.11) for the version being decided. */
async function secondHandChecks(db: Exec, p: ProductDb, isPhone: boolean): Promise<ShResult[]> {
  const ch = p.status !== "pending_review" ? p.pending_changes : null;
  const photos = ch ? ch.imageKeys.length : p.image_keys.length;
  const cond = ch ? ch.secondHand : p.condition ? { condition: p.condition, conditionNote: p.condition_note ?? "", imei: p.imei ?? "", ownershipDeclared: p.ownership_declared } : null;
  const text = ch ? `${ch.title} ${ch.description ?? ""} ${ch.brand ?? ""} ${JSON.stringify(ch.specs ?? [])}` : `${p.title} ${p.description} ${p.brand ?? ""} ${JSON.stringify(p.attrs ?? {})}`;
  const kw = await db.execute<{ keyword: string; reason: string | null }>(sql`
    select keyword::text as keyword, reason from prohibited_keywords where is_active and scope in ('all', 'second_hand')
      and ${text} ~* ${keywordRegex(sql`keyword::text`)} order by keyword`);
  const imei = cond?.imei ?? "";
  return [
    {
      key: "actual_photos",
      state: photos >= 3 ? "manual" : "fail",
      detail:
        photos >= 3
          ? `${photos} photos. Check they show the actual item (not catalogue or internet pictures).`
          : `Only ${photos} photo${photos === 1 ? "" : "s"}. Second-hand items need at least 3 photos of the actual item.`,
    },
    {
      key: "condition_stated",
      state: cond && cond.condition && (cond.conditionNote ?? "").trim().length >= 10 ? "manual" : "fail",
      detail: cond?.conditionNote ? `Condition: ${cond.condition.replace(/_/g, " ")}. “${cond.conditionNote.slice(0, 160)}”` : "No condition or defects described.",
    },
    {
      key: "not_prohibited",
      state: kw.rows.length ? "fail" : "pass",
      detail: kw.rows.length
        ? `Matches the prohibited list: ${kw.rows.map((k) => k.keyword).join(", ")}.`
        : "Not on the second-hand prohibited list (medicines, cosmetics, food, undergarments, helmets, SIM cards).",
    },
    {
      key: "ownership",
      state: cond?.ownershipDeclared ? "pass" : "fail",
      detail: cond?.ownershipDeclared ? "The seller declared they own the item and may sell it." : "The ownership declaration isn't ticked.",
    },
    {
      key: "imei",
      state: !isPhone ? "na" : imei && isValidImei(imei) ? "pass" : "fail",
      detail: !isPhone
        ? "Not a phone."
        : imei && isValidImei(imei)
          ? `IMEI ending ${imei.slice(-4)} is a valid number. Check it isn't reported stolen if in doubt.`
          : "Phones need a valid 15-digit IMEI.",
    },
  ];
}

async function flagsOf(db: Exec, id: string) {
  const r = await db.execute<{ keyword: string; scope: "all" | "second_hand"; reason: string | null; field: "title" | "description" | "brand" | "specs" }>(sql`
    with p as (select p.*, ${shOf("c")} as sh from products p join categories c on c.id = p.category_id where p.id = ${id})
    select distinct on (k.keyword, k.scope) k.keyword::text as keyword, k.scope, k.reason, f.field
    from p, prohibited_keywords k,
      lateral (values ('title', p.title || ' ' || coalesce(p.pending_changes->>'title', '')),
                      ('brand', coalesce(p.brand, '') || ' ' || coalesce(p.pending_changes->>'brand', '')),
                      ('description', p.description || ' ' || coalesce(p.pending_changes->>'description', '')),
                      ('specs', p.attrs::text || ' ' || coalesce(p.pending_changes->>'specs', ''))) as f(field, txt)
    where k.is_active and (k.scope = 'all' or (k.scope = 'second_hand' and p.sh)) and f.txt ~* ${keywordRegex(sql`k.keyword::text`)}
    order by k.keyword, k.scope, case f.field when 'title' then 0 when 'brand' then 1 when 'description' then 2 else 3 end`);
  return r.rows;
}

async function buildReview(db: Exec, id: string): Promise<ProductReview> {
  const p = await loadProduct(db, id);
  const ch = p.pending_changes;
  const isNew = p.status === "pending_review";
  const names = await categoryNames(db, ch ? [ch.categoryId] : []);
  const target = ch && !isNew ? names.get(ch.categoryId) : null;
  const isPhone = target ? isPhoneCategory(target.name, target.parent ?? "") : isPhoneCategory(p.category_name, p.parent_name ?? "");
  const isSecondHand = target ? target.sh : p.sh;
  const variants = await db.execute<{ id: string; options: Record<string, string>; sku: string; price_paise: string; mrp_paise: string; on_hand: number | null; is_active: boolean }>(sql`
    select v.id, v.options, v.sku, v.price_paise, v.mrp_paise, i.on_hand, v.is_active from product_variants v left join inventory i on i.variant_id = v.id
    where v.product_id = ${id} and v.deleted_at is null order by v.sort, v.price_paise`);
  return {
    id: p.id,
    slug: p.slug,
    status: p.status,
    kind: isNew ? "new" : ch ? "change" : "none",
    rejectReason: p.reject_reason,
    submittedAt: iso(p.updated_at),
    store: { id: p.store_id, name: p.store_name, slug: p.store_slug, sellerId: p.seller_id, sellerStatus: p.seller_status },
    isSecondHand,
    isPhone,
    current: currentVersion(p),
    pending: ch && !isNew ? pendingVersion(p, ch, target?.name ?? "Unknown category") : null,
    changed: ch && !isNew ? changedParts(p, ch) : [],
    flags: await flagsOf(db, id),
    secondHandChecks: isSecondHand ? await secondHandChecks(db, p, isPhone) : [],
    variants: variants.rows.map((v) => ({
      id: v.id,
      label: Object.values(v.options ?? {}).join(" / ") || "Standard",
      sku: v.sku,
      pricePaise: num(v.price_paise),
      mrpPaise: num(v.mrp_paise),
      onHand: v.on_hand ?? 0,
      isActive: v.is_active,
    })),
  };
}

const review = os.admin.catalog.review.use(STAFF).handler(({ input, context }) => buildReview(context.db, input.id));

// Decide ---------------------------------------------------------------------------------------------------------------

export interface DecideOptions {
  /** The reviewer's ticks. null = the older single-product endpoint (no checklist on its screen). */
  checklist: Partial<Record<ShCheck, boolean>> | null;
  /** Bulk decisions leave second-hand and flagged listings for one-by-one review. */
  bulk?: boolean;
}

/**
 * Approves or rejects what waits on a product: a new listing (pending_review) or a change to a live one
 * (pending_changes, applied with the seller module's applyProductChanges). Audited; the seller is told.
 */
export async function decideProduct(
  tx: Tx,
  actor: AdminActor,
  id: string,
  decision: "approve" | "reject",
  reason: string | null,
  opts: DecideOptions,
): Promise<{ status: string; hasPendingChanges: boolean }> {
  if (decision === "reject" && !reason) throw badRequest("Write the reason. The seller sees it and can fix the listing.");
  const p = await loadProduct(tx, id, true);
  const approve = decision === "approve";
  let kind: "new" | "edit";
  if (p.status === "pending_review") kind = "new";
  else if (p.pending_changes) kind = "edit";
  else throw conflict("Nothing is waiting for approval on this product. Refresh to see the latest.");

  if (approve && (opts.checklist || opts.bulk)) {
    const target = kind === "edit" ? (await categoryNames(tx, [p.pending_changes!.categoryId])).get(p.pending_changes!.categoryId) : null;
    const sh = target ? target.sh : p.sh;
    if (sh) {
      if (opts.bulk) throw badRequest("Second-hand listings need their checklist ticked one by one.");
      const isPhone = target ? isPhoneCategory(target.name, target.parent ?? "") : isPhoneCategory(p.category_name, p.parent_name ?? "");
      const checks = await secondHandChecks(tx, p, isPhone);
      const failed = checks.find((c) => c.state === "fail");
      if (failed) throw badRequest(`This listing can't be approved: ${failed.detail}`);
      const unticked = checks.filter((c) => c.state !== "na" && !opts.checklist?.[c.key]);
      if (unticked.length) throw badRequest("Tick every check on the second-hand checklist before approving.");
    }
    if (opts.bulk) {
      const flags = await flagsOf(tx, id);
      if (flags.length) throw badRequest(`Flagged (${flags.map((f) => f.keyword).join(", ")}). Review it on its own.`);
    }
  }

  if (kind === "new") {
    await tx.execute(sql`
      update products set status = ${approve ? "active" : "rejected"}, reject_reason = ${approve ? null : reason}, updated_at = now() where id = ${id}`);
  } else if (approve) {
    await applyProductChanges(tx, id, p.pending_changes!);
    await tx.execute(sql`update products set reject_reason = null where id = ${id}`);
  } else {
    await tx.execute(sql`update products set pending_changes = null, reject_reason = ${reason}, updated_at = now() where id = ${id}`);
  }
  await audit(tx, actor, {
    action: `product.${kind}.${decision}`,
    entityType: "product",
    entityId: id,
    before: kind === "edit" ? { title: p.title, status: p.status } : { status: p.status },
    after:
      kind === "edit" && approve
        ? { ...p.pending_changes, checklist: opts.checklist ?? undefined, bulk: opts.bulk || undefined }
        : { status: approve ? "active" : "rejected", checklist: opts.checklist ?? undefined, bulk: opts.bulk || undefined },
    reason,
  });
  const what = kind === "new" ? `“${p.title}”` : `your changes to “${p.title}”`;
  await tellSeller(
    tx,
    p.seller_id,
    approve ? (kind === "new" ? "Product approved" : "Changes approved") : kind === "new" ? "Product not approved" : "Changes not approved",
    approve ? `NEIKart approved ${what}. It is live in your shop.` : `NEIKart didn't approve ${what}: ${reason}`,
    `/products/${id}`,
  );
  const after = await tx.execute<{ status: string; pending: boolean }>(
    sql`select status, pending_changes is not null as pending from products where id = ${id}`,
  );
  return { status: after.rows[0]!.status, hasPendingChanges: after.rows[0]!.pending };
}

const decide = os.admin.catalog.decide.use(STAFF).handler(({ input, context }) =>
  context.db.transaction((tx) => decideProduct(tx, context, input.id, input.decision, input.reason ?? null, { checklist: input.checklist })),
);

// Bulk decisions (background job with progress) ---------------------------------------------------------------------------

let jobs: ShortStore = valkeyShortStore(sharedValkey(env.VALKEY_URL), `tb:${env.NODE_ENV}:catalog-bulk:`);
const JOB_TTL = 60 * 60_000;
/** Tests: keep jobs in memory. */
export const useMemoryBulkJobs = (store: ShortStore) => {
  jobs = store;
};

const bulkDecide = os.admin.catalog.bulkDecide.use(STAFF).handler(async ({ input, context }) => {
  if (input.decision === "reject" && !input.reason) throw badRequest("Write the reason. Every seller sees it.");
  const ids = [...new Set(input.ids)];
  const job: BulkJob & { by: string } = { jobId: randomUUID(), decision: input.decision, state: "running", total: ids.length, done: 0, skipped: [], by: context.user.id };
  await jobs.set(job.jobId, JSON.stringify(job), JOB_TTL);
  const actor: AdminActor = { user: { id: context.user.id }, adminRole: context.adminRole, ip: context.ip, requestId: context.requestId };
  // One transaction per product, after the response: progress is read with bulkStatus.
  const run = async () => {
    for (const id of ids) {
      try {
        await context.db.transaction((tx) => decideProduct(tx, actor, id, input.decision, input.reason ?? null, { checklist: null, bulk: true }));
      } catch (e) {
        const t = await context.db.execute<{ title: string }>(sql`select title from products where id = ${id}`);
        job.skipped.push({ id, title: t.rows[0]?.title ?? "Unknown product", message: e instanceof Error ? e.message : "Couldn't decide this one." });
      }
      job.done++;
      await jobs.set(job.jobId, JSON.stringify(job), JOB_TTL);
    }
    job.state = "done";
    await jobs.set(job.jobId, JSON.stringify(job), JOB_TTL);
  };
  void run().catch((e: unknown) => console.error("catalog bulk job failed", e instanceof Error ? e.message : e));
  const { by: _by, ...out } = job;
  return out;
});

const bulkStatus = os.admin.catalog.bulkStatus.use(STAFF).handler(async ({ input }) => {
  const raw = await jobs.get(input.jobId);
  if (!raw) throw notFound("Bulk job");
  const { by: _by, ...job } = JSON.parse(raw) as BulkJob & { by: string };
  return job;
});

// Hide / restore -----------------------------------------------------------------------------------------------------------

const hide = os.admin.catalog.hide.use(STAFF).handler(({ input, context }) =>
  context.db.transaction(async (tx) => {
    const p = await loadProduct(tx, input.id, true);
    if (p.status === "rejected" || p.status === "draft") throw conflict("This product isn't on sale. Refresh to see the latest.");
    // Rejected with the reason: the seller sees why and can fix it and send it again for approval.
    await tx.execute(sql`update products set status = 'rejected', reject_reason = ${input.reason}, pending_changes = null, updated_at = now() where id = ${input.id}`);
    await audit(tx, context, {
      action: "product.hide",
      entityType: "product",
      entityId: input.id,
      before: { status: p.status, hadPendingChanges: Boolean(p.pending_changes) },
      after: { status: "rejected" },
      reason: input.reason,
    });
    // The seller's waiting change, kept a few minutes so "Undo" can put it back (the audit log masks parts of it).
    if (p.pending_changes) await jobs.set(undoKey(input.id, context.user.id), JSON.stringify(p.pending_changes), UNDO_MINUTES * 60_000);
    await tellSeller(tx, p.seller_id, "Product taken off NEIKart", `NEIKart took “${p.title}” off the site: ${input.reason} Edit it and send it again if you can fix this.`, `/products/${input.id}`);
    return { status: "rejected" };
  }),
);

/** How long after hiding "Undo" still puts a product back exactly as it was. */
const UNDO_MINUTES = 5;
const undoKey = (productId: string, userId: string) => `undo-hide:${productId}:${userId}`;

/**
 * "Undo" right after Hide: the product goes back to the status it had (a new product waits for approval again, it is
 * not published) with the seller's waiting change, from this staff member's own product.hide entry in the audit log.
 */
async function undoHide(tx: Tx, actor: AdminActor, p: ProductDb) {
  const r = await tx.execute<{ before: { status?: string; hadPendingChanges?: boolean } | null }>(sql`
    select a.before from audit_logs a
    where a.entity_type = 'product' and a.entity_id = ${p.id} and a.action = 'product.hide' and a.actor_id = ${actor.user.id}
      and a.created_at > now() - make_interval(mins => ${UNDO_MINUTES})
      and not exists (select 1 from audit_logs b where b.entity_type = 'product' and b.entity_id = ${p.id} and b.seq > a.seq)
    order by a.seq desc limit 1`);
  const before = r.rows[0]?.before;
  const status = before?.status;
  if (p.status !== "rejected" || !before || (status !== "active" && status !== "pending_review" && status !== "archived"))
    throw conflict("It's too late to undo this. Use Put back on sale instead.");
  const kept = before.hadPendingChanges ? await jobs.get(undoKey(p.id, actor.user.id)) : null;
  const pending = kept ? (JSON.parse(kept) as Pending) : null;
  await tx.execute(sql`
    update products set status = ${status}, reject_reason = null, pending_changes = ${pending ? JSON.stringify(pending) : null}::jsonb, updated_at = now()
    where id = ${p.id}`);
  await audit(tx, actor, {
    action: "product.restore",
    entityType: "product",
    entityId: p.id,
    before: { status: p.status },
    after: { status, undo: true, hadPendingChanges: Boolean(pending) },
  });
  if (kept) await jobs.del(undoKey(p.id, actor.user.id));
  await tellSeller(
    tx,
    p.seller_id,
    status === "active" ? "Product back on sale" : "Product back as it was",
    status === "active"
      ? `NEIKart put “${p.title}” back on sale.`
      : `NEIKart undid taking “${p.title}” off. It is back as it was${status === "pending_review" ? ", waiting for approval" : ""}.`,
    `/products/${p.id}`,
  );
  return { status };
}

const restore = os.admin.catalog.restore.use(STAFF).handler(({ input, context }) =>
  context.db.transaction(async (tx) => {
    const p = await loadProduct(tx, input.id, true);
    if (p.status !== "rejected" && p.status !== "archived") throw conflict("This product is already on sale or waiting for review.");
    if (input.undo) return undoHide(tx, context, p);
    const v = await tx.execute<{ n: number }>(sql`select count(*)::int as n from product_variants where product_id = ${input.id} and deleted_at is null and is_active`);
    if (!v.rows[0]!.n) throw badRequest("This product has no size or colour on sale. Edit it first.");
    await tx.execute(sql`update products set status = 'active', reject_reason = null, updated_at = now() where id = ${input.id}`);
    await audit(tx, context, { action: "product.restore", entityType: "product", entityId: input.id, before: { status: p.status }, after: { status: "active" } });
    await tellSeller(tx, p.seller_id, "Product back on sale", `NEIKart put “${p.title}” back on sale.`, `/products/${input.id}`);
    return { status: "active" };
  }),
);

// Add / edit a product for a seller --------------------------------------------------------------------------------------

const stores = os.admin.catalog.stores.use(STAFF).handler(async ({ input, context: { db } }) => {
  const like = input.q ? `%${input.q}%` : null;
  const r = await db.execute<{ id: string; name: string; seller_id: string; status: string; locality: string; own: boolean }>(sql`
    select st.id, st.name, st.seller_id, se.status, st.locality, se.is_platform_owned as own from stores st join sellers se on se.id = st.seller_id
    where st.deleted_at is null and (${like}::text is null or st.name ilike ${like} or se.legal_name ilike ${like})
    order by (se.status = 'active') desc, st.name limit 50`);
  return r.rows.map((s) => ({ id: s.id, name: s.name, sellerId: s.seller_id, sellerStatus: s.status, locality: s.locality, isPlatformOwned: s.own }));
});

const productForm = os.admin.catalog.productForm.use(STAFF).handler(async ({ input, context: { db } }) => {
  const p = await loadProduct(db, input.id);
  const v = await db.execute<{ id: string; options: Record<string, string>; sku: string; price_paise: string; mrp_paise: string; on_hand: number | null; reserved: number | null }>(sql`
    select v.id, v.options, v.sku, v.price_paise, v.mrp_paise, i.on_hand, i.reserved from product_variants v left join inventory i on i.variant_id = v.id
    where v.product_id = ${input.id} and v.deleted_at is null and v.is_active order by v.sort, v.sku`);
  return {
    id: p.id,
    storeId: p.store_id,
    storeName: p.store_name,
    status: p.status,
    hasPendingChanges: Boolean(p.pending_changes),
    title: p.title,
    categoryId: p.category_id,
    description: p.description ?? "",
    brand: p.brand ?? "",
    imageKeys: p.image_keys,
    secondHand: p.condition
      ? {
          condition: p.condition,
          conditionNote: p.condition_note ?? "",
          priceWhenNewPaise: p.price_when_new_paise === null ? null : num(p.price_when_new_paise),
          hasBillAndBox: p.has_bill_and_box,
          usedAge: p.used_age ?? "",
          warrantyLeft: p.warranty_left ?? "",
          imei: p.imei ?? "",
        }
      : null,
    specs: Object.entries(p.attrs ?? {}).map(([key, value]) => ({ key, value: String(value) })),
    legal: { ...emptyLegal, ...(p.legal ?? {}) },
    countryOfOrigin: p.country_of_origin,
    variants: v.rows.map((x) => ({
      id: x.id,
      size: x.options?.size ?? "",
      colour: x.options?.colour ?? "",
      sku: x.sku,
      pricePaise: num(x.price_paise),
      mrpPaise: num(x.mrp_paise),
      onHand: x.on_hand ?? 0,
      reserved: x.reserved ?? 0,
    })),
  };
});

const newSku = () => `TB-${randomBytes(4).toString("hex").toUpperCase()}`;

async function saveVariants(tx: Tx, productId: string, storeId: string, variants: StaffProductInput["variants"], userId: string) {
  const keys = variants.map((v) => JSON.stringify(variantOptions(v)));
  if (new Set(keys).size !== keys.length) throw badRequest("Two sizes or colours have the same name. Give each one its own.");
  const own = variants.map((v) => v.sku.toLowerCase()).filter(Boolean);
  if (new Set(own).size !== own.length) throw badRequest("The same SKU is used twice. Give each size or colour its own SKU.");
  if (own.length) {
    const taken = await tx.execute<{ sku: string }>(sql`
      select v.sku from product_variants v join products p on p.id = v.product_id
      where p.store_id = ${storeId} and p.deleted_at is null and v.deleted_at is null and v.product_id <> ${productId} and lower(v.sku) = any(${textArray(own)}) limit 1`);
    if (taken.rows[0]) throw badRequest(`The shop already uses SKU ${taken.rows[0].sku} on another item.`);
  }
  const cur = await tx.execute<{ id: string; sku: string; price_paise: string; mrp_paise: string; on_hand: number | null; reserved: number | null; ordered: boolean }>(sql`
    select v.id, v.sku, v.price_paise, v.mrp_paise, i.on_hand, i.reserved, exists (select 1 from order_items oi where oi.variant_id = v.id) as ordered
    from product_variants v left join inventory i on i.variant_id = v.id where v.product_id = ${productId} and v.deleted_at is null for update of v`);
  const byId = new Map(cur.rows.map((c) => [c.id, c]));
  const kept = new Set<string>();
  for (const [i, v] of variants.entries()) {
    const opts = JSON.stringify(variantOptions(v));
    if (v.id) {
      const c = byId.get(v.id);
      if (!c) throw badRequest("A size or colour was removed meanwhile. Refresh and try again.");
      kept.add(v.id);
      if (v.onHand < (c.reserved ?? 0)) throw badRequest(`${c.reserved} of ${c.sku} are in open orders. Stock can't go below that.`);
      await tx.execute(sql`
        update product_variants set options = ${opts}::jsonb, sku = ${v.sku || c.sku}, price_paise = ${v.pricePaise}, mrp_paise = ${v.mrpPaise},
          sort = ${i}, is_active = true, updated_at = now() where id = ${v.id}`);
      if (num(c.price_paise) !== v.pricePaise || num(c.mrp_paise) !== v.mrpPaise)
        await tx.execute(sql`insert into price_history (variant_id, mrp_paise, price_paise, changed_by) values (${v.id}, ${v.mrpPaise}, ${v.pricePaise}, ${userId})`);
      const delta = v.onHand - (c.on_hand ?? 0);
      await tx.execute(sql`
        insert into inventory (variant_id, on_hand, reserved) values (${v.id}, ${v.onHand}, 0)
        on conflict (variant_id) do update set on_hand = ${v.onHand}, updated_at = now()`);
      if (delta !== 0)
        await tx.execute(sql`
          insert into inventory_movements (variant_id, delta, reason, actor_id, note) values (${v.id}, ${delta}, ${delta > 0 ? "restock" : "adjust"}, ${userId}, 'Changed by NEIKart staff')`);
    } else {
      const r = await tx.execute<{ id: string }>(sql`
        insert into product_variants (product_id, sku, options, mrp_paise, price_paise, sort)
        values (${productId}, ${v.sku || newSku()}, ${opts}::jsonb, ${v.mrpPaise}, ${v.pricePaise}, ${i}) returning id`);
      const vid = r.rows[0]!.id;
      await tx.execute(sql`insert into inventory (variant_id, on_hand, reserved) values (${vid}, ${v.onHand}, 0)`);
      if (v.onHand > 0)
        await tx.execute(sql`insert into inventory_movements (variant_id, delta, reason, actor_id, note) values (${vid}, ${v.onHand}, 'restock', ${userId}, 'Added by NEIKart staff')`);
      await tx.execute(sql`insert into price_history (variant_id, mrp_paise, price_paise, changed_by) values (${vid}, ${v.mrpPaise}, ${v.pricePaise}, ${userId})`);
    }
  }
  for (const c of cur.rows) {
    if (kept.has(c.id)) continue;
    if ((c.reserved ?? 0) > 0) throw badRequest(`${c.sku} is in open orders, so it can't be removed yet.`);
    // Ordered variants stay in the records (invoices point at them); they just stop selling.
    if (c.ordered) await tx.execute(sql`update product_variants set is_active = false, updated_at = now() where id = ${c.id}`);
    else await tx.execute(sql`update product_variants set deleted_at = now(), is_active = false, updated_at = now() where id = ${c.id}`);
  }
}

const saveProduct = os.admin.catalog.saveProduct.use(STAFF).handler(async ({ input, context }) => {
  const { db, user } = context;
  return db.transaction(async (tx) => {
    const st = await tx.execute<{ seller_id: string; name: string }>(sql`select seller_id, name from stores where id = ${input.storeId} and deleted_at is null`);
    const store = st.rows[0];
    if (!store) throw notFound("Shop");
    const cat = await checkCategory(tx, input.categoryId, Boolean(input.secondHand));
    checkRequired(cat, { legal: input.legal ?? emptyLegal, secondHand: input.secondHand });
    const ch: Pending = {
      title: input.title,
      categoryId: input.categoryId,
      description: input.description,
      brand: input.brand,
      imageKeys: input.imageKeys,
      secondHand: input.secondHand,
      specs: input.specs,
      legal: input.legal ?? emptyLegal,
      countryOfOrigin: input.countryOfOrigin,
      uploadedBy: user.id,
    };
    let id = input.id;
    let before: unknown;
    let status = "active";
    if (id) {
      const p = await loadProduct(tx, id, true);
      if (p.store_id !== input.storeId) throw badRequest("This product belongs to another shop.");
      await checkImages(tx, id, user.id, input.imageKeys);
      before = { ...currentVersion(p), status: p.status, discardedPendingChange: Boolean(p.pending_changes) };
      // Staff edits are approved edits: they apply at once and replace any change the seller had waiting.
      await applyProductChanges(tx, id, ch);
      status = p.status === "archived" ? "archived" : "active";
      await tx.execute(sql`update products set status = ${status}, reject_reason = null, updated_at = now() where id = ${id}`);
    } else {
      await checkImages(tx, null, user.id, input.imageKeys);
      const slug = `${slugify(input.title).slice(0, 60)}-${randomBytes(3).toString("hex")}`;
      const r = await tx.execute<{ id: string }>(sql`
        insert into products (store_id, category_id, title, slug, description, hsn_code, gst_rate_bps, status)
        values (${input.storeId}, ${input.categoryId}, ${input.title}, ${slug}, ${input.description}, ${cat.default_hsn}, ${cat.default_gst_rate_bps}, 'active')
        returning id`);
      id = r.rows[0]!.id;
      await applyProductChanges(tx, id, ch);
    }
    await saveVariants(tx, id, input.storeId, input.variants, user.id);
    await setProductBrand(tx, id, input.brand);
    const out = await tx.execute<{ slug: string; status: string }>(sql`select slug, status from products where id = ${id}`);
    await audit(tx, context, {
      action: input.id ? "product.staff_edit" : "product.staff_create",
      entityType: "product",
      entityId: id,
      before,
      after: { ...ch, uploadedBy: undefined, imei: undefined, variants: input.variants, storeId: input.storeId },
      reason: input.note,
    });
    await tellSeller(
      tx,
      store.seller_id,
      input.id ? "NEIKart updated a product" : "NEIKart added a product",
      input.id ? `NEIKart staff updated “${input.title}” in your shop. ${input.note}` : `NEIKart staff added “${input.title}” to your shop. ${input.note}`,
      `/products/${id}`,
    );
    return { id, slug: out.rows[0]!.slug, status: out.rows[0]!.status };
  });
});

export const adminCatalogRouter = {
  catalog: {
    queueSummary,
    categories,
    saveCategory,
    moveCategory,
    deleteCategory,
    setCategoryAttributes,
    attributes,
    saveAttribute,
    removeAttribute,
    brands,
    createBrand,
    setBrandLogo,
    prohibited,
    saveProhibited,
    removeProhibited,
    products,
    reviewQueue,
    review,
    decide,
    bulkDecide,
    bulkStatus,
    hide,
    restore,
    stores,
    productForm,
    saveProduct,
  },
};

// Download (lib/exports.ts): /products as filtered ---------------------------------------------------------------------

const PRODUCT_STATUS_WORD: Record<string, string> = {
  draft: "Draft",
  pending_review: "New, to review",
  active: "Live",
  rejected: "Not approved",
  archived: "Hidden",
};
const UUID_RE = /^[0-9a-f-]{36}$/;

// The page's URL settings as they are (category, used=1, sort, dir…); not strict, so a saved view's extra keys are dropped.
const ProductExportParams = z.object({
  q: z.string().trim().max(80).optional(),
  filter: z.enum(CATALOG_PRODUCT_FILTERS).optional().catch(undefined),
  sellerId: z.string().regex(UUID_RE).optional().catch(undefined),
  category: z.string().regex(UUID_RE).optional().catch(undefined),
  used: z.literal("1").optional().catch(undefined),
  sort: z.enum(["updated", "title", "price", "sold", "stock"]).optional().catch(undefined),
  dir: z.enum(["asc", "desc"]).optional().catch(undefined),
});
type ProductExportParams = z.infer<typeof ProductExportParams>;

registerExport<ProductExportParams, BaseDb>("products", {
  permission: "catalog.manage",
  title: (p) => {
    const f = p.filter && p.filter !== "all" ? p.filter : null;
    const word: Record<string, string> = { live: "live", waiting: "waiting for approval", changes: "changes to review", hidden: "hidden", rejected: "not approved", draft: "drafts", flagged: "flagged" };
    return `Products${f ? `, ${word[f] ?? f}` : ""}${p.q ? ` matching "${p.q}"` : ""}`;
  },
  description: "Every seller's products in the list as filtered: shop, category, status, price, stock and sales.",
  params: ProductExportParams as z.ZodType<ProductExportParams>,
  columns: [
    { header: "Product", type: "text", width: 34, value: (r) => r.title },
    { header: "Shop", type: "text", width: 22, value: (r) => r.store_name },
    { header: "Own store", type: "text", width: 9, value: (r) => (r.is_platform_owned ? "Yes" : "") },
    { header: "Category", type: "text", width: 18, value: (r) => r.category_name },
    { header: "Brand", type: "text", width: 14, value: (r) => r.brand },
    { header: "Status", type: "text", width: 14, value: (r) => PRODUCT_STATUS_WORD[r.status] ?? r.status },
    { header: "Change waiting", type: "text", width: 10, value: (r) => (r.pending_changes ? "Yes" : "") },
    { header: "Second-hand", type: "text", width: 10, value: (r) => (r.sh ? "Yes" : "") },
    { header: "Prohibited words found", type: "text", width: 18, value: (r) => r.flags.join(", ") },
    { header: "Price", type: "money", width: 11, value: (r) => (r.price === null ? null : Number(r.price)) },
    { header: "MRP", type: "money", width: 11, value: (r) => (r.mrp === null ? null : Number(r.mrp)) },
    { header: "In stock", type: "integer", width: 9, total: true, value: (r) => r.on_hand },
    { header: "Sold", type: "integer", width: 8, total: true, value: (r) => r.sold_count },
    { header: "Reason not approved", type: "text", width: 30, value: (r) => r.reject_reason },
    { header: "Updated", type: "datetime", width: 18, value: (r) => r.updated_at },
  ],
  rows: async (db, p) => {
    const where = productWhere({ q: p.q, sellerId: p.sellerId, categoryId: p.category, secondHand: p.used === "1" ? true : undefined });
    const dir = p.dir === "asc" ? sql`asc nulls last` : sql`desc nulls last`;
    const r = await db.execute<BaseDb>(
      baseSql(sql`${where} and ${FILTER_SQL[p.filter ?? "all"]}`, sql`${SORT_SQL[p.sort ?? "updated"]} ${dir}, b.id`, 200_001, 0),
    );
    return r.rows;
  },
});
