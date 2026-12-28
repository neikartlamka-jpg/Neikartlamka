/**
 * Recently viewed, search history and stock / price alerts for signed-in customers.
 * Guests keep the same lists on their device and hand them over with `mergeGuest` after signing in.
 */
import { sql } from "drizzle-orm";
import type { Db } from "../../db";
import { badRequest, notFound, os, requireUser } from "../../orpc";
import { listProducts } from "../catalog/repo";

const KEEP_VIEWS = 50;
const KEEP_SEARCHES = 30;
const MAX_ALERTS = 50;
const ok = { ok: true as const };

const idArray = (ids: string[]) => sql`${`{${ids.join(",")}}`}::uuid[]`;

async function pruneViews(db: Db, userId: string) {
  await db.execute(sql`
    delete from recently_viewed where user_id = ${userId} and product_id not in (
      select product_id from recently_viewed where user_id = ${userId} order by viewed_at desc limit ${KEEP_VIEWS})`);
}

async function pruneSearches(db: Db, userId: string) {
  await db.execute(sql`
    delete from search_history where user_id = ${userId} and id not in (
      select id from search_history where user_id = ${userId} order by created_at desc limit ${KEEP_SEARCHES})`);
}

/** One row per distinct query (case-insensitive): searching again moves it to the top. */
async function saveSearch(db: Db, userId: string, q: string, at: Date | null = null) {
  const query = q.trim().replace(/\s+/g, " ").slice(0, 80);
  if (!query) return;
  await db.execute(
    sql`delete from search_history where user_id = ${userId} and lower(query) = lower(${query})`,
  );
  await db.execute(
    sql`insert into search_history (user_id, query, created_at) values (${userId}, ${query}, coalesce(${at}, now()))`,
  );
}

const recordView = os.engagement.recordView
  .use(requireUser)
  .handler(async ({ input, context: { db, user } }) => {
    await db.execute(sql`
    insert into recently_viewed (user_id, product_id, viewed_at)
    select ${user.id}, p.id, now() from products p where p.id = ${input.productId} and p.deleted_at is null
    on conflict (user_id, product_id) do update set viewed_at = excluded.viewed_at`);
    await pruneViews(db, user.id);
    return ok;
  });

const recentlyViewed = os.engagement.recentlyViewed
  .use(requireUser)
  .handler(async ({ input, context: { db, user } }) => {
    const r = await listProducts(db, {
      point: input.point,
      where: [sql`p.id in (select product_id from recently_viewed where user_id = ${user.id})`],
      relevance: sql`(select extract(epoch from rv.viewed_at) from recently_viewed rv where rv.user_id = ${user.id} and rv.product_id = p.id)`,
      limit: input.limit,
    });
    return r.items;
  });

/** Public: cards for ids a guest's device remembers. Hidden or deleted products are skipped. */
const productCards = os.engagement.productCards.handler(async ({ input, context: { db } }) => {
  const ids = [...new Set(input.ids)];
  if (!ids.length) return [];
  const r = await listProducts(db, {
    point: input.point,
    where: [sql`p.id = any(${idArray(ids)})`],
    relevance: sql`(-array_position(${idArray(ids)}, p.id))`,
    limit: ids.length,
  });
  return r.items;
});

const clearRecentlyViewed = os.engagement.clearRecentlyViewed
  .use(requireUser)
  .handler(async ({ context: { db, user } }) => {
    await db.execute(sql`delete from recently_viewed where user_id = ${user.id}`);
    return ok;
  });

const recordSearch = os.engagement.recordSearch
  .use(requireUser)
  .handler(async ({ input, context: { db, user } }) => {
    await saveSearch(db, user.id, input.q);
    await pruneSearches(db, user.id);
    return ok;
  });

const searchHistory = os.engagement.searchHistory
  .use(requireUser)
  .handler(async ({ context: { db, user } }) => {
    const r = await db.execute<{ query: string }>(sql`
    select query from search_history where user_id = ${user.id} order by created_at desc limit 10`);
    return r.rows.map((x) => x.query);
  });

const removeSearch = os.engagement.removeSearch
  .use(requireUser)
  .handler(async ({ input, context: { db, user } }) => {
    await db.execute(
      sql`delete from search_history where user_id = ${user.id} and lower(query) = lower(${input.q.trim()})`,
    );
    return ok;
  });

const clearSearchHistory = os.engagement.clearSearchHistory
  .use(requireUser)
  .handler(async ({ context: { db, user } }) => {
    await db.execute(sql`delete from search_history where user_id = ${user.id}`);
    return ok;
  });

const mergeGuest = os.engagement.mergeGuest
  .use(requireUser)
  .handler(async ({ input, context: { db, user } }) => {
    const now = Date.now();
    // Device clocks can be wrong: never store a time in the future.
    const at = (ms: number) => new Date(Math.min(ms, now));
    for (const v of input.views) {
      await db.execute(sql`
      insert into recently_viewed (user_id, product_id, viewed_at)
      select ${user.id}, p.id, ${at(v.at)} from products p where p.id = ${v.productId} and p.deleted_at is null
      on conflict (user_id, product_id) do update set viewed_at = greatest(recently_viewed.viewed_at, excluded.viewed_at)`);
    }
    // Oldest first, so the newest guest search ends on top (a millisecond apart keeps the order).
    for (const [i, q] of input.searches.entries())
      await saveSearch(db, user.id, q, new Date(now - (input.searches.length - i)));
    await Promise.all([pruneViews(db, user.id), pruneSearches(db, user.id)]);
    return ok;
  });

type AlertRow = {
  id: string;
  kind: "back_in_stock" | "price_drop";
  target_price_paise: string | null;
  notified_at: Date | null;
  created_at: Date;
  variant_id: string;
  options: Record<string, string>;
  price_paise: string;
  available: number;
  product_id: string;
  slug: string;
  title: string;
  image_key: string | null;
};

const alerts = os.engagement.alerts.use(requireUser).handler(async ({ context: { db, user } }) => {
  const r = await db.execute<AlertRow>(sql`
    select a.id, a.kind, a.target_price_paise, a.notified_at, a.created_at, v.id as variant_id, v.options, v.price_paise,
      greatest(coalesce(i.on_hand - i.reserved, 0), 0)::int as available, p.id as product_id, p.slug, p.title,
      (select storage_key from media where owner_type = 'product' and owner_id = p.id and status = 'ready' order by sort limit 1) as image_key
    from stock_alerts a
    join product_variants v on v.id = a.variant_id
    join products p on p.id = v.product_id
    left join inventory i on i.variant_id = v.id
    where a.user_id = ${user.id} and p.deleted_at is null
    order by a.created_at desc`);
  return r.rows.map((a) => ({
    id: a.id,
    kind: a.kind,
    targetPricePaise: a.target_price_paise == null ? null : Number(a.target_price_paise),
    notifiedAt: a.notified_at ? new Date(a.notified_at).toISOString() : null,
    createdAt: new Date(a.created_at).toISOString(),
    variantId: a.variant_id,
    variantLabel: Object.values(a.options ?? {}).join(" / "),
    pricePaise: Number(a.price_paise),
    available: a.available,
    product: {
      id: a.product_id,
      slug: a.slug,
      title: a.title,
      image: a.image_key ? { key: a.image_key, alt: a.title } : null,
    },
  }));
});

const alertsForProduct = os.engagement.alertsForProduct
  .use(requireUser)
  .handler(async ({ input, context: { db, user } }) => {
    const r = await db.execute<{
      id: string;
      variant_id: string;
      kind: "back_in_stock" | "price_drop";
    }>(sql`
    select a.id, a.variant_id, a.kind from stock_alerts a join product_variants v on v.id = a.variant_id
    where a.user_id = ${user.id} and v.product_id = ${input.productId} and a.notified_at is null`);
    return r.rows.map((a) => ({ id: a.id, variantId: a.variant_id, kind: a.kind }));
  });

const createAlert = os.engagement.createAlert
  .use(requireUser)
  .handler(async ({ input, context: { db, user } }) => {
    const v = await db.execute<{ price_paise: string; available: number }>(sql`
    select v.price_paise, greatest(coalesce(i.on_hand - i.reserved, 0), 0)::int as available
    from product_variants v join products p on p.id = v.product_id left join inventory i on i.variant_id = v.id
    where v.id = ${input.variantId} and v.is_active and v.deleted_at is null and p.status = 'active' and p.deleted_at is null`);
    const variant = v.rows[0];
    if (!variant) throw notFound("Product");
    if (input.kind === "back_in_stock" && variant.available > 0)
      throw badRequest("This item is in stock now. You can buy it straight away.");
    const count = await db.execute<{ n: number }>(
      sql`select count(*)::int as n from stock_alerts where user_id = ${user.id} and notified_at is null`,
    );
    if ((count.rows[0]?.n ?? 0) >= MAX_ALERTS)
      throw badRequest(
        `You can keep up to ${MAX_ALERTS} alerts. Remove one from your account first.`,
      );
    const target = input.kind === "price_drop" ? Number(variant.price_paise) : null;
    // Setting the same alert again re-arms it at today's price.
    const r = await db.execute<{ id: string }>(sql`
    insert into stock_alerts (user_id, variant_id, kind, target_price_paise)
    values (${user.id}, ${input.variantId}, ${input.kind}, ${target})
    on conflict (user_id, variant_id, kind) do update set target_price_paise = excluded.target_price_paise, notified_at = null, created_at = now()
    returning id`);
    return { id: r.rows[0]!.id };
  });

const removeAlert = os.engagement.removeAlert
  .use(requireUser)
  .handler(async ({ input, context: { db, user } }) => {
    const r = await db.execute(
      sql`delete from stock_alerts where id = ${input.id} and user_id = ${user.id} returning id`,
    );
    if (!r.rows[0]) throw notFound("Alert");
    return ok;
  });

// Wishlist ----------------------------------------------------------------------

const MAX_WISHLIST = 200;

const wishlist = os.engagement.wishlist
  .use(requireUser)
  .handler(async ({ input, context: { db, user } }) => {
    const r = await listProducts(db, {
      point: input.point,
      where: [sql`p.id in (select product_id from wishlists where user_id = ${user.id})`],
      relevance: sql`(select extract(epoch from w.created_at) from wishlists w where w.user_id = ${user.id} and w.product_id = p.id)`,
      limit: input.limit,
    });
    return r.items;
  });

const wishlistIds = os.engagement.wishlistIds
  .use(requireUser)
  .handler(async ({ context: { db, user } }) => {
    const r = await db.execute<{ product_id: string }>(sql`
      select w.product_id from wishlists w join products p on p.id = w.product_id
      where w.user_id = ${user.id} and p.deleted_at is null order by w.created_at desc limit ${MAX_WISHLIST}`);
    return r.rows.map((x) => x.product_id);
  });

const addToWishlist = os.engagement.addToWishlist
  .use(requireUser)
  .handler(async ({ input, context: { db, user } }) => {
    const count = await db.execute<{ n: number }>(
      sql`select count(*)::int as n from wishlists where user_id = ${user.id}`,
    );
    if ((count.rows[0]?.n ?? 0) >= MAX_WISHLIST)
      throw badRequest(`Your wishlist can hold up to ${MAX_WISHLIST} items. Remove one first.`);
    const r = await db.execute<{ product_id: string }>(sql`
      insert into wishlists (user_id, product_id)
      select ${user.id}, p.id from products p where p.id = ${input.productId} and p.status = 'active' and p.deleted_at is null
      on conflict (user_id, product_id) do nothing
      returning product_id`);
    if (!r.rows[0]) {
      // Already saved is fine; a missing or hidden product is not.
      const exists = await db.execute(
        sql`select 1 from wishlists where user_id = ${user.id} and product_id = ${input.productId}`,
      );
      if (!exists.rows[0]) throw notFound("Product");
    }
    return ok;
  });

const removeFromWishlist = os.engagement.removeFromWishlist
  .use(requireUser)
  .handler(async ({ input, context: { db, user } }) => {
    await db.execute(
      sql`delete from wishlists where user_id = ${user.id} and product_id = ${input.productId}`,
    );
    return ok;
  });

// Buy again and popular searches ------------------------------------------------------

const buyAgain = os.engagement.buyAgain
  .use(requireUser)
  .handler(async ({ input, context: { db, user } }) => {
    const bought = sql`(select max(so.delivered_at) from order_items oi
      join seller_orders so on so.id = oi.seller_order_id join orders o on o.id = so.order_id
      where o.user_id = ${user.id} and oi.product_id = p.id and so.delivered_at is not null)`;
    const r = await listProducts(db, {
      point: input.point,
      where: [sql`${bought} is not null`],
      relevance: sql`extract(epoch from ${bought})`,
      limit: input.limit,
    });
    return r.items;
  });

/** A query is shown only after this many different people searched it. */
const POPULAR_MIN_PEOPLE = 3;

const popularSearches = os.engagement.popularSearches.handler(async ({ input, context: { db } }) => {
  const r = await db.execute<{ query: string }>(sql`
    select min(query) as query from search_history
    where created_at > now() - interval '30 days' and length(query) between 2 and 40
    group by lower(query)
    having count(distinct user_id) >= ${POPULAR_MIN_PEOPLE}
    order by count(distinct user_id) desc, max(created_at) desc
    limit ${input.limit}`);
  return r.rows.map((x) => x.query);
});

export const engagementRouter = {
  wishlist,
  wishlistIds,
  addToWishlist,
  removeFromWishlist,
  buyAgain,
  popularSearches,
  recordView,
  recentlyViewed,
  productCards,
  clearRecentlyViewed,
  recordSearch,
  searchHistory,
  removeSearch,
  clearSearchHistory,
  mergeGuest,
  alerts,
  alertsForProduct,
  createAlert,
  removeAlert,
};
