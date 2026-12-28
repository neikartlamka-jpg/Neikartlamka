import { sql } from "drizzle-orm";
import type { Db } from "../db";
import { adminLink, env } from "../env";
import type { NotifyKind } from "@toumun/domain";
import { adminAlertEmails } from "./message-settings";
import { deliver, sendEmail, sendSms } from "./notify";

/** "₹250" or "₹249.50": whole rupees unless there are paise, as on the websites. */
const inr = (paise: number) =>
  `₹${(paise / 100).toLocaleString("en-IN", { minimumFractionDigits: paise % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;

/**
 * Order-flow alerts that are not plain status updates: cancellation requests after packing and the
 * 1-hour delivery clock (phase1plan.md 9.12). Every function here swallows its own errors — an alert
 * must never fail the action that triggered it.
 */

type People = {
  sub_order_no: string;
  order_id: string;
  store_name: string;
  owner_user_id: string;
  owner_email: string | null;
  owner_phone: string | null;
  customer_id: string;
  customer_email: string | null;
  customer_phone: string | null;
};

async function people(db: Db, sellerOrderId: string): Promise<People | undefined> {
  const r = await db.execute<People>(sql`
    select so.sub_order_no, so.order_id, st.name as store_name, se.owner_user_id,
      ou.email as owner_email, ou.phone_number as owner_phone,
      o.user_id as customer_id, cu.email as customer_email, cu.phone_number as customer_phone
    from seller_orders so join orders o on o.id = so.order_id join stores st on st.id = so.store_id
    join sellers se on se.id = so.seller_id join users ou on ou.id = se.owner_user_id join users cu on cu.id = o.user_id
    where so.id = ${sellerOrderId}`);
  return r.rows[0];
}

async function inApp(
  db: Db,
  userId: string,
  templateCode: string,
  title: string,
  body: string,
  href: string | null,
) {
  await db.execute(sql`
    insert into notifications (user_id, channel, template_code, title, body, href, status)
    values (${userId}, 'inapp', ${templateCode}, ${title}, ${body}, ${href}, 'sent')`);
}

/** One person, on the channels the ChannelRouter picks (lib/notify.ts deliver). Email links come from href. */
async function tellUser(
  db: Db,
  to: { userId: string; email: string | null; phone: string | null },
  msg: { templateCode: string; title: string; body: string; href: string | null; link?: string },
) {
  try {
    const kind: NotifyKind = /^(seller|express)\./.test(msg.templateCode)
      ? "seller_order_update"
      : msg.templateCode === "order.refund_decided"
        ? "refund"
        : "order_update";
    await deliver(db, {
      userId: to.userId,
      kind,
      templateCode: msg.templateCode,
      title: msg.title,
      body: msg.body,
      href: msg.href,
    });
  } catch (e) {
    console.error(
      "order alert failed",
      msg.templateCode,
      e instanceof Error ? e.message : "unknown error",
    );
  }
}

/** Operations: the alert e-mail list, plus an in-app row and SMS for every admin account. */
export async function tellAdmins(
  db: Db,
  msg: { templateCode: string; title: string; body: string; href: string | null },
): Promise<void> {
  try {
    const emails = await adminAlertEmails(db);
    const link = msg.href ? `\n\n${adminLink(msg.href)}` : "";
    for (const email of emails) await sendEmail(email, msg.title, `${msg.body}${link}`);
    const admins = await db.execute<{ id: string; phone_number: string | null }>(
      sql`select id, phone_number from users where role like '%admin%'`,
    );
    for (const a of admins.rows) {
      await inApp(db, a.id, msg.templateCode, msg.title, msg.body, msg.href);
      if (a.phone_number)
        await sendSms(a.phone_number, undefined, { title: msg.title, body: msg.body });
    }
  } catch (e) {
    console.error("admin alert failed", msg.templateCode, e);
  }
}

/** The customer asked to cancel a packed order: the shop decides, the admin is told. */
export async function notifyCancelRequested(
  db: Db,
  sellerOrderId: string,
  reason: string,
): Promise<void> {
  const p = await people(db, sellerOrderId);
  if (!p) return;
  const title = `Cancellation requested: ${p.sub_order_no}`;
  const body = `The customer asked to cancel order ${p.sub_order_no} after it was packed. Reason: ${reason}. Please approve or reject it on your Orders page.`;
  await tellUser(
    db,
    { userId: p.owner_user_id, email: p.owner_email, phone: p.owner_phone },
    {
      templateCode: "seller.cancel_requested",
      title,
      body,
      href: "/orders",
      link: `${env.SELLER_WEB_URL}/orders`,
    },
  );
  await tellAdmins(db, {
    templateCode: "admin.cancel_requested",
    title: `${p.store_name}: ${title}`,
    body,
    href: `/orders/${p.order_id}`,
  });
}

/** A cancellation request was decided: tell the customer, and the shop when the admin decided. */
export async function notifyCancelDecided(
  db: Db,
  sellerOrderId: string,
  decision: "approve" | "reject",
  note: string | null,
  by: "seller" | "admin",
): Promise<void> {
  const p = await people(db, sellerOrderId);
  if (!p) return;
  const title =
    decision === "approve"
      ? `Order ${p.sub_order_no} cancelled`
      : `Cancellation not accepted: ${p.sub_order_no}`;
  const body =
    decision === "approve"
      ? `Your request was accepted and order ${p.sub_order_no} from ${p.store_name} is cancelled. If you paid online, your refund has been started.`
      : `${p.store_name} couldn't cancel order ${p.sub_order_no}${note ? `: ${note}` : "."} It will be delivered as planned.`;
  await tellUser(
    db,
    { userId: p.customer_id, email: p.customer_email, phone: p.customer_phone },
    {
      templateCode: "order.cancel_decided",
      title,
      body,
      href: `/orders/${p.order_id}`,
      link: `${env.WEB_URL}/orders/${p.order_id}`,
    },
  );
  if (by === "admin") {
    try {
      await inApp(
        db,
        p.owner_user_id,
        "seller.cancel_decided",
        title,
        `NEIKart support ${decision === "approve" ? "approved" : "rejected"} the customer's cancellation request for ${p.sub_order_no}.${note ? ` ${note}` : ""}`,
        "/orders",
      );
    } catch (e) {
      console.error("order alert failed", e);
    }
  }
}

export type ExpressStage = "accept_reminder" | "accept_overdue" | "pack_reminder" | "pack_overdue";

/** 1-hour delivery clock: reminders go to the shop; overdue alerts go to the shop and the admin. */
export async function notifyExpressStage(
  db: Db,
  sellerOrderId: string,
  stage: ExpressStage,
  deadline: Date,
): Promise<void> {
  const p = await people(db, sellerOrderId);
  if (!p) return;
  const at = deadline.toLocaleTimeString("en-IN", {
    timeZone: "Asia/Kolkata",
    hour: "numeric",
    minute: "2-digit",
  });
  const copy: Record<ExpressStage, { title: string; body: string }> = {
    accept_reminder: {
      title: `Accept ${p.sub_order_no} now`,
      body: `1-hour order ${p.sub_order_no} is still waiting. Please accept it by ${at}.`,
    },
    accept_overdue: {
      title: `Not accepted: ${p.sub_order_no}`,
      body: `${p.store_name} hasn't accepted 1-hour order ${p.sub_order_no}. The deadline was ${at}.`,
    },
    pack_reminder: {
      title: `Pack ${p.sub_order_no} by ${at}`,
      body: `1-hour order ${p.sub_order_no} must be packed by ${at} so the rider can deliver on time.`,
    },
    pack_overdue: {
      title: `Not packed: ${p.sub_order_no}`,
      body: `${p.store_name} hasn't packed 1-hour order ${p.sub_order_no}. The deadline was ${at}.`,
    },
  };
  const { title, body } = copy[stage];
  await tellUser(
    db,
    { userId: p.owner_user_id, email: p.owner_email, phone: p.owner_phone },
    { templateCode: `express.${stage}`, title, body, href: `/orders?focus=${sellerOrderId}` },
  );
  if (stage.endsWith("overdue"))
    await tellAdmins(db, {
      templateCode: `express.${stage}`,
      title,
      body: `${body} Please call the shop.`,
      href: `/orders/${p.order_id}?focus=${sellerOrderId}`,
    });
}

/** A refund outside the automatic rules is waiting for an admin (phase1plan.md 9.3). No-op if none waits. */
export async function notifyRefundAwaiting(db: Db, sellerOrderId: string): Promise<void> {
  try {
    const r = await db.execute<{ amount: string }>(sql`
      select coalesce(sum(amount_paise), 0) as amount from refunds where seller_order_id = ${sellerOrderId} and status = 'awaiting_approval'`);
    const amount = Number(r.rows[0]?.amount ?? 0);
    if (!amount) return;
    const p = await people(db, sellerOrderId);
    if (!p) return;
    await tellAdmins(db, {
      templateCode: "admin.refund_waiting",
      title: `Refund waiting for approval: ${p.sub_order_no}`,
      body: `A refund of ${inr(amount)} for ${p.store_name} order ${p.sub_order_no} needs an admin decision.`,
      href: "/refunds?status=awaiting_approval",
    });
  } catch (e) {
    console.error("refund alert failed", e);
  }
}

/** An admin approved or rejected a refund: the customer hears either way, with the reason on rejection. */
export async function notifyRefundDecided(
  db: Db,
  sellerOrderId: string,
  decision: "approve" | "reject",
  amountPaise: number,
  note: string | null,
): Promise<void> {
  const p = await people(db, sellerOrderId);
  if (!p) return;
  const amount = inr(amountPaise);
  const title =
    decision === "approve"
      ? `Refund approved: ${p.sub_order_no}`
      : `Refund not approved: ${p.sub_order_no}`;
  const body =
    decision === "approve"
      ? `Your refund of ${amount} for order ${p.sub_order_no} from ${p.store_name} is approved and on its way to your original payment method. Banks take 5–7 working days.`
      : `We couldn't approve the refund of ${amount} for order ${p.sub_order_no}${note ? `: ${note}` : "."} Reply from your order page if you have questions.`;
  await tellUser(
    db,
    { userId: p.customer_id, email: p.customer_email, phone: p.customer_phone },
    {
      templateCode: "order.refund_decided",
      title,
      body,
      href: `/orders/${p.order_id}`,
      link: `${env.WEB_URL}/orders/${p.order_id}`,
    },
  );
}

/** The customer asked for a return: the shop decides (photos on the Returns tab). */
export async function notifyReturnRequested(
  db: Db,
  sellerOrderId: string,
  reasonLabel: string,
): Promise<void> {
  const p = await people(db, sellerOrderId);
  if (!p) return;
  const title = `Return requested: ${p.sub_order_no}`;
  const body = `The customer asked to return order ${p.sub_order_no}. Reason: ${reasonLabel}. Please look at the photos and approve or reject it on your Returns tab.`;
  await tellUser(
    db,
    { userId: p.owner_user_id, email: p.owner_email, phone: p.owner_phone },
    {
      templateCode: "seller.return_requested",
      title,
      body,
      href: "/orders?tab=returns",
      link: `${env.SELLER_WEB_URL}/orders?tab=returns`,
    },
  );
}

/** A shop turned a return down: operations see it, so a wrong refusal can be taken up with the shop. */
export async function notifyReturnRejected(
  db: Db,
  sellerOrderId: string,
  note: string,
): Promise<void> {
  const p = await people(db, sellerOrderId);
  if (!p) return;
  await tellAdmins(db, {
    templateCode: "admin.return_rejected",
    title: `${p.store_name} rejected a return: ${p.sub_order_no}`,
    body: `Reason given: ${note}`,
    href: "/returns?status=rejected",
  });
}
