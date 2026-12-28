/**
 * Development only: demo data for admin Marketing and Website (phase2plan.md 4.9, 4.10): coupons with limits, a
 * platform-funded special offer, a scheduled and a finished advert, a collection, and help articles for customers
 * and sellers. Safe to run again: rows are matched by code, title or slug and left alone when they already exist
 * (the team may have changed them). Leaves the homepage layout and the home banners exactly as they are.
 *
 *   pnpm --filter @toumun/api marketing:demo
 */
import { sql } from "drizzle-orm";
import { db } from "../src/db";
import { env } from "../src/env";

if (env.NODE_ENV === "production") {
  console.error("marketing:demo is for development only.");
  process.exit(1);
}

const rupees = (n: number) => n * 100;
const one = async <T>(q: ReturnType<typeof sql>) => (await db.execute(q)).rows[0] as T | undefined;

const owner = await one<{ id: string }>(sql`select id from users where ',' || role || ',' like '%,superadmin,%' order by created_at limit 1`);
const by = owner?.id ?? null;
const store = (name: string) => one<{ id: string; seller_id: string }>(sql`select id, seller_id from stores where name = ${name} and deleted_at is null limit 1`);
const product = (title: string) =>
  one<{ id: string }>(sql`
    select p.id from products p join stores s on s.id = p.store_id
    where p.title ilike ${title} and p.deleted_at is null and s.name not like 'E2E%' order by p.created_at limit 1`);

// Coupons -------------------------------------------------------------------------------------------------------
const zuali = await store("Zuali Weaves");
const coupons = [
  {
    code: "WELCOME100",
    title: "₹100 off your first order above ₹799",
    type: "flat",
    value: rupees(100),
    max: null,
    min: rupees(799),
    fundedBy: "platform",
    storeId: null,
    category: null,
    firstOrder: true,
    total: 500,
    perUser: 1,
    perPhone: 1,
    perDevice: 1,
    days: 60,
  },
  {
    code: "ZUALI15",
    title: "15% off at Zuali Weaves, up to ₹300",
    type: "percent",
    value: 1500,
    max: rupees(300),
    min: rupees(999),
    fundedBy: "seller",
    storeId: zuali?.id ?? null,
    category: null,
    firstOrder: false,
    total: 100,
    perUser: 2,
    perPhone: 2,
    perDevice: 2,
    days: 30,
  },
  {
    code: "XMAS2026",
    title: "Christmas: free delivery above ₹299",
    type: "free_delivery",
    value: 0,
    max: null,
    min: rupees(299),
    fundedBy: "platform",
    storeId: null,
    category: null,
    firstOrder: false,
    total: null,
    perUser: 3,
    perPhone: 3,
    perDevice: null,
    days: 10,
  },
] as const;
for (const c of coupons) {
  if (c.fundedBy === "seller" && !c.storeId) continue;
  await db.execute(sql`
    insert into coupons (code, title, type, value, max_discount_paise, min_order_paise, funded_by, store_id, category_path,
      first_order_only, limit_total, limit_per_user, limit_per_phone, limit_per_device, valid_from, valid_to, is_active, created_by)
    values (${c.code}, ${c.title}, ${c.type}, ${c.value}, ${c.max}, ${c.min}, ${c.fundedBy}, ${c.storeId}, ${c.category},
      ${c.firstOrder}, ${c.total}, ${c.perUser}, ${c.perPhone}, ${c.perDevice}, now() - interval '1 day',
      now() + make_interval(days => ${c.days}), true, ${by})
    on conflict (code) do nothing`);
}
// The phase 1 codes get the new per-phone limit (one person, one phone), only if nobody set one yet.
await db.execute(sql`update coupons set limit_per_phone = limit_per_user where code in ('LAMKA50', 'PUAN10', 'FIRSTFREE') and limit_per_phone is null`);

// Special offer (platform-funded) ------------------------------------------------------------------------------
if (!(await one(sql`select 1 from special_offers where title = 'Bamboo week'`))) {
  const ids = (await Promise.all([product("Bamboo storage basket%"), product("Handloom tote bag%")])).filter(Boolean) as { id: string }[];
  if (ids.length) {
    const offer = await one<{ id: string }>(sql`
      insert into special_offers (title, kind, value, max_discount_paise, starts_at, ends_at, status, created_by)
      values ('Bamboo week', 'percent', 1000, ${rupees(150)}, now() - interval '1 hour', now() + interval '14 days', 'active', ${by})
      returning id`);
    for (const p of ids)
      await db.execute(sql`insert into special_offer_products (offer_id, product_id) values (${offer!.id}, ${p.id}) on conflict do nothing`);
  }
}

// Adverts: one booked for later, one finished with its counts (neither changes today's home page) ---------------
const shawl = await product("Woven shawl%");
const lalmuanpuii = await store("Lalmuanpuii Store");
if (shawl && !(await one(sql`select 1 from ad_placements where title = 'Zuali shawls, New Year week'`)))
  await db.execute(sql`
    insert into ad_placements (kind, title, placement, product_id, seller_id, starts_at, ends_at, price_paise, status, notes, created_by)
    values ('featured_product', 'Zuali shawls, New Year week', 'home_products', ${shawl.id}, ${zuali?.seller_id ?? null},
      date_trunc('day', now()) + interval '6 days', date_trunc('day', now()) + interval '13 days', ${rupees(1500)}, 'scheduled',
      'Agreed by phone with the owner; paid by UPI.', ${by})`);
if (lalmuanpuii && !(await one(sql`select 1 from ad_placements where title = 'Lalmuanpuii Store, December'`)))
  await db.execute(sql`
    insert into ad_placements (kind, title, placement, seller_id, starts_at, ends_at, price_paise, status, views, clicks, notes, created_by)
    values ('featured_seller', 'Lalmuanpuii Store, December', 'home_shops', ${lalmuanpuii.seller_id},
      now() - interval '20 days', now() - interval '6 days', ${rupees(1000)}, 'ended', 3412, 187, 'First advert, introductory price.', ${by})`);

// Collection -----------------------------------------------------------------------------------------------------
if (!(await one(sql`select 1 from collections where slug = 'christmas-in-lamka'`))) {
  const col = await one<{ id: string }>(sql`
    insert into collections (title, slug, description, is_active, starts_at, ends_at, created_by)
    values ('Christmas in Lamka', 'christmas-in-lamka', 'Gifts made in Lamka: puan, shawls, bamboo and pantry treats.', true,
      now() - interval '1 day', now() + interval '20 days', ${by})
    returning id`);
  const picks = ["Handwoven puan%", "Woven shawl%", "Handloom tote bag%", "Bamboo storage basket%", "Dried king chilli%", "Sticky rice%"];
  let sort = 0;
  for (const t of picks) {
    const p = await product(t);
    if (p) await db.execute(sql`insert into collection_items (collection_id, product_id, sort) values (${col!.id}, ${p.id}, ${sort++}) on conflict do nothing`);
  }
}

// Help articles ----------------------------------------------------------------------------------------------------
const ARTICLES: { audience: "customer" | "seller"; slug: string; category: string; title: string; body: string }[] = [
  {
    audience: "customer",
    slug: "when-will-my-order-arrive",
    category: "Orders and delivery",
    title: "When will my order arrive?",
    body: "Every shop shows a delivery time before you order, worked out from how long the shop takes to pack and how far you are.\n\n- Orders placed before 5 pm usually arrive the same day.\n- Orders placed after 5 pm arrive the next morning.\n\nYou can follow your rider on the map from **Orders** once the shop hands over your parcel.",
  },
  {
    audience: "customer",
    slug: "change-delivery-address",
    category: "Orders and delivery",
    title: "Can I change the delivery address after ordering?",
    body: "Yes, until the shop starts packing. Open the order in [Orders](/orders) and choose **Change address**.\n\nAfter packing starts, ask the shop or [report a problem](/help#report) and we will help.",
  },
  {
    audience: "customer",
    slug: "cash-on-delivery",
    category: "Payments and refunds",
    title: "Can I pay cash on delivery?",
    body: "Cash on delivery is available on most orders up to ₹3,000. New accounts can have one cash order open at a time.\n\nPlease keep the exact amount ready; riders may not carry change.",
  },
  {
    audience: "customer",
    slug: "refund-time",
    category: "Payments and refunds",
    title: "How long does a refund take?",
    body: "Once a return or cancellation is approved:\n\n- UPI and wallets: usually within 1 working day.\n- Cards and net banking: 5 to 7 working days, depending on your bank.\n\nSee [Returns and refunds](/legal/returns) for the full policy.",
  },
  {
    audience: "customer",
    slug: "use-a-coupon",
    category: "Payments and refunds",
    title: "How do I use a coupon code?",
    body: "Type the code in **Coupon** at checkout and choose **Apply**. The discount shows before you pay.\n\nEach code has its own rules, such as a minimum order or first order only. If a code doesn't apply, checkout tells you why.",
  },
  {
    audience: "customer",
    slug: "delete-my-account",
    category: "Your account",
    title: "How do I delete my account?",
    body: "Go to **Account → Settings → Delete account**. We keep order and tax records for as long as the law requires and remove the rest.\n\nRead our [Privacy policy](/legal/privacy) for details.",
  },
  {
    audience: "seller",
    slug: "when-do-i-get-paid",
    category: "Getting paid",
    title: "When do I get paid?",
    body: "Payouts go to your bank account every **Wednesday** for orders delivered and past the return window.\n\nNew shops have a 14-day hold on their first payouts. You can see every amount in **Earnings**.",
  },
  {
    audience: "seller",
    slug: "commission-and-fees",
    category: "Getting paid",
    title: "What does NEIKart charge?",
    body: "A commission on each item sold, shown on every order before you accept it. Handloom is 5%, groceries 4%, electronics 6% and most other items 8%.\n\nThere is no monthly fee and no listing fee.",
  },
  {
    audience: "seller",
    slug: "accept-orders-in-time",
    category: "Orders",
    title: "How fast do I need to accept an order?",
    body: "Accept or decline within **30 minutes**. Orders not accepted in time are cancelled and the customer is refunded.\n\nTurn on order sounds in **Settings** so you never miss one.",
  },
  {
    audience: "seller",
    slug: "good-product-photos",
    category: "Listing products",
    title: "Tips for good product photos",
    body: "- Use daylight near a window; avoid flash.\n- Fill the frame with the product on a plain background.\n- Add 3 to 5 photos: front, back, close-up of the weave or label, and one in use.\n\nPhotos at least 1200 pixels wide look sharp on every screen.",
  },
];
let sort = 0;
for (const a of ARTICLES) {
  await db.execute(sql`
    insert into help_articles (slug, audience, title, body_md, category, sort, is_published, published_at, updated_by)
    values (${a.slug}, ${a.audience}, ${a.title}, ${a.body}, ${a.category}, ${sort++}, true, now(), ${by})
    on conflict (audience, slug) do nothing`);
}

const counts = (
  await db.execute<{ coupons: number; offers: number; ads: number; collections: number; articles: number }>(sql`
    select (select count(*)::int from coupons) as coupons, (select count(*)::int from special_offers) as offers,
      (select count(*)::int from ad_placements) as ads, (select count(*)::int from collections) as collections,
      (select count(*)::int from help_articles) as articles`)
).rows[0]!;
console.info(
  `Marketing demo ready: ${counts.coupons} coupons, ${counts.offers} special offers, ${counts.ads} adverts, ${counts.collections} collections, ${counts.articles} help articles.`,
);
await db.$client.end();
