/**
 * Deterministic demo seed for local development and staging. Never run in production.
 * Usage: pnpm db:reset (drops everything, migrates, seeds).
 */
import "dotenv/config";
import { sql } from "drizzle-orm";
import { rupees } from "@toumun/utils/money";
import { slugify } from "@toumun/utils/text";
import { createDb } from "../index";
import * as s from "../schema/index";
import { CATEGORIES, LOCALITIES, PINCODES, PRODUCTS, REVIEW_SNIPPETS, STORES, type CategorySeed } from "./data";
import { syncLegalPages } from "./legal-sync";

if (process.env.NODE_ENV === "production") throw new Error("Refusing to seed a production database.");

const db = createDb();
const now = Date.now();
const daysAgo = (d: number) => new Date(now - d * 86_400_000);

// A tiny deterministic PRNG so every developer gets the same data.
let state = 42;
const rand = () => ((state = (state * 1_103_515_245 + 12_345) % 2_147_483_648) / 2_147_483_648);

async function main() {
  console.info("Seeding NEIKart demo data…");

  // Geography -------------------------------------------------------------
  await db.insert(s.pincodes).values(
    PINCODES.map((p) => ({
      pincode: p.pincode,
      locality: p.locality,
      district: "Churachandpur",
      stateCode: "MN",
      stateName: "Manipur",
      centroid: { lng: p.lng, lat: p.lat },
      isServiceable: p.pincode === "795006" || p.pincode === "795128",
      codAllowed: true,
    })),
  );
  await db.insert(s.localities).values(LOCALITIES.map((l) => ({ name: l.name, pincode: l.pincode, point: { lng: l.lng, lat: l.lat }, isExpress: l.express })));

  // People ----------------------------------------------------------------
  const user = (name: string, phone: string, role: string, createdDaysAgo = 200) => ({
    name,
    email: `${phone.replace("+", "")}@phone.toumunbazaar.local`,
    phoneNumber: phone,
    phoneNumberVerified: true,
    role,
    createdAt: daysAgo(createdDaysAgo),
  });
  const [customer] = await db
    .insert(s.users)
    .values(user("Ruth Lalremsiami", "+919800000001", "customer"))
    .returning();
  await db.insert(s.users).values([
    user("Joseph Haokip", "+919800000002", "customer", 3),
    user("Lianmang (rider)", "+919800000200", "rider"),
    user("Platform admin", "+919800000300", "admin,superadmin"),
    // Phase 2 staff roles (packages/auth permissions.ts), one demo account each.
    user("Kim (support)", "+919800000301", "support"),
    user("Thang (finance)", "+919800000302", "finance"),
    user("Nemkim (catalogue)", "+919800000303", "catalog"),
  ]);
  const reviewers = await db
    .insert(s.users)
    .values(REVIEW_SNIPPETS.map((r, i) => user(r.name, `+9198000004${String(i).padStart(2, "0")}`, "customer")))
    .returning({ id: s.users.id });

  await db.insert(s.addresses).values({
    userId: customer!.id,
    label: "Home",
    name: "Ruth Lalremsiami",
    phone: "+919800000001",
    line1: "House 12, Lane 3",
    landmark: "Near Bungmual community hall",
    locality: "Bungmual",
    city: "Churachandpur",
    district: "Churachandpur",
    stateCode: "MN",
    pincode: "795006",
    location: { lng: 93.6955, lat: 24.3458 },
    isDefault: true,
  });

  // Categories (adjacency list + ltree path) ------------------------------
  const categoryIds = new Map<string, { id: string; gstBps: number; hsn?: string; returnDays: number }>();
  async function insertCategory(c: CategorySeed, parent: { id: string; path: string } | null, sort: number) {
    const path = parent ? `${parent.path}.${c.slug.replace(/-/g, "_")}` : c.slug.replace(/-/g, "_");
    const [row] = await db
      .insert(s.categories)
      .values({
        parentId: parent?.id ?? null,
        name: c.name,
        slug: c.slug,
        path,
        depth: path.split(".").length,
        defaultHsn: c.hsn ?? null,
        defaultGstRateBps: c.gstBps,
        returnWindowDays: c.returnDays,
        requiresLegalMetrology: c.legal ?? false,
        isSecondHand: c.isSecondHand ?? false,
        sort,
        imageKey: `categories/${c.slug}`,
      })
      .returning({ id: s.categories.id });
    const key = parent ? `${parent.path.replace(/_/g, "-")}.${c.slug}` : c.slug;
    categoryIds.set(key, { id: row!.id, gstBps: c.gstBps, hsn: c.hsn, returnDays: c.returnDays });
    for (const [i, child] of (c.children ?? []).entries()) await insertCategory(child, { id: row!.id, path }, i);
  }
  for (const [i, c] of CATEGORIES.entries()) await insertCategory(c, null, i);

  // Sellers and stores ------------------------------------------------------
  const storeIds = new Map<string, string>();
  for (const st of STORES) {
    const [owner] = await db.insert(s.users).values(user(st.owner, st.phone, "customer,seller", 400)).returning();
    const [seller] = await db
      .insert(s.sellers)
      .values({
        ownerUserId: owner!.id,
        legalName: st.name,
        displayName: st.name,
        businessType: st.businessType,
        panLast4: String(1000 + Math.floor(rand() * 8999)).slice(-4),
        panHolderName: st.owner,
        gstin: st.gstin,
        gstEnrolmentNo: st.gstin ? null : `EN14${Math.floor(rand() * 1e9)}`,
        status: "active",
        kycStep: 5,
        tdsExempt: st.businessType === "individual",
        approvedAt: daysAgo(300),
      })
      .returning();
    await db.insert(s.sellerMembers).values({ sellerId: seller!.id, userId: owner!.id, role: "owner" });
    await db.insert(s.sellerPayoutAccounts).values({
      sellerId: seller!.id,
      method: "bank",
      holderName: st.owner,
      accountLast4: String(Math.floor(rand() * 9000) + 1000),
      ifsc: "SBIN0001234",
      verifiedAt: daysAgo(300),
      verifiedName: st.owner.toUpperCase(),
    });
    const l = LOCALITIES.find((x) => x.name === st.locality)!;
    const [store] = await db
      .insert(s.stores)
      .values({
        sellerId: seller!.id,
        name: st.name,
        slug: slugify(st.name),
        tagline: st.tagline,
        story: st.story,
        ownerName: st.owner,
        ownerPhotoKey: null,
        phone: st.phone,
        whatsappPhone: st.phone,
        line1: "Main road",
        locality: st.locality,
        city: "Churachandpur",
        district: "Churachandpur",
        stateCode: "MN",
        pincode: l.pincode,
        location: { lng: l.lng + (rand() - 0.5) * 0.004, lat: l.lat + (rand() - 0.5) * 0.004 },
        deliveryMode: "radius",
        deliveryRadiusM: st.radiusKm * 1000,
        deliveryFeePaise: rupees(st.feeRs),
        freeDeliveryAbovePaise: st.freeAboveRs ? rupees(st.freeAboveRs) : null,
        prepMinutes: st.prepMin,
        sinceYear: st.since,
        openingHours: { mon: ["08:00", "19:00"], tue: ["08:00", "19:00"], wed: ["08:00", "19:00"], thu: ["08:00", "19:00"], fri: ["08:00", "19:00"], sat: ["08:00", "17:00"], sun: null },
      })
      .returning();
    storeIds.set(st.key, store!.id);
    await db.insert(s.ledgerAccounts).values({ code: `seller_payable:${seller!.id}`, type: "liability", sellerId: seller!.id });
  }

  // Own store (platform-owned, run by staff — 0% commission, client's "Own store") -----------------
  const [ownStoreOwner] = await db.insert(s.users).values(user("NEIKart Staff", "+919800000500", "admin,seller", 300)).returning();
  const [ownSeller] = await db
    .insert(s.sellers)
    .values({
      ownerUserId: ownStoreOwner!.id,
      legalName: "NEIKart",
      displayName: "NEIKart",
      businessType: "proprietorship",
      panLast4: "0000",
      panHolderName: "NEIKart",
      status: "active",
      kycStep: 5,
      isPlatformOwned: true,
      approvedAt: daysAgo(300),
    })
    .returning();
  await db.insert(s.sellerMembers).values({ sellerId: ownSeller!.id, userId: ownStoreOwner!.id, role: "owner" });
  const ownLocality = LOCALITIES[0]!;
  const [ownStore] = await db
    .insert(s.stores)
    .values({
      sellerId: ownSeller!.id,
      name: "NEIKart",
      slug: "toumun-bazaar",
      tagline: "Run by the NEIKart team",
      story: "Our own store for platform exclusives, bulk buys and items we stand behind directly.",
      ownerName: "NEIKart Staff",
      phone: "+919800000500",
      line1: "New Lamka",
      locality: ownLocality.name,
      city: "Churachandpur",
      district: "Churachandpur",
      stateCode: "MN",
      pincode: ownLocality.pincode,
      location: { lng: ownLocality.lng, lat: ownLocality.lat },
      deliveryMode: "radius",
      deliveryRadiusM: 8000,
      deliveryFeePaise: 0,
      prepMinutes: 20,
      sinceYear: 2026,
      openingHours: { mon: ["08:00", "19:00"], tue: ["08:00", "19:00"], wed: ["08:00", "19:00"], thu: ["08:00", "19:00"], fri: ["08:00", "19:00"], sat: ["08:00", "19:00"], sun: null },
    })
    .returning();
  storeIds.set("toumun-bazaar", ownStore!.id);
  await db.insert(s.ledgerAccounts).values({ code: `seller_payable:${ownSeller!.id}`, type: "liability", sellerId: ownSeller!.id });

  // Products ----------------------------------------------------------------
  const usedSlugs = new Set<string>();
  for (const [index, p] of PRODUCTS.entries()) {
    const cat = categoryIds.get(p.category);
    if (!cat) throw new Error(`Unknown category ${p.category}`);
    let slug = slugify(p.title);
    if (usedSlugs.has(slug)) slug = `${slug}-${index}`;
    usedSlugs.add(slug);
    const [ratingAvg, ratingCount] = p.rating ?? [0, 0];
    const [product] = await db
      .insert(s.products)
      .values({
        storeId: storeIds.get(p.store)!,
        categoryId: cat.id,
        title: p.title,
        slug,
        description: p.description,
        brand: p.brand ?? null,
        hsnCode: cat.hsn ?? null,
        gstRateBps: cat.gstBps,
        countryOfOrigin: p.origin ?? "India",
        legal: p.legal ?? {},
        attrs: p.attrs ?? {},
        highlights: p.highlights,
        status: "active",
        ratingAvg: ratingAvg.toFixed(1),
        ratingCount,
        soldCount: Math.floor(ratingCount * (3 + rand() * 4)),
        createdAt: daysAgo(60 - index),
        condition: p.secondHand?.condition ?? null,
        conditionNote: p.secondHand?.conditionNote ?? null,
        priceWhenNewPaise: p.secondHand ? rupees(p.secondHand.priceWhenNew) : null,
        hasBillAndBox: p.secondHand?.hasBillAndBox ?? false,
        ownershipDeclared: p.secondHand ? true : false,
        madeToOrderDays: p.madeToOrderDays ?? null,
      })
      .returning();

    await db.insert(s.media).values({
      ownerType: "product",
      ownerId: product!.id,
      storageKey: `demo/${p.image}`,
      mime: "image/jpeg",
      alt: p.title,
      status: "ready",
    });

    for (const [vi, v] of p.variants.entries()) {
      const [variant] = await db
        .insert(s.productVariants)
        .values({
          productId: product!.id,
          sku: `${slug.slice(0, 18).toUpperCase()}-${vi + 1}`.replace(/[^A-Z0-9-]/g, ""),
          options: v.label ?? {},
          mrpPaise: rupees(v.mrp),
          pricePaise: rupees(v.price),
          sort: vi,
        })
        .returning();
      await db.insert(s.inventory).values({ variantId: variant!.id, onHand: v.stock });
      const history = [{ variantId: variant!.id, mrpPaise: rupees(v.mrp), pricePaise: rupees(v.previousPrice ?? v.price), createdAt: daysAgo(45) }];
      if (v.previousPrice) history.push({ variantId: variant!.id, mrpPaise: rupees(v.mrp), pricePaise: rupees(v.price), createdAt: daysAgo(4) });
      await db.insert(s.priceHistory).values(history);
    }

    // A few demo reviews per product (marked demo: not tied to an order item).
    const count = Math.min(3, Math.max(1, Math.round(ratingCount / 15)));
    for (let r = 0; r < count; r++) {
      const snippet = REVIEW_SNIPPETS[(index + r) % REVIEW_SNIPPETS.length]!;
      await db.insert(s.reviews).values({
        productId: product!.id,
        userId: reviewers[(index + r) % reviewers.length]!.id,
        authorName: snippet.name,
        rating: snippet.rating,
        body: snippet.body,
        createdAt: daysAgo(3 + r * 9 + (index % 7)),
      });
    }
  }

  // Brands: one row per distinct brand text, linked from products.brand_id.
  await db.execute(sql`
    insert into brands (name, slug)
    select distinct on (lower(brand)) brand, regexp_replace(lower(trim(brand)), '[^a-z0-9]+', '-', 'g')
    from products where brand is not null and trim(brand) <> '' order by lower(brand), brand
    on conflict do nothing`);
  await db.execute(sql`update products p set brand_id = b.id from brands b where lower(b.name) = lower(p.brand) and p.brand_id is null`);

  // A shop's rating is the review-weighted average of its products.
  await db.execute(sql`
    update stores st set rating_avg = agg.avg, rating_count = agg.cnt
    from (
      select store_id, round(sum(rating_avg * rating_count) / nullif(sum(rating_count), 0), 1) as avg, sum(rating_count)::int as cnt
      from products group by store_id
    ) agg
    where agg.store_id = st.id and agg.cnt > 0`);

  // Money, offers, content, settings ----------------------------------------
  await db.insert(s.ledgerAccounts).values([
    { code: "platform_cash", type: "asset" },
    { code: "gateway_clearing", type: "asset" },
    { code: "cod_receivable", type: "asset" },
    { code: "commission_revenue", type: "revenue" },
    { code: "payment_fee_revenue", type: "revenue" },
    { code: "delivery_revenue", type: "revenue" },
    { code: "gst_output", type: "liability" },
    { code: "payment_fee_gst", type: "liability" },
    { code: "tcs_payable", type: "liability" },
    { code: "tds_payable", type: "liability" },
    { code: "customer_refunds", type: "liability" },
    { code: "marketing_expense", type: "expense" },
  ]);
  await db.insert(s.commissionRules).values([
    { scope: "platform", percentBps: 800, note: "Platform default 8%" },
    { scope: "category", categoryPath: "grocery", percentBps: 400, note: "Groceries 4%" },
    { scope: "category", categoryPath: "local.handloom", percentBps: 500, note: "Handloom 5% to support weavers" },
    { scope: "category", categoryPath: "electronics", percentBps: 600, note: "Electronics 6%" },
    { scope: "seller", sellerId: ownSeller!.id, percentBps: 0, priority: 100, note: "Own store: no commission against ourselves" },
  ]);
  await db.insert(s.coupons).values([
    { code: "LAMKA50", title: "₹50 off orders above ₹499", type: "flat", value: rupees(50), minOrderPaise: rupees(499), limitPerUser: 3 },
    { code: "PUAN10", title: "10% off handloom, up to ₹200", type: "percent", value: 1000, maxDiscountPaise: rupees(200), categoryPath: "local", limitPerUser: 2 },
    { code: "FIRSTFREE", title: "Free delivery on your first order", type: "free_delivery", value: 0, firstOrderOnly: true },
  ]);
  await db.insert(s.banners).values([
    { placement: "home_top", title: "Woven in Bungmual", subtitle: "Puan and shawls from family looms, delivered across Lamka.", alt: "A handwoven puan folded on a table", imageKey: null, href: "/c/local/handloom" },
  ]);
  await syncLegalPages(db);
  await db.insert(s.settings).values([
    { key: "cod", value: { enabled: true, maxOrderPaise: 300_000, newAccountDays: 30, maxOpenCodOrdersForNewAccounts: 1, blockAfterRefusals: 2, feePaise: 1_000 } },
    { key: "orders", value: { sellerAcceptMinutes: 30, unpaidCancelMinutes: 15, deliveryOtp: true } },
    { key: "payouts", value: { weekday: 3, minPayoutPaise: 10_000, newSellerHoldDays: 14 } },
    { key: "platform", value: { legalName: "NEIKart (to be confirmed)", grievanceOfficer: "To be appointed", supportPhone: "+91 98000 00000", supportEmail: "help@toumunbazaar.in", address: "Churachandpur, Manipur 795128" } },
  ]);

  // Phase 2 (migration 0016): the owner gets every sale alert by default; a supplier for the own store's stock-in.
  await db.execute(sql`
    insert into sale_alert_recipients (user_id)
    select id from users where ',' || role || ',' like '%,superadmin,%' on conflict (user_id) do nothing`);
  await db.execute(sql`
    insert into suppliers (name, phone, address, supplies)
    select 'Lamka Wholesale Traders', '+919800000600', 'Tedim Road, Churachandpur', 'Rice, dal, oil and household goods'
    where not exists (select 1 from suppliers where name = 'Lamka Wholesale Traders')`);

  const [{ n }] = (await db.execute<{ n: number }>(sql`select count(*)::int as n from products`)).rows as [{ n: number }];
  console.info(`Done: ${STORES.length} shops, ${n} products, ${CATEGORIES.length} top-level categories.`);
  console.info("Demo logins (OTP is printed in the API console in development):");
  console.info("  customer +91 98000 00001 · seller +91 98000 00101 · rider +91 98000 00200 · admin +91 98000 00300");
  console.info("  staff: support +91 98000 00301 · finance +91 98000 00302 · catalogue +91 98000 00303");
}

try {
  await main();
} finally {
  await db.$client.end();
}
