import { ORPCError } from "@orpc/server";
import { acceptVersionString } from "../../lib/legal-versions";
import { sql } from "drizzle-orm";
import {
  REQUIRED_KYC_DOCS,
  SELLER_DISTRICT,
  SELLER_STATE,
  type KycDocType,
  type OnboardingState,
  type OpeningHours,
  type ShopSettings,
} from "@toumun/contracts";
import { slugify } from "@toumun/utils/text";
import type { Db } from "../../db";
import { badRequest, conflict, os, PLATFORM_STORE_MESSAGE, requireUser, sellerCan } from "../../orpc";
import { requireStepUp } from "../../lib/step-up";
import { audit, tellSeller } from "../admin/audit";
import { registerPayoutAccount } from "../payments/payouts";
import { alertSellerApplication } from "../../lib/admin-alerts";
import { shopDeliveryCharge } from "../../lib/delivery-fees";

const DOC_LABEL: Record<KycDocType, string> = {
  pan: "PAN card",
  gst_certificate: "GST certificate",
  shop_photo: "Photo of the shop front",
  owner_photo: "Photo of the owner",
  address_proof: "Address proof",
  fssai: "FSSAI licence",
};

const DEFAULT_HOURS: OpeningHours = {
  mon: ["08:00", "19:00"],
  tue: ["08:00", "19:00"],
  wed: ["08:00", "19:00"],
  thu: ["08:00", "19:00"],
  fri: ["08:00", "19:00"],
  sat: ["08:00", "19:00"],
  sun: null,
};

type SellerDb = {
  id: string;
  status: OnboardingState["status"];
  review_note: string | null;
  legal_name: string;
  display_name: string;
  business_type: NonNullable<OnboardingState["business"]>["businessType"];
  pan_last4: string | null;
  pan_holder_name: string | null;
  gstin: string | null;
  gst_enrolment_no: string | null;
  contact_email: string | null;
  is_platform_owned: boolean;
};
type StoreDb = {
  name: string;
  tagline: string | null;
  owner_name: string;
  phone: string;
  line1: string;
  locality: string;
  pincode: string;
  district: string;
  delivery_radius_m: number;
  prep_minutes: number;
  locality_id: string | null;
  delivery_mode: "radius" | "pincodes" | "zones";
  delivery_pincodes: string[] | null;
  delivery_localities: string[] | null;
};
type PayoutDb = {
  method: "bank" | "upi";
  holder_name: string;
  account_last4: string | null;
  ifsc: string | null;
  upi_id: string | null;
  added_by_staff: boolean;
};
type DocDb = {
  doc_type: KycDocType;
  status: "pending" | "approved" | "rejected";
  reject_reason: string | null;
  created_at: Date;
};

/** The seller record this person owns, if they have started opening a shop. */
export async function ownSeller(db: Db, userId: string) {
  const r = await db.execute<SellerDb>(sql`
    select id, status, review_note, legal_name, display_name, business_type, pan_last4, pan_holder_name, gstin, gst_enrolment_no, contact_email,
      is_platform_owned
    from sellers where owner_user_id = ${userId}`);
  return r.rows[0] ?? null;
}

/** The platform's own store is changed only from the admin panel (phase2plan.md 4.18). */
function assertNotPlatformStore(seller: { is_platform_owned: boolean } | null) {
  if (seller?.is_platform_owned) throw new ORPCError("FORBIDDEN", { message: PLATFORM_STORE_MESSAGE });
}

/** Seller terms + privacy notice version. The seller terms page may not be in the CMS yet: then it is version 1. */
export async function sellerTermsVersion(db: Db): Promise<string> {
  return acceptVersionString(db, "seller-terms");
}

async function hasSellerTerms(db: Db, userId: string): Promise<boolean> {
  const version = await sellerTermsVersion(db);
  const r = await db.execute(sql`
    select 1 from consents where user_id = ${userId} and purpose = 'seller_terms' and notice_version = ${version} and withdrawn_at is null limit 1`);
  return r.rows.length > 0;
}

async function loadState(db: Db, userId: string): Promise<OnboardingState> {
  const seller = await ownSeller(db, userId);
  const termsAccepted = await hasSellerTerms(db, userId);
  if (!seller)
    return {
      status: "none",
      reviewNote: null,
      business: null,
      shop: null,
      payout: null,
      docs: [],
      termsAccepted,
      missing: ["Business details", "Shop details", "Payout account", "Documents"],
      platformStore: false,
    };
  const [store, payout, docs] = await Promise.all([
    db.execute<StoreDb>(sql`
      select s.name, s.tagline, s.owner_name, s.phone, s.line1, s.locality, s.pincode, s.district, s.delivery_radius_m, s.prep_minutes,
        s.delivery_mode, s.delivery_pincodes, s.delivery_localities,
        (select l.id from localities l where l.name = s.locality and l.pincode = s.pincode limit 1) as locality_id
      from stores s where s.seller_id = ${seller.id} and s.deleted_at is null order by s.created_at limit 1`),
    db.execute<PayoutDb>(sql`
      select p.method, p.holder_name, p.account_last4, p.ifsc, p.upi_id,
        -- Staff registration (admin seller-admin.ts register) adds the account in the seller's own transaction.
        (se.registered_by is not null and p.created_at = se.created_at) as added_by_staff
      from seller_payout_accounts p join sellers se on se.id = p.seller_id
      where p.seller_id = ${seller.id} and p.is_primary order by p.created_at desc limit 1`),
    db.execute<DocDb>(sql`
      select distinct on (doc_type) doc_type, status, reject_reason, created_at from seller_kyc_documents
      where seller_id = ${seller.id} order by doc_type, created_at desc`),
  ]);
  const s = store.rows[0];
  const p = payout.rows[0];
  const missing: string[] = [];
  if (!termsAccepted) missing.push("Agreement to the seller terms");
  if (!seller.pan_last4) missing.push("PAN number");
  if (!s) missing.push("Shop details");
  else if (!seller.contact_email) missing.push("Contact email");
  if (!p) missing.push("Payout account");
  for (const d of REQUIRED_KYC_DOCS) {
    const have = docs.rows.find((x) => x.doc_type === d);
    if (!have) missing.push(DOC_LABEL[d]);
    else if (have.status === "rejected") missing.push(`${DOC_LABEL[d]} (send a new one)`);
  }
  return {
    status: seller.status,
    reviewNote: seller.review_note,
    business: {
      legalName: seller.legal_name,
      displayName: seller.display_name,
      businessType: seller.business_type,
      panLast4: seller.pan_last4,
      panHolderName: seller.pan_holder_name,
      gstin: seller.gstin,
      gstEnrolmentNo: seller.gst_enrolment_no,
    },
    shop: s
      ? {
          name: s.name,
          tagline: s.tagline,
          ownerName: s.owner_name,
          phone: s.phone,
          contactEmail: seller.contact_email,
          line1: s.line1,
          localityId: s.locality_id,
          locality: s.locality,
          pincode: s.pincode,
          district: s.district || SELLER_DISTRICT,
          state: SELLER_STATE,
          deliveryRadiusM: s.delivery_radius_m,
          prepMinutes: s.prep_minutes,
          deliveryMode: s.delivery_mode,
          deliveryPincodes: s.delivery_pincodes ?? [],
          deliveryLocalities: s.delivery_localities ?? [],
        }
      : null,
    payout: p
      ? {
          method: p.method,
          holderName: p.holder_name,
          accountLast4: p.account_last4,
          ifsc: p.ifsc,
          upiId: p.upi_id,
          addedByStaff: Boolean(p.added_by_staff),
        }
      : null,
    docs: docs.rows.map((d) => ({
      docType: d.doc_type,
      status: d.status,
      rejectReason: d.reject_reason,
      uploadedAt: new Date(d.created_at).toISOString(),
    })),
    termsAccepted,
    missing,
    platformStore: seller.is_platform_owned,
  };
}

/** Zones are localities from our list, so they match the addresses customers pick. Returns the names as listed. */
async function knownLocalities(db: Db, names: string[]): Promise<string[]> {
  const known = await db.execute<{ name: string }>(sql`
    select distinct name from localities where lower(name) = any(${`{${names.map((l) => `"${l.toLowerCase().replace(/["\\]/g, "")}"`).join(",")}}`}::text[])`);
  if (known.rows.length !== new Set(names.map((l) => l.toLowerCase())).size)
    throw badRequest("Choose localities from the list.");
  return known.rows.map((r) => r.name);
}

/** Saves the shop's delivery area (radius, chosen pincodes or chosen localities). */
async function saveDeliveryArea(
  db: Db,
  storeId: string,
  area: {
    deliveryMode: "radius" | "pincodes" | "zones";
    deliveryPincodes?: string[];
    deliveryLocalities?: string[];
  },
) {
  await db.execute(sql`
    update stores set delivery_mode = ${area.deliveryMode},
      delivery_pincodes = ${`{${[...new Set(area.deliveryPincodes ?? [])].join(",")}}`}::text[],
      delivery_localities = ${`{${(area.deliveryLocalities ?? []).map((l) => `"${l.replace(/["\\]/g, "")}"`).join(",")}}`}::text[]
    where id = ${storeId}`);
}

/** Details can change only before review, or when staff have asked for changes. */
function assertEditable(status: string) {
  if (status === "kyc_pending")
    throw conflict("Your shop is being reviewed. We'll tell you if anything needs changing.");
  if (status === "active")
    throw conflict(
      "Your shop is already live. Use Shop settings, or contact seller support to change business details.",
    );
  if (status === "suspended" || status === "rejected")
    throw new ORPCError("FORBIDDEN", {
      message: "This shop can't be changed. Please contact seller support.",
    });
}

const state = os.onboarding.state
  .use(requireUser)
  .handler(({ context }) => loadState(context.db, context.user.id));

const saveBusiness = os.onboarding.saveBusiness
  .use(requireUser)
  .handler(async ({ input, context }) => {
    const { db, user, ip } = context;
    const existing = await ownSeller(db, user.id);
    assertNotPlatformStore(existing);
    if (existing) assertEditable(existing.status);
    const termsOnFile = await hasSellerTerms(db, user.id);
    if (!termsOnFile && !input.acceptTerms)
      throw badRequest("Please accept the seller terms and the privacy policy to continue.");
    if (!existing && !input.pan) throw badRequest("Enter your PAN number.");
    if (input.gstin && input.pan && input.gstin.slice(2, 12) !== input.pan)
      throw badRequest("This GSTIN belongs to a different PAN. Check both numbers.");
    if (
      input.gstin &&
      !input.pan &&
      existing?.pan_last4 &&
      input.gstin.slice(8, 12) !== existing.pan_last4
    )
      throw badRequest("This GSTIN belongs to a different PAN. Check both numbers.");
    const panLast4 = input.pan ? input.pan.slice(6) : (existing?.pan_last4 ?? null);
    await db.transaction(async (tx) => {
      if (!termsOnFile) {
        // Server-side record of the tick box (DPDP: purpose, notice version, channel, time, IP).
        await tx.execute(sql`
        insert into consents (user_id, purpose, notice_version, channel, ip_address)
        values (${user.id}, 'seller_terms', ${await sellerTermsVersion(db)}, ${input.channel}, ${ip})`);
      }
      if (existing) {
        await tx.execute(sql`
        update sellers set legal_name = ${input.legalName}, display_name = ${input.displayName}, business_type = ${input.businessType},
          pan_last4 = ${panLast4}, pan_holder_name = ${input.panHolderName}, gstin = ${input.gstin ?? null},
          gst_enrolment_no = ${input.gstEnrolmentNo ?? null}, kyc_step = greatest(kyc_step, 2), updated_at = now()
        where id = ${existing.id}`);
        return;
      }
      const r = await tx.execute<{ id: string }>(sql`
      insert into sellers (owner_user_id, legal_name, display_name, business_type, pan_last4, pan_holder_name, gstin, gst_enrolment_no, status, kyc_step)
      values (${user.id}, ${input.legalName}, ${input.displayName}, ${input.businessType}, ${panLast4}, ${input.panHolderName},
        ${input.gstin ?? null}, ${input.gstEnrolmentNo ?? null}, 'draft', 2)
      returning id`);
      await tx.execute(
        sql`insert into seller_members (seller_id, user_id, role) values (${r.rows[0]!.id}, ${user.id}, 'owner')`,
      );
    });
    return loadState(db, user.id);
  });

const saveShop = os.onboarding.saveShop.use(requireUser).handler(async ({ input, context }) => {
  const { db, user } = context;
  const seller = await ownSeller(db, user.id);
  if (!seller) throw badRequest("Fill in your business details first.");
  assertNotPlatformStore(seller);
  assertEditable(seller.status);
  const loc = await db.execute<{
    name: string;
    pincode: string;
    district: string;
    state_code: string;
    serviceable: boolean;
  }>(sql`
    select l.name, l.pincode, p.district, p.state_code, p.is_serviceable as serviceable
    from localities l join pincodes p on p.pincode = l.pincode where l.id = ${input.localityId}`);
  const l = loc.rows[0];
  if (!l) throw badRequest("Choose your shop's locality from the list.");
  if (!l.serviceable) throw badRequest("We don't deliver from this area yet.");
  if (l.district.toLowerCase() !== SELLER_DISTRICT.toLowerCase())
    throw badRequest(`Shops must be in ${SELLER_DISTRICT} district for now.`);
  const zones = input.deliveryLocalities?.length
    ? await knownLocalities(db, input.deliveryLocalities)
    : input.deliveryLocalities;
  await db.execute(
    sql`update sellers set contact_email = ${input.contactEmail}, updated_at = now() where id = ${seller.id}`,
  );

  const store = await db.execute<{ id: string }>(
    sql`select id from stores where seller_id = ${seller.id} and deleted_at is null order by created_at limit 1`,
  );
  if (store.rows[0]) {
    await db.execute(sql`
      update stores set name = ${input.name}, tagline = ${input.tagline ?? null}, owner_name = ${input.ownerName}, phone = ${input.phone},
        line1 = ${input.line1}, locality = ${l.name}, district = ${l.district}, state_code = ${l.state_code}, pincode = ${l.pincode},
        location = (select point from localities where id = ${input.localityId}),
        delivery_radius_m = ${input.deliveryRadiusM}, prep_minutes = ${input.prepMinutes}, updated_at = now()
      where id = ${store.rows[0].id}`);
  } else {
    const base = slugify(input.name) || "shop";
    const taken = await db.execute<{ slug: string }>(
      sql`select slug from stores where slug = ${base} or slug like ${`${base}-%`}`,
    );
    const used = new Set(taken.rows.map((x) => x.slug));
    let slug = base;
    for (let i = 2; used.has(slug); i++) slug = `${base}-${i}`;
    await db.execute(sql`
      insert into stores (seller_id, name, slug, tagline, owner_name, phone, line1, locality, city, district, state_code, pincode, location,
        delivery_radius_m, prep_minutes, opening_hours, is_open)
      values (${seller.id}, ${input.name}, ${slug}, ${input.tagline ?? null}, ${input.ownerName}, ${input.phone}, ${input.line1}, ${l.name},
        ${l.district}, ${l.district}, ${l.state_code}, ${l.pincode}, (select point from localities where id = ${input.localityId}),
        ${input.deliveryRadiusM}, ${input.prepMinutes}, ${JSON.stringify(DEFAULT_HOURS)}::jsonb, true)`);
  }
  if (input.deliveryMode) {
    const saved = await db.execute<{ id: string }>(
      sql`select id from stores where seller_id = ${seller.id} and deleted_at is null order by created_at limit 1`,
    );
    await saveDeliveryArea(db, saved.rows[0]!.id, {
      ...input,
      deliveryMode: input.deliveryMode,
      deliveryLocalities: zones,
    });
  }
  await db.execute(
    sql`update sellers set kyc_step = greatest(kyc_step, 3), updated_at = now() where id = ${seller.id}`,
  );
  return loadState(db, user.id);
});

const savePayout = os.onboarding.savePayout.use(requireUser).handler(async ({ input, context }) => {
  const { db, user } = context;
  const seller = await ownSeller(db, user.id);
  if (!seller) throw badRequest("Fill in your business details first.");
  assertNotPlatformStore(seller);
  // A live shop's owner may change where payouts go, after a step-up code (phase1plan.md, gap P10).
  // The new account starts unverified, like any other, and is checked before the next payout.
  // A live shop's change also pauses payouts for 48 hours and tells the owner on every channel (phase3plan.md
  // section 3), so someone who took over the account can't move the money before the owner notices.
  const live = seller.status === "active";
  if (live) await requireStepUp(user.id, "payout", input.stepUpCode);
  else assertEditable(seller.status);
  const cooldown = live ? sql`now() + interval '48 hours'` : sql`null`;
  // Only the last four digits are kept here. The full number goes only to Cashfree Payouts (registerPayoutAccount).
  await db.transaction(async (tx) => {
    await tx.execute(
      sql`delete from seller_payout_accounts where seller_id = ${seller.id} and verified_at is null`,
    );
    await tx.execute(
      sql`update seller_payout_accounts set is_primary = false where seller_id = ${seller.id}`,
    );
    if (input.method === "bank") {
      await tx.execute(sql`
        insert into seller_payout_accounts (seller_id, method, holder_name, account_last4, ifsc, is_primary, cooldown_until)
        values (${seller.id}, 'bank', ${input.holderName}, ${input.accountNumber.slice(-4)}, ${input.ifsc}, true, ${cooldown})`);
    } else {
      await tx.execute(sql`
        insert into seller_payout_accounts (seller_id, method, holder_name, upi_id, is_primary, cooldown_until)
        values (${seller.id}, 'upi', ${input.holderName}, ${input.upiId}, true, ${cooldown})`);
    }
    await tx.execute(
      sql`update sellers set kyc_step = greatest(kyc_step, 4), updated_at = now() where id = ${seller.id}`,
    );
    if (live) {
      const account =
        input.method === "bank" ? `bank account ending ${input.accountNumber.slice(-4)}` : "a UPI ID";
      await tellSeller(
        tx,
        seller.id,
        "Your payout account was changed",
        `Payouts now go to ${account}. For your safety, no payout is sent for the next 48 hours. If you didn't make this change, call NEIKart seller support straight away.`,
        "/payouts",
        { templateCode: "security.payout_account_changed", sms: true },
      );
      await audit(tx, { user: { id: user.id }, adminRole: "seller:owner", ip: context.ip, requestId: context.requestId }, {
        action: "seller.payout_account.change",
        entityType: "seller",
        entityId: seller.id,
        after: { method: input.method, last4: input.method === "bank" ? input.accountNumber.slice(-4) : null, pausedHours: 48 },
      });
    }
  });
  // With Cashfree Payouts keys: bank check (penny-less, real time) and beneficiary, in the background.
  void registerPayoutAccount(
    db,
    seller.id,
    input.method === "bank"
      ? {
          method: "bank",
          holderName: input.holderName,
          accountNumber: input.accountNumber,
          ifsc: input.ifsc,
        }
      : { method: "upi", holderName: input.holderName, upiId: input.upiId },
  ).catch((e: unknown) => console.error("payout account check failed", e));
  return loadState(db, user.id);
});

const submit = os.onboarding.submit.use(requireUser).handler(async ({ context }) => {
  const { db, user } = context;
  const st = await loadState(db, user.id);
  if (st.status === "none") throw badRequest("Fill in your business details first.");
  if (st.platformStore) throw new ORPCError("FORBIDDEN", { message: PLATFORM_STORE_MESSAGE });
  assertEditable(st.status);
  if (st.missing.length) throw badRequest(`Still needed: ${st.missing.join(", ")}.`);
  await db.execute(sql`
    update sellers set status = 'kyc_pending', kyc_step = 5, review_note = null, updated_at = now()
    where owner_user_id = ${user.id} and status in ('draft', 'needs_changes')`);
  await alertSellerApplication(db, user.id);
  return loadState(db, user.id);
});

type SettingsDb = {
  name: string;
  slug: string;
  tagline: string | null;
  story: string | null;
  phone: string;
  line1: string;
  locality: string;
  pincode: string;
  is_open: boolean;
  prep_minutes: number;
  delivery_radius_m: number;
  min_order_paise: string;
  opening_hours: Partial<OpeningHours> | null;
  delivery_mode: "radius" | "pincodes" | "zones";
  delivery_pincodes: string[];
  delivery_localities: string[];
};

async function loadSettings(db: Db, storeId: string): Promise<ShopSettings> {
  const [r, charge] = await Promise.all([
    db.execute<SettingsDb>(sql`
    select name, slug, tagline, story, phone, line1, locality, pincode, is_open, prep_minutes, delivery_radius_m,
      min_order_paise, opening_hours, delivery_mode, delivery_pincodes, delivery_localities from stores where id = ${storeId}`),
    // Read-only for the seller: what customers are charged, from the admin's rules (phase1plan.md 9.7).
    shopDeliveryCharge(db, storeId),
  ]);
  const s = r.rows[0]!;
  const h = s.opening_hours ?? {};
  return {
    name: s.name,
    slug: s.slug,
    tagline: s.tagline,
    story: s.story,
    phone: s.phone,
    address: `${s.line1}, ${s.locality} ${s.pincode}`,
    isOpen: s.is_open,
    prepMinutes: s.prep_minutes,
    deliveryRadiusM: s.delivery_radius_m,
    deliveryMode: s.delivery_mode,
    deliveryPincodes: s.delivery_pincodes ?? [],
    deliveryLocalities: s.delivery_localities ?? [],
    deliveryFeePaise: charge.feePaise,
    freeDeliveryAbovePaise: charge.freeAbovePaise,
    deliveryFeeVariesByZone: charge.variesByZone,
    minOrderPaise: Number(s.min_order_paise),
    openingHours: {
      mon: h.mon ?? null,
      tue: h.tue ?? null,
      wed: h.wed ?? null,
      thu: h.thu ?? null,
      fri: h.fri ?? null,
      sat: h.sat ?? null,
      sun: h.sun ?? null,
    },
  };
}

const settings = os.onboarding.settings
  .use(sellerCan("settings"))
  .handler(({ context }) => loadSettings(context.db, context.storeId));

const updateSettings = os.onboarding.updateSettings
  .use(sellerCan("settings"))
  .handler(async ({ input, context }) => {
    const { db, storeId } = context;
    if (Object.values(input.openingHours).every((d) => d === null))
      throw badRequest("Keep the shop open on at least one day.");
    if (input.deliveryLocalities?.length)
      input.deliveryLocalities = await knownLocalities(db, input.deliveryLocalities);
    if (input.deliveryMode)
      await saveDeliveryArea(db, storeId, { ...input, deliveryMode: input.deliveryMode });
    await db.execute(sql`
    update stores set tagline = ${input.tagline || null}, story = ${input.story || null}, phone = ${input.phone}, prep_minutes = ${input.prepMinutes},
      delivery_radius_m = ${input.deliveryRadiusM}, min_order_paise = ${input.minOrderPaise},
      opening_hours = ${JSON.stringify(input.openingHours)}::jsonb, updated_at = now()
    where id = ${storeId}`);
    return loadSettings(db, storeId);
  });

export const onboardingRouter = {
  state,
  saveBusiness,
  saveShop,
  savePayout,
  submit,
  settings,
  updateSettings,
};
