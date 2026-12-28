import { randomBytes } from "node:crypto";
import { ORPCError } from "@orpc/server";
import { sql, type SQL } from "drizzle-orm";
import { allowedTransitions, IllegalTransitionError, STATUS_LABEL, type OrderStatus } from "@toumun/domain";
import {
  type OWN_PRODUCT_FILTERS,
  PACKING_TABS,
  type OwnSalesPeriod,
  type OwnVariant,
  type OwnVariantInput,
  type PackingOrder,
  type PackingTab,
  type SellerAction,
} from "@toumun/contracts";
import { slugify } from "@toumun/utils/text";
import type { Db, Tx } from "../../db";
import { setProductBrand } from "../../lib/brands";
import { badRequest, notFound, os, requireStaff } from "../../orpc";
import { transitionSellerOrder } from "../orders/service";
import {
  applyProductChanges,
  checkCategory,
  checkImages,
  checkRequired,
  checkSkusFree,
  emptyLegal,
  legalToJson,
  newSku,
  specsToAttrs,
  variantOptions,
} from "../seller/product-edit";
import { audit, history } from "./audit";
import { holdNewRefundsOverLimit } from "./refund-rules";
import {
  defaultLocationId,
  iso,
  likeOf,
  marginPct,
  moveStock,
  platformStore,
  variantLabel,
  type PlatformStore,
} from "./stock-moves";

/**
 * Own store (phase2plan.md 4.18; contract packages/contracts/src/admin-own-store.ts). The platform's own seller,
 * run by staff: products use the seller form's rules (seller/product-edit.ts helpers), go live without a second
 * approval (audited), and their orders move through the same state machine as a shop's. Sales book to
 * own_sales_revenue with zero commission (checkout + orders/service.ts journalForOrder).
 */

const OWN = requireStaff("catalog.manage");
type Exec = Db | Tx;

// Variants ---------------------------------------------------------------------------------------------------------

type VariantDb = {
  id: string;
  options: Record<string, string>;
  sku: string;
  price_paise: string;
  mrp_paise: string;
  cost_paise: string | null;
  on_hand: number | null;
  reserved: number | null;
  low_stock_at: number | null;
  is_active: boolean;
  by_location: { locationId: string; locationName: string; onHand: number }[] | null;
};

const VARIANT_SELECT = sql`
  v.id, v.options, v.sku, v.price_paise, v.mrp_paise, v.cost_paise, i.on_hand, i.reserved, i.low_stock_at, v.is_active,
  (select json_agg(json_build_object('locationId', l.id, 'locationName', l.name, 'onHand', sl.on_hand) order by l.is_default desc, l.name)
     from stock_levels sl join stock_locations l on l.id = sl.location_id where sl.variant_id = v.id and sl.on_hand > 0) as by_location`;

function toVariant(v: VariantDb): OwnVariant {
  const price = Number(v.price_paise);
  const cost = v.cost_paise === null ? null : Number(v.cost_paise);
  const onHand = v.on_hand ?? 0;
  const held = v.reserved ?? 0;
  return {
    id: v.id,
    label: variantLabel(v.options),
    size: v.options?.size ?? "",
    colour: v.options?.colour ?? "",
    sku: v.sku,
    pricePaise: price,
    mrpPaise: Number(v.mrp_paise),
    costPaise: cost,
    marginPct: marginPct(price, cost),
    onHand,
    held,
    available: Math.max(0, onHand - held),
    lowStockAt: v.low_stock_at ?? 3,
    isActive: v.is_active,
    byLocation: v.by_location ?? [],
  };
}

async function loadVariant(db: Exec, id: string): Promise<OwnVariant> {
  const r = await db.execute<VariantDb>(
    sql`select ${VARIANT_SELECT} from product_variants v left join inventory i on i.variant_id = v.id where v.id = ${id}`,
  );
  return toVariant(r.rows[0]!);
}

/** The product must be the own store's (and not deleted). Locks it. */
async function ownProduct(tx: Exec, store: PlatformStore, id: string) {
  const r = await tx.execute<{ status: string; title: string }>(sql`
    select status, title from products where id = ${id} and store_id = ${store.storeId} and deleted_at is null for update`);
  if (!r.rows[0]) throw notFound("Product");
  return r.rows[0];
}

/** Inserts one variant with its price history and inventory row; opening stock is a movement at the packing place. */
async function insertOwnVariant(tx: Tx, productId: string, v: OwnVariantInput, sort: number, userId: string, title: string) {
  const r = await tx.execute<{ id: string }>(sql`
    insert into product_variants (product_id, sku, options, mrp_paise, price_paise, cost_paise, sort)
    values (${productId}, ${v.sku || newSku()}, ${JSON.stringify(variantOptions(v))}::jsonb, ${v.mrpPaise}, ${v.pricePaise}, ${v.costPaise}, ${sort})
    returning id`);
  const id = r.rows[0]!.id;
  // The trigger gives own-store rows the packing location.
  await tx.execute(sql`insert into inventory (variant_id, on_hand, reserved) values (${id}, 0, 0)`);
  if (v.openingStock > 0)
    await moveStock(tx, {
      variantId: id,
      delta: v.openingStock,
      reason: "restock",
      locationId: await defaultLocationId(tx),
      actorId: userId,
      unitCostPaise: v.costPaise,
      note: `Opening stock for “${title}”`,
    });
  await tx.execute(sql`
    insert into price_history (variant_id, mrp_paise, price_paise, changed_by) values (${id}, ${v.mrpPaise}, ${v.pricePaise}, ${userId})`);
  return id;
}

// Summary ----------------------------------------------------------------------------------------------------------

const SOLD = sql`so.status not in ('payment_pending', 'cancelled', 'rejected')`;
const IST_DAY = sql`(date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata')`;
const IST_WEEK = sql`(date_trunc('week', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata')`;
const IST_MONTH = sql`(date_trunc('month', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata')`;

async function salesSince(db: Exec, store: PlatformStore, since: SQL): Promise<OwnSalesPeriod> {
  const r = await db.execute<{ orders: number; units: number; sales: string; cost: string; costed_sales: string; costed_units: number }>(sql`
    select count(distinct so.id)::int as orders, coalesce(sum(oi.qty), 0)::int as units, coalesce(sum(oi.line_total_paise), 0) as sales,
      coalesce(sum(oi.qty * v.cost_paise) filter (where v.cost_paise is not null), 0) as cost,
      coalesce(sum(oi.line_total_paise) filter (where v.cost_paise is not null), 0) as costed_sales,
      coalesce(sum(oi.qty) filter (where v.cost_paise is not null), 0)::int as costed_units
    from seller_orders so join order_items oi on oi.seller_order_id = so.id join product_variants v on v.id = oi.variant_id
    where so.seller_id = ${store.sellerId} and ${SOLD} and so.created_at >= ${since}`);
  const x = r.rows[0]!;
  const costed = Number(x.costed_sales);
  const cost = Number(x.cost);
  const margin = x.costed_units > 0 ? costed - cost : null;
  return {
    orders: x.orders,
    units: x.units,
    salesPaise: Number(x.sales),
    costPaise: cost,
    costedSalesPaise: costed,
    marginPaise: margin,
    marginPct: margin === null || costed <= 0 ? null : Math.round((margin / costed) * 10_000) / 10_000,
  };
}

const TAB_STATUSES: Record<PackingTab, OrderStatus[]> = {
  new: ["confirmed"],
  preparing: ["accepted", "packed"],
  ready: ["ready_for_pickup", "out_for_delivery", "delivery_failed"],
  done: ["delivered", "cancelled", "rejected", "rto_initiated", "rto_delivered", "return_requested", "return_received", "refunded"],
};

async function packingCounts(db: Exec, store: PlatformStore) {
  const r = await db.execute<{ status: OrderStatus; n: number }>(sql`
    select status, count(*)::int as n from seller_orders where seller_id = ${store.sellerId}
      and (status in ('confirmed','accepted','packed','ready_for_pickup','out_for_delivery','delivery_failed') or updated_at > now() - interval '14 days')
    group by status`);
  const counts = Object.fromEntries(PACKING_TABS.map((t) => [t, 0])) as Record<PackingTab, number>;
  for (const row of r.rows) for (const t of PACKING_TABS) if (TAB_STATUSES[t].includes(row.status)) counts[t] += row.n;
  return counts;
}

const summary = os.admin.ownStore.summary.use(OWN).handler(async ({ context }) => {
  const { db } = context;
  const store = await platformStore(db);
  const [p, today, packing, value] = await Promise.all([
    db.execute<{ active: number; draft: number; archived: number; low: number; out: number }>(sql`
      with s as (
        select p.id, p.status, coalesce(sum(greatest(i.on_hand - i.reserved, 0)) filter (where v.is_active), 0) as avail,
          coalesce(bool_or(v.is_active and greatest(i.on_hand - i.reserved, 0) <= i.low_stock_at), false) as any_low
        from products p left join product_variants v on v.product_id = p.id and v.deleted_at is null left join inventory i on i.variant_id = v.id
        where p.store_id = ${store.storeId} and p.deleted_at is null group by p.id)
      select count(*) filter (where status = 'active')::int as active, count(*) filter (where status in ('draft','pending_review','rejected'))::int as draft,
        count(*) filter (where status = 'archived')::int as archived,
        count(*) filter (where status = 'active' and avail > 0 and any_low)::int as low,
        count(*) filter (where status = 'active' and avail = 0)::int as out
      from s`),
    salesSince(db, store, IST_DAY),
    packingCounts(db, store),
    db.execute<{ v: string }>(sql`
      select coalesce(sum(i.on_hand * v.cost_paise), 0) as v from inventory i join product_variants v on v.id = i.variant_id
      join products p on p.id = v.product_id where p.store_id = ${store.storeId} and p.deleted_at is null and v.deleted_at is null and v.cost_paise is not null`),
  ]);
  return {
    sellerId: store.sellerId,
    storeId: store.storeId,
    storeName: store.name,
    storeSlug: store.slug,
    isOpen: store.isOpen,
    products: p.rows[0]!,
    packing,
    today,
    stockValueAtCostPaise: Number(value.rows[0]!.v),
  };
});

const categories = os.admin.ownStore.categories.use(OWN).handler(async ({ context }) => {
  const r = await context.db.execute<{
    id: string;
    name: string;
    parent: string | null;
    gst: number;
    second_hand: boolean;
    requires_legal: boolean;
  }>(sql`
    select c.id, c.name, p.name as parent, c.default_gst_rate_bps as gst, (c.is_second_hand or coalesce(p.is_second_hand, false)) as second_hand,
      (c.requires_legal_metrology or coalesce(p.requires_legal_metrology, false)) as requires_legal
    from categories c left join categories p on p.id = c.parent_id
    where c.is_active and not exists (select 1 from categories k where k.parent_id = c.id) order by p.sort, c.sort, c.name`);
  return r.rows.map((c) => ({
    id: c.id,
    name: c.name,
    parent: c.parent ?? "",
    gstRateBps: c.gst,
    isSecondHand: c.second_hand,
    requiresLegalMetrology: c.requires_legal,
  }));
});

// Products ---------------------------------------------------------------------------------------------------------

const PRODUCT_SORT: Record<string, SQL> = {
  updated: sql`updated_at`,
  title: sql`lower(title)`,
  price: sql`price`,
  stock: sql`avail`,
  sold: sql`sold30`,
};

type FilterKey = (typeof OWN_PRODUCT_FILTERS)[number];

const products = os.admin.ownStore.products.use(OWN).handler(async ({ input, context }) => {
  const { db } = context;
  const store = await platformStore(db);
  const like = input.q ? likeOf(input.q) : null;
  const base = sql`
    with s as (
      select p.id, p.title, p.slug, p.status, p.brand, p.updated_at, c.name as category_name,
        (select storage_key from media m where m.owner_type = 'product' and m.owner_id = p.id and m.status = 'ready' order by m.sort limit 1) as image_key,
        count(v.id) filter (where v.is_active)::int as variant_count,
        min(v.price_paise) filter (where v.is_active) as price,
        min(v.mrp_paise) filter (where v.is_active) as mrp,
        min(v.cost_paise) filter (where v.is_active) as cost,
        coalesce(sum(i.on_hand) filter (where v.is_active), 0)::int as on_hand,
        coalesce(sum(i.reserved) filter (where v.is_active), 0)::int as held,
        coalesce(sum(greatest(i.on_hand - i.reserved, 0)) filter (where v.is_active), 0)::int as avail,
        coalesce(bool_or(v.is_active and greatest(i.on_hand - i.reserved, 0) <= i.low_stock_at), false) as any_low,
        coalesce((select sum(oi.qty) from order_items oi join seller_orders so on so.id = oi.seller_order_id
          where oi.product_id = p.id and ${SOLD} and so.created_at > now() - interval '30 days'), 0)::int as sold30
      from products p join categories c on c.id = p.category_id
      left join product_variants v on v.product_id = p.id and v.deleted_at is null
      left join inventory i on i.variant_id = v.id
      where p.store_id = ${store.storeId} and p.deleted_at is null
        ${like ? sql`and (p.title ilike ${like} or p.brand ilike ${like} or exists (select 1 from product_variants x where x.product_id = p.id and x.sku ilike ${like}))` : sql``}
      group by p.id, c.name)`;
  const where: Record<FilterKey, SQL> = {
    all: sql`true`,
    active: sql`status = 'active'`,
    archived: sql`status = 'archived'`,
    draft: sql`status in ('draft','pending_review','rejected')`,
    low: sql`status = 'active' and avail > 0 and any_low`,
    out: sql`status = 'active' and avail = 0`,
  };
  const order = PRODUCT_SORT[input.sort] ?? sql`updated_at`;
  const dir = input.dir === "asc" ? sql`asc nulls last` : sql`desc nulls last`;
  const [rows, counts] = await Promise.all([
    db.execute<{
      id: string; title: string; slug: string; status: string; brand: string | null; updated_at: Date; category_name: string;
      image_key: string | null; variant_count: number; price: string | null; mrp: string | null; cost: string | null;
      on_hand: number; held: number; avail: number; any_low: boolean; sold30: number; total: number;
    }>(sql`${base} select *, count(*) over ()::int as total from s where ${where[input.filter]}
      order by ${order} ${dir}, id limit ${input.pageSize} offset ${(input.page - 1) * input.pageSize}`),
    db.execute<Record<FilterKey, number>>(sql`${base} select
      count(*)::int as "all", count(*) filter (where ${where.active})::int as active, count(*) filter (where ${where.archived})::int as archived,
      count(*) filter (where ${where.draft})::int as draft, count(*) filter (where ${where.low})::int as low, count(*) filter (where ${where.out})::int as out from s`),
  ]);
  return {
    items: rows.rows.map((p) => {
      const price = p.price === null ? null : Number(p.price);
      const cost = p.cost === null ? null : Number(p.cost);
      return {
        id: p.id,
        title: p.title,
        slug: p.slug,
        status: p.status,
        imageKey: p.image_key,
        categoryName: p.category_name,
        brand: p.brand,
        variantCount: p.variant_count,
        pricePaise: price,
        mrpPaise: p.mrp === null ? null : Number(p.mrp),
        costPaise: cost,
        marginPct: price === null ? null : marginPct(price, cost),
        onHand: p.on_hand,
        held: p.held,
        available: p.avail,
        stock: p.avail === 0 ? ("out" as const) : p.any_low ? ("low" as const) : ("ok" as const),
        soldLast30: p.sold30,
        updatedAt: iso(p.updated_at)!,
      };
    }),
    total: rows.rows[0]?.total ?? 0,
    page: input.page,
    pageSize: input.pageSize,
    counts: counts.rows[0]!,
  };
});

async function loadProduct(db: Exec, store: PlatformStore, id: string) {
  const r = await db.execute<{
    id: string; slug: string; status: string; title: string; category_id: string; category_name: string; second_hand: boolean;
    description: string; brand: string | null; attrs: Record<string, string | number | boolean>; legal: Record<string, string> | null;
    country_of_origin: string; requires_legal: boolean; ordered: boolean; created_at: Date; updated_at: Date; rating_avg: string; rating_count: number;
    image_keys: string[];
  }>(sql`
    select p.id, p.slug, p.status, p.title, p.category_id, c.name as category_name, (c.is_second_hand or coalesce(pc.is_second_hand, false)) as second_hand,
      p.description, p.brand, p.attrs, p.legal, p.country_of_origin,
      (c.requires_legal_metrology or coalesce(pc.requires_legal_metrology, false)) as requires_legal,
      exists (select 1 from order_items oi where oi.product_id = p.id) as ordered, p.created_at, p.updated_at, p.rating_avg, p.rating_count,
      coalesce((select array_agg(m.storage_key order by m.sort) from media m where m.owner_type = 'product' and m.owner_id = p.id and m.status = 'ready'), '{}') as image_keys
    from products p join categories c on c.id = p.category_id left join categories pc on pc.id = c.parent_id
    where p.id = ${id} and p.store_id = ${store.storeId} and p.deleted_at is null`);
  const p = r.rows[0];
  if (!p) throw notFound("Product");
  const [vars, sold, hist] = await Promise.all([
    db.execute<VariantDb>(sql`
      select ${VARIANT_SELECT} from product_variants v left join inventory i on i.variant_id = v.id
      where v.product_id = ${id} and v.deleted_at is null order by v.is_active desc, v.sort, v.sku`),
    db.execute<{ units: number; sales: string }>(sql`
      select coalesce(sum(oi.qty), 0)::int as units, coalesce(sum(oi.line_total_paise), 0) as sales
      from order_items oi join seller_orders so on so.id = oi.seller_order_id
      where oi.product_id = ${id} and ${SOLD} and so.created_at > now() - interval '30 days'`),
    history(db, "product", id),
  ]);
  return {
    id: p.id,
    slug: p.slug,
    status: p.status,
    title: p.title,
    categoryId: p.category_id,
    categoryName: p.category_name,
    isSecondHand: p.second_hand,
    description: p.description ?? "",
    brand: p.brand ?? "",
    imageKeys: p.image_keys,
    specs: Object.entries(p.attrs ?? {}).map(([key, value]) => ({ key, value: String(value) })),
    legal: { ...emptyLegal, ...(p.legal ?? {}) },
    countryOfOrigin: p.country_of_origin,
    requiresLegalMetrology: p.requires_legal,
    canDelete: !p.ordered,
    createdAt: iso(p.created_at)!,
    updatedAt: iso(p.updated_at)!,
    variants: vars.rows.map(toVariant),
    stats: {
      soldLast30: sold.rows[0]!.units,
      revenueLast30Paise: Number(sold.rows[0]!.sales),
      ratingAvg: Number(p.rating_avg),
      ratingCount: p.rating_count,
    },
    history: hist,
  };
}

const product = os.admin.ownStore.product
  .use(OWN)
  .handler(async ({ input, context }) => loadProduct(context.db, await platformStore(context.db), input.id));

const createProduct = os.admin.ownStore.createProduct.use(OWN).handler(async ({ input, context }) => {
  const { db, user } = context;
  return db.transaction(async (tx) => {
    const store = await platformStore(tx);
    const cat = await checkCategory(tx, input.categoryId, false);
    // The own store sells new goods; the same declaration rules as a shop's apply before going live.
    if (input.publish) checkRequired(cat, { legal: input.legal ?? emptyLegal });
    const owned = await tx.execute<{ n: number }>(sql`
      select count(distinct storage_key)::int as n from media where storage_key = any(${`{${input.imageKeys.join(",")}}`}::text[])
        and uploaded_by = ${user.id} and owner_id is null`);
    if (owned.rows[0]!.n !== new Set(input.imageKeys).size)
      throw badRequest("One of the photos didn't upload. Please add it again.");
    const keys = input.variants.map((v) => JSON.stringify(variantOptions(v)));
    if (new Set(keys).size !== keys.length) throw badRequest("Two sizes or colours have the same name. Give each one its own.");
    await checkSkusFree(
      tx,
      store.storeId,
      input.variants.map((v) => v.sku),
    );
    const status = input.publish ? "active" : "draft";
    const slug = `${slugify(input.title).slice(0, 60)}-${randomBytes(3).toString("hex")}`;
    const p = await tx.execute<{ id: string }>(sql`
      insert into products (store_id, category_id, title, slug, description, hsn_code, gst_rate_bps, status, attrs, legal, country_of_origin)
      values (${store.storeId}, ${input.categoryId}, ${input.title}, ${slug}, ${input.description}, ${cat.default_hsn}, ${cat.default_gst_rate_bps}, ${status},
        ${JSON.stringify(specsToAttrs(input.specs))}::jsonb, ${JSON.stringify(legalToJson(input.legal ?? emptyLegal))}::jsonb, ${input.countryOfOrigin})
      returning id`);
    const productId = p.rows[0]!.id;
    await setProductBrand(tx, productId, input.brand);
    for (const [i, v] of input.variants.entries()) await insertOwnVariant(tx, productId, v, i, user.id, input.title);
    for (const [i, key] of input.imageKeys.entries())
      await tx.execute(sql`
        update media set owner_type = 'product', owner_id = ${productId}, sort = ${i}, alt = ${input.title}
        where storage_key = ${key} and uploaded_by = ${user.id} and owner_id is null`);
    await audit(tx, context, {
      action: input.publish ? "own_store.product.publish" : "own_store.product.create",
      entityType: "product",
      entityId: productId,
      after: {
        title: input.title,
        status,
        categoryId: input.categoryId,
        brand: input.brand,
        variants: input.variants.map((v) => ({
          ...variantOptions(v),
          sku: v.sku,
          pricePaise: v.pricePaise,
          mrpPaise: v.mrpPaise,
          costPaise: v.costPaise,
          openingStock: v.openingStock,
        })),
      },
    });
    return { id: productId, slug, status };
  });
});

const updateProduct = os.admin.ownStore.updateProduct.use(OWN).handler(async ({ input, context }) => {
  const { db, user } = context;
  return db.transaction(async (tx) => {
    const store = await platformStore(tx);
    await ownProduct(tx, store, input.id);
    const before = await loadProduct(tx, store, input.id);
    if (input.secondHand) throw badRequest("The own store lists new items only.");
    const { id, submit: _submit, madeToOrderDays, publish, ...rest } = input;
    if (publish || before.status === "active") {
      const cat = await checkCategory(tx, rest.categoryId, false);
      checkRequired(cat, { legal: rest.legal ?? before.legal });
    }
    await checkImages(tx, id, user.id, rest.imageKeys);
    // Staff edits apply at once: there is no second approval for the own store (still audited below).
    await applyProductChanges(tx, id, { ...rest, uploadedBy: user.id });
    if (madeToOrderDays !== undefined)
      await tx.execute(sql`update products set made_to_order_days = ${madeToOrderDays} where id = ${id}`);
    const status = publish
      ? "active"
      : before.status === "pending_review" || before.status === "rejected"
        ? "draft"
        : before.status;
    await tx.execute(sql`update products set status = ${status}, reject_reason = null, updated_at = now() where id = ${id}`);
    await audit(tx, context, {
      action: "own_store.product.update",
      entityType: "product",
      entityId: id,
      before: {
        title: before.title,
        status: before.status,
        categoryId: before.categoryId,
        brand: before.brand,
        description: before.description,
        specs: before.specs,
        imageKeys: before.imageKeys,
      },
      after: {
        title: rest.title,
        status,
        categoryId: rest.categoryId,
        brand: rest.brand,
        description: rest.description,
        specs: rest.specs,
        imageKeys: rest.imageKeys,
      },
    });
    return { id, status };
  });
});

const setStatus = os.admin.ownStore.setStatus.use(OWN).handler(async ({ input, context }) => {
  return context.db.transaction(async (tx) => {
    const store = await platformStore(tx);
    const p = await ownProduct(tx, store, input.id);
    if (p.status === input.status) return { id: input.id, status: p.status };
    if (input.status === "active") {
      const r = await tx.execute<{ photos: number; variants: number; category_id: string; legal: Record<string, string> | null }>(sql`
        select (select count(*)::int from media m where m.owner_type = 'product' and m.owner_id = p.id and m.status = 'ready') as photos,
          (select count(*)::int from product_variants v where v.product_id = p.id and v.deleted_at is null and v.is_active) as variants,
          p.category_id, p.legal from products p where p.id = ${input.id}`);
      const x = r.rows[0]!;
      if (x.photos === 0) throw badRequest("Add at least one photo before putting it on sale.");
      if (x.variants === 0) throw badRequest("Add at least one size or colour with a price first.");
      const cat = await checkCategory(tx, x.category_id, false);
      checkRequired(cat, { legal: { ...emptyLegal, ...(x.legal ?? {}) } });
    }
    await tx.execute(sql`update products set status = ${input.status}, reject_reason = null, updated_at = now() where id = ${input.id}`);
    await audit(tx, context, {
      action: input.status === "active" ? "own_store.product.publish" : "own_store.product.hide",
      entityType: "product",
      entityId: input.id,
      before: { status: p.status },
      after: { status: input.status },
      reason: input.reason ?? null,
    });
    return { id: input.id, status: input.status };
  });
});

const saveVariant = os.admin.ownStore.saveVariant.use(OWN).handler(async ({ input, context }) => {
  const { db, user } = context;
  const v = input.variant;
  return db.transaction(async (tx) => {
    const store = await platformStore(tx);
    const p = await ownProduct(tx, store, input.productId);
    await checkSkusFree(tx, store.storeId, [v.sku], input.variantId ?? null);
    const labels = variantOptions(v);
    const clash = await tx.execute(sql`
      select 1 from product_variants where product_id = ${input.productId} and deleted_at is null and options = ${JSON.stringify(labels)}::jsonb
        and id is distinct from ${input.variantId ?? null}::uuid limit 1`);
    if (clash.rows[0]) throw badRequest("This product already has that size and colour. Change one of them.");
    let id: string;
    if (!input.variantId) {
      const n = await tx.execute<{ n: number }>(sql`select count(*)::int as n from product_variants where product_id = ${input.productId}`);
      id = await insertOwnVariant(tx, input.productId, v, n.rows[0]!.n, user.id, p.title);
      await audit(tx, context, {
        action: "own_store.variant.add",
        entityType: "product",
        entityId: input.productId,
        after: { variantId: id, ...labels, sku: v.sku, pricePaise: v.pricePaise, mrpPaise: v.mrpPaise, costPaise: v.costPaise, openingStock: v.openingStock },
      });
    } else {
      const cur = await tx.execute<{
        id: string; options: Record<string, string>; sku: string; price_paise: string; mrp_paise: string; cost_paise: string | null;
      }>(sql`
        select id, options, sku, price_paise, mrp_paise, cost_paise from product_variants
        where id = ${input.variantId} and product_id = ${input.productId} and deleted_at is null for update`);
      const c = cur.rows[0];
      if (!c) throw notFound("Size or colour");
      id = c.id;
      await tx.execute(sql`
        update product_variants set options = ${JSON.stringify(labels)}::jsonb, sku = ${v.sku || c.sku}, price_paise = ${v.pricePaise},
          mrp_paise = ${v.mrpPaise}, cost_paise = ${v.costPaise}, is_active = true, updated_at = now() where id = ${id}`);
      if (Number(c.price_paise) !== v.pricePaise || Number(c.mrp_paise) !== v.mrpPaise)
        await tx.execute(sql`
          insert into price_history (variant_id, mrp_paise, price_paise, changed_by) values (${id}, ${v.mrpPaise}, ${v.pricePaise}, ${user.id})`);
      await audit(tx, context, {
        action: "own_store.variant.update",
        entityType: "product",
        entityId: input.productId,
        before: {
          variantId: id,
          ...c.options,
          sku: c.sku,
          pricePaise: Number(c.price_paise),
          mrpPaise: Number(c.mrp_paise),
          costPaise: c.cost_paise === null ? null : Number(c.cost_paise),
        },
        after: { variantId: id, ...labels, sku: v.sku || c.sku, pricePaise: v.pricePaise, mrpPaise: v.mrpPaise, costPaise: v.costPaise },
      });
    }
    await tx.execute(sql`update products set updated_at = now() where id = ${input.productId}`);
    return loadVariant(tx, id);
  });
});

const removeVariant = os.admin.ownStore.removeVariant.use(OWN).handler(async ({ input, context }) => {
  return context.db.transaction(async (tx) => {
    const store = await platformStore(tx);
    const r = await tx.execute<{
      product_id: string; reserved: number | null; on_hand: number | null; label: Record<string, string>;
    }>(sql`
      select v.product_id, i.reserved, i.on_hand, v.options as label
      from product_variants v join products p on p.id = v.product_id left join inventory i on i.variant_id = v.id
      where v.id = ${input.variantId} and p.store_id = ${store.storeId} and p.deleted_at is null and v.deleted_at is null for update of v`);
    const x = r.rows[0];
    if (!x) throw notFound("Size or colour");
    const others = await tx.execute<{ n: number }>(sql`
      select count(*)::int as n from product_variants where product_id = ${x.product_id} and deleted_at is null and is_active and id <> ${input.variantId}`);
    if (others.rows[0]!.n === 0) throw badRequest("A product needs at least one size or colour on sale. Hide the product instead.");
    if ((x.reserved ?? 0) > 0) throw badRequest("This one is in open orders. Remove it after they are packed.");
    if ((x.on_hand ?? 0) > 0)
      throw badRequest(
        `${x.on_hand} are still in stock. Record them as an adjustment (damaged, lost…) or sell them first, so the stock records stay right.`,
      );
    // Kept (not deleted) so past orders, invoices and the stock history still point at it.
    await tx.execute(sql`update product_variants set is_active = false, updated_at = now() where id = ${input.variantId}`);
    await audit(tx, context, {
      action: "own_store.variant.remove",
      entityType: "product",
      entityId: x.product_id,
      before: { variantId: input.variantId, ...x.label },
    });
    return { removed: true };
  });
});

const setLowStockAt = os.admin.ownStore.setLowStockAt.use(OWN).handler(async ({ input, context }) => {
  return context.db.transaction(async (tx) => {
    const store = await platformStore(tx);
    const r = await tx.execute<{ low_stock_at: number; product_id: string }>(sql`
      select i.low_stock_at, v.product_id from inventory i join product_variants v on v.id = i.variant_id join products p on p.id = v.product_id
      where i.variant_id = ${input.variantId} and p.store_id = ${store.storeId} for update of i`);
    const x = r.rows[0];
    if (!x) throw notFound("Size or colour");
    await tx.execute(sql`update inventory set low_stock_at = ${input.lowStockAt}, updated_at = now() where variant_id = ${input.variantId}`);
    await audit(tx, context, {
      action: "own_store.low_stock_level",
      entityType: "product",
      entityId: x.product_id,
      before: { variantId: input.variantId, lowStockAt: x.low_stock_at },
      after: { variantId: input.variantId, lowStockAt: input.lowStockAt },
    });
    return { variantId: input.variantId, lowStockAt: input.lowStockAt };
  });
});

// Packing queue ----------------------------------------------------------------------------------------------------

const ACTION_TO: Record<SellerAction, OrderStatus> = {
  accept: "accepted",
  reject: "rejected",
  pack: "packed",
  ready: "ready_for_pickup",
  cancel: "cancelled",
};
const TO_ACTION = Object.fromEntries(Object.entries(ACTION_TO).map(([a, s]) => [s, a])) as Partial<Record<OrderStatus, SellerAction>>;

type PackingDb = {
  id: string; order_id: string; sub_order_no: string; status: OrderStatus; placed_at: Date; customer_name: string | null; locality: string | null;
  payment_method: "online" | "cod"; total_paise: string; cod_amount_paise: string; accept_by: Date | null; pack_by: Date | null; promised_by: Date | null;
  items: { title: string; variant_label: string | null; sku: string; qty: number; image_key: string | null; line_total_paise: number }[] | null;
};

async function loadPacking(db: Exec, store: PlatformStore, where: SQL, limit: number, newestFirst = false): Promise<PackingOrder[]> {
  const order = newestFirst ? sql`so.updated_at desc` : sql`coalesce(so.accept_by, so.pack_by, so.promised_by, o.placed_at) asc, o.placed_at asc`;
  const r = await db.execute<PackingDb>(sql`
    select so.id, so.order_id, so.sub_order_no, so.status, o.placed_at, o.address->>'name' as customer_name, o.address->>'locality' as locality,
      o.payment_method, so.total_paise, so.cod_amount_paise, so.accept_by, so.pack_by, so.promised_by,
      (select json_agg(json_build_object('title', oi.title_snapshot, 'variant_label', oi.variant_label, 'sku', oi.sku, 'qty', oi.qty,
         'line_total_paise', oi.line_total_paise,
         'image_key', (select m.storage_key from media m where m.owner_type = 'product' and m.owner_id = oi.product_id and m.status = 'ready' order by m.sort limit 1))
         order by oi.title_snapshot) from order_items oi where oi.seller_order_id = so.id) as items
    from seller_orders so join orders o on o.id = so.order_id
    where so.seller_id = ${store.sellerId} and ${where}
    order by ${order} limit ${limit}`);
  return r.rows.map((o) => ({
    id: o.id,
    orderId: o.order_id,
    subOrderNo: o.sub_order_no,
    status: o.status,
    statusLabel: STATUS_LABEL[o.status] ?? o.status,
    placedAt: iso(o.placed_at)!,
    customerName: o.customer_name ?? "Customer",
    locality: o.locality ?? "",
    paymentMethod: o.payment_method,
    totalPaise: Number(o.total_paise),
    codAmountPaise: Number(o.cod_amount_paise),
    items: (o.items ?? []).map((i) => ({
      title: i.title,
      variantLabel: i.variant_label,
      sku: i.sku,
      qty: i.qty,
      imageKey: i.image_key,
      lineTotalPaise: Number(i.line_total_paise),
    })),
    acceptBy: iso(o.accept_by),
    packBy: iso(o.pack_by),
    promisedBy: iso(o.promised_by),
    actions: allowedTransitions(o.status, "seller")
      .map((s) => TO_ACTION[s])
      .filter((a): a is SellerAction => Boolean(a)),
  }));
}

const packingQueue = os.admin.ownStore.packingQueue.use(OWN).handler(async ({ input, context }) => {
  const { db } = context;
  const store = await platformStore(db);
  const statuses = TAB_STATUSES[input.tab];
  const done = input.tab === "done";
  const [items, counts] = await Promise.all([
    loadPacking(
      db,
      store,
      sql`so.status = any(${`{${statuses.join(",")}}`}::text[]) ${done ? sql`and so.updated_at > now() - interval '14 days'` : sql``}`,
      done ? 100 : 200,
      done,
    ),
    packingCounts(db, store),
  ]);
  return { items, counts };
});

const orderAction = os.admin.ownStore.orderAction.use(OWN).handler(async ({ input, context }) => {
  const { db, user } = context;
  const store = await platformStore(db);
  if ((input.action === "reject" || input.action === "cancel") && !input.reason)
    throw badRequest("Choose a reason so the customer knows what happened.");
  try {
    await db.transaction(async (tx) => {
      const own = await tx.execute(sql`select 1 from seller_orders where id = ${input.id} and seller_id = ${store.sellerId}`);
      if (!own.rows[0]) throw notFound("Order");
      // The same transition function a shop uses: stock, refunds, rider offers and customer messages follow from it.
      const moved = await transitionSellerOrder(tx, {
        sellerOrderId: input.id,
        to: ACTION_TO[input.action],
        actor: "seller",
        actorId: user.id,
        note: input.reason ?? null,
      });
      // Staff run this store, so a refund this queued above the limit waits for a second person (refund-rules.ts).
      const held = await holdNewRefundsOverLimit(tx, context, input.id, `Own store: ${input.action}${input.reason ? ` (${input.reason})` : ""}`);
      await audit(tx, context, {
        action: `own_store.order.${input.action}`,
        entityType: "seller_order",
        entityId: input.id,
        before: { status: moved.from },
        after: { status: moved.to, refundsHeldForApproval: held },
        reason: input.reason ?? null,
      });
    });
  } catch (e) {
    if (e instanceof IllegalTransitionError)
      throw new ORPCError("CONFLICT", { message: "This order has moved on since you opened it. Refresh to see where it is now." });
    throw e;
  }
  const [row] = await loadPacking(db, store, sql`so.id = ${input.id}`, 1);
  return row!;
});

type SlipDb = {
  order_no: string; sub_order_no: string; placed_at: Date; status: OrderStatus; payment_method: "online" | "cod"; cod_amount_paise: string;
  subtotal_paise: string; discount_paise: string; delivery_fee_paise: string; total_paise: string; address: Record<string, string | null>;
  store_name: string; legal_name: string; line1: string | null; locality: string | null; city: string | null; pincode: string | null;
  phone: string | null; gstin: string | null; promised_by: Date | null;
  items: { title: string; variant_label: string | null; sku: string; qty: number; unit_price_paise: number; line_total_paise: number }[] | null;
};
const joinParts = (...parts: (string | null | undefined)[]) => parts.filter(Boolean).join(", ");

const packingSlip = os.admin.ownStore.packingSlip.use(OWN).handler(async ({ input, context }) => {
  const store = await platformStore(context.db);
  const r = await context.db.execute<SlipDb>(sql`
    select o.order_no, so.sub_order_no, o.placed_at, so.status, o.payment_method, so.cod_amount_paise, so.subtotal_paise, so.discount_paise,
      so.delivery_fee_paise, so.total_paise, so.promised_by, o.address, st.name as store_name, se.legal_name, st.line1, st.locality, st.city, st.pincode, st.phone, se.gstin,
      (select json_agg(json_build_object('title', oi.title_snapshot, 'variant_label', oi.variant_label, 'sku', oi.sku, 'qty', oi.qty,
        'unit_price_paise', oi.unit_price_paise, 'line_total_paise', oi.line_total_paise) order by oi.title_snapshot) from order_items oi where oi.seller_order_id = so.id) as items
    from seller_orders so join orders o on o.id = so.order_id join stores st on st.id = so.store_id join sellers se on se.id = so.seller_id
    where so.id = ${input.id} and so.seller_id = ${store.sellerId} and so.status <> 'payment_pending'`);
  const x = r.rows[0];
  if (!x) throw notFound("Order");
  const a = x.address;
  return {
    orderNo: x.order_no,
    subOrderNo: x.sub_order_no,
    placedAt: iso(x.placed_at)!,
    statusLabel: STATUS_LABEL[x.status] ?? x.status,
    paymentMethod: x.payment_method,
    codAmountPaise: Number(x.cod_amount_paise),
    shop: { name: x.store_name, legalName: x.legal_name, address: joinParts(x.line1, x.locality, x.city, x.pincode), phone: x.phone, gstin: x.gstin },
    deliverTo: {
      name: a.name ?? "",
      phone: a.phone ?? "",
      address: joinParts(a.line1, a.line2, a.locality, a.city, a.pincode),
      landmark: a.landmark ?? null,
    },
    items: (x.items ?? []).map((i) => ({
      title: i.title,
      variantLabel: i.variant_label,
      sku: i.sku,
      qty: i.qty,
      unitPricePaise: Number(i.unit_price_paise),
      lineTotalPaise: Number(i.line_total_paise),
      condition: null,
    })),
    promisedBy: iso(x.promised_by),
    subtotalPaise: Number(x.subtotal_paise),
    discountPaise: Number(x.discount_paise),
    deliveryFeePaise: Number(x.delivery_fee_paise),
    totalPaise: Number(x.total_paise),
  };
});

// Sales ------------------------------------------------------------------------------------------------------------

const sales = os.admin.ownStore.sales.use(OWN).handler(async ({ context }) => {
  const { db } = context;
  const store = await platformStore(db);
  const [today, week, month, daily, best, commission] = await Promise.all([
    salesSince(db, store, IST_DAY),
    salesSince(db, store, IST_WEEK),
    salesSince(db, store, IST_MONTH),
    db.execute<{ d: string; orders: number; sales: string }>(sql`
      with days as (select generate_series((now() at time zone 'Asia/Kolkata')::date - 29, (now() at time zone 'Asia/Kolkata')::date, '1 day')::date as d)
      select to_char(days.d, 'YYYY-MM-DD') as d, count(distinct so.id)::int as orders, coalesce(sum(so.subtotal_paise - so.discount_paise), 0) as sales
      from days left join seller_orders so on (so.created_at at time zone 'Asia/Kolkata')::date = days.d and so.seller_id = ${store.sellerId} and ${SOLD}
      group by days.d order by days.d`),
    db.execute<{ product_id: string; title: string; image_key: string | null; units: number; sales: string; margin: string | null }>(sql`
      select oi.product_id, max(oi.title_snapshot) as title,
        (select storage_key from media m where m.owner_type = 'product' and m.owner_id = oi.product_id and m.status = 'ready' order by m.sort limit 1) as image_key,
        sum(oi.qty)::int as units, sum(oi.line_total_paise) as sales,
        case when bool_and(v.cost_paise is not null) then sum(oi.line_total_paise - oi.qty * v.cost_paise) end as margin
      from order_items oi join seller_orders so on so.id = oi.seller_order_id join product_variants v on v.id = oi.variant_id
      where so.seller_id = ${store.sellerId} and ${SOLD} and so.created_at > now() - interval '30 days'
      group by oi.product_id order by units desc, sales desc limit 10`),
    db.execute<{ c: string }>(sql`select coalesce(sum(commission_paise), 0) as c from seller_orders where seller_id = ${store.sellerId}`),
  ]);
  return {
    today,
    week,
    month,
    daily: daily.rows.map((d) => ({ date: d.d, orders: d.orders, salesPaise: Number(d.sales) })),
    bestSellers: best.rows.map((b) => ({
      productId: b.product_id,
      title: b.title,
      imageKey: b.image_key,
      units: b.units,
      salesPaise: Number(b.sales),
      marginPaise: b.margin === null ? null : Number(b.margin),
    })),
    commissionPaise: Number(commission.rows[0]!.c),
  };
});

export const adminOwnStoreRouter = {
  ownStore: {
    summary,
    categories,
    products,
    product,
    createProduct,
    updateProduct,
    setStatus,
    saveVariant,
    removeVariant,
    setLowStockAt,
    packingQueue,
    orderAction,
    packingSlip,
    sales,
  },
};
