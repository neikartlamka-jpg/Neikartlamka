/**
 * Sellers admin (phase2plan.md 4.2): approval queue with documents and a checklist, templated "request changes"
 * reasons, suspend / reactivate with typed confirmation (listings hidden, payouts held), the seller's profile
 * (performance, money, holds), a read-only "view as seller" (logged) and "Register a seller" for a shopkeeper.
 */
import { sql } from "drizzle-orm";
import {
  SELLER_CHANGE_REASONS,
  SELLER_CHECKS,
  SELLER_DISTRICT,
  type SellerCheck,
  type SellerCheckResult,
  type SellerReview,
} from "@toumun/contracts";
import { effectiveFeeBps, feeRateForLabel } from "@toumun/domain";
import { slugify } from "@toumun/utils/text";
import type { Db, Tx } from "../../db";
import { cashfreePayoutsEnabled } from "../../lib/cashfree";
import { readPaymentFeeSetting } from "../../lib/platform-config";
import { maskPhone } from "../../lib/pii";
import { notTestSeller } from "../../lib/test-users";
import { badRequest, conflict, notFound, os, requireStaff } from "../../orpc";
import { sellerTermsVersion } from "../onboarding/router";
import { registerPayoutAccount } from "../payments/payouts";
import { sellerMoney } from "../seller/earnings";
import { audit, iso, isoOrNull, num, tellSeller } from "./audit";
import { COUNTS_AS_SALE } from "./overview";
import { sellerTransition } from "./sellers";

type Exec = Db | Tx;
const VIEW = requireStaff("sellers.view");
const REVIEW = requireStaff("sellers.review");
const OVERDUE_HOURS = 48;

// Checks ---------------------------------------------------------------------------------------------------------------

const GSTIN_RE = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const GST_CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";

/** GSTIN check digit (the 15th character), the published mod-36 algorithm. */
export function gstinValid(gstin: string): boolean {
  if (!GSTIN_RE.test(gstin)) return false;
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const p = GST_CHARS.indexOf(gstin[i]!) * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(p / 36) + (p % 36);
  }
  return GST_CHARS[(36 - (sum % 36)) % 36] === gstin[14];
}

const words = (s: string | null | undefined) =>
  (s ?? "")
    .toUpperCase()
    .replace(/[^A-Z ]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 1 && !["MR", "MRS", "MS", "SHRI", "SMT", "PVT", "LTD", "AND", "THE"].includes(w));

/** True when every word of the shorter name appears in the longer one (initials and order ignored). */
export function namesMatch(a: string | null | undefined, b: string | null | undefined): boolean {
  const x = words(a);
  const y = words(b);
  if (!x.length || !y.length) return false;
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  return short.every((w) => long.includes(w));
}

type CheckRow = {
  legal_name: string;
  display_name: string;
  owner_name: string;
  pan_last4: string | null;
  pan_holder_name: string | null;
  gstin: string | null;
  gst_enrolment_no: string | null;
  payout_method: "bank" | "upi" | null;
  holder_name: string | null;
  verified_at: Date | null;
  verified_name: string | null;
  docs: string[];
  store_name: string | null;
  locality: string | null;
  pincode: string | null;
  district: string | null;
  in_area: boolean | null;
};

export function sellerChecks(s: CheckRow): SellerCheckResult[] {
  const out: SellerCheckResult[] = [];
  // PAN matches the name
  if (!s.pan_last4) out.push({ key: "pan_name", state: "fail", detail: "No PAN number was given." });
  else if (!s.docs.includes("pan")) out.push({ key: "pan_name", state: "fail", detail: "The PAN card photo is missing." });
  else if (namesMatch(s.pan_holder_name, s.legal_name) || namesMatch(s.pan_holder_name, s.owner_name))
    out.push({
      key: "pan_name",
      state: "pass",
      detail: `Name on the PAN, “${s.pan_holder_name}”, matches the ${namesMatch(s.pan_holder_name, s.legal_name) ? "legal name" : "owner's name"}. Compare it with the card photo.`,
    });
  else
    out.push({
      key: "pan_name",
      state: "warn",
      detail: `Name on the PAN, “${s.pan_holder_name ?? "not given"}”, differs from the legal name “${s.legal_name}”. Check the card.`,
    });
  // GSTIN valid or enrolment number
  if (s.gstin) {
    if (!gstinValid(s.gstin)) out.push({ key: "gstin", state: "fail", detail: `GSTIN ${s.gstin} isn't a valid number (check digit or format).` });
    else if (s.pan_last4 && s.gstin.slice(8, 12) !== s.pan_last4)
      out.push({ key: "gstin", state: "fail", detail: `GSTIN ${s.gstin} belongs to a different PAN.` });
    else
      out.push({
        key: "gstin",
        state: "pass",
        detail: `GSTIN ${s.gstin} is a valid number for this PAN${s.gstin.startsWith("14") ? " (Manipur)" : `; registered in state ${s.gstin.slice(0, 2)}, not Manipur`}.`,
      });
  } else if (s.gst_enrolment_no)
    out.push({ key: "gstin", state: "pass", detail: `No GSTIN; GST enrolment number ${s.gst_enrolment_no} given.` });
  else out.push({ key: "gstin", state: "fail", detail: "Neither a GSTIN nor a GST enrolment number was given." });
  // Bank verified by penny drop
  if (!s.payout_method) out.push({ key: "bank", state: "fail", detail: "No payout account added." });
  else if (s.verified_at)
    out.push({ key: "bank", state: "pass", detail: `Penny drop passed. Name at the bank: “${s.verified_name ?? s.holder_name}”.` });
  else if (s.payout_method === "upi")
    out.push({ key: "bank", state: "manual", detail: `Paid by UPI to “${s.holder_name}”. UPI IDs can't be penny-dropped; confirm the name with the seller.` });
  else if (!cashfreePayoutsEnabled)
    out.push({
      key: "bank",
      state: "manual",
      detail: "Automatic bank check isn't set up (Cashfree Payouts keys missing). Check a cancelled cheque or passbook instead.",
    });
  else if (s.verified_name)
    out.push({
      key: "bank",
      state: namesMatch(s.verified_name, s.holder_name) || namesMatch(s.verified_name, s.legal_name) ? "warn" : "fail",
      detail: `The bank says the account is in the name “${s.verified_name}”; the seller wrote “${s.holder_name}”.`,
    });
  else out.push({ key: "bank", state: "warn", detail: "The bank check hasn't come back yet, or failed. Ask the seller to re-enter the account." });
  // Shop photo real
  out.push(
    s.docs.includes("shop_photo")
      ? { key: "shop_photo", state: "manual", detail: "Look at the shop photo: a real shop front, ideally with the name board." }
      : { key: "shop_photo", state: "fail", detail: "No shop photo uploaded." },
  );
  // Location sensible
  if (!s.store_name) out.push({ key: "location", state: "fail", detail: "No shop details yet." });
  else if (!s.in_area || (s.district ?? "").toLowerCase() !== SELLER_DISTRICT.toLowerCase())
    out.push({ key: "location", state: "fail", detail: `${s.locality}, ${s.pincode} is outside the area NEIKart serves.` });
  else
    out.push({ key: "location", state: "manual", detail: `${s.locality}, ${s.pincode} (${s.district}). Open the map and check the pin sits at the address.` });
  return out;
}

const checkCols = sql`se.legal_name, se.display_name, u.name as owner_name, se.pan_last4, se.pan_holder_name, se.gstin, se.gst_enrolment_no,
  pa.method as payout_method, pa.holder_name, pa.verified_at, pa.verified_name,
  coalesce((select array_agg(distinct d.doc_type) from seller_kyc_documents d where d.seller_id = se.id and d.status <> 'rejected'), '{}') as docs,
  st.name as store_name, st.locality, st.pincode, st.district,
  (select pc.is_serviceable from pincodes pc where pc.pincode = st.pincode) as in_area`;
const checkJoins = sql`from sellers se join users u on u.id = se.owner_user_id
  left join lateral (select * from stores s where s.seller_id = se.id and s.deleted_at is null order by s.created_at limit 1) st on true
  left join lateral (select * from seller_payout_accounts p where p.seller_id = se.id order by p.is_primary desc, p.created_at desc limit 1) pa on true`;

// Queue ----------------------------------------------------------------------------------------------------------------

const queueSummary = os.admin.sellerAdmin.queueSummary.use(VIEW).handler(async ({ context: { db } }) => {
  const r = await db.execute<{ review: number; changes: number; awaiting: number; overdue: number; oldest: Date | null }>(sql`
    select count(*) filter (where status = 'kyc_pending')::int as review,
      count(*) filter (where status = 'needs_changes')::int as changes,
      count(*) filter (where status = 'draft' and registered_by is not null)::int as awaiting,
      count(*) filter (where status = 'kyc_pending' and updated_at < now() - make_interval(hours => ${OVERDUE_HOURS}))::int as overdue,
      min(updated_at) filter (where status = 'kyc_pending') as oldest
    from sellers se where not se.is_platform_owned and ${notTestSeller("se")}`);
  const x = r.rows[0]!;
  return {
    underReview: x.review,
    correctionsNeeded: x.changes,
    awaitingSeller: x.awaiting,
    overdue: x.overdue,
    oldestWaitingSince: x.oldest ? iso(x.oldest) : null,
  };
});

const queue = os.admin.sellerAdmin.queue.use(VIEW).handler(async ({ input, context: { db } }) => {
  const like = input.q ? `%${input.q}%` : null;
  const r = await db.execute<CheckRow & { id: string; status: "kyc_pending" | "needs_changes" | "draft"; updated_at: Date; doc_count: number; registered_by: string | null }>(sql`
    select se.id, se.status, se.updated_at, se.registered_by, (select count(*)::int from seller_kyc_documents d where d.seller_id = se.id) as doc_count, ${checkCols}
    ${checkJoins}
    where se.status = ${input.status} and not se.is_platform_owned
      and (${input.status} <> 'draft' or se.registered_by is not null)
      and (${like}::text is null or se.legal_name ilike ${like} or se.display_name ilike ${like} or st.name ilike ${like} or u.name ilike ${like})
      and (${like}::text is not null or not coalesce(u.is_test_user, false))
    order by se.updated_at asc limit 200`);
  const c = await db.execute<{ kyc_pending: number; needs_changes: number; draft: number }>(sql`
    select count(*) filter (where status = 'kyc_pending')::int as kyc_pending, count(*) filter (where status = 'needs_changes')::int as needs_changes,
      count(*) filter (where status = 'draft' and registered_by is not null)::int as draft
    from sellers se where not se.is_platform_owned and ${notTestSeller("se")}`);
  return {
    items: r.rows.map((s) => ({
      id: s.id,
      storeName: s.store_name ?? s.display_name,
      legalName: s.legal_name,
      ownerName: s.owner_name,
      locality: s.locality,
      status: s.status,
      submittedAt: iso(s.updated_at),
      documentCount: s.doc_count,
      registeredByStaff: Boolean(s.registered_by),
      checksPassed: sellerChecks(s).filter((c) => c.state === "pass").length,
    })),
    counts: c.rows[0]!,
  };
});

async function termsAccepted(db: Exec, userId: string): Promise<boolean> {
  const version = await sellerTermsVersion(db as Db);
  const r = await db.execute(sql`
    select 1 from consents where user_id = ${userId} and purpose = 'seller_terms' and notice_version = ${version} and withdrawn_at is null limit 1`);
  return r.rows.length > 0;
}

const DECIDABLE: Record<string, SellerReview["actions"]> = {
  kyc_pending: ["approve", "request_changes", "reject"],
  needs_changes: ["approve", "reject"],
};

const review = os.admin.sellerAdmin.review.use(VIEW).handler(async ({ input, context: { db, user } }) => {
  const r = await db.execute<
    CheckRow & {
      id: string;
      status: SellerReview["status"];
      business_type: string;
      updated_at: Date;
      review_note: string | null;
      registered_by_name: string | null;
      registered_by_id: string | null;
      owner_user_id: string;
      owner_phone: string | null;
      is_platform_owned: boolean;
      line1: string | null;
      lng: number | null;
      lat: number | null;
      ifsc: string | null;
      account_last4: string | null;
      upi_id: string | null;
    }
  >(sql`
    select se.id, se.status, se.business_type, se.updated_at, se.review_note, se.owner_user_id, se.is_platform_owned, u.phone_number as owner_phone,
      (select x.name from users x where x.id = se.registered_by) as registered_by_name, se.registered_by as registered_by_id, st.line1,
      st_x(st.location::geometry) as lng, st_y(st.location::geometry) as lat, pa.ifsc, pa.account_last4, pa.upi_id, ${checkCols}
    ${checkJoins}
    where se.id = ${input.id}`);
  const s = r.rows[0];
  if (!s) throw notFound("Seller");
  const docs = await db.execute<{ id: string; doc_type: SellerReview["documents"][number]["docType"]; storage_key: string; status: "pending" | "approved" | "rejected"; reject_reason: string | null; created_at: Date }>(sql`
    select distinct on (doc_type) id, doc_type, storage_key, status, reject_reason, created_at from seller_kyc_documents
    where seller_id = ${s.id} order by doc_type, created_at desc`);
  const verification = s.verified_at
    ? ("verified" as const)
    : !s.payout_method
      ? ("pending" as const)
      : s.payout_method === "bank" && !cashfreePayoutsEnabled
        ? ("not_configured" as const)
        : s.verified_name
          ? ("failed" as const)
          : ("pending" as const);
  return {
    id: s.id,
    status: s.status,
    storeName: s.store_name ?? s.display_name,
    legalName: s.legal_name,
    displayName: s.display_name,
    businessType: s.business_type,
    panHolderName: s.pan_holder_name,
    panLast4: s.pan_last4,
    gstin: s.gstin,
    gstEnrolmentNo: s.gst_enrolment_no,
    ownerName: s.owner_name,
    ownerPhoneMasked: maskPhone(s.owner_phone),
    submittedAt: iso(s.updated_at),
    reviewNote: s.review_note,
    registeredBy: s.registered_by_name,
    registeredByMe: s.registered_by_id === user.id,
    termsAccepted: await termsAccepted(db, s.owner_user_id),
    store:
      s.store_name && s.lat !== null && s.lng !== null
        ? {
            address: `${s.line1}, ${s.locality}, ${s.district} ${s.pincode}`,
            locality: s.locality ?? "",
            pincode: s.pincode ?? "",
            district: s.district ?? "",
            lat: s.lat,
            lng: s.lng,
            mapUrl: `https://www.openstreetmap.org/?mlat=${s.lat.toFixed(6)}&mlon=${s.lng.toFixed(6)}#map=18/${s.lat.toFixed(6)}/${s.lng.toFixed(6)}`,
            inServiceArea: Boolean(s.in_area),
          }
        : null,
    payout: s.payout_method
      ? {
          method: s.payout_method,
          holderName: s.holder_name ?? "",
          masked: s.payout_method === "bank" ? `•••• ${s.account_last4 ?? ""}` : `${(s.upi_id ?? "").slice(0, 2)}•••@${(s.upi_id ?? "").split("@")[1] ?? ""}`,
          ifsc: s.ifsc,
          nameAtBank: s.verified_name,
          verification,
        }
      : null,
    documents: docs.rows.map((d) => ({
      id: d.id,
      docType: d.doc_type,
      kind: d.storage_key.endsWith(".pdf") ? ("pdf" as const) : ("image" as const),
      status: d.status,
      rejectReason: d.reject_reason,
      uploadedAt: iso(d.created_at),
    })),
    checks: sellerChecks(s),
    actions: s.is_platform_owned ? [] : (DECIDABLE[s.status] ?? []),
  };
});

const decide = os.admin.sellerAdmin.decide.use(REVIEW).handler(async ({ input, context }) => {
  const reasons = [...new Set(input.reasons)];
  const texts: string[] = reasons.map((r) => SELLER_CHANGE_REASONS[r].text);
  if (input.note) texts.push(input.note);
  const note = texts.join(" ").trim() || null;
  if (input.decision !== "approve" && !note) throw badRequest("Pick at least one reason or write a note, so the seller knows what to do.");
  return context.db.transaction(async (tx) => {
    const s = await tx.execute<{ owner_user_id: string; status: string }>(sql`select owner_user_id, status from sellers where id = ${input.id} for update`);
    if (!s.rows[0]) throw notFound("Seller");
    if (input.decision === "approve") {
      const missing = SELLER_CHECKS.filter((k: SellerCheck) => !input.checklist[k]);
      if (missing.length) throw badRequest("Tick every check on the list before approving.");
      if (!(await termsAccepted(tx, s.rows[0].owner_user_id)))
        throw badRequest("The seller hasn't accepted the seller terms yet. They must sign in and accept them first.");
    }
    if (input.decision === "request_changes") {
      // Papers named in the reasons are marked rejected, so the seller's form asks for a new one.
      for (const code of reasons) {
        const { doc, text } = SELLER_CHANGE_REASONS[code];
        if (!doc) continue;
        await tx.execute(sql`
          update seller_kyc_documents set status = 'rejected', reject_reason = ${text}, reviewed_by = ${context.user.id}, reviewed_at = now()
          where id = (select id from seller_kyc_documents where seller_id = ${input.id} and doc_type = ${doc} order by created_at desc limit 1)`);
      }
    }
    const out = await sellerTransition(tx, context, input.id, input.decision, note, { checklist: input.checklist, reasons });
    return { status: out.status };
  });
});

// Suspend / reactivate -----------------------------------------------------------------------------------------------------

const normName = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();

const suspend = os.admin.sellerAdmin.suspend.use(REVIEW).handler(async ({ input, context }) =>
  context.db.transaction(async (tx) => {
    const r = await tx.execute<{ name: string; display_name: string }>(sql`
      select coalesce((select s.name from stores s where s.seller_id = se.id and s.deleted_at is null order by s.created_at limit 1), se.display_name) as name, se.display_name
      from sellers se where se.id = ${input.id}`);
    const s = r.rows[0];
    if (!s) throw notFound("Seller");
    if (normName(input.confirmName) !== normName(s.name))
      throw badRequest(`Type the shop's name exactly, “${s.name}”, to confirm.`);
    const out = await sellerTransition(tx, context, input.id, "suspend", input.reason);
    return { status: out.status, holdId: out.holdId! };
  }),
);

const reactivate = os.admin.sellerAdmin.reactivate.use(REVIEW).handler(async ({ input, context }) =>
  context.db.transaction(async (tx) => {
    const out = await sellerTransition(tx, context, input.id, "reactivate", input.note);
    return { status: out.status, releasedHolds: out.releasedHolds };
  }),
);

// Profile ----------------------------------------------------------------------------------------------------------------

const profile = os.admin.sellerAdmin.profile.use(VIEW).handler(async ({ input, context: { db, user } }) => {
  const r = await db.execute<{ id: string; owner_user_id: string; registered_by: string | null; registered_by_id: string | null; suspended_at: Date | null; suspend_reason: string | null; is_platform_owned: boolean }>(sql`
    select se.id, se.owner_user_id, (select u.name from users u where u.id = se.registered_by) as registered_by, se.registered_by as registered_by_id,
      se.suspended_at, se.suspend_reason,
      se.is_platform_owned
    from sellers se where se.id = ${input.id}`);
  const s = r.rows[0];
  if (!s) throw notFound("Seller");
  const [m, money, bal, holds, payouts, stores, products, orders, rule, ded, feeSetting] = await Promise.all([
    db.execute<{ orders: number; orders30: number; delivered: number; returned: number; placed: number; cancelled: number; accept: string | null; ship: string | null }>(sql`
      select count(*) filter (where ${COUNTS_AS_SALE})::int as orders,
        count(*) filter (where ${COUNTS_AS_SALE} and so.created_at > now() - interval '30 days')::int as orders30,
        count(*) filter (where so.delivered_at is not null)::int as delivered,
        (select count(distinct r.seller_order_id)::int from returns r join seller_orders x on x.id = r.seller_order_id where x.seller_id = ${s.id}) as returned,
        count(*) filter (where so.status <> 'payment_pending')::int as placed,
        count(*) filter (where so.status in ('cancelled', 'rejected'))::int as cancelled,
        (select avg(extract(epoch from h.created_at - x.created_at) / 60) from order_status_history h join seller_orders x on x.id = h.seller_order_id
          where x.seller_id = ${s.id} and h.to_status = 'accepted') as accept,
        (select avg(extract(epoch from h.created_at - x.created_at) / 60) from order_status_history h join seller_orders x on x.id = h.seller_order_id
          where x.seller_id = ${s.id} and h.to_status = 'ready_for_pickup') as ship
      from seller_orders so where so.seller_id = ${s.id}`),
    sellerMoney(db, s.id),
    db.execute<{ b: string | null }>(sql`select balance_paise as b from ledger_accounts where code = ${`seller_payable:${s.id}`}`),
    db.execute<{ id: string; reason: string; sub_order_no: string | null; created_at: Date; by: string | null }>(sql`
      select h.id, h.reason, so.sub_order_no, h.created_at, u.name as by from payout_holds h
      left join seller_orders so on so.id = h.seller_order_id left join users u on u.id = h.created_by
      where h.seller_id = ${s.id} and h.released_at is null order by h.created_at desc`),
    db.execute<{ id: string; period_end: Date; net_paise: string; status: string; utr: string | null; paid_at: Date | null }>(sql`
      select id, period_end, net_paise, status, utr, paid_at from payouts where seller_id = ${s.id} order by period_end desc, created_at desc limit 10`),
    db.execute<{ id: string; name: string; slug: string; locality: string; is_open: boolean; n: number }>(sql`
      select st.id, st.name, st.slug, st.locality, st.is_open, (select count(*)::int from products p where p.store_id = st.id and p.deleted_at is null) as n
      from stores st where st.seller_id = ${s.id} and st.deleted_at is null order by st.created_at`),
    db.execute<{ id: string; title: string; status: string; image_key: string | null; price: string | null; on_hand: number; pending: boolean }>(sql`
      select p.id, p.title, p.status, p.pending_changes is not null as pending,
        (select m.storage_key from media m where m.owner_type = 'product' and m.owner_id = p.id order by m.sort limit 1) as image_key,
        (select min(v.price_paise) from product_variants v where v.product_id = p.id and v.deleted_at is null and v.is_active) as price,
        (select coalesce(sum(i.on_hand), 0)::int from inventory i join product_variants v on v.id = i.variant_id where v.product_id = p.id and v.deleted_at is null) as on_hand
      from products p join stores st on st.id = p.store_id where st.seller_id = ${s.id} and p.deleted_at is null order by p.updated_at desc limit 12`),
    db.execute<{ order_id: string; sub_order_no: string; status: string; total_paise: string; created_at: Date }>(sql`
      select so.order_id, so.sub_order_no, so.status, so.total_paise, so.created_at from seller_orders so
      where so.seller_id = ${s.id} and so.status <> 'payment_pending' order by so.created_at desc limit 10`),
    db.execute<{ percent_bps: number; fixed_paise: string; scope: string }>(sql`
      select percent_bps, fixed_paise, scope from commission_rules where status = 'active' and valid_from <= now() and (valid_to is null or valid_to > now())
        and ((scope = 'seller' and seller_id = ${s.id}) or scope = 'platform')
      order by case scope when 'seller' then 0 else 1 end limit 1`),
    db.execute<{ sales: string; commission: string; gst_commission: string; fee: string; gst_fee: string; taxes: string; fee_bps: number[] }>(sql`
      select coalesce(sum(so.subtotal_paise), 0) as sales, coalesce(sum(so.commission_paise), 0) as commission,
        coalesce(sum(so.gst_on_commission_paise), 0) as gst_commission, coalesce(sum(so.payment_fee_paise), 0) as fee,
        coalesce(sum(so.gst_on_payment_fee_paise), 0) as gst_fee, coalesce(sum(so.tcs_paise + so.tds_paise), 0) as taxes,
        coalesce(array_agg(distinct so.payment_fee_bps) filter (where so.payment_fee_paise > 0), '{}') as fee_bps
      from seller_orders so where so.seller_id = ${s.id} and ${COUNTS_AS_SALE}`),
    readPaymentFeeSetting(db),
  ]);
  const d = ded.rows[0]!;
  const currentFeeBps = s.is_platform_owned ? 0 : effectiveFeeBps(feeSetting);
  const x = m.rows[0]!;
  const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 1000) / 10 : null);
  return {
    id: s.id,
    registeredBy: s.registered_by,
    registeredByMe: s.registered_by_id === user.id,
    termsAccepted: await termsAccepted(db, s.owner_user_id),
    suspendedAt: isoOrNull(s.suspended_at),
    suspendReason: s.suspend_reason,
    metrics: {
      orders: x.orders,
      orders30d: x.orders30,
      returnRatePct: pct(x.returned, x.delivered),
      cancelRatePct: pct(x.cancelled, x.placed),
      avgAcceptMinutes: x.accept === null ? null : Math.round(Number(x.accept)),
      avgShipMinutes: x.ship === null ? null : Math.round(Number(x.ship)),
    },
    money: {
      owedNowPaise: money.owedNowPaise,
      earningsPaise: money.earningsPaise,
      ledgerBalancePaise: num(bal.rows[0]?.b),
      deductions: {
        salesPaise: num(d.sales),
        commissionPaise: num(d.commission),
        gstOnCommissionPaise: num(d.gst_commission),
        paymentFeePaise: num(d.fee),
        gstOnPaymentFeePaise: num(d.gst_fee),
        taxesHeldPaise: num(d.taxes),
        paymentFeeRateBps: feeRateForLabel(d.fee_bps, currentFeeBps),
        currentPaymentFeeBps: currentFeeBps,
      },
      holds: holds.rows.map((h) => ({ id: h.id, reason: h.reason, subOrderNo: h.sub_order_no, createdAt: iso(h.created_at), createdBy: h.by })),
      payouts: payouts.rows.map((p) => ({
        id: p.id,
        periodEnd: iso(p.period_end),
        netPaise: num(p.net_paise),
        status: p.status,
        utr: p.utr,
        paidAt: isoOrNull(p.paid_at),
      })),
    },
    stores: stores.rows.map((st) => ({ id: st.id, name: st.name, slug: st.slug, locality: st.locality, isOpen: st.is_open, products: st.n })),
    products: products.rows.map((p) => ({
      id: p.id,
      title: p.title,
      status: p.status,
      imageKey: p.image_key,
      pricePaise: p.price === null ? null : num(p.price),
      onHand: p.on_hand,
      hasPendingChanges: p.pending,
    })),
    orders: orders.rows.map((o) => ({ orderId: o.order_id, subOrderNo: o.sub_order_no, status: o.status, totalPaise: num(o.total_paise), placedAt: iso(o.created_at) })),
    commission: rule.rows[0] ? { percentBps: rule.rows[0].percent_bps, fixedPaise: num(rule.rows[0].fixed_paise), scope: rule.rows[0].scope } : null,
  };
});

// View as seller (read-only, logged) ------------------------------------------------------------------------------------------

const OPEN = sql`('confirmed', 'accepted', 'packed', 'ready_for_pickup', 'out_for_delivery', 'delivery_failed')`;

const viewAsSeller = os.admin.sellerAdmin.viewAsSeller.use(VIEW).handler(async ({ input, context }) => {
  const { db } = context;
  const r = await db.execute<{ id: string; status: string; owner_user_id: string; store_id: string | null; name: string; is_open: boolean | null; rating_avg: string | null; rating_count: number | null }>(sql`
    select se.id, se.status, se.owner_user_id, st.id as store_id, coalesce(st.name, se.display_name) as name, st.is_open, st.rating_avg, st.rating_count
    from sellers se left join lateral (select * from stores s where s.seller_id = se.id and s.deleted_at is null order by s.created_at limit 1) st on true
    where se.id = ${input.id}`);
  const s = r.rows[0];
  if (!s) throw notFound("Seller");
  const [today, open, products, notes, money] = await Promise.all([
    db.execute<{ orders: number; sales: string; open: number; low: number }>(sql`
      select count(*) filter (where ${COUNTS_AS_SALE} and (so.created_at at time zone 'Asia/Kolkata')::date = (now() at time zone 'Asia/Kolkata')::date)::int as orders,
        coalesce(sum(so.total_paise) filter (where ${COUNTS_AS_SALE} and (so.created_at at time zone 'Asia/Kolkata')::date = (now() at time zone 'Asia/Kolkata')::date), 0) as sales,
        count(*) filter (where so.status in ${OPEN})::int as open,
        (select count(*)::int from inventory i join product_variants v on v.id = i.variant_id join products p on p.id = v.product_id
          where p.store_id = ${s.store_id} and p.status = 'active' and p.deleted_at is null and v.deleted_at is null and i.on_hand - i.reserved <= 2) as low
      from seller_orders so where so.seller_id = ${s.id}`),
    db.execute<{ sub_order_no: string; status: string; total_paise: string; items: number; created_at: Date }>(sql`
      select so.sub_order_no, so.status, so.total_paise, (select coalesce(sum(oi.qty), 0)::int from order_items oi where oi.seller_order_id = so.id) as items, so.created_at
      from seller_orders so where so.seller_id = ${s.id} and so.status in ${OPEN} order by so.created_at limit 20`),
    db.execute<{ id: string; title: string; status: string; image_key: string | null; price: string | null; on_hand: number }>(sql`
      select p.id, p.title, p.status,
        (select m.storage_key from media m where m.owner_type = 'product' and m.owner_id = p.id order by m.sort limit 1) as image_key,
        (select min(v.price_paise) from product_variants v where v.product_id = p.id and v.deleted_at is null and v.is_active) as price,
        (select coalesce(sum(i.on_hand), 0)::int from inventory i join product_variants v on v.id = i.variant_id where v.product_id = p.id and v.deleted_at is null) as on_hand
      from products p where p.store_id = ${s.store_id} and p.deleted_at is null order by p.updated_at desc limit 30`),
    db.execute<{ title: string; body: string; created_at: Date }>(sql`
      select title, body, created_at from notifications where user_id = ${s.owner_user_id} and channel = 'inapp' order by created_at desc limit 10`),
    sellerMoney(db, s.id),
  ]);
  await audit(db, context, { action: "seller.view_as", entityType: "seller", entityId: s.id, reason: "Read-only view of the seller console" });
  const t = today.rows[0]!;
  return {
    sellerId: s.id,
    storeName: s.name,
    status: s.status,
    isOpen: Boolean(s.is_open),
    viewedAt: new Date().toISOString(),
    today: { orders: t.orders, salesPaise: num(t.sales), openOrders: t.open, lowStock: t.low },
    owedNowPaise: money.owedNowPaise,
    rating: { avg: Number(s.rating_avg ?? 0), count: s.rating_count ?? 0 },
    openOrders: open.rows.map((o) => ({ subOrderNo: o.sub_order_no, status: o.status, totalPaise: num(o.total_paise), items: o.items, placedAt: iso(o.created_at) })),
    products: products.rows.map((p) => ({
      id: p.id,
      title: p.title,
      status: p.status,
      imageKey: p.image_key,
      pricePaise: p.price === null ? null : num(p.price),
      onHand: p.on_hand,
    })),
    notifications: notes.rows.map((n) => ({ title: n.title, body: n.body ?? "", createdAt: iso(n.created_at) })),
  };
});

// Register a seller --------------------------------------------------------------------------------------------------------

const DEFAULT_HOURS = {
  mon: ["08:00", "19:00"],
  tue: ["08:00", "19:00"],
  wed: ["08:00", "19:00"],
  thu: ["08:00", "19:00"],
  fri: ["08:00", "19:00"],
  sat: ["08:00", "19:00"],
  sun: null,
};

/** A Postgres text[] literal; quotes and backslashes are dropped (pincodes are digits, localities are names). */
const textArray = (xs: string[]) => `{${xs.map((x) => `"${x.replace(/["\\]/g, "")}"`).join(",")}}`;

/** The chosen localities as the locality list spells them; refuses names that aren't on it. */
async function knownLocalities(db: Exec, names: string[]): Promise<string[]> {
  if (!names.length) return [];
  const wanted = [...new Set(names.map((n) => n.toLowerCase()))];
  const known = await db.execute<{ name: string }>(sql`
    select distinct on (lower(name)) name from localities where lower(name) = any(${textArray(wanted)}::text[]) order by lower(name), name`);
  if (known.rows.length !== wanted.length) throw badRequest("Choose the localities the shop delivers to from the list.");
  return known.rows.map((r) => r.name);
}

const register = os.admin.sellerAdmin.register.use(REVIEW).handler(async ({ input, context }) => {
  const { db, user } = context;
  const b = input.business;
  if (b.gstin && b.gstin.slice(2, 12) !== b.pan) throw badRequest("This GSTIN belongs to a different PAN. Check both numbers.");
  const out = await db.transaction(async (tx) => {
    const existing = await tx.execute<{ id: string; role: string }>(sql`select id, role from users where phone_number = ${input.ownerPhone} for update`);
    let ownerId = existing.rows[0]?.id;
    const createdAccount = !ownerId;
    if (existing.rows[0]) {
      if (/(^|,)(support|finance|catalog|admin|superadmin)(,|$)/.test(existing.rows[0].role))
        throw conflict("This number belongs to a NEIKart staff account. Use the shopkeeper's own number.");
      const has = await tx.execute(sql`select 1 from sellers where owner_user_id = ${ownerId}`);
      if (has.rows[0]) throw conflict("This phone number already has a shop application. Open it from the sellers list.");
    } else {
      const email = `${input.ownerPhone.replace(/\D/g, "")}@phone.toumunbazaar.invalid`;
      const u = await tx.execute<{ id: string }>(sql`
        insert into users (name, email, phone_number, phone_number_verified, role) values (${input.ownerName}, ${email}, ${input.ownerPhone}, false, 'customer')
        on conflict (email) do nothing returning id`);
      if (!u.rows[0]) throw conflict("An account with this phone already exists. Refresh and try again.");
      ownerId = u.rows[0].id;
    }
    const loc = await tx.execute<{ name: string; pincode: string; district: string; state_code: string; serviceable: boolean }>(sql`
      select l.name, l.pincode, p.district, p.state_code, p.is_serviceable as serviceable
      from localities l join pincodes p on p.pincode = l.pincode where l.id = ${input.shop.localityId}`);
    const l = loc.rows[0];
    if (!l) throw badRequest("Choose the shop's locality from the list.");
    if (!l.serviceable) throw badRequest("NEIKart doesn't deliver from this area yet.");
    if (l.district.toLowerCase() !== SELLER_DISTRICT.toLowerCase()) throw badRequest(`Shops must be in ${SELLER_DISTRICT} district for now.`);
    const se = await tx.execute<{ id: string }>(sql`
      insert into sellers (owner_user_id, legal_name, display_name, business_type, pan_last4, pan_holder_name, gstin, gst_enrolment_no, contact_email,
        status, kyc_step, registered_by)
      values (${ownerId}, ${b.legalName}, ${b.displayName}, ${b.businessType}, ${b.pan.slice(6)}, ${b.panHolderName}, ${b.gstin ?? null},
        ${b.gstEnrolmentNo ?? null}, ${input.shop.contactEmail}, 'draft', 4, ${user.id})
      returning id`);
    const sellerId = se.rows[0]!.id;
    await tx.execute(sql`insert into seller_members (seller_id, user_id, role) values (${sellerId}, ${ownerId}, 'owner')`);
    const base = slugify(input.shop.name) || "shop";
    const taken = await tx.execute<{ slug: string }>(sql`select slug from stores where slug = ${base} or slug like ${`${base}-%`}`);
    const used = new Set(taken.rows.map((x) => x.slug));
    let slug = base;
    for (let i = 2; used.has(slug); i++) slug = `${base}-${i}`;
    const sh = input.shop;
    // Where the shop delivers: the same three choices as the seller's own onboarding (radius, pincodes, localities).
    const mode = sh.deliveryMode ?? "radius";
    const pincodes = mode === "pincodes" ? [...new Set(sh.deliveryPincodes ?? [])] : [];
    const zones = mode === "zones" ? await knownLocalities(tx, sh.deliveryLocalities ?? []) : [];
    await tx.execute(sql`
      insert into stores (seller_id, name, slug, tagline, owner_name, phone, line1, locality, city, district, state_code, pincode, location,
        delivery_radius_m, prep_minutes, opening_hours, is_open, delivery_mode, delivery_pincodes, delivery_localities)
      values (${sellerId}, ${sh.name}, ${slug}, ${sh.tagline ?? null}, ${sh.ownerName}, ${sh.phone}, ${sh.line1}, ${l.name}, ${l.district}, ${l.district},
        ${l.state_code}, ${l.pincode}, (select point from localities where id = ${sh.localityId}), ${sh.deliveryRadiusM}, ${sh.prepMinutes},
        ${JSON.stringify(DEFAULT_HOURS)}::jsonb, true, ${mode}, ${textArray(pincodes)}::text[], ${textArray(zones)}::text[])`);
    const p = input.payout;
    // Only the last four digits are kept; the full number goes to Cashfree Payouts for the bank check (registerPayoutAccount).
    if (p.method === "bank")
      await tx.execute(sql`
        insert into seller_payout_accounts (seller_id, method, holder_name, account_last4, ifsc, is_primary) values (${sellerId}, 'bank', ${p.holderName}, ${p.accountNumber.slice(-4)}, ${p.ifsc}, true)`);
    else
      await tx.execute(sql`
        insert into seller_payout_accounts (seller_id, method, holder_name, upi_id, is_primary) values (${sellerId}, 'upi', ${p.holderName}, ${p.upiId}, true)`);
    await audit(tx, context, {
      action: "seller.register",
      entityType: "seller",
      entityId: sellerId,
      after: {
        legalName: b.legalName,
        displayName: b.displayName,
        storeName: sh.name,
        locality: l.name,
        deliveryArea: mode === "pincodes" ? { mode, pincodes } : mode === "zones" ? { mode, localities: zones } : { mode, radiusM: sh.deliveryRadiusM },
        createdAccount,
        registeredBy: user.id,
      },
      reason: input.note ?? "Registered by staff for the shopkeeper",
    });
    await tellSeller(
      tx,
      sellerId,
      "NEIKart started your shop application",
      `NEIKart staff filled in your shop details for “${sh.name}”. Check them, accept the seller terms and send the application.`,
      "/onboarding",
    );
    return { sellerId, createdAccount };
  });
  // With Cashfree Payouts keys: bank check and beneficiary, in the background (as for sellers who apply themselves).
  const p = input.payout;
  void registerPayoutAccount(
    db,
    out.sellerId,
    p.method === "bank"
      ? { method: "bank", holderName: p.holderName, accountNumber: p.accountNumber, ifsc: p.ifsc }
      : { method: "upi", holderName: p.holderName, upiId: p.upiId },
  ).catch((e: unknown) => console.error("payout account check failed", e instanceof Error ? e.message : e));
  return out;
});

export const adminSellerAdminRouter = {
  sellerAdmin: { queueSummary, queue, review, decide, suspend, reactivate, profile, viewAsSeller, register },
};
