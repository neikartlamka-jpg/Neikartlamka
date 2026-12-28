import { ORPCError } from "@orpc/server";
import { sql } from "drizzle-orm";
import {
  ADMIN_SELLER_STATUSES,
  type AdminSellerAction,
  type AdminSellerStatus,
} from "@toumun/contracts";
import { z } from "zod";
import { badRequest, conflict, notFound, os, requireStaff } from "../../orpc";
import type { Db, Tx } from "../../db";
import { registerExport } from "../../lib/exports";
import { maskPhone } from "../../lib/pii";
import { notTestSeller } from "../../lib/test-users";
import { audit, history, iso, isoOrNull, num, tellSeller, type AdminActor } from "./audit";
import { COUNTS_AS_SALE } from "./overview";

/** Which decisions are open from each status. */
const ACTIONS: Record<AdminSellerStatus, AdminSellerAction[]> = {
  draft: [],
  kyc_pending: ["approve", "request_changes", "reject"],
  needs_changes: ["approve", "reject"],
  active: ["suspend"],
  suspended: ["reactivate"],
  rejected: [],
};
const TO: Record<AdminSellerAction, AdminSellerStatus> = {
  approve: "active",
  request_changes: "needs_changes",
  reject: "rejected",
  suspend: "suspended",
  reactivate: "active",
};
const NEEDS_NOTE = new Set<AdminSellerAction>(["request_changes", "reject", "suspend"]);

type SellerRowDb = {
  id: string;
  display_name: string;
  legal_name: string;
  store_name: string | null;
  store_slug: string | null;
  locality: string | null;
  owner_name: string;
  owner_phone: string | null;
  business_type: string;
  status: AdminSellerStatus;
  is_platform_owned: boolean;
  product_count: number;
  document_count: number;
  gmv: string;
  created_at: Date;
  updated_at: Date;
  approved_at: Date | null;
};

/**
 * The sellers list (and its download). Shops whose owner is a test account (e2e runs) only show up when searched
 * for, so they never fill the tabs; their counts are left out too.
 */
async function sellerRows(db: Db, f: { status?: AdminSellerStatus; q?: string }, limit: number) {
  const like = f.q ? `%${f.q}%` : null;
  const r = await db.execute<SellerRowDb>(sql`
    select se.id, se.display_name, se.legal_name, st.name as store_name, st.slug as store_slug, st.locality,
      u.name as owner_name, u.phone_number as owner_phone, se.business_type, se.status, se.is_platform_owned,
      (select count(*)::int from products p where p.store_id = st.id and p.deleted_at is null) as product_count,
      (select count(*)::int from seller_kyc_documents d where d.seller_id = se.id) as document_count,
      (select coalesce(sum(so.total_paise), 0) from seller_orders so where so.seller_id = se.id and ${COUNTS_AS_SALE}) as gmv,
      se.created_at, se.updated_at, se.approved_at
    from sellers se join users u on u.id = se.owner_user_id
    left join stores st on st.seller_id = se.id and st.deleted_at is null
    where (${f.status ?? null}::text is null or se.status = ${f.status ?? null})
      and (${like}::text is null or se.display_name ilike ${like} or se.legal_name ilike ${like} or st.name ilike ${like} or u.phone_number like ${like} or u.name ilike ${like})
      and (${like}::text is not null or ${notTestSeller("se")})
    order by case se.status when 'kyc_pending' then 0 when 'needs_changes' then 1 else 2 end, se.updated_at desc
    limit ${limit}`);
  return r.rows;
}

const sellers = os.admin.sellers.use(requireStaff("sellers.view")).handler(async ({ input, context }) => {
  const rows = await sellerRows(context.db, input, 200);
  const c = await context.db.execute<{ status: AdminSellerStatus; n: number }>(
    sql`select se.status, count(*)::int as n from sellers se where ${notTestSeller("se")} group by se.status`,
  );
  const counts = Object.fromEntries(
    ADMIN_SELLER_STATUSES.map((s) => [s, c.rows.find((x) => x.status === s)?.n ?? 0]),
  ) as Record<AdminSellerStatus, number>;
  return {
    counts,
    items: rows.map((s) => ({
      id: s.id,
      displayName: s.display_name,
      legalName: s.legal_name,
      storeName: s.store_name,
      storeSlug: s.store_slug,
      locality: s.locality,
      ownerName: s.owner_name,
      // Masked like every other admin list; the full number comes from admin.reveal (pii.reveal, audited) on the seller page.
      ownerPhone: maskPhone(s.owner_phone),
      businessType: s.business_type,
      status: s.status,
      isPlatformOwned: s.is_platform_owned,
      productCount: s.product_count,
      documentCount: s.document_count,
      gmvPaise: num(s.gmv),
      createdAt: iso(s.created_at),
      submittedAt:
        s.status === "kyc_pending" || s.status === "needs_changes" ? iso(s.updated_at) : null,
      approvedAt: isoOrNull(s.approved_at),
    })),
  };
});

const mask = (s: string | null) => (s ? `•••• ${s}` : "••••");
const maskUpi = (upi: string | null) => {
  if (!upi) return "••••";
  const [name = "", host = ""] = upi.split("@");
  return `${name.slice(0, 2)}${"•".repeat(Math.max(2, name.length - 2))}@${host}`;
};

const seller = os.admin.seller.use(requireStaff("sellers.view")).handler(async ({ input, context }) => {
  const { db } = context;
  const r = await db.execute<{
    id: string;
    status: AdminSellerStatus;
    review_note: string | null;
    is_platform_owned: boolean;
    created_at: Date;
    approved_at: Date | null;
    legal_name: string;
    display_name: string;
    business_type: string;
    pan_last4: string | null;
    pan_holder_name: string | null;
    gstin: string | null;
    gst_enrolment_no: string | null;
    contact_email: string | null;
    user_id: string;
    owner_name: string;
    owner_phone: string | null;
    joined_at: Date;
  }>(sql`
    select se.id, se.status, se.review_note, se.is_platform_owned, se.created_at, se.approved_at, se.legal_name, se.display_name, se.business_type,
      se.pan_last4, se.pan_holder_name, se.gstin, se.gst_enrolment_no, se.contact_email,
      u.id as user_id, u.name as owner_name, u.phone_number as owner_phone, u.created_at as joined_at
    from sellers se join users u on u.id = se.owner_user_id where se.id = ${input.id}`);
  const s = r.rows[0];
  if (!s) throw notFound("Seller");
  const st = await db.execute<{
    id: string;
    name: string;
    slug: string;
    tagline: string | null;
    owner_name: string;
    phone: string;
    line1: string;
    locality: string;
    city: string;
    pincode: string;
    delivery_radius_m: number;
    prep_minutes: number;
    delivery_fee_paise: string;
    free_delivery_above_paise: string | null;
    is_open: boolean;
    rating_avg: string;
    rating_count: number;
  }>(
    sql`select * from stores where seller_id = ${s.id} and deleted_at is null order by created_at limit 1`,
  );
  const store = st.rows[0] ?? null;
  const pay = await db.execute<{
    method: "bank" | "upi";
    holder_name: string;
    account_last4: string | null;
    ifsc: string | null;
    upi_id: string | null;
    verified_at: Date | null;
  }>(sql`
    select method, holder_name, account_last4, ifsc, upi_id, verified_at from seller_payout_accounts where seller_id = ${s.id} order by is_primary desc, created_at desc limit 1`);
  const p = pay.rows[0];
  const docs = await db.execute<{
    id: string;
    doc_type: string;
    storage_key: string;
    status: "pending" | "approved" | "rejected";
    reject_reason: string | null;
    created_at: Date;
  }>(sql`
    select id, doc_type, storage_key, status, reject_reason, created_at from seller_kyc_documents where seller_id = ${s.id} order by created_at`);
  const stats = await db.execute<{
    products: number;
    live: number;
    orders: number;
    gmv: string;
  }>(sql`
    select (select count(*)::int from products p join stores st on st.id = p.store_id where st.seller_id = ${s.id} and p.deleted_at is null) as products,
      (select count(*)::int from products p join stores st on st.id = p.store_id where st.seller_id = ${s.id} and p.deleted_at is null and p.status = 'active') as live,
      (select count(*)::int from seller_orders so where so.seller_id = ${s.id} and ${COUNTS_AS_SALE}) as orders,
      (select coalesce(sum(so.total_paise), 0) from seller_orders so where so.seller_id = ${s.id} and ${COUNTS_AS_SALE}) as gmv`);
  const x = stats.rows[0]!;
  return {
    id: s.id,
    status: s.status,
    reviewNote: s.review_note,
    isPlatformOwned: s.is_platform_owned,
    createdAt: iso(s.created_at),
    approvedAt: isoOrNull(s.approved_at),
    business: {
      legalName: s.legal_name,
      displayName: s.display_name,
      businessType: s.business_type,
      panLast4: s.pan_last4,
      panHolderName: s.pan_holder_name,
      gstin: s.gstin,
      gstEnrolmentNo: s.gst_enrolment_no,
      contactEmail: s.contact_email,
    },
    owner: {
      userId: s.user_id,
      name: s.owner_name,
      phone: s.owner_phone,
      joinedAt: iso(s.joined_at),
    },
    store: store
      ? {
          id: store.id,
          name: store.name,
          slug: store.slug,
          tagline: store.tagline,
          ownerName: store.owner_name,
          phone: store.phone,
          address: `${store.line1}, ${store.locality}, ${store.city} ${store.pincode}`,
          locality: store.locality,
          pincode: store.pincode,
          deliveryRadiusM: store.delivery_radius_m,
          prepMinutes: store.prep_minutes,
          deliveryFeePaise: num(store.delivery_fee_paise),
          freeDeliveryAbovePaise:
            store.free_delivery_above_paise === null ? null : num(store.free_delivery_above_paise),
          isOpen: store.is_open,
          ratingAvg: Number(store.rating_avg),
          ratingCount: store.rating_count,
        }
      : null,
    payout: p
      ? {
          method: p.method,
          holderName: p.holder_name,
          masked: p.method === "bank" ? mask(p.account_last4) : maskUpi(p.upi_id),
          ifsc: p.ifsc,
          verified: Boolean(p.verified_at),
        }
      : null,
    documents: docs.rows.map((d) => ({
      id: d.id,
      docType: d.doc_type as "pan",
      kind: d.storage_key.endsWith(".pdf") ? ("pdf" as const) : ("image" as const),
      status: d.status,
      rejectReason: d.reject_reason,
      uploadedAt: iso(d.created_at),
    })),
    stats: { products: x.products, liveProducts: x.live, orders: x.orders, gmvPaise: num(x.gmv) },
    actions: s.is_platform_owned ? [] : ACTIONS[s.status],
    // Every opened paper is logged (kyc.view); the page folds runs of them into one line, so fetch more.
    history: await history(db, "seller", s.id, 100),
  };
});

/** Shown when the staff member who registered a shop tries to approve it (also in the admin UI). */
export const SELF_REGISTERED_APPROVE = "Someone else has to approve a shop you registered.";

/**
 * Moves a seller between statuses (approve, request changes, reject, suspend, reactivate) with its side effects:
 * roles and papers on approval, a payout hold while suspended (released on reactivation), the audit line and the
 * seller's notification. Used by admin.sellerAction and the approval queue (seller-admin.ts).
 */
export async function sellerTransition(
  tx: Tx,
  actor: AdminActor,
  id: string,
  action: AdminSellerAction,
  note: string | null,
  extra: { checklist?: unknown; reasons?: string[] } = {},
): Promise<{ status: AdminSellerStatus; holdId: string | null; releasedHolds: number }> {
  if (NEEDS_NOTE.has(action) && !note) throw badRequest("Write a short note so the seller knows why.");
  const r = await tx.execute<{
    status: AdminSellerStatus;
    owner_user_id: string;
    is_platform_owned: boolean;
    registered_by: string | null;
  }>(sql`
    select status, owner_user_id, is_platform_owned, registered_by from sellers where id = ${id} for update`);
  const s = r.rows[0];
  if (!s) throw notFound("Seller");
  if (s.is_platform_owned || !ACTIONS[s.status].includes(action))
    throw conflict("This shop's status changed. Refresh to see the latest.");
  // Two-person rule: whoever typed a shop in for its owner (details, papers, payout account) can't also approve it.
  // Both approval paths (admin.sellerAction and the approval queue) come through here.
  if (action === "approve" && s.registered_by && s.registered_by === actor.user.id)
    throw new ORPCError("FORBIDDEN", { message: SELF_REGISTERED_APPROVE });
  const to = TO[action];
  await tx.execute(sql`
    update sellers set status = ${to}, updated_at = now(),
      review_note = ${action === "approve" || action === "reactivate" ? null : note},
      approved_at = ${action === "approve" ? sql`now()` : sql`approved_at`},
      suspended_at = ${action === "suspend" ? sql`now()` : action === "reactivate" ? null : sql`suspended_at`},
      suspend_reason = ${action === "suspend" ? note : action === "reactivate" ? null : sql`suspend_reason`}
    where id = ${id}`);
  if (action === "approve") {
    // The owner becomes a seller (keeping any other roles), and their papers are marked as checked.
    await tx.execute(sql`
      update users set role = case when role = 'customer' then 'seller' when ',' || role || ',' like '%,seller,%' then role else role || ',seller' end, updated_at = now()
      where id = ${s.owner_user_id}`);
    await tx.execute(sql`
      update seller_kyc_documents set status = 'approved', reviewed_by = ${actor.user.id}, reviewed_at = now() where seller_id = ${id} and status = 'pending'`);
  }
  let holdId: string | null = null;
  let releasedHolds = 0;
  if (action === "suspend") {
    // Money owed stays owed, but nothing is paid out while the shop is paused (payout runs skip held sellers).
    const h = await tx.execute<{ id: string }>(sql`
      insert into payout_holds (seller_id, reason, created_by) values (${id}, ${`${SUSPEND_HOLD_PREFIX}${note}`}, ${actor.user.id}) returning id`);
    holdId = h.rows[0]!.id;
  }
  if (action === "reactivate") {
    const rel = await tx.execute(sql`
      update payout_holds set released_at = now(), released_by = ${actor.user.id}, release_note = ${note ?? "Shop reactivated"}
      where seller_id = ${id} and seller_order_id is null and released_at is null and reason like ${`${SUSPEND_HOLD_PREFIX}%`} returning id`);
    releasedHolds = rel.rows.length;
  }
  await audit(tx, actor, {
    action: `seller.${action}`,
    entityType: "seller",
    entityId: id,
    before: { status: s.status },
    after: { status: to, ...(holdId ? { holdId } : {}), ...(releasedHolds ? { releasedHolds } : {}), ...extra },
    reason: note,
  });
  const message: Record<AdminSellerAction, [string, string]> = {
    approve: ["Your shop is live", "NEIKart approved your shop. Add products and start taking orders."],
    request_changes: ["Your application needs a change", note ?? ""],
    reject: ["Your application was not approved", note ?? ""],
    suspend: [
      "Your shop is paused",
      `${note ?? ""} Your products are hidden from customers and payouts are on hold until NEIKart reactivates the shop.`.trim(),
    ],
    reactivate: ["Your shop is live again", "NEIKart reactivated your shop. Your products are back on sale and payouts resume."],
  };
  await tellSeller(
    tx,
    id,
    ...message[action],
    action === "request_changes" ? "/onboarding" : "/",
    // The application decision also goes by SMS (phase1plan.md 9.6); suspensions stay in-app, email and push.
    {
      templateCode: "seller.application_decision",
      sms: action === "approve" || action === "request_changes" || action === "reject",
    },
  );
  return { status: to, holdId, releasedHolds };
}

/** Reason prefix of the payout hold a suspension creates (released again on reactivation). */
export const SUSPEND_HOLD_PREFIX = "Shop suspended: ";

const sellerAction = os.admin.sellerAction.use(requireStaff("sellers.review")).handler(async ({ input, context }) =>
  context.db.transaction(async (tx) => {
    const out = await sellerTransition(tx, context, input.id, input.action, input.note ?? null);
    return { status: out.status };
  }),
);

export const sellersRouter = { sellers, seller, sellerAction };

// Download (lib/exports.ts): the list as filtered on /sellers ------------------------------------------------------

/** The client's status names (phase2plan.md 4.2), as on the page. */
const STATUS_WORD: Record<AdminSellerStatus, string> = {
  draft: "Pending",
  kyc_pending: "Under review",
  needs_changes: "Corrections needed",
  active: "Approved",
  suspended: "Suspended",
  rejected: "Rejected",
};
const BUSINESS_WORD: Record<string, string> = {
  individual: "Individual",
  proprietorship: "Sole owner",
  partnership: "Partnership",
  llp: "LLP",
  company: "Company",
};

// Not strict: the Export button sends the page's other URL settings (sort, saved view) too; they are dropped.
const SellerExportParams = z.object({
  status: z.enum(ADMIN_SELLER_STATUSES).optional().catch(undefined),
  q: z.string().trim().max(80).optional(),
});
type SellerExportParams = z.infer<typeof SellerExportParams>;
type SellerExportRow = SellerRowDb & { phone: string };

registerExport<SellerExportParams, SellerExportRow>("sellers", {
  permission: "sellers.view",
  title: (p) => `Sellers${p.status ? `, ${STATUS_WORD[p.status].toLowerCase()}` : ""}${p.q ? ` matching "${p.q}"` : ""}`,
  description:
    "Every seller in the list as filtered: shop, owner, status, products and sales. Owner phone numbers are masked unless your role may see them.",
  params: SellerExportParams as z.ZodType<SellerExportParams>,
  personalData: true,
  columns: [
    { header: "Shop", type: "text", width: 26, value: (r) => r.store_name ?? r.display_name },
    { header: "Business name", type: "text", width: 28, value: (r) => r.legal_name },
    { header: "Business type", type: "text", width: 14, value: (r) => BUSINESS_WORD[r.business_type] ?? r.business_type },
    { header: "Owner", type: "text", width: 20, value: (r) => r.owner_name },
    { header: "Owner phone", type: "text", width: 15, value: (r) => r.phone },
    { header: "Locality", type: "text", width: 16, value: (r) => r.locality },
    { header: "Status", type: "text", width: 16, value: (r) => STATUS_WORD[r.status] ?? r.status },
    { header: "Own store", type: "text", width: 9, value: (r) => (r.is_platform_owned ? "Yes" : "") },
    { header: "Products", type: "integer", width: 9, total: true, value: (r) => r.product_count },
    { header: "Papers", type: "integer", width: 8, value: (r) => r.document_count },
    { header: "Sales", type: "money", width: 13, total: true, value: (r) => Number(r.gmv) },
    { header: "Joined", type: "date", width: 12, value: (r) => r.created_at },
    { header: "Approved", type: "date", width: 12, value: (r) => r.approved_at },
  ],
  rows: async (db, p, who) =>
    (await sellerRows(db, p, 200_001)).map((r) => ({
      ...r,
      phone: (who.revealPii ? r.owner_phone : maskPhone(r.owner_phone)) ?? "",
    })),
});
