/**
 * Demo data for the own store and inventory & warehouse (phase2plan.md 4.18–4.19). Idempotent: run it as often as
 * you like; it only adds what is missing. Dev and staging only.
 *
 *   pnpm --filter @toumun/api seed:own-store
 *
 * - a second stock place ("Tuibong godown") next to the seeded "Main store";
 * - three suppliers (one is seeded by the base seed);
 * - six own-store products with purchase cost, demo photos and Legal Metrology declarations where needed;
 * - their stock arrives through two posted stock-ins from suppliers (so cost, supplier and history are real);
 * - one transfer to the godown (received), one damaged-goods adjustment;
 * - an "opening stock" movement for any own-store variant whose stock predates stock records, so on hand always
 *   equals the sum of movements.
 */
import { sql } from "drizzle-orm";
import { db, type Tx } from "../src/db";
import { averageCost, docNo, moveBetween, moveStock, platformStore } from "../src/modules/admin/stock-moves";

if (process.env.NODE_ENV === "production") throw new Error("Demo seed: not for production");

interface DemoProduct {
  sku: string;
  title: string;
  brand: string;
  category: string;
  photo: string;
  description: string;
  specs: Record<string, string>;
  legal?: Record<string, string>;
  pricePaise: number;
  mrpPaise: number;
  costPaise: number;
  /** Units received in the demo stock-ins. */
  qty: number;
  lowStockAt?: number;
}

const PRODUCTS: DemoProduct[] = [
  {
    sku: "NK-RICE-5KG",
    title: "NEIKart everyday rice, 5 kg",
    brand: "NEIKart Basics",
    category: "rice-grains",
    photo: "rice",
    description: "Clean, short-grain rice from the Manipur valley. Cooks soft and fluffy; good for daily meals.",
    specs: { Weight: "5 kg", Type: "Short grain, parboiled" },
    legal: { packer: "NEIKart, New Lamka, Churachandpur 795128", netQuantity: "5 kg", mfgMonthYear: "Nov 2026", bestBefore: "9 months from packing", consumerCare: "support@neikart.com" },
    pricePaise: 42_000,
    mrpPaise: 46_000,
    costPaise: 34_500,
    qty: 60,
  },
  {
    sku: "NK-MUSTARD-1L",
    title: "Kachi ghani mustard oil, 1 litre",
    brand: "NEIKart Basics",
    category: "oils",
    photo: "mustard-oil",
    description: "Cold-pressed mustard oil with the sharp, fresh taste of a village mill. Bottled for NEIKart.",
    specs: { Volume: "1 litre", Pressing: "Cold pressed (kachi ghani)" },
    legal: { packer: "NEIKart, New Lamka, Churachandpur 795128", netQuantity: "1 litre", mfgMonthYear: "Dec 2026", bestBefore: "12 months from packing", consumerCare: "support@neikart.com" },
    pricePaise: 18_500,
    mrpPaise: 21_000,
    costPaise: 14_800,
    qty: 48,
  },
  {
    sku: "NK-LED-9W",
    title: "9 W LED bulb, cool daylight (pack of 2)",
    brand: "NEIKart Basics",
    category: "lighting",
    photo: "led-bulb",
    description: "Bright 9 watt LED bulbs with a B22 base. Lasts up to 15,000 hours and saves power during load shedding.",
    specs: { Power: "9 W", Base: "B22", Colour: "Cool daylight 6500 K", "In the box": "2 bulbs" },
    pricePaise: 19_900,
    mrpPaise: 29_900,
    costPaise: 11_800,
    qty: 40,
    lowStockAt: 6,
  },
  {
    sku: "NK-NOTEBOOK-6",
    title: "Long notebooks, 172 pages (pack of 6)",
    brand: "NEIKart Basics",
    category: "stationery",
    photo: "notebook",
    description: "Ruled long notebooks for school and office. Thick 58 gsm paper that doesn't bleed.",
    specs: { Pages: "172 per notebook", Ruling: "Single line", "In the pack": "6 notebooks" },
    pricePaise: 27_000,
    mrpPaise: 32_400,
    costPaise: 19_800,
    qty: 30,
  },
  {
    sku: "NK-KETTLE-15",
    title: "Electric kettle, 1.5 litre, steel",
    brand: "NEIKart Basics",
    category: "kitchen",
    photo: "kettle",
    description: "Boils water in about 4 minutes. Auto shut-off and boil-dry protection, cool-touch handle.",
    specs: { Capacity: "1.5 litre", Power: "1500 W", Warranty: "1 year" },
    pricePaise: 89_900,
    mrpPaise: 1_49_900,
    costPaise: 61_000,
    qty: 12,
    lowStockAt: 4,
  },
  {
    sku: "NK-SOAP-4",
    title: "Neem and turmeric bath soap (pack of 4)",
    brand: "NEIKart Basics",
    category: "bath",
    photo: "soap",
    description: "Gentle handmade-style soap with neem and turmeric. 100 g bars.",
    specs: { Weight: "4 × 100 g", "Skin type": "All skin types" },
    legal: { manufacturer: "Northeast Herbals, Guwahati 781001", netQuantity: "400 g (4 × 100 g)", mfgMonthYear: "Oct 2026", bestBefore: "24 months from manufacture", consumerCare: "support@neikart.com" },
    pricePaise: 16_000,
    mrpPaise: 18_000,
    costPaise: 10_400,
    qty: 36,
  },
];

const SUPPLIERS = [
  { name: "Lamka Wholesale Traders", phone: "+91 98620 11221", address: "Tedim Road, New Lamka, Churachandpur 795128", gstin: "14AAKFL3321M1Z2", supplies: "Rice, oil, pulses and other groceries", notes: "Delivers on Tuesdays and Fridays. Pay within 15 days." },
  { name: "Imphal Electricals & Home", phone: "+91 94360 55012", address: "Paona Bazar, Imphal 795001", gstin: "14ABCPE4417Q1ZK", supplies: "LED bulbs, kettles, small appliances", notes: "Ships by Night Super bus; allow 2 days." },
  { name: "Northeast Herbals", phone: "+91 70020 31876", address: "Fancy Bazar, Guwahati 781001", gstin: "18AAGFN9210H1Z8", supplies: "Soap, herbal care, stationery", notes: "Minimum order ₹5,000." },
];

async function adminId(tx: Tx): Promise<string> {
  const r = await tx.execute<{ id: string }>(sql`select id from users where role like '%superadmin%' or role like '%admin%' order by role like '%superadmin%' desc, created_at limit 1`);
  if (!r.rows[0]) throw new Error("No admin user: run the base seed first");
  return r.rows[0].id;
}

async function run() {
  await db.transaction(async (tx) => {
    const store = await platformStore(tx);
    const actor = await adminId(tx);

    // Places ------------------------------------------------------------------------------------------------------
    await tx.execute(sql`
      insert into stock_locations (name, code, address) values ('Tuibong godown', 'TBG', 'Tuibong, Churachandpur 795128')
      on conflict do nothing`);
    const locs = await tx.execute<{ id: string; code: string; is_default: boolean }>(sql`select id, code, is_default from stock_locations`);
    const main = locs.rows.find((l) => l.is_default)!.id;
    const godown = locs.rows.find((l) => l.code === "TBG")!.id;

    // Suppliers ---------------------------------------------------------------------------------------------------
    const supplierIds: Record<string, string> = {};
    for (const s of SUPPLIERS) {
      const found = await tx.execute<{ id: string }>(sql`select id from suppliers where lower(name) = lower(${s.name}) limit 1`);
      if (found.rows[0]) {
        supplierIds[s.name] = found.rows[0].id;
        await tx.execute(sql`
          update suppliers set phone = coalesce(phone, ${s.phone}), address = coalesce(address, ${s.address}), gstin = coalesce(gstin, ${s.gstin}),
            supplies = coalesce(supplies, ${s.supplies}), notes = coalesce(notes, ${s.notes}) where id = ${found.rows[0].id}`);
      } else {
        const r = await tx.execute<{ id: string }>(sql`
          insert into suppliers (name, phone, address, gstin, supplies, notes, created_by)
          values (${s.name}, ${s.phone}, ${s.address}, ${s.gstin}, ${s.supplies}, ${s.notes}, ${actor}) returning id`);
        supplierIds[s.name] = r.rows[0]!.id;
      }
    }

    // Opening stock for rows older than stock records ----------------------------------------------------------------
    const drift = await tx.execute<{ variant_id: string; diff: number; location_id: string }>(sql`
      select i.variant_id, (i.on_hand - coalesce((select sum(m.delta) from inventory_movements m where m.variant_id = i.variant_id), 0))::int as diff, i.location_id
      from inventory i join product_variants v on v.id = i.variant_id join products p on p.id = v.product_id
      where p.store_id = ${store.storeId} and i.location_id is not null`);
    for (const d of drift.rows.filter((x) => x.diff !== 0))
      await tx.execute(sql`
        insert into inventory_movements (variant_id, delta, reason, actor_id, location_id, note)
        values (${d.variant_id}, ${d.diff}, 'restock', ${actor}, ${d.location_id}, 'Opening stock (counted before stock records began)')`);

    // Products ----------------------------------------------------------------------------------------------------
    const variantIds: Record<string, string> = {};
    for (const p of PRODUCTS) {
      const have = await tx.execute<{ id: string }>(sql`
        select v.id from product_variants v join products x on x.id = v.product_id where x.store_id = ${store.storeId} and v.sku = ${p.sku}`);
      if (have.rows[0]) {
        variantIds[p.sku] = have.rows[0].id;
        continue;
      }
      const cat = await tx.execute<{ id: string; default_hsn: string | null; default_gst_rate_bps: number }>(sql`
        select id, default_hsn, default_gst_rate_bps from categories where slug = ${p.category}`);
      const c = cat.rows[0];
      if (!c) throw new Error(`Category ${p.category} is not seeded`);
      const slug = p.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) + "-nk";
      const prod = await tx.execute<{ id: string }>(sql`
        insert into products (store_id, category_id, title, slug, description, brand, hsn_code, gst_rate_bps, status, attrs, legal, country_of_origin)
        values (${store.storeId}, ${c.id}, ${p.title}, ${slug}, ${p.description}, ${p.brand}, ${c.default_hsn}, ${c.default_gst_rate_bps}, 'active',
          ${JSON.stringify(p.specs)}::jsonb, ${JSON.stringify(p.legal ?? {})}::jsonb, 'India')
        returning id`);
      const productId = prod.rows[0]!.id;
      await tx.execute(sql`
        insert into media (owner_type, owner_id, storage_key, mime, sort, alt, status, uploaded_by)
        values ('product', ${productId}, ${`demo/${p.photo}`}, 'image/webp', 0, ${p.title}, 'ready', ${actor})`);
      const v = await tx.execute<{ id: string }>(sql`
        insert into product_variants (product_id, sku, options, mrp_paise, price_paise, sort)
        values (${productId}, ${p.sku}, '{}'::jsonb, ${p.mrpPaise}, ${p.pricePaise}, 0) returning id`);
      const variantId = v.rows[0]!.id;
      await tx.execute(sql`insert into inventory (variant_id, on_hand, reserved, low_stock_at) values (${variantId}, 0, 0, ${p.lowStockAt ?? 5})`);
      await tx.execute(sql`insert into price_history (variant_id, mrp_paise, price_paise, changed_by) values (${variantId}, ${p.mrpPaise}, ${p.pricePaise}, ${actor})`);
      variantIds[p.sku] = variantId;
    }

    // Stock-ins (posted) ------------------------------------------------------------------------------------------
    const bills: { supplier: string; billNo: string; daysAgo: number; skus: string[] }[] = [
      { supplier: "Lamka Wholesale Traders", billNo: "LWT/26-27/1184", daysAgo: 9, skus: ["NK-RICE-5KG", "NK-MUSTARD-1L", "NK-NOTEBOOK-6"] },
      { supplier: "Imphal Electricals & Home", billNo: "IEH-5521", daysAgo: 6, skus: ["NK-LED-9W", "NK-KETTLE-15"] },
      { supplier: "Northeast Herbals", billNo: "NEH/2026/0912", daysAgo: 4, skus: ["NK-SOAP-4"] },
    ];
    for (const b of bills) {
      const exists = await tx.execute(sql`select 1 from stock_receipts where bill_no = ${b.billNo} limit 1`);
      if (exists.rows[0]) continue;
      const supplierId = supplierIds[b.supplier]!;
      const lines = b.skus.map((sku) => ({ p: PRODUCTS.find((x) => x.sku === sku)!, variantId: variantIds[sku]! }));
      const total = lines.reduce((n, l) => n + l.p.qty * l.p.costPaise, 0);
      const no = docNo("SI", new Date(Date.now() - b.daysAgo * 86_400_000));
      const r = await tx.execute<{ id: string }>(sql`
        insert into stock_receipts (receipt_no, supplier_id, location_id, bill_no, bill_date, status, total_cost_paise, created_by, posted_by, posted_at, created_at)
        values (${no}, ${supplierId}, ${main}, ${b.billNo}, (now() - make_interval(days => ${b.daysAgo}))::date, 'posted', ${total}, ${actor}, ${actor},
          now() - make_interval(days => ${b.daysAgo}), now() - make_interval(days => ${b.daysAgo}))
        returning id`);
      const receiptId = r.rows[0]!.id;
      for (const l of lines) {
        await tx.execute(sql`insert into stock_receipt_items (receipt_id, variant_id, qty, unit_cost_paise) values (${receiptId}, ${l.variantId}, ${l.p.qty}, ${l.p.costPaise})`);
        const cur = await tx.execute<{ cost_paise: string | null; on_hand: number }>(sql`
          select v.cost_paise, coalesce(i.on_hand, 0) as on_hand from product_variants v left join inventory i on i.variant_id = v.id where v.id = ${l.variantId}`);
        const before = cur.rows[0]!.cost_paise === null ? null : Number(cur.rows[0]!.cost_paise);
        await moveStock(tx, {
          variantId: l.variantId, delta: l.p.qty, reason: "receive", locationId: main, actorId: actor, supplierId,
          unitCostPaise: l.p.costPaise, note: `Stock-in ${no}`, refType: "stock_receipt", refId: receiptId,
        });
        await tx.execute(sql`update product_variants set cost_paise = ${averageCost(before, cur.rows[0]!.on_hand, l.p.qty, l.p.costPaise)} where id = ${l.variantId}`);
      }
    }

    // A transfer to the godown (received) and a damaged-goods adjustment -------------------------------------------
    const moved = await tx.execute(sql`select 1 from stock_transfers where note = 'Bulk rice and oil to the godown' limit 1`);
    if (!moved.rows[0]) {
      const no = docNo("TR", new Date(Date.now() - 3 * 86_400_000));
      const t = await tx.execute<{ id: string }>(sql`
        insert into stock_transfers (transfer_no, from_location_id, to_location_id, status, note, created_by, sent_by, sent_at, received_by, received_at, created_at)
        values (${no}, ${main}, ${godown}, 'received', 'Bulk rice and oil to the godown', ${actor}, ${actor}, now() - interval '3 days', ${actor}, now() - interval '3 days', now() - interval '3 days')
        returning id`);
      for (const [sku, qty] of [["NK-RICE-5KG", 20], ["NK-MUSTARD-1L", 12]] as const) {
        await tx.execute(sql`insert into stock_transfer_items (transfer_id, variant_id, qty_sent, qty_received) values (${t.rows[0]!.id}, ${variantIds[sku]!}, ${qty}, ${qty})`);
        await moveBetween(tx, { variantId: variantIds[sku]!, fromId: main, toId: godown, qty, actorId: actor, refId: t.rows[0]!.id, note: `Transfer ${no}` });
      }
    }
    const damaged = await tx.execute(sql`select 1 from inventory_movements where note = 'Two bulbs broken in the box when unpacked' limit 1`);
    if (!damaged.rows[0])
      await moveStock(tx, {
        variantId: variantIds["NK-LED-9W"]!, delta: -2, reason: "damaged", locationId: main, actorId: actor,
        note: "Two bulbs broken in the box when unpacked", refType: "adjustment",
      });
  });
  const r = await db.execute<{ n: number; units: number }>(sql`
    select count(*)::int as n, coalesce(sum(i.on_hand), 0)::int as units from inventory i join product_variants v on v.id = i.variant_id
    join products p on p.id = v.product_id join stores st on st.id = p.store_id join sellers se on se.id = st.seller_id where se.is_platform_owned`);
  console.info(`Own store: ${r.rows[0]!.n} variants, ${r.rows[0]!.units} units on hand.`);
}

await run();
process.exit(0);
