/**
 * Marketing (phase2plan.md 4.9): coupons with every limit enforced at checkout (checkout/price.ts), seller offers
 * ended early, platform-funded special offers (priced at checkout, paid for by NEIKart) and paid advertisements
 * (always labelled "Sponsored" on the site; views and clicks counted by lib/ad-events.ts). Every procedure needs
 * marketing.manage; every change is audited with before/after.
 */
import { sql } from "drizzle-orm";
import {
  AD_PLACEMENT_FOR,
  COUPON_STATES,
  OFFER_STATES,
  AD_STATES,
  type AdminAdRow,
  type AdminCouponRow,
  type AdminOfferRow,
  type AdState,
  type CouponInput,
  type CouponScope,
  type CouponState,
  type OfferState,
  type PickedProduct,
} from "@toumun/contracts";
import type { Db, Tx } from "../../db";
import { badRequest, conflict, notFound, os, requireStaff } from "../../orpc";
import { audit, history, iso, isoOrNull, num, tellSeller } from "./audit";
import { invalidateHomeCache } from "../catalog/home-layout";
import { LIVE_REDEMPTION } from "../../lib/coupon-usage";
import { forgetLiveAds } from "../../lib/ad-events";

type Exec = Db | Tx;
const STAFF = requireStaff("marketing.manage");
const uuidArray = (ids: string[]) => sql`${`{${ids.join(",")}}`}::uuid[]`;

const counts = <K extends string>(keys: readonly K[], rows: { k: string; n: number }[]) =>
  Object.fromEntries(keys.map((k) => [k, rows.find((r) => r.k === k)?.n ?? 0])) as Record<K, number>;

// Pickers -------------------------------------------------------------------------------------------------------

const pickedSql = sql`
  select p.id, p.title, p.status, s.name as store_name,
    (select m.storage_key from media m where m.owner_type = 'product' and m.owner_id = p.id and m.status = 'ready' order by m.sort limit 1) as image_key,
    (select min(v.price_paise) from product_variants v where v.product_id = p.id and v.is_active and v.deleted_at is null) as price_paise
  from products p join stores s on s.id = p.store_id`;
type PickedDb = { id: string; title: string; status: string; store_name: string; image_key: string | null; price_paise: string | null };
const toPicked = (r: PickedDb): PickedProduct => ({
  id: r.id,
  title: r.title,
  storeName: r.store_name,
  imageKey: r.image_key,
  pricePaise: r.price_paise == null ? null : num(r.price_paise),
  status: r.status,
});

/** Products by id, in the order given (unknown ids are dropped). */
export async function pickedProducts(db: Exec, ids: string[]): Promise<PickedProduct[]> {
  if (!ids.length) return [];
  const r = await db.execute<PickedDb>(sql`${pickedSql} where p.id = any(${uuidArray(ids)}) and p.deleted_at is null`);
  const by = new Map(r.rows.map((x) => [x.id, toPicked(x)]));
  return ids.flatMap((id) => (by.has(id) ? [by.get(id)!] : []));
}

/** Checks every id is a live product; returns the cleaned, de-duplicated list. */
export async function liveProductIds(db: Exec, ids: string[], what = "product"): Promise<string[]> {
  const uniq = [...new Set(ids)];
  if (!uniq.length) return [];
  const r = await db.execute<{ id: string }>(
    sql`select id from products where id = any(${uuidArray(uniq)}) and status = 'active' and deleted_at is null`,
  );
  if (r.rows.length !== uniq.length) throw badRequest(`One ${what} you picked isn't on sale any more. Remove it and try again.`);
  return uniq;
}

const marketingProducts = os.admin.marketingProducts.use(STAFF).handler(async ({ input, context: { db } }) => {
  if (input.ids?.length) return pickedProducts(db, input.ids);
  const q = input.q?.trim() ?? "";
  const like = `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
  const r = await db.execute<PickedDb>(sql`${pickedSql}
    where p.status = 'active' and p.deleted_at is null and s.deleted_at is null
      ${q ? sql`and (p.title ilike ${like} or s.name ilike ${like} or p.slug ilike ${like})` : sql``}
    order by ${q ? sql`(p.title ilike ${`${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`}) desc,` : sql``} p.sold_count desc, p.title limit 30`);
  return r.rows.map(toPicked);
});

const marketingLookups = os.admin.marketingLookups.use(STAFF).handler(async ({ context: { db } }) => {
  const [cats, stores, brands, banners] = await Promise.all([
    db.execute<{ id: string; name: string; path: string; depth: number }>(
      sql`select id, name, path::text as path, nlevel(path) - 1 as depth from categories where is_active order by path`,
    ),
    db.execute<{ id: string; seller_id: string; name: string; locality: string }>(sql`
      select s.id, s.seller_id, s.name, s.locality from stores s join sellers se on se.id = s.seller_id
      where s.deleted_at is null and se.status = 'active' order by s.name`),
    db.execute<{ id: string; name: string }>(sql`select id, name from brands order by name limit 500`),
    db.execute<{ id: string; title: string; image_key: string | null; live: boolean }>(sql`
      select id, title, image_key, (active_from <= now() and (active_to is null or active_to > now())) as live
      from banners where archived_at is null order by sort, created_at`),
  ]);
  return {
    categories: cats.rows,
    stores: stores.rows.map((s) => ({ id: s.id, sellerId: s.seller_id, name: s.name, locality: s.locality })),
    brands: brands.rows,
    banners: banners.rows.map((b) => ({ id: b.id, title: b.title, imageKey: b.image_key, live: b.live })),
  };
});

// Coupons -------------------------------------------------------------------------------------------------------

type CouponDb = {
  id: string;
  code: string;
  title: string;
  type: "percent" | "flat" | "free_delivery";
  value: number;
  max_discount_paise: string | null;
  min_order_paise: string;
  funded_by: "platform" | "seller";
  store_id: string | null;
  store_name: string | null;
  category_path: string | null;
  category_name: string | null;
  first_order_only: boolean;
  limit_total: number | null;
  limit_per_user: number;
  limit_per_phone: number | null;
  limit_per_device: number | null;
  valid_from: Date;
  valid_to: Date | null;
  is_active: boolean;
  archived_at: Date | null;
  created_at: Date;
  uses: number;
  discount: string;
  state: CouponState;
};

const couponSelect = sql`
  select c.id, c.code::text as code, c.title, c.type, c.value, c.max_discount_paise, c.min_order_paise, c.funded_by, c.store_id,
    st.name as store_name, c.category_path, cat.name as category_name, c.first_order_only, c.limit_total, c.limit_per_user,
    c.limit_per_phone, c.limit_per_device, c.valid_from, c.valid_to, c.is_active, c.archived_at, c.created_at,
    u.uses, u.discount,
    case when c.archived_at is not null then 'archived'
      when not c.is_active then 'paused'
      when c.valid_to is not null and c.valid_to <= now() then 'expired'
      when c.limit_total is not null and u.uses >= c.limit_total then 'used_up'
      when c.valid_from > now() then 'scheduled'
      else 'active' end as state
  from coupons c
  left join stores st on st.id = c.store_id
  left join categories cat on cat.path::text = c.category_path
  left join lateral (select count(*)::int as uses, coalesce(sum(r.discount_paise), 0) as discount
    from coupon_redemptions r where r.coupon_id = c.id and ${LIVE_REDEMPTION("r")}) u on true`;

const scopeOf = (c: Pick<CouponDb, "store_id" | "category_path" | "first_order_only">): CouponScope =>
  c.store_id ? "seller" : c.category_path ? "category" : c.first_order_only ? "first_order" : "all";

const toCoupon = (c: CouponDb): AdminCouponRow => ({
  id: c.id,
  code: c.code,
  title: c.title,
  type: c.type,
  value: c.value,
  maxDiscountPaise: c.max_discount_paise == null ? null : num(c.max_discount_paise),
  minOrderPaise: num(c.min_order_paise),
  fundedBy: c.funded_by,
  scope: scopeOf(c),
  categoryPath: c.category_path,
  categoryName: c.category_name,
  storeId: c.store_id,
  storeName: c.store_name,
  limitTotal: c.limit_total,
  limitPerUser: c.limit_per_user,
  limitPerPhone: c.limit_per_phone,
  limitPerDevice: c.limit_per_device,
  validFrom: iso(c.valid_from),
  validTo: isoOrNull(c.valid_to),
  isActive: c.is_active,
  archivedAt: isoOrNull(c.archived_at),
  state: c.state,
  uses: c.uses,
  discountPaise: num(c.discount),
  createdAt: iso(c.created_at),
});

async function loadCouponRow(db: Exec, id: string): Promise<AdminCouponRow> {
  const r = await db.execute<CouponDb>(sql`${couponSelect} where c.id = ${id}`);
  if (!r.rows[0]) throw notFound("Coupon");
  return toCoupon(r.rows[0]);
}

const coupons = os.admin.coupons.use(STAFF).handler(async ({ input, context: { db } }) => {
  const q = input.q?.trim();
  const like = q ? `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%` : null;
  const r = await db.execute<CouponDb>(sql`
    with x as (${couponSelect})
    select * from x where (${like}::text is null or x.code ilike ${like} or x.title ilike ${like})
    order by case x.state when 'active' then 0 when 'scheduled' then 1 when 'paused' then 2 else 3 end, x.created_at desc limit 500`);
  const all = r.rows;
  return {
    items: all.filter((c) => (input.state ? c.state === input.state : c.state !== "archived")).map(toCoupon),
    counts: counts(COUPON_STATES, COUPON_STATES.map((k) => ({ k, n: all.filter((c) => c.state === k).length }))),
  };
});

const coupon = os.admin.coupon.use(STAFF).handler(async ({ input, context: { db } }) => {
  const row = await loadCouponRow(db, input.id);
  const [tot, days, recent, hist] = await Promise.all([
    db.execute<{ customers: number; orders: string }>(sql`
      select count(distinct r.user_id)::int as customers, coalesce(sum(o.total_paise), 0) as orders
      from coupon_redemptions r join orders o on o.id = r.order_id where r.coupon_id = ${input.id} and ${LIVE_REDEMPTION("r")}`),
    db.execute<{ d: string; uses: number; discount: string }>(sql`
      select to_char(g.d, 'YYYY-MM-DD') as d, count(r.id)::int as uses, coalesce(sum(r.discount_paise), 0) as discount
      from generate_series((now() at time zone 'Asia/Kolkata')::date - 29, (now() at time zone 'Asia/Kolkata')::date, interval '1 day') g(d)
      left join coupon_redemptions r on r.coupon_id = ${input.id} and (r.created_at at time zone 'Asia/Kolkata')::date = g.d::date and ${LIVE_REDEMPTION("r")}
      group by g.d order by g.d`),
    db.execute<{ order_id: string; order_no: string; name: string | null; discount: string; total: string; at: Date }>(sql`
      select r.order_id, o.order_no, u.name, r.discount_paise as discount, o.total_paise as total, r.created_at as at
      from coupon_redemptions r join orders o on o.id = r.order_id join users u on u.id = r.user_id
      where r.coupon_id = ${input.id} and ${LIVE_REDEMPTION("r")} order by r.created_at desc limit 20`),
    history(db, "coupon", input.id),
  ]);
  const anyUse = await db.execute(sql`select 1 from coupon_redemptions where coupon_id = ${input.id} limit 1`);
  return {
    ...row,
    locked: anyUse.rows.length > 0,
    report: {
      uses: row.uses,
      customers: tot.rows[0]?.customers ?? 0,
      discountPaise: row.discountPaise,
      ordersPaise: num(tot.rows[0]?.orders),
      byDay: days.rows.map((d) => ({ date: d.d, uses: d.uses, discountPaise: num(d.discount) })),
      recent: recent.rows.map((x) => ({
        orderId: x.order_id,
        orderNo: x.order_no,
        // First name only: the coupon report isn't a place for customer details.
        customerName: (x.name ?? "Customer").split(/\s+/)[0] ?? "Customer",
        discountPaise: num(x.discount),
        orderTotalPaise: num(x.total),
        at: iso(x.at),
      })),
    },
    history: hist,
  };
});

async function checkCouponRefs(db: Exec, c: CouponInput) {
  if (c.categoryPath) {
    const r = await db.execute(sql`select 1 from categories where path::text = ${c.categoryPath}`);
    if (!r.rows.length) throw badRequest("That category doesn't exist any more.");
  }
  if (c.storeId) {
    const r = await db.execute(sql`select 1 from stores where id = ${c.storeId} and deleted_at is null`);
    if (!r.rows.length) throw badRequest("That shop doesn't exist any more.");
  }
}

const couponSave = os.admin.couponSave.use(STAFF).handler(async ({ input, context }) => {
  const c = input.coupon;
  await checkCouponRefs(context.db, c);
  const cols = {
    max: c.type === "percent" ? c.maxDiscountPaise : null,
    first: c.scope === "first_order",
  };
  return context.db.transaction(async (tx) => {
    const dupe = await tx.execute<{ id: string }>(sql`select id from coupons where code = ${c.code}`);
    if (dupe.rows[0] && dupe.rows[0].id !== input.id) throw conflict(`The code ${c.code} is already taken. Choose another.`);
    if (!input.id) {
      const r = await tx.execute<{ id: string }>(sql`
        insert into coupons (code, title, type, value, max_discount_paise, min_order_paise, funded_by, store_id, category_path,
          first_order_only, limit_total, limit_per_user, limit_per_phone, limit_per_device, valid_from, valid_to, is_active, created_by)
        values (${c.code}, ${c.title}, ${c.type}, ${c.value}, ${cols.max}, ${c.minOrderPaise}, ${c.fundedBy}, ${c.storeId}, ${c.categoryPath},
          ${cols.first}, ${c.limitTotal}, ${c.limitPerUser}, ${c.limitPerPhone}, ${c.limitPerDevice}, ${c.validFrom}, ${c.validTo}, true, ${context.user.id})
        returning id`);
      const id = r.rows[0]!.id;
      const row = await loadCouponRow(tx, id);
      await audit(tx, context, { action: "coupon.create", entityType: "coupon", entityId: id, after: row });
      return row;
    }
    const before = await loadCouponRow(tx, input.id);
    await tx.execute(sql`select id from coupons where id = ${input.id} for update`);
    const used = (await tx.execute(sql`select 1 from coupon_redemptions where coupon_id = ${input.id} limit 1`)).rows.length > 0;
    if (used && (before.code !== c.code || before.type !== c.type || before.fundedBy !== c.fundedBy))
      throw conflict("This code has been used, so its code, type and who pays can't change. Make a new coupon instead.");
    await tx.execute(sql`
      update coupons set code = ${c.code}, title = ${c.title}, type = ${c.type}, value = ${c.value}, max_discount_paise = ${cols.max},
        min_order_paise = ${c.minOrderPaise}, funded_by = ${c.fundedBy}, store_id = ${c.storeId}, category_path = ${c.categoryPath},
        first_order_only = ${cols.first}, limit_total = ${c.limitTotal}, limit_per_user = ${c.limitPerUser},
        limit_per_phone = ${c.limitPerPhone}, limit_per_device = ${c.limitPerDevice}, valid_from = ${c.validFrom}, valid_to = ${c.validTo}
      where id = ${input.id}`);
    const after = await loadCouponRow(tx, input.id);
    await audit(tx, context, { action: "coupon.update", entityType: "coupon", entityId: input.id, before, after });
    return after;
  });
});

const couponSetActive = os.admin.couponSetActive.use(STAFF).handler(async ({ input, context }) =>
  context.db.transaction(async (tx) => {
    const before = await loadCouponRow(tx, input.id);
    if (before.archivedAt) throw conflict("Restore the coupon from the archive first.");
    await tx.execute(sql`update coupons set is_active = ${input.active} where id = ${input.id}`);
    const after = await loadCouponRow(tx, input.id);
    await audit(tx, context, {
      action: input.active ? "coupon.resume" : "coupon.pause",
      entityType: "coupon",
      entityId: input.id,
      before: { isActive: before.isActive },
      after: { isActive: after.isActive },
      reason: input.reason ?? null,
    });
    return after;
  }),
);

const couponArchive = os.admin.couponArchive.use(STAFF).handler(async ({ input, context }) =>
  context.db.transaction(async (tx) => {
    const before = await loadCouponRow(tx, input.id);
    await tx.execute(sql`update coupons set archived_at = ${input.archived ? sql`now()` : sql`null`} where id = ${input.id}`);
    const after = await loadCouponRow(tx, input.id);
    await audit(tx, context, {
      action: input.archived ? "coupon.archive" : "coupon.restore",
      entityType: "coupon",
      entityId: input.id,
      before: { archivedAt: before.archivedAt },
      after: { archivedAt: after.archivedAt },
    });
    return after;
  }),
);

// Seller offers: end early --------------------------------------------------------------------------------------

const promotionEnd = os.admin.promotionEnd.use(STAFF).handler(async ({ input, context }) =>
  context.db.transaction(async (tx) => {
    const r = await tx.execute<{ title: string; seller_id: string; ends_at: Date }>(sql`
      select pr.title, st.seller_id, pr.ends_at from promotions pr join stores st on st.id = pr.store_id
      where pr.id = ${input.id} and pr.status = 'approved' and pr.ends_at > now() for update of pr`);
    const p = r.rows[0];
    if (!p) throw conflict("Only an approved offer that hasn't finished can be ended. Refresh to see the latest.");
    await tx.execute(sql`update promotions set status = 'ended', ends_at = least(ends_at, now()) where id = ${input.id}`);
    await audit(tx, context, {
      action: "promotion.end",
      entityType: "promotion",
      entityId: input.id,
      before: { status: "approved", endsAt: iso(p.ends_at) },
      after: { status: "ended" },
      reason: input.reason,
    });
    await tellSeller(tx, p.seller_id, "Offer ended", `NEIKart ended “${p.title}” early: ${input.reason}`, "/promotions");
    invalidateHomeCache();
    return { status: "ended" as const };
  }),
);

// Special offers ------------------------------------------------------------------------------------------------

type OfferDb = {
  id: string;
  title: string;
  kind: "percent" | "flat";
  value: number;
  max_discount_paise: string | null;
  category_id: string | null;
  category_name: string | null;
  starts_at: Date;
  ends_at: Date;
  status: "scheduled" | "active" | "paused" | "ended";
  archived_at: Date | null;
  created_at: Date;
  product_count: number;
  preview_ids: string[] | null;
  units: number;
  discount: string;
  state: OfferState;
};

const offerSelect = sql`
  select o.id, o.title, o.kind, o.value, o.max_discount_paise, o.category_id, c.name as category_name, o.starts_at, o.ends_at,
    o.status, o.archived_at, o.created_at,
    (select count(*)::int from special_offer_products sp where sp.offer_id = o.id) as product_count,
    (select array_agg(sp.product_id) from (select product_id from special_offer_products where offer_id = o.id limit 6) sp) as preview_ids,
    s.units, s.discount,
    case when o.archived_at is not null then 'archived'
      when o.status = 'ended' or o.ends_at <= now() then 'ended'
      when o.status = 'paused' then 'paused'
      when o.starts_at > now() then 'scheduled'
      else 'live' end as state
  from special_offers o
  left join categories c on c.id = o.category_id
  left join lateral (
    select coalesce(sum(oi.qty), 0)::int as units, coalesce(sum(oi.unit_price_paise * oi.qty - oi.line_total_paise), 0) as discount
    from order_items oi join seller_orders so on so.id = oi.seller_order_id
    where oi.promotion_id = o.id and so.status not in ('payment_pending', 'cancelled', 'rejected')) s on true`;

async function toOffers(db: Exec, rows: OfferDb[]): Promise<AdminOfferRow[]> {
  const previews = await pickedProducts(db, [...new Set(rows.flatMap((r) => r.preview_ids ?? []))]);
  const by = new Map(previews.map((p) => [p.id, p]));
  return rows.map((o) => ({
    id: o.id,
    title: o.title,
    kind: o.kind,
    value: o.value,
    maxDiscountPaise: o.max_discount_paise == null ? null : num(o.max_discount_paise),
    target: o.category_id ? ("category" as const) : ("products" as const),
    categoryId: o.category_id,
    categoryName: o.category_name,
    productCount: o.product_count,
    preview: (o.preview_ids ?? []).flatMap((id) => (by.has(id) ? [by.get(id)!] : [])),
    startsAt: iso(o.starts_at),
    endsAt: iso(o.ends_at),
    status: o.status,
    state: o.state,
    archivedAt: isoOrNull(o.archived_at),
    units: o.units,
    discountPaise: num(o.discount),
    createdAt: iso(o.created_at),
  }));
}

async function loadOfferRow(db: Exec, id: string): Promise<AdminOfferRow> {
  const r = await db.execute<OfferDb>(sql`${offerSelect} where o.id = ${id}`);
  if (!r.rows[0]) throw notFound("Offer");
  return (await toOffers(db, [r.rows[0]]))[0]!;
}

const offers = os.admin.offers.use(STAFF).handler(async ({ input, context: { db } }) => {
  const q = input.q?.trim();
  const like = q ? `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%` : null;
  const r = await db.execute<OfferDb>(sql`
    with x as (${offerSelect}) select * from x where (${like}::text is null or x.title ilike ${like})
    order by case x.state when 'live' then 0 when 'scheduled' then 1 when 'paused' then 2 else 3 end, x.starts_at desc limit 300`);
  const all = r.rows;
  return {
    items: await toOffers(db, all.filter((o) => (input.state ? o.state === input.state : o.state !== "archived"))),
    counts: counts(OFFER_STATES, OFFER_STATES.map((k) => ({ k, n: all.filter((o) => o.state === k).length }))),
  };
});

const offer = os.admin.offer.use(STAFF).handler(async ({ input, context: { db } }) => {
  const row = await loadOfferRow(db, input.id);
  const ids = await db.execute<{ product_id: string }>(sql`select product_id from special_offer_products where offer_id = ${input.id}`);
  return {
    ...row,
    products: await pickedProducts(db, ids.rows.map((x) => x.product_id)),
    history: await history(db, "special_offer", input.id),
  };
});

const offerSave = os.admin.offerSave.use(STAFF).handler(async ({ input, context }) => {
  const o = input.offer;
  const productIds = o.target === "products" ? await liveProductIds(context.db, o.productIds) : [];
  const categoryId = o.target === "category" ? o.categoryId : null;
  if (categoryId) {
    const c = await context.db.execute(sql`select 1 from categories where id = ${categoryId}`);
    if (!c.rows.length) throw badRequest("That category doesn't exist any more.");
  }
  const max = o.kind === "percent" ? o.maxDiscountPaise : null;
  const out = await context.db.transaction(async (tx) => {
    let id = input.id;
    let before: AdminOfferRow | undefined;
    if (!id) {
      const r = await tx.execute<{ id: string }>(sql`
        insert into special_offers (title, kind, value, max_discount_paise, category_id, starts_at, ends_at, status, created_by)
        values (${o.title}, ${o.kind}, ${o.value}, ${max}, ${categoryId}, ${o.startsAt}, ${o.endsAt},
          ${new Date(o.startsAt) > new Date() ? "scheduled" : "active"}, ${context.user.id})
        returning id`);
      id = r.rows[0]!.id;
    } else {
      before = await loadOfferRow(tx, id);
      if (before.archivedAt) throw conflict("Restore the offer from the archive before editing it.");
      if (before.state === "ended") throw conflict("This offer has ended. Make a new one instead.");
      await tx.execute(sql`
        update special_offers set title = ${o.title}, kind = ${o.kind}, value = ${o.value}, max_discount_paise = ${max},
          category_id = ${categoryId}, starts_at = ${o.startsAt}, ends_at = ${o.endsAt},
          status = case when status = 'paused' then 'paused' when ${o.startsAt}::timestamptz > now() then 'scheduled' else 'active' end,
          updated_at = now()
        where id = ${id}`);
      await tx.execute(sql`delete from special_offer_products where offer_id = ${id}`);
    }
    if (productIds.length)
      await tx.execute(sql`
        insert into special_offer_products (offer_id, product_id) select ${id}, unnest(${uuidArray(productIds)})`);
    const after = await loadOfferRow(tx, id);
    await audit(tx, context, {
      action: before ? "special_offer.update" : "special_offer.create",
      entityType: "special_offer",
      entityId: id,
      before,
      after: { ...after, productIds },
    });
    return after;
  });
  invalidateHomeCache();
  return out;
});

const offerSetStatus = os.admin.offerSetStatus.use(STAFF).handler(async ({ input, context }) => {
  const out = await context.db.transaction(async (tx) => {
    const before = await loadOfferRow(tx, input.id);
    if (before.archivedAt) throw conflict("Restore the offer from the archive first.");
    if (before.state === "ended") throw conflict("This offer has already ended.");
    if (input.action === "pause" && before.state === "paused") throw conflict("This offer is already paused.");
    if (input.action === "resume" && before.state !== "paused") throw conflict("Only a paused offer can be resumed.");
    const to =
      input.action === "pause" ? sql`'paused'` : input.action === "end" ? sql`'ended'` : sql`case when starts_at > now() then 'scheduled' else 'active' end`;
    await tx.execute(sql`
      update special_offers set status = ${to}, ends_at = ${input.action === "end" ? sql`least(ends_at, greatest(now(), starts_at + interval '1 second'))` : sql`ends_at`}, updated_at = now()
      where id = ${input.id}`);
    const after = await loadOfferRow(tx, input.id);
    await audit(tx, context, {
      action: `special_offer.${input.action}`,
      entityType: "special_offer",
      entityId: input.id,
      before: { status: before.status, state: before.state },
      after: { status: after.status, state: after.state },
      reason: input.reason ?? null,
    });
    return after;
  });
  invalidateHomeCache();
  return out;
});

const offerArchive = os.admin.offerArchive.use(STAFF).handler(async ({ input, context }) => {
  const out = await context.db.transaction(async (tx) => {
    const before = await loadOfferRow(tx, input.id);
    if (input.archived && (before.state === "live" || before.state === "scheduled"))
      throw conflict("End or pause the offer before archiving it.");
    await tx.execute(sql`update special_offers set archived_at = ${input.archived ? sql`now()` : sql`null`}, updated_at = now() where id = ${input.id}`);
    const after = await loadOfferRow(tx, input.id);
    await audit(tx, context, {
      action: input.archived ? "special_offer.archive" : "special_offer.restore",
      entityType: "special_offer",
      entityId: input.id,
      before: { archivedAt: before.archivedAt },
      after: { archivedAt: after.archivedAt },
    });
    return after;
  });
  invalidateHomeCache();
  return out;
});

// Advertisements ------------------------------------------------------------------------------------------------

type AdDb = {
  id: string;
  kind: AdminAdRow["kind"];
  title: string;
  placement: AdminAdRow["placement"];
  banner_id: string | null;
  product_id: string | null;
  seller_id: string | null;
  brand_id: string | null;
  starts_at: Date;
  ends_at: Date;
  price_paise: string;
  status: AdminAdRow["status"];
  views: string;
  clicks: string;
  notes: string | null;
  created_at: Date;
  subject: string | null;
  subject_href: string | null;
  image_key: string | null;
  state: AdState;
};

const adSelect = sql`
  select a.id, a.kind, a.title, a.placement, a.banner_id, a.product_id, a.seller_id, a.brand_id, a.starts_at, a.ends_at,
    a.price_paise, a.status, a.views, a.clicks, a.notes, a.created_at,
    coalesce(b.title, p.title, st.name, br.name) as subject,
    case when p.id is not null then '/products/' || p.id when a.seller_id is not null then '/sellers/' || a.seller_id
      when b.id is not null then '/website/banners/' || b.id else null end as subject_href,
    coalesce(b.image_key, (select m.storage_key from media m where m.owner_type = 'product' and m.owner_id = p.id and m.status = 'ready' order by m.sort limit 1),
      st.logo_key, st.cover_photo_key) as image_key,
    case when a.status in ('cancelled') then 'cancelled'
      when a.status = 'ended' or a.ends_at <= now() then 'ended'
      when a.status = 'paused' then 'paused'
      when a.starts_at > now() then 'scheduled'
      else 'live' end as state
  from ad_placements a
  left join banners b on b.id = a.banner_id
  left join products p on p.id = a.product_id
  left join stores st on st.seller_id = a.seller_id and st.deleted_at is null
  left join brands br on br.id = a.brand_id`;

async function toAds(db: Exec, rows: AdDb[]): Promise<AdminAdRow[]> {
  return Promise.all(
    rows.map(async (a) => ({
      id: a.id,
      kind: a.kind,
      title: a.title,
      placement: a.placement,
      subject: a.subject ?? "Removed",
      subjectHref: a.subject_href,
      imageKey: a.image_key,
      bannerId: a.banner_id,
      productId: a.product_id,
      sellerId: a.seller_id,
      brandId: a.brand_id,
      startsAt: iso(a.starts_at),
      endsAt: iso(a.ends_at),
      pricePaise: num(a.price_paise),
      status: a.status,
      state: a.state,
      views: num(a.views),
      clicks: num(a.clicks),
      notes: a.notes,
      createdAt: iso(a.created_at),
      history: await history(db, "ad_placement", a.id),
    })),
  );
}

async function loadAdRow(db: Exec, id: string): Promise<AdminAdRow> {
  const r = await db.execute<AdDb>(sql`${adSelect} where a.id = ${id}`);
  if (!r.rows[0]) throw notFound("Advert");
  return (await toAds(db, [r.rows[0]]))[0]!;
}

const ads = os.admin.ads.use(STAFF).handler(async ({ input, context: { db } }) => {
  const r = await db.execute<AdDb>(sql`
    with x as (${adSelect}) select * from x
    order by case x.state when 'live' then 0 when 'scheduled' then 1 when 'paused' then 2 else 3 end, x.starts_at desc limit 300`);
  const all = r.rows;
  return {
    items: await toAds(db, all.filter((a) => (input.state ? a.state === input.state : true))),
    counts: counts(AD_STATES, AD_STATES.map((k) => ({ k, n: all.filter((a) => a.state === k).length }))),
  };
});

const adSave = os.admin.adSave.use(STAFF).handler(async ({ input, context }) => {
  const a = input.ad;
  const { db } = context;
  const exists = async (q: ReturnType<typeof sql>, what: string) => {
    if (!(await db.execute(q)).rows.length) throw badRequest(`That ${what} isn't available any more.`);
  };
  if (a.bannerId) await exists(sql`select 1 from banners where id = ${a.bannerId} and archived_at is null`, "banner");
  if (a.productId) await liveProductIds(db, [a.productId]);
  if (a.sellerId) await exists(sql`select 1 from sellers where id = ${a.sellerId} and status = 'active'`, "shop");
  if (a.brandId) await exists(sql`select 1 from brands where id = ${a.brandId}`, "brand");
  const placement = AD_PLACEMENT_FOR[a.kind];
  const out = await db.transaction(async (tx) => {
    let id = input.id;
    let before: AdminAdRow | undefined;
    if (!id) {
      const r = await tx.execute<{ id: string }>(sql`
        insert into ad_placements (kind, title, placement, seller_id, brand_id, product_id, banner_id, starts_at, ends_at, price_paise, status, notes, created_by)
        values (${a.kind}, ${a.title}, ${placement}, ${a.sellerId}, ${a.brandId}, ${a.productId}, ${a.bannerId}, ${a.startsAt}, ${a.endsAt},
          ${a.pricePaise}, ${new Date(a.startsAt) > new Date() ? "scheduled" : "active"}, ${a.notes}, ${context.user.id})
        returning id`);
      id = r.rows[0]!.id;
    } else {
      before = await loadAdRow(tx, id);
      if (before.state === "cancelled" || before.state === "ended") throw conflict("This advert has finished. Make a new one instead.");
      await tx.execute(sql`
        update ad_placements set kind = ${a.kind}, title = ${a.title}, placement = ${placement}, seller_id = ${a.sellerId},
          brand_id = ${a.brandId}, product_id = ${a.productId}, banner_id = ${a.bannerId}, starts_at = ${a.startsAt}, ends_at = ${a.endsAt},
          price_paise = ${a.pricePaise}, notes = ${a.notes},
          status = case when status = 'paused' then 'paused' when ${a.startsAt}::timestamptz > now() then 'scheduled' else 'active' end,
          updated_at = now()
        where id = ${id}`);
    }
    const after = await loadAdRow(tx, id);
    const { history: _h, ...afterRecord } = after;
    await audit(tx, context, {
      action: before ? "ad_placement.update" : "ad_placement.create",
      entityType: "ad_placement",
      entityId: id,
      before: before ? { ...before, history: undefined } : undefined,
      after: afterRecord,
    });
    return loadAdRow(tx, id);
  });
  invalidateHomeCache();
  forgetLiveAds();
  return out;
});

const adSetStatus = os.admin.adSetStatus.use(STAFF).handler(async ({ input, context }) => {
  const out = await context.db.transaction(async (tx) => {
    const before = await loadAdRow(tx, input.id);
    if (before.state === "cancelled" || before.state === "ended") throw conflict("This advert has already finished.");
    if (input.action === "pause" && before.state === "paused") throw conflict("This advert is already paused.");
    if (input.action === "resume" && before.state !== "paused") throw conflict("Only a paused advert can be resumed.");
    const to =
      input.action === "pause"
        ? sql`'paused'`
        : input.action === "cancel"
          ? sql`'cancelled'`
          : sql`case when starts_at > now() then 'scheduled' else 'active' end`;
    await tx.execute(sql`update ad_placements set status = ${to}, updated_at = now() where id = ${input.id}`);
    await audit(tx, context, {
      action: `ad_placement.${input.action}`,
      entityType: "ad_placement",
      entityId: input.id,
      before: { status: before.status },
      after: { action: input.action },
      reason: input.reason ?? null,
    });
    return loadAdRow(tx, input.id);
  });
  invalidateHomeCache();
  forgetLiveAds();
  return out;
});

export const adminMarketingRouter = {
  marketingProducts,
  marketingLookups,
  coupons,
  coupon,
  couponSave,
  couponSetActive,
  couponArchive,
  promotionEnd,
  offers,
  offer,
  offerSave,
  offerSetStatus,
  offerArchive,
  ads,
  adSave,
  adSetStatus,
};
