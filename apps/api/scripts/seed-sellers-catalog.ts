/**
 * Demo data for the seller approval queue and the product approval queue (phase2plan.md 4.2–4.3). Idempotent: run
 * it as often as you like; it only adds what is missing. Dev and staging only.
 *
 *   pnpm --filter @toumun/api seed:sellers-catalog
 *
 * Sellers (each keyed by its owner's phone, +91 70000 410xx):
 * - two applications waiting for review (papers, terms accepted, one with a GSTIN, one with a GST enrolment number);
 * - one sent back for corrections (unclear PAN photo);
 * - one registered by staff that waits for the shopkeeper to accept the terms.
 * Products (each keyed by its slug, prefixed "demo-review-"):
 * - a change waiting on a live tea listing (new title and description; the approved version stays on sale);
 * - a new second-hand phone bundle with condition, IMEI and ownership declaration;
 * - a new listing whose words match a prohibited keyword ("replica"), so it shows as flagged.
 * Papers are generated images clearly marked "DEMO"; they go to private KYC storage like real uploads.
 * Also removes seeded near-duplicate prohibited keywords left by older databases (dedupeProhibited below).
 */
import { createHash, randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import sharp from "sharp";
import { db, type Tx } from "../src/db";
import { putObject } from "../src/lib/storage";
import { gstinValid } from "../src/modules/admin/seller-admin";
import { sellerTermsVersion } from "../src/modules/onboarding/router";

if (process.env.NODE_ENV === "production") throw new Error("Demo seed: not for production");

type DocType = "pan" | "gst_certificate" | "shop_photo" | "owner_photo" | "address_proof" | "fssai";

interface DemoSeller {
  phone: string;
  owner: string;
  legalName: string;
  displayName: string;
  businessType: "individual" | "proprietorship" | "partnership" | "company";
  pan: string;
  /** GSTIN body without its check digit (14 chars); the check digit is worked out here. */
  gstinBase?: string;
  gstEnrolmentNo?: string;
  shop: { name: string; tagline: string; line1: string; locality: string; radiusM: number; prepMinutes: number };
  payout: { method: "upi"; upiId: string } | { method: "bank"; last4: string; ifsc: string };
  status: "kyc_pending" | "needs_changes" | "draft";
  termsAccepted: boolean;
  registeredByStaff?: boolean;
  docs: DocType[];
  /** needs_changes: what the seller was told, and which paper was sent back. */
  reviewNote?: string;
  rejectedDoc?: DocType;
  /** How long ago the application was sent (oldest first in the queue). */
  hoursAgo: number;
}

const SELLERS: DemoSeller[] = [
  {
    phone: "+917000041001",
    owner: "Lianmuansang Tonsing",
    legalName: "Lianmuan Tailoring House",
    displayName: "Lianmuan Tailoring",
    businessType: "proprietorship",
    pan: "BQKPT4821L",
    gstEnrolmentNo: "141234567890123",
    shop: {
      name: "Lianmuan Tailoring",
      tagline: "Puan stitching, school uniforms and alterations",
      line1: "Shop 4, Tedim Road, near IB Junction",
      locality: "New Lamka",
      radiusM: 4000,
      prepMinutes: 60,
    },
    payout: { method: "upi", upiId: "lianmuan.tailor@okaxis" },
    status: "kyc_pending",
    termsAccepted: true,
    docs: ["pan", "shop_photo", "owner_photo", "address_proof"],
    hoursAgo: 52,
  },
  {
    phone: "+917000041002",
    owner: "Thangminlen Guite",
    legalName: "Zogam Hardware and Paints",
    displayName: "Zogam Hardware & Paints",
    businessType: "proprietorship",
    pan: "CHMPG7315K",
    gstinBase: "14CHMPG7315K1Z",
    shop: {
      name: "Zogam Hardware & Paints",
      tagline: "Paint, pipes, cement and tools",
      line1: "Thanlon Road, opposite Zenhang Church",
      locality: "Zenhang Lamka",
      radiusM: 6000,
      prepMinutes: 45,
    },
    payout: { method: "bank", last4: "4417", ifsc: "SBIN0002085" },
    status: "kyc_pending",
    termsAccepted: true,
    docs: ["pan", "gst_certificate", "shop_photo", "owner_photo", "address_proof"],
    hoursAgo: 7,
  },
  {
    phone: "+917000041003",
    owner: "Hatneikim Vaiphei",
    legalName: "Khuga Valley Organics",
    displayName: "Khuga Valley Organics",
    businessType: "individual",
    pan: "DVRPV2093M",
    shop: {
      name: "Khuga Valley Organics",
      tagline: "Organic vegetables, black rice and wild honey from Khuga",
      line1: "Near Rengkai Bridge, Rengkai",
      locality: "Rengkai",
      radiusM: 5000,
      prepMinutes: 30,
    },
    payout: { method: "upi", upiId: "khugaorganics@oksbi" },
    status: "needs_changes",
    termsAccepted: true,
    docs: ["pan", "shop_photo", "owner_photo", "address_proof", "fssai"],
    reviewNote:
      "The PAN photo is blurred or cut off. Please send a clear photo of the whole card, with all four corners visible.",
    rejectedDoc: "pan",
    hoursAgo: 30,
  },
  {
    phone: "+917000041004",
    owner: "Lalremruata Hmar",
    legalName: "Vaiphei Mobile Care",
    displayName: "Vaiphei Mobile Care",
    businessType: "individual",
    pan: "EFLPH6650D",
    shop: {
      name: "Vaiphei Mobile Care",
      tagline: "Phone repairs, covers and chargers",
      line1: "Shop 2, Mission Compound main road",
      locality: "Mission Compound",
      radiusM: 3000,
      prepMinutes: 20,
    },
    payout: { method: "upi", upiId: "vaipheimobile@okicici" },
    status: "draft",
    termsAccepted: false,
    registeredByStaff: true,
    docs: ["pan", "shop_photo", "owner_photo"],
    hoursAgo: 3,
  },
];

const DOC_LABEL: Record<DocType, string> = {
  pan: "PAN card",
  gst_certificate: "GST registration certificate",
  shop_photo: "Shop front photo",
  owner_photo: "Owner photo",
  address_proof: "Address proof",
  fssai: "FSSAI registration",
};

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** A clearly fake paper: a card with the document name, the business and a large DEMO stamp. */
async function demoPaper(type: DocType, s: DemoSeller): Promise<Buffer> {
  const portrait = type === "owner_photo";
  const [w, h] = portrait ? [600, 760] : type === "shop_photo" ? [1200, 800] : [1000, 640];
  const lines = [DOC_LABEL[type], s.legalName, type === "pan" ? `PAN ••••••${s.pan.slice(6)}` : s.owner, s.shop.line1];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">
    <rect width="100%" height="100%" fill="#eef2f8"/>
    <rect x="24" y="24" width="${w - 48}" height="${h - 48}" rx="18" fill="#ffffff" stroke="#022A6D" stroke-width="4"/>
    ${lines
      .map(
        (t, i) =>
          `<text x="60" y="${110 + i * 64}" font-family="Helvetica, Arial, sans-serif" font-size="${i === 0 ? 40 : 30}" font-weight="${i === 0 ? 700 : 400}" fill="#022A6D">${esc(t)}</text>`,
      )
      .join("")}
    <text x="${w / 2}" y="${h - 90}" text-anchor="middle" font-family="Helvetica, Arial, sans-serif" font-size="${portrait ? 72 : 96}" font-weight="700" fill="#c2410c" opacity="0.35" transform="rotate(-12 ${w / 2} ${h - 110})">DEMO · NOT REAL</text>
  </svg>`;
  return sharp(Buffer.from(svg)).webp({ quality: 80 }).toBuffer();
}

async function addSeller(tx: Tx, s: DemoSeller, staffId: string | null, termsVersion: string): Promise<boolean> {
  const has = await tx.execute(
    sql`select 1 from sellers se join users u on u.id = se.owner_user_id where u.phone_number = ${s.phone}`,
  );
  if (has.rows[0]) return false;
  const loc = await tx.execute<{ id: string; name: string; pincode: string; district: string; state_code: string }>(sql`
    select l.id, l.name, l.pincode, p.district, p.state_code from localities l join pincodes p on p.pincode = l.pincode
    where l.name = ${s.shop.locality} and p.is_serviceable limit 1`);
  const l = loc.rows[0];
  if (!l) throw new Error(`Demo seed: locality ${s.shop.locality} is missing; run the base seed first`);

  const email = `${s.phone.replace(/\D/g, "")}@phone.toumunbazaar.invalid`;
  const u = await tx.execute<{ id: string }>(sql`
    insert into users (name, email, phone_number, phone_number_verified, role)
    values (${s.owner}, ${email}, ${s.phone}, ${!s.registeredByStaff}, 'customer')
    on conflict (email) do update set name = excluded.name returning id`);
  const ownerId = u.rows[0]!.id;
  if (s.termsAccepted)
    await tx.execute(sql`
      insert into consents (user_id, purpose, notice_version, channel) values (${ownerId}, 'seller_terms', ${termsVersion}, 'web')`);

  let gstin: string | null = null;
  if (s.gstinBase)
    for (const c of "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ")
      if (gstinValid(s.gstinBase + c)) {
        gstin = s.gstinBase + c;
        break;
      }
  const at = sql`now() - make_interval(hours => ${s.hoursAgo})`;
  const se = await tx.execute<{ id: string }>(sql`
    insert into sellers (owner_user_id, legal_name, display_name, business_type, pan_last4, pan_holder_name, gstin, gst_enrolment_no,
      contact_email, status, kyc_step, review_note, registered_by, created_at, updated_at)
    values (${ownerId}, ${s.legalName}, ${s.displayName}, ${s.businessType}, ${s.pan.slice(6)}, ${s.owner.toUpperCase()}, ${gstin},
      ${s.gstEnrolmentNo ?? null}, null, ${s.status}, ${s.status === "draft" ? 4 : 5}, ${s.reviewNote ?? null},
      ${s.registeredByStaff ? staffId : null}, ${at} - interval '1 day', ${at})
    returning id`);
  const sellerId = se.rows[0]!.id;
  await tx.execute(sql`insert into seller_members (seller_id, user_id, role) values (${sellerId}, ${ownerId}, 'owner')`);

  const base = s.shop.name.toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const taken = await tx.execute<{ slug: string }>(sql`select slug from stores where slug = ${base} or slug like ${`${base}-%`}`);
  const used = new Set(taken.rows.map((x) => x.slug));
  let slug = base;
  for (let i = 2; used.has(slug); i++) slug = `${base}-${i}`;
  const hours = { mon: ["09:00", "19:00"], tue: ["09:00", "19:00"], wed: ["09:00", "19:00"], thu: ["09:00", "19:00"], fri: ["09:00", "19:00"], sat: ["09:00", "17:00"], sun: null };
  await tx.execute(sql`
    insert into stores (seller_id, name, slug, tagline, owner_name, phone, line1, locality, city, district, state_code, pincode, location,
      delivery_radius_m, prep_minutes, opening_hours, is_open)
    values (${sellerId}, ${s.shop.name}, ${slug}, ${s.shop.tagline}, ${s.owner}, ${s.phone}, ${s.shop.line1}, ${l.name}, ${l.district},
      ${l.district}, ${l.state_code}, ${l.pincode}, (select point from localities where id = ${l.id}), ${s.shop.radiusM},
      ${s.shop.prepMinutes}, ${JSON.stringify(hours)}::jsonb, true)`);
  if (s.payout.method === "bank")
    await tx.execute(sql`
      insert into seller_payout_accounts (seller_id, method, holder_name, account_last4, ifsc, is_primary)
      values (${sellerId}, 'bank', ${s.owner}, ${s.payout.last4}, ${s.payout.ifsc}, true)`);
  else
    await tx.execute(sql`
      insert into seller_payout_accounts (seller_id, method, holder_name, upi_id, is_primary)
      values (${sellerId}, 'upi', ${s.owner}, ${s.payout.upiId}, true)`);

  for (const type of s.docs) {
    const body = await demoPaper(type, s);
    const key = `${sellerId}/${randomUUID()}.webp`;
    await putObject("kyc", key, body, "image/webp");
    const rejected = s.rejectedDoc === type;
    await tx.execute(sql`
      insert into seller_kyc_documents (seller_id, doc_type, storage_key, sha256, status, reject_reason, reviewed_by, reviewed_at, created_at)
      values (${sellerId}, ${type}, ${key}, ${createHash("sha256").update(body).digest("hex")}, ${rejected ? "rejected" : "pending"},
        ${rejected ? s.reviewNote! : null}, ${rejected ? staffId : null}, ${rejected ? sql`now()` : null}, ${at})`);
  }
  if (s.registeredByStaff)
    await tx.execute(sql`
      insert into notifications (user_id, channel, template_code, title, body, href, status)
      values (${ownerId}, 'inapp', 'admin.decision', 'NEIKart started your shop application',
        ${`NEIKart staff filled in your shop details for “${s.shop.name}”. Check them, accept the seller terms and send the application.`},
        '/onboarding', 'sent')`);
  return true;
}

// Products -----------------------------------------------------------------------------------------------------------

/** The 15th digit that makes an IMEI pass the Luhn check. */
function imeiWithCheck(body14: string): string {
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    let d = Number(body14[i]);
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return body14 + String((10 - (sum % 10)) % 10);
}

interface NewListing {
  slug: string;
  /** Copy store, variants' shape and price from this live product (matched by title). */
  from: string;
  category: string;
  title: string;
  brand: string | null;
  description: string;
  photos: string[];
  pricePaise: number;
  mrpPaise: number;
  onHand: number;
  secondHand?: { condition: string; note: string; whenNew: number; billAndBox: boolean; age: string; warranty: string; imei: string };
}

const LISTINGS: NewListing[] = [
  {
    slug: "demo-review-used-phone-bundle",
    from: "Used smartphone, 4 GB RAM, 64 GB",
    category: "mobiles-electronics",
    title: "Used smartphone, 6 GB / 128 GB, with earphones and power bank",
    brand: null,
    description:
      "Two years old, always used with a cover and screen guard. Battery lasts a full day. Comes with the original earphones and a 20000 mAh power bank.",
    photos: ["demo/phone", "demo/earbuds", "demo/powerbank"],
    pricePaise: 7_499_00,
    mrpPaise: 7_499_00,
    onHand: 1,
    secondHand: {
      condition: "good",
      note: "Small scratch on the back near the camera. Screen has no cracks. Charging port works; fingerprint reader is slow sometimes.",
      whenNew: 15_999_00,
      billAndBox: true,
      age: "about 2 years",
      warranty: "",
      imei: imeiWithCheck("35693812047152"),
    },
  },
  {
    slug: "demo-review-replica-sports-watch",
    from: "Denim jacket",
    category: "men",
    title: "Replica sports watch, black dial",
    brand: "Chrono Star",
    description: "Looks like a premium brand at a fraction of the price. Steel strap, water resistant for hand washing.",
    photos: ["demo/jacket"],
    pricePaise: 899_00,
    mrpPaise: 1_499_00,
    onHand: 6,
  },
];

async function addListing(tx: Tx, n: NewListing): Promise<boolean> {
  const has = await tx.execute(sql`select 1 from products where slug = ${n.slug}`);
  if (has.rows[0]) return false;
  const src = await tx.execute<{ id: string; store_id: string; owner: string }>(sql`
    select p.id, p.store_id, se.owner_user_id as owner from products p join stores st on st.id = p.store_id join sellers se on se.id = st.seller_id
    where p.title = ${n.from} and p.deleted_at is null order by p.created_at limit 1`);
  const cat = await tx.execute<{ id: string; default_hsn: string | null; default_gst_rate_bps: number }>(
    sql`select id, default_hsn, default_gst_rate_bps from categories where slug = ${n.category}`,
  );
  if (!src.rows[0] || !cat.rows[0]) {
    console.warn(`  skipped ${n.slug}: base product or category missing`);
    return false;
  }
  const s = src.rows[0];
  const c = cat.rows[0];
  const sh = n.secondHand;
  const p = await tx.execute<{ id: string }>(sql`
    insert into products (store_id, category_id, title, slug, description, brand, hsn_code, gst_rate_bps, status, condition, condition_note,
      price_when_new_paise, has_bill_and_box, ownership_declared, used_age, warranty_left, imei, created_at, updated_at)
    values (${s.store_id}, ${c.id}, ${n.title}, ${n.slug}, ${n.description}, ${n.brand}, ${c.default_hsn}, ${c.default_gst_rate_bps}, 'pending_review',
      ${sh?.condition ?? null}, ${sh?.note ?? null}, ${sh?.whenNew ?? null}, ${sh?.billAndBox ?? false}, ${Boolean(sh)}, ${sh?.age || null},
      ${sh?.warranty || null}, ${sh?.imei ?? null}, now() - interval '20 hours', now() - interval '20 hours')
    returning id`);
  const id = p.rows[0]!.id;
  for (const [i, key] of n.photos.entries())
    await tx.execute(sql`
      insert into media (owner_type, owner_id, uploaded_by, storage_key, mime, alt, status, sort)
      values ('product', ${id}, ${s.owner}, ${key}, 'image/webp', ${n.title}, 'ready', ${i})`);
  const v = await tx.execute<{ id: string }>(sql`
    insert into product_variants (product_id, sku, options, mrp_paise, price_paise)
    values (${id}, ${`DR-${n.slug.slice(12, 30).toUpperCase()}`}, '{}'::jsonb, ${n.mrpPaise}, ${n.pricePaise}) returning id`);
  await tx.execute(sql`insert into inventory (variant_id, on_hand) values (${v.rows[0]!.id}, ${n.onHand})`);
  return true;
}

/** A waiting change on a live listing: the seller rewrote the title and description. */
async function addPendingChange(tx: Tx): Promise<boolean> {
  const r = await tx.execute<{ id: string; category_id: string; brand: string | null; owner: string; pending: unknown }>(sql`
    select p.id, p.category_id, p.brand, se.owner_user_id as owner, p.pending_changes as pending
    from products p join stores st on st.id = p.store_id join sellers se on se.id = st.seller_id
    where p.title in ('Hill orthodox tea, loose leaf', 'Hill orthodox tea, first flush, 250 g') and p.status = 'active' and p.deleted_at is null
    limit 1`);
  const p = r.rows[0];
  if (!p || p.pending) return false;
  const imgs = await tx.execute<{ storage_key: string }>(
    sql`select storage_key from media where owner_type = 'product' and owner_id = ${p.id} order by sort`,
  );
  const change = {
    title: "Hill orthodox tea, first flush, 250 g",
    categoryId: p.category_id,
    description:
      "Spring first-flush leaves from small gardens in the Churachandpur hills, rolled and dried by hand. Light, flowery cup; brew 3 minutes and drink without milk.",
    brand: p.brand ?? "",
    imageKeys: imgs.rows.map((x) => x.storage_key),
    uploadedBy: p.owner,
  };
  await tx.execute(sql`
    update products set pending_changes = ${JSON.stringify(change)}::jsonb, updated_at = now() - interval '5 hours' where id = ${p.id}`);
  return true;
}

/**
 * Databases set up before 25 Dec had near-duplicate seeded keywords (helmet/helmets, medicine/medicines, sim card/simcard,
 * undergarment/undergarments). Matching now covers plurals and spacing (admin/catalog.ts keywordRegex), so one entry is
 * enough: the extra seeded ones are removed. Only the product lists ('all', 'second_hand') and only seeded rows
 * (created_by null); staff-added words and the review-moderation list (scope 'review') are never touched. Idempotent.
 */
async function dedupeProhibited(): Promise<string[]> {
  const r = await db.execute<{ keyword: string; scope: string }>(sql`
    with k as (
      select id, scope, keyword::text as kw, created_by,
        regexp_replace(lower(case when length(keyword) > 4 and keyword ~* '[^s]s$' then left(keyword::text, -1) else keyword::text end),
          '[[:space:]-]+', '', 'g') as key
      from prohibited_keywords where scope in ('all', 'second_hand')),
    ranked as (
      select id, created_by,
        row_number() over (partition by scope, key order by (created_by is not null) desc, (kw ~ '[[:space:]-]') desc, length(kw), kw) as rn
      from k)
    delete from prohibited_keywords p using ranked r
    where p.id = r.id and r.rn > 1 and r.created_by is null and p.scope in ('all', 'second_hand')
    returning p.keyword::text as keyword, p.scope`);
  return r.rows.map((x) => `${x.keyword} (${x.scope})`);
}

async function main() {
  const removed = await dedupeProhibited();
  if (removed.length) console.info(`Prohibited list: removed seeded near-duplicates ${removed.join(", ")}.`);
  const termsVersion = await sellerTermsVersion(db);
  const staff = await db.execute<{ id: string }>(
    sql`select id from users where role ~ '(^|,)(superadmin|admin)(,|$)' order by created_at limit 1`,
  );
  const staffId = staff.rows[0]?.id ?? null;
  let sellers = 0;
  let products = 0;
  for (const s of SELLERS) if (await db.transaction((tx) => addSeller(tx, s, staffId, termsVersion))) sellers++;
  for (const n of LISTINGS) if (await db.transaction((tx) => addListing(tx, n))) products++;
  if (await db.transaction((tx) => addPendingChange(tx))) products++;
  console.info(`Sellers & catalogue demo: ${sellers} applications and ${products} product reviews added.`);
  process.exit(0);
}

main().catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});
