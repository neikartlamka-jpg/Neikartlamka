import { ORPCError } from "@orpc/server";
import { sql } from "drizzle-orm";
import type { AccountSettings, MyCoupon, MyReview } from "@toumun/contracts";
import { formatINR } from "@toumun/utils/money";
import type { Db, Tx } from "../../db";
import { prefOn } from "@toumun/domain";
import {
  featureEnabled,
  loadNotifyPrefs,
  PREF_EMAIL_OPTOUT,
  PREF_WHATSAPP,
  WHATSAPP_FLAG,
} from "../../lib/notify";
import { badRequest, conflict, notFound, os, requireUser } from "../../orpc";
import { setNotificationPreference } from "./notifications";
import { DELETION_SUBJECT, myTickets, openTicket } from "./support-desk";
import { requireStepUp } from "../../lib/step-up";
import { openDataRequest } from "../../lib/data-requests";
import { accountSecurityRouter } from "./security";
import { LIVE_REDEMPTION } from "../../lib/coupon-usage";
import { reviewPhotos, setReviewPhotos } from "./review-photos";

const iso = (d: Date | string | null) => (d == null ? null : new Date(d).toISOString());
const realEmail = (email: string | null | undefined) =>
  email && !email.endsWith(".invalid") && !email.includes("@phone.") ? email : null;

// Reviews ----------------------------------------------------------------------

type ReviewRow = {
  id: string;
  rating: number;
  body: string;
  status: MyReview["status"];
  seller_reply: string | null;
  created_at: Date;
  product_id: string;
  slug: string;
  title: string;
  image_key: string | null;
  store_name: string;
  order_item_id: string | null;
};

async function listMyReviews(db: Db, userId: string, onlyId?: string): Promise<MyReview[]> {
  const r = await db.execute<ReviewRow>(sql`
    select rv.id, rv.rating, rv.body, rv.status, rv.seller_reply, rv.created_at, rv.order_item_id, p.id as product_id, p.slug, p.title, st.name as store_name,
      (select m.storage_key from media m where m.owner_type = 'product' and m.owner_id = p.id and m.status = 'ready' order by m.sort limit 1) as image_key
    from reviews rv join products p on p.id = rv.product_id join stores st on st.id = p.store_id
    where rv.user_id = ${userId} and (${onlyId ?? null}::uuid is null or rv.id = ${onlyId ?? null}::uuid)
    order by rv.created_at desc limit 200`);
  const photos = await reviewPhotos(
    db,
    r.rows.map((x) => x.id),
    false,
  );
  return r.rows.map((x) => ({
    id: x.id,
    rating: Number(x.rating),
    body: x.body,
    status: x.status,
    sellerReply: x.seller_reply,
    createdAt: iso(x.created_at)!,
    product: { id: x.product_id, slug: x.slug, title: x.title, imageKey: x.image_key },
    storeName: x.store_name,
    orderItemId: x.order_item_id,
    photos: photos.get(x.id) ?? [],
  }));
}

/** Keeps the product's and the shop's star average in step after a review changes. */
export async function refreshRatings(db: Db | Tx, productId: string) {
  await db.execute(sql`
    update products p set rating_avg = coalesce(x.avg, 0), rating_count = x.n
    from (select round(avg(rating)::numeric, 1) as avg, count(*)::int as n from reviews where product_id = ${productId} and status = 'published') x
    where p.id = ${productId}`);
  await db.execute(sql`
    update stores s set rating_avg = coalesce(x.avg, 0), rating_count = x.n
    from (select round(avg(rv.rating)::numeric, 1) as avg, count(*)::int as n from reviews rv join products p on p.id = rv.product_id
      where p.store_id = (select store_id from products where id = ${productId}) and rv.status = 'published') x
    where s.id = (select store_id from products where id = ${productId})`);
}

const reviews = os.account.reviews
  .use(requireUser)
  .handler(({ context }) => listMyReviews(context.db, context.user.id));

const updateReview = os.account.updateReview
  .use(requireUser)
  .handler(async ({ input, context }) => {
    const { db, user } = context;
    const row = await db.transaction(async (tx) => {
      const r = await tx.execute<{ product_id: string; order_item_id: string | null }>(sql`
      update reviews set rating = ${input.rating}, body = ${input.body}, edited_at = now() where id = ${input.id} and user_id = ${user.id}
      returning product_id, order_item_id`);
      const row = r.rows[0];
      if (!row) throw notFound("Review");
      if (input.photoIds) {
        if (!row.order_item_id)
          throw badRequest("Photos can be added only to a review of something you bought.");
        await setReviewPhotos(tx, {
          userId: user.id,
          reviewId: input.id,
          orderItemId: row.order_item_id,
          photoIds: input.photoIds,
        });
      }
      return row;
    });
    await refreshRatings(db, row.product_id);
    return (await listMyReviews(db, user.id, input.id))[0]!;
  });

const deleteReview = os.account.deleteReview
  .use(requireUser)
  .handler(async ({ input, context }) => {
    const { db, user } = context;
    const r = await db.execute<{ product_id: string }>(
      sql`delete from reviews where id = ${input.id} and user_id = ${user.id} returning product_id`,
    );
    const row = r.rows[0];
    if (!row) throw notFound("Review");
    await db.execute(sql`delete from media where owner_type = 'review' and owner_id = ${input.id}`);
    await refreshRatings(db, row.product_id);
    return { ok: true as const };
  });

// Returns and refunds ---------------------------------------------------------------

const RETURN_LABEL = {
  requested: "Requested",
  approved: "Approved · pickup soon",
  rejected: "Not approved",
  picked: "Picked up",
  received: "Received by the shop",
  refunded: "Refunded",
} as const;

const returns = os.account.returns.use(requireUser).handler(async ({ context }) => {
  const r = await context.db.execute<{
    id: string;
    status: keyof typeof RETURN_LABEL;
    reason_code: string;
    note: string | null;
    decision_note: string | null;
    created_at: Date;
    updated_at: Date;
    order_id: string;
    order_no: string;
    sub_order_no: string;
    store_name: string;
    items: { title: string; qty: number; imageKey: string | null }[] | null;
  }>(sql`
    select rt.id, rt.status, rt.reason_code, rt.note, rt.decision_note, rt.created_at, rt.updated_at,
      o.id as order_id, o.order_no, so.sub_order_no, st.name as store_name,
      (select json_agg(json_build_object('title', oi.title_snapshot, 'qty', ri.qty, 'imageKey', oi.image_key) order by oi.id)
        from return_items ri join order_items oi on oi.id = ri.order_item_id where ri.return_id = rt.id) as items
    from returns rt join seller_orders so on so.id = rt.seller_order_id join orders o on o.id = so.order_id join stores st on st.id = so.store_id
    where rt.user_id = ${context.user.id} order by rt.created_at desc limit 100`);
  return r.rows.map((x) => ({
    id: x.id,
    status: x.status,
    statusLabel: RETURN_LABEL[x.status] ?? x.status,
    reasonCode: x.reason_code,
    note: x.note,
    decisionNote: x.decision_note,
    createdAt: iso(x.created_at)!,
    updatedAt: iso(x.updated_at)!,
    orderId: x.order_id,
    orderNo: x.order_no,
    subOrderNo: x.sub_order_no,
    storeName: x.store_name,
    items: (x.items ?? []).map((i) => ({
      title: i.title,
      qty: Number(i.qty),
      imageKey: i.imageKey,
    })),
  }));
});

const REFUND_LABEL = {
  awaiting_approval: "Being reviewed",
  pending: "Refund started",
  processed: "Refunded",
  failed: "Delayed · we're on it",
  rejected: "Not approved",
} as const;

function refundNote(status: keyof typeof REFUND_LABEL, method: string): string {
  const where =
    method === "source"
      ? "to the card, UPI or bank account you paid with"
      : method === "upi"
        ? "to your UPI ID"
        : "to your bank account";
  switch (status) {
    case "awaiting_approval":
      return "Our team is checking this refund. You'll hear from us within 2 working days.";
    case "pending":
      return `On its way ${where}. Banks usually take 5–7 working days to show it.`;
    case "processed":
      return `Sent ${where}. If you can't see it after 7 working days, report a problem and quote the order number.`;
    case "failed":
      return "The bank turned this refund back. We'll retry, or contact you for another way to pay you.";
    case "rejected":
      return "This refund wasn't approved. The reason is shown in your order. You can raise a grievance if you disagree.";
  }
}

const refunds = os.account.refunds.use(requireUser).handler(async ({ context }) => {
  const r = await context.db.execute<{
    id: string;
    amount_paise: string;
    status: keyof typeof REFUND_LABEL;
    method: string;
    reason: string;
    created_at: Date;
    updated_at: Date;
    order_id: string;
    order_no: string;
    sub_order_no: string;
    store_name: string;
  }>(sql`
    select rf.id, rf.amount_paise, rf.status, rf.method, rf.reason, rf.created_at, rf.updated_at, o.id as order_id, o.order_no, so.sub_order_no, st.name as store_name
    from refunds rf join seller_orders so on so.id = rf.seller_order_id join orders o on o.id = so.order_id join stores st on st.id = so.store_id
    where o.user_id = ${context.user.id} order by rf.created_at desc limit 200`);
  const items = r.rows.map((x) => ({
    id: x.id,
    amountPaise: Number(x.amount_paise),
    status: x.status,
    statusLabel: REFUND_LABEL[x.status] ?? x.status,
    note: refundNote(x.status, x.method),
    method: x.method,
    reason: x.reason,
    createdAt: iso(x.created_at)!,
    updatedAt: iso(x.updated_at)!,
    orderId: x.order_id,
    orderNo: x.order_no,
    subOrderNo: x.sub_order_no,
    storeName: x.store_name,
  }));
  const sum = (s: string[]) =>
    items.filter((i) => s.includes(i.status)).reduce((a, i) => a + i.amountPaise, 0);
  return {
    items,
    pendingPaise: sum(["awaiting_approval", "pending", "failed"]),
    refundedPaise: sum(["processed"]),
  };
});

// Payments ---------------------------------------------------------------------

const ORDER_PAYMENT_LABEL: Record<string, string> = {
  pending: "Payment pending",
  paid: "Paid online",
  failed: "Payment failed",
  refunded: "Refunded",
  partially_refunded: "Partly refunded",
  cod_pending: "Pay on delivery",
  cod_collected: "Paid on delivery",
};
const ATTEMPT_LABEL: Record<string, string> = {
  created: "Not completed",
  authorized: "Authorised",
  captured: "Paid",
  failed: "Failed",
  refunded: "Refunded",
  partially_refunded: "Partly refunded",
};

const payments = os.account.payments.use(requireUser).handler(async ({ context }) => {
  const r = await context.db.execute<{
    id: string;
    order_no: string;
    placed_at: Date;
    payment_method: "online" | "cod";
    payment_status: string;
    total_paise: string;
    refunded_paise: string;
    attempts:
      | {
          id: string;
          provider: string;
          method: string | null;
          amount_paise: number;
          status: string;
          failure_reason: string | null;
          created_at: string;
          captured_at: string | null;
        }[]
      | null;
  }>(sql`
    select o.id, o.order_no, o.placed_at, o.payment_method, o.payment_status, o.total_paise,
      (select coalesce(sum(rf.amount_paise), 0) from refunds rf join seller_orders so on so.id = rf.seller_order_id
        where so.order_id = o.id and rf.status = 'processed') as refunded_paise,
      (select json_agg(json_build_object('id', p.id, 'provider', p.provider, 'method', p.method, 'amount_paise', p.amount_paise, 'status', p.status,
          'failure_reason', p.failure_reason, 'created_at', p.created_at, 'captured_at', p.captured_at) order by p.created_at)
        from payments p where p.order_id = o.id) as attempts
    from orders o where o.user_id = ${context.user.id} order by o.placed_at desc limit 100`);
  return r.rows.map((o) => ({
    orderId: o.id,
    orderNo: o.order_no,
    placedAt: iso(o.placed_at)!,
    method: o.payment_method,
    status: o.payment_status,
    statusLabel: ORDER_PAYMENT_LABEL[o.payment_status] ?? o.payment_status,
    totalPaise: Number(o.total_paise),
    refundedPaise: Number(o.refunded_paise),
    attempts: (o.attempts ?? []).map((a) => ({
      id: a.id,
      provider: a.provider,
      method: a.method,
      amountPaise: Number(a.amount_paise),
      status: a.status,
      statusLabel: ATTEMPT_LABEL[a.status] ?? a.status,
      failureReason: a.failure_reason,
      createdAt: iso(a.created_at)!,
      capturedAt: iso(a.captured_at),
    })),
  }));
});

// Coupons ----------------------------------------------------------------------

export function couponSummary(c: {
  type: MyCoupon["type"];
  value: number;
  maxDiscountPaise: number | null;
  minOrderPaise: number;
}): string {
  const off =
    c.type === "percent"
      ? `${c.value / 100}% off${c.maxDiscountPaise ? ` up to ${formatINR(c.maxDiscountPaise)}` : ""}`
      : c.type === "flat"
        ? `${formatINR(c.value)} off`
        : "Free delivery";
  return c.minOrderPaise > 0 ? `${off} on orders of ${formatINR(c.minOrderPaise)} or more` : off;
}

/** Live coupons this customer can still use: per-user and total limits, and first-order-only codes only before a first order. */
const coupons = os.account.coupons.use(requireUser).handler(async ({ context }) => {
  const { db, user } = context;
  const r = await db.execute<{
    code: string;
    title: string;
    type: MyCoupon["type"];
    value: number;
    max_discount_paise: string | null;
    min_order_paise: string;
    first_order_only: boolean;
    limit_per_user: number;
    limit_total: number | null;
    used_total: number;
    used_by_user: number;
    valid_to: Date | null;
    store_name: string | null;
    store_slug: string | null;
  }>(sql`
    with mine as (select count(*) filter (where payment_status <> 'failed')::int as orders from orders where user_id = ${user.id})
    select c.code, c.title, c.type, c.value, c.max_discount_paise, c.min_order_paise, c.first_order_only, c.limit_per_user, c.limit_total, c.valid_to,
      st.name as store_name, st.slug as store_slug,
      (select count(*)::int from coupon_redemptions r where r.coupon_id = c.id and ${LIVE_REDEMPTION("r")}) as used_total,
      (select count(*)::int from coupon_redemptions r where r.coupon_id = c.id and r.user_id = ${user.id} and ${LIVE_REDEMPTION("r")}) as used_by_user
    from coupons c left join stores st on st.id = c.store_id, mine
    where c.is_active and c.archived_at is null and c.valid_from <= now() and (c.valid_to is null or c.valid_to > now())
      and (not c.first_order_only or mine.orders = 0)
    order by c.valid_to nulls last, c.created_at desc`);
  return r.rows
    .filter(
      (c) =>
        c.used_by_user < c.limit_per_user &&
        (c.limit_total == null || c.used_total < c.limit_total),
    )
    .map((c) => {
      const base = {
        type: c.type,
        value: c.value,
        maxDiscountPaise: c.max_discount_paise == null ? null : Number(c.max_discount_paise),
        minOrderPaise: Number(c.min_order_paise),
      };
      const perUser = c.limit_per_user - c.used_by_user;
      return {
        code: c.code,
        title: c.title,
        summary: couponSummary(base),
        ...base,
        firstOrderOnly: c.first_order_only,
        usesLeft: c.limit_total == null ? perUser : Math.min(perUser, c.limit_total - c.used_total),
        validTo: iso(c.valid_to),
        store: c.store_name && c.store_slug ? { name: c.store_name, slug: c.store_slug } : null,
      };
    });
});

// Settings ----------------------------------------------------------------------

async function loadSettings(db: Db, userId: string): Promise<AccountSettings> {
  const [u, consents, flag, deletion] = await Promise.all([
    db.execute<{ name: string; email: string; phone_number: string | null }>(
      sql`select name, email, phone_number from users where id = ${userId}`,
    ),
    db.execute<{ purpose: string }>(
      sql`select distinct purpose from consents where user_id = ${userId} and withdrawn_at is null`,
    ),
    featureEnabled(db, WHATSAPP_FLAG),
    db.execute<{ ticket_no: string; status: string; created_at: Date }>(sql`
      select ticket_no, status, created_at from support_tickets
      where user_id = ${userId} and subject = ${DELETION_SUBJECT} and status in ('open', 'acknowledged') order by created_at desc limit 1`),
  ]);
  const user = u.rows[0];
  if (!user) throw notFound("Account");
  const has = new Set(consents.rows.map((c) => c.purpose));
  const d = deletion.rows[0];
  return {
    name: user.name,
    email: realEmail(user.email),
    phone: user.phone_number,
    // Now one switch in the per-topic grid (notification_preferences); the field stays for older app builds.
    emailOrderUpdates: prefOn(await loadNotifyPrefs(db, userId), "order_updates", "email"),
    whatsappOrderUpdates: flag && has.has(PREF_WHATSAPP),
    whatsappAvailable: flag,
    marketingOptIn: has.has("marketing"),
    deletionRequest: d
      ? { ticketNo: d.ticket_no, status: d.status, createdAt: iso(d.created_at)! }
      : null,
  };
}

const settings = os.account.settings
  .use(requireUser)
  .handler(({ context }) => loadSettings(context.db, context.user.id));

const updateSettings = os.account.updateSettings
  .use(requireUser)
  .handler(async ({ input, context }) => {
    const { db, user, ip } = context;
    const setConsent = async (purpose: string, on: boolean) => {
      const live = await db.execute(
        sql`select 1 from consents where user_id = ${user.id} and purpose = ${purpose} and withdrawn_at is null limit 1`,
      );
      if (on && !live.rows.length) {
        await db.execute(
          sql`insert into consents (user_id, purpose, notice_version, channel, ip_address) values (${user.id}, ${purpose}, '1', 'web', ${ip})`,
        );
      } else if (!on && live.rows.length) {
        await db.execute(
          sql`update consents set withdrawn_at = now() where user_id = ${user.id} and purpose = ${purpose} and withdrawn_at is null`,
        );
      }
    };
    if (input.name !== undefined)
      await db.execute(
        sql`update users set name = ${input.name}, updated_at = now() where id = ${user.id}`,
      );
    if (input.email !== undefined) {
      const current = await db.execute<{
        email: string;
        phone_number: string | null;
        role: string;
      }>(sql`select email, phone_number, role from users where id = ${user.id}`);
      const cur = current.rows[0]!;
      if (input.email === "") {
        if (!cur.phone_number)
          throw badRequest("You sign in with this email, so it can't be removed.");
        if (realEmail(cur.email)) await requireStepUp(user.id, "email", input.stepUpCode);
        // Better Auth needs a unique email on every account; phone accounts keep a placeholder that is never shown.
        if (realEmail(cur.email))
          await db.execute(
            sql`update users set email = ${`${user.id}@phone.invalid`}, email_verified = false, updated_at = now() where id = ${user.id}`,
          );
      } else {
        const email = input.email.toLowerCase();
        if (email !== cur.email.toLowerCase()) {
          if (!cur.phone_number)
            throw badRequest(
              "You sign in with this email. To change it, please report a problem and we'll help.",
            );
          const taken = await db.execute(
            sql`select 1 from users where lower(email) = ${email} and id <> ${user.id}`,
          );
          if (taken.rows.length)
            throw conflict("That email is already used by another NEIKart account.");
          // Changing an email that's already on the account needs a step-up code (phase1plan.md); adding a first one doesn't.
          if (realEmail(cur.email)) await requireStepUp(user.id, "email", input.stepUpCode);
          await db.execute(
            sql`update users set email = ${email}, email_verified = false, updated_at = now() where id = ${user.id}`,
          );
        }
      }
    }
    if (input.emailOrderUpdates !== undefined) {
      await setConsent(PREF_EMAIL_OPTOUT, !input.emailOrderUpdates);
      await setNotificationPreference(
        db,
        user.id,
        "order_updates",
        "email",
        input.emailOrderUpdates,
      );
    }
    if (input.whatsappOrderUpdates !== undefined) {
      if (input.whatsappOrderUpdates && !(await featureEnabled(db, WHATSAPP_FLAG)))
        throw badRequest("WhatsApp updates aren't available yet.");
      await setConsent(PREF_WHATSAPP, input.whatsappOrderUpdates);
    }
    if (input.marketingOptIn !== undefined) await setConsent("marketing", input.marketingOptIn);
    return loadSettings(db, user.id);
  });

const requestDeletion = os.account.requestDeletion
  .use(requireUser)
  .handler(async ({ input, context }) => {
    const { db, user } = context;
    const open = await db.execute<{ ticket_no: string }>(sql`
    select ticket_no from support_tickets where user_id = ${user.id} and subject = ${DELETION_SUBJECT} and status in ('open', 'acknowledged') limit 1`);
    if (open.rows[0]) return { ticketNo: open.rows[0].ticket_no };
    const active = await db.execute<{ n: number }>(sql`
    select count(*)::int as n from seller_orders so join orders o on o.id = so.order_id
    where o.user_id = ${user.id} and so.status in ('payment_pending','confirmed','accepted','packed','ready_for_pickup','out_for_delivery')`);
    if ((active.rows[0]?.n ?? 0) > 0) {
      throw new ORPCError("CONFLICT", {
        message:
          "You have orders on the way. Please wait until they're delivered or cancelled, then ask again.",
      });
    }
    await requireStepUp(user.id, "delete", input.stepUpCode);
    const t = await openTicket(db, {
      userId: user.id,
      kind: "grievance",
      subject: DELETION_SUBJECT,
      body: input.reason
        ? `Please delete my account. Reason: ${input.reason}`
        : "Please delete my account.",
      context: [
        "Action: verify the request by phone, erase or anonymise personal data, keep invoices for the legally required period.",
      ],
    });
    // The admin's DPDP queue (admin → Customers → Data requests) works from this, with a 30-day due date.
    await openDataRequest(db, {
      userId: user.id,
      kind: "deletion",
      source: "app",
      details: `Asked from the account settings (ticket ${t.ticketNo}).${input.reason ? ` Reason: ${input.reason}` : ""}`,
    });
    return { ticketNo: t.ticketNo };
  });

export const accountExtrasRouter = {
  reviews,
  updateReview,
  deleteReview,
  returns,
  refunds,
  payments,
  coupons,
  settings,
  updateSettings,
  requestDeletion,
  ...accountSecurityRouter,
};

export { myTickets };
