import { z } from "zod";
import nodemailer from "nodemailer";
import { sql } from "drizzle-orm";
import {
  KIND_RULES,
  NOTIFY_TOPICS,
  routeNotification,
  SWITCHABLE_CHANNELS,
  type NotifyChannel,
  type NotifyKind,
  type NotifyPrefs,
  type NotifyTopic,
  type OrderStatus,
  paymentMethodLabel,
  type Reach,
  type SwitchableChannel,
} from "@toumun/domain";
import type { Db, Tx } from "../db";
import { adminLink, env } from "../env";
import { deliveryOtp } from "./delivery-code";
import { adminAlertEmails, supportReplyTo, templateIdFor } from "./message-settings";
import { otpSmsVariables } from "./otp-sms";
import { hasPushDevice, sendPushToUser } from "./push";
import { sendWebPushToUser, WEB_PUSH_APP, webPushEnabled } from "./web-push";
import { reportError } from "./sentry";
import { allowSms, type SmsKind } from "./sms-budget";
import { channelOn, wordingFor } from "./notification-templates";
import { trackTokenFor } from "./track-token";

/** What MSG91 and WhatsApp answer, checked before use (phase3plan.md section 5, API10). Extra fields are fine. */
const Msg91Reply = z.looseObject({ type: z.enum(["success", "error"]), message: z.string() });
const WhatsAppReply = z.looseObject({ messages: z.array(z.looseObject({ id: z.string().max(200) })).min(1) });

const transport = env.SMTP_URL ? nodemailer.createTransport(env.SMTP_URL) : null;

type EmailAttachment = { filename: string; content: Uint8Array; contentType: string };

/**
 * The message every email is sent as. Replies go to the support address from the admin settings (CW7); with
 * none saved there is no Reply-To at all.
 */
export async function emailMessage(
  to: string,
  subject: string,
  text: string,
  attachments?: EmailAttachment[],
) {
  const replyTo = await supportReplyTo();
  return {
    from: env.EMAIL_FROM,
    to,
    subject,
    text,
    ...(replyTo ? { replyTo } : {}),
    ...(attachments?.length
      ? { attachments: attachments.map((a) => ({ ...a, content: Buffer.from(a.content) })) }
      : {}),
  };
}

/** Sends over SMTP (Mailpit in dev). With no SMTP_URL configured, prints to the console like the OTP sender does. */
export async function sendEmail(
  to: string,
  subject: string,
  text: string,
  attachments?: EmailAttachment[],
): Promise<void> {
  if (!transport && env.NODE_ENV === "production") {
    // No mailer yet: say so, but never print the recipient or the body. Bodies hold sign-in and reset links and
    // personal details, which must not land in the server log (phase3plan.md: no PII in logs).
    console.warn(`[email] not sent, SMTP_URL is not set: ${JSON.stringify(subject)}`);
    return;
  }
  const message = await emailMessage(to, subject, text, attachments);
  if (!transport) {
    const files = attachments?.length
      ? ` attachments=${attachments.map((a) => a.filename).join(",")}`
      : "";
    const reply = message.replyTo ? ` reply-to=${message.replyTo}` : "";
    console.info(
      `[email:dev] to=${to}${reply} subject=${JSON.stringify(subject)}${files}\n${text}`,
    );
    return;
  }
  await transport.sendMail(message);
}

/**
 * Sends through MSG91's DLT-template flow API. Without MSG91_AUTH_KEY, or without a template id for this
 * kind of message, prints to the console instead — the same "not wired yet" fallback the OTP sender uses.
 */
export async function sendSms(
  phone: string,
  templateId: string | undefined,
  variables: Record<string, string>,
  kind: SmsKind = "other",
): Promise<string | null> {
  if (!env.MSG91_AUTH_KEY || !templateId) {
    // Production logs never carry the number or a code (no PII in logs); development keeps them for testing.
    const shown =
      env.NODE_ENV === "production"
        ? Object.fromEntries(
            Object.entries(variables).map(([k, v]) => [k, /otp|code/i.test(k) ? "***" : v]),
          )
        : variables;
    const to = env.NODE_ENV === "production" ? `***${phone.slice(-3)}` : phone;
    console.info(`[sms:dev] to=${to} template=${templateId ?? "none"} ${JSON.stringify(shown)}`);
    return null;
  }
  // Daily spend cap and spike alert (lib/sms-budget.ts). Codes ("otp", "delivery_code") are never held back.
  if (!(await allowSms(phone, kind))) {
    console.warn(`[sms] held back by today's SMS budget (to ***${phone.slice(-3)})`);
    return null;
  }
  const res = await fetch("https://control.msg91.com/api/v5/flow/", {
    method: "POST",
    headers: {
      authkey: env.MSG91_AUTH_KEY,
      "Content-Type": "application/json",
      accept: "application/json",
    },
    body: JSON.stringify({
      template_id: templateId,
      ...(env.MSG91_SENDER_ID ? { sender: env.MSG91_SENDER_ID } : {}),
      short_url: "0",
      recipients: [{ mobiles: phone.replace("+", ""), ...variables }],
    }),
    signal: AbortSignal.timeout(10_000),
  });
  // MSG91 can answer 200 with {"type":"error"}. Only its status and message are reported: never the variables (they may hold an OTP).
  const parsed = Msg91Reply.safeParse(await res.json().catch(() => null));
  const out = parsed.success ? parsed.data : null;
  if (!res.ok || !out || out.type === "error")
    throw new Error(`MSG91 ${res.status}: ${String(out?.message ?? (parsed.success ? "send failed" : "unexpected reply")).slice(0, 200)}`);
  // On success MSG91 answers {"type":"success","message":"<request id>"}: the id its delivery reports carry.
  return out.message.slice(0, 100);
}

/**
 * Sign-in codes over SMS, through the DLT-approved OTP template. The template must use ##otp## and ##apphash##
 * (exact text in lib/otp-sms.ts).
 * Switched on at start-up by MSG91_OTP_TEMPLATE_ID; an admin-saved "otp" template id (notification_templates) replaces it.
 */
export const msg91OtpEnabled = Boolean(env.MSG91_AUTH_KEY && env.MSG91_OTP_TEMPLATE_ID);

export async function sendOtpSms(phone: string, code: string): Promise<void> {
  try {
    // ##otp## and ##apphash## (Android SMS Retriever line above the WebOTP line; lib/otp-sms.ts).
    await sendSms(phone, await templateIdFor("otp"), otpSmsVariables(code), "otp");
  } catch (e) {
    console.error(
      `[sms] OTP send failed for ***${phone.slice(-3)}:`,
      e instanceof Error ? e.message : "unknown error",
    );
    throw new Error("We couldn't send the code right now. Please try again in a minute.");
  }
}

/**
 * notifications.channel is plain text in the database (no check constraint), so WhatsApp copies use their own
 * `whatsapp` channel. Older rows used channel 'push' with a 'whatsapp:' template prefix; the worker still reads them
 * as WhatsApp and never sends them as an app push.
 */
// Rows are written by deliver() below, one per channel the ChannelRouter picks.

export const WHATSAPP_FLAG = "whatsapp_order_updates";
/** Consent purposes that hold a customer's order-update choices (consents table, one live row each). */
export const PREF_EMAIL_OPTOUT = "order_updates_email_optout";
export const PREF_WHATSAPP = "order_updates_whatsapp";

export async function featureEnabled(db: Db | Tx, key: string): Promise<boolean> {
  const r = await db.execute<{ enabled: boolean }>(
    sql`select enabled from feature_flags where key = ${key}`,
  );
  return r.rows[0]?.enabled ?? false;
}

/** Email order updates are on unless turned off; WhatsApp needs the platform flag and the customer's opt-in. */
export async function orderUpdatePrefs(
  db: Db | Tx,
  userId: string,
): Promise<{ email: boolean; whatsapp: boolean }> {
  const [r, flag] = await Promise.all([
    db.execute<{ purpose: string }>(sql`
      select purpose from consents where user_id = ${userId} and withdrawn_at is null and purpose in (${PREF_EMAIL_OPTOUT}, ${PREF_WHATSAPP})`),
    featureEnabled(db, WHATSAPP_FLAG),
  ]);
  const set = new Set(r.rows.map((x) => x.purpose));
  return { email: !set.has(PREF_EMAIL_OPTOUT), whatsapp: flag && set.has(PREF_WHATSAPP) };
}

/** Real WhatsApp sends need WHATSAPP_ENABLED=true plus the Cloud API phone id and token. */
export const whatsappLive = Boolean(
  env.WHATSAPP_ENABLED && env.WHATSAPP_PHONE_ID && env.WHATSAPP_ACCESS_TOKEN,
);

/**
 * WhatsApp Cloud API. A logged no-op until WHATSAPP_ENABLED, WHATSAPP_PHONE_ID and WHATSAPP_ACCESS_TOKEN are set;
 * then it sends the approved WHATSAPP_ORDER_TEMPLATE (business-initiated messages must use a template).
 */
export async function sendWhatsApp(
  phone: string,
  title: string,
  body: string,
): Promise<string | null> {
  const phoneId = env.WHATSAPP_PHONE_ID;
  const token = env.WHATSAPP_ACCESS_TOKEN;
  if (!whatsappLive || !phoneId || !token) {
    const to = env.NODE_ENV === "production" ? `***${phone.slice(-3)}` : phone;
    console.info(`[whatsapp:dev] to=${to} ${JSON.stringify(title)}`);
    return null;
  }
  const res = await fetch(`https://graph.facebook.com/v21.0/${phoneId}/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    signal: AbortSignal.timeout(10_000),
    body: JSON.stringify({
      messaging_product: "whatsapp",
      to: phone.replace("+", ""),
      type: "template",
      template: {
        name: (await templateIdFor("order.update", "whatsapp")) ?? env.WHATSAPP_ORDER_TEMPLATE,
        language: { code: "en" },
        components: [{ type: "body", parameters: [{ type: "text", text: body }] }],
      },
    }),
  });
  if (!res.ok) throw new Error(`WhatsApp ${res.status}: ${(await res.text()).slice(0, 300)}`);
  // {"messages":[{"id":"wamid…"}]}: the id Meta's status webhooks carry.
  const out = WhatsAppReply.safeParse(await res.json().catch(() => null));
  if (!out.success) throw new Error(`WhatsApp ${res.status}: unexpected reply`);
  return out.data.messages[0]?.id ?? null;
}

const realEmail = (email: string | null | undefined) =>
  email && !email.endsWith(".invalid") && !email.includes("@phone.") ? email : null;

// ChannelRouter wiring (phase1plan.md 9.6) ---------------------------------------------------------------
// The channel choice itself lives in @toumun/domain (routeNotification); this only gathers the facts it needs
// and queues one row per channel. Everything but the in-app row is sent by the worker after commit.

/** How long an SMS fallback waits for the WhatsApp delivery receipt before going out anyway. */
const SMS_FALLBACK_WAIT_MS = 3 * 60_000;

const isTopic = (t: string): t is NotifyTopic => (NOTIFY_TOPICS as readonly string[]).includes(t);
const isSwitchable = (c: string): c is SwitchableChannel =>
  (SWITCHABLE_CHANNELS as readonly string[]).includes(c);

/** A person's stored switches (notification_preferences); anything not stored is on. */
export async function loadNotifyPrefs(db: Db | Tx, userId: string): Promise<NotifyPrefs> {
  const r = await db.execute<{ topic: string; channel: string; enabled: boolean }>(
    sql`select topic, channel, enabled from notification_preferences where user_id = ${userId}`,
  );
  const prefs: NotifyPrefs = {};
  for (const row of r.rows) {
    if (!isTopic(row.topic) || !isSwitchable(row.channel)) continue;
    (prefs[row.topic] ??= {})[row.channel] = row.enabled;
  }
  return prefs;
}

/** Which channels can reach this person at all: app installed, WhatsApp switched on and opted in, phone, real email. */
export async function reachFor(
  db: Db | Tx,
  userId: string,
  app: "customer" | "seller",
): Promise<{ reach: Reach; email: string | null; phone: string | null } | null> {
  const [u, waConsent, flag, push] = await Promise.all([
    db.execute<{ email: string; phone_number: string | null }>(
      sql`select email, phone_number from users where id = ${userId}`,
    ),
    db.execute(
      sql`select 1 from consents where user_id = ${userId} and purpose = ${PREF_WHATSAPP} and withdrawn_at is null limit 1`,
    ),
    featureEnabled(db, WHATSAPP_FLAG),
    hasPushDevice(db, userId, app),
  ]);
  const user = u.rows[0];
  if (!user) return null;
  const email = realEmail(user.email);
  const phone = user.phone_number;
  return {
    email,
    phone,
    reach: {
      push,
      whatsapp: Boolean(phone) && flag && waConsent.rows.length > 0,
      email: Boolean(email),
      sms: Boolean(phone),
    },
  };
}

/** What the worker needs besides title and body. Never holds a code: the delivery code is derived at send time. */
export interface DeliveryMeta {
  sms?: { template?: string; vars: Record<string, string>; kind?: SmsKind };
  /** seller_orders.id: the worker adds this order's delivery code to the outgoing copies. */
  deliveryCodeFor?: string;
  /** seller_orders.id: the worker attaches this order's invoice PDF to the email. */
  invoiceFor?: string;
  /** notifications.id of the WhatsApp copy this SMS falls back from. */
  fallbackOf?: string;
}

export interface Delivery {
  userId: string;
  kind: NotifyKind;
  templateCode: string;
  title: string;
  body: string;
  href: string | null;
  meta?: DeliveryMeta;
  /** Values for admin-saved wording ({{orderNo}}, {{store}}…; lib/notification-templates.ts). */
  vars?: Record<string, string>;
}

/**
 * One message to one person, on the channels the ChannelRouter picks. Safe inside a transaction: the in-app row
 * is written at once, every other copy is queued and sent by the worker after commit (sendQueuedNotifications).
 */
export async function deliver(db: Db | Tx, d: Delivery, now = new Date()): Promise<void> {
  const app = KIND_RULES[d.kind].topic.startsWith("seller_") ? "seller" : "customer";
  const who = await reachFor(db, d.userId, app);
  if (!who) return;
  const plan = routeNotification({
    kind: d.kind,
    reach: who.reach,
    prefs: await loadNotifyPrefs(db, d.userId),
    now,
  });
  const { sms, ...shared } = d.meta ?? {};
  const meta = Object.keys(shared).length ? shared : null;
  let whatsappId: string | null = null;
  const fallback = { title: d.title, body: d.body };
  const queue = async (channel: NotifyChannel, sendAfter: Date | null, extra?: DeliveryMeta) => {
    const m = extra ? { ...shared, ...extra } : meta;
    // Admin switches and wording (Notifications → Messages). SMS / WhatsApp wording is the approved template's.
    const copy =
      channel === "sms"
        ? (await channelOn(d.templateCode, "sms", db)) ? fallback : null
        : channel === "whatsapp"
          ? (await channelOn("order.update", "whatsapp", db)) ? fallback : null
          : await wordingFor(d.templateCode, channel, fallback, d.vars, db);
    if (!copy) return null;
    const r = await db.execute<{ id: string }>(sql`
      insert into notifications (user_id, channel, template_code, title, body, href, status, send_after, meta)
      values (${d.userId}, ${channel}, ${d.templateCode}, ${copy.title}, ${copy.body}, ${d.href},
        ${channel === "inapp" ? "sent" : "queued"}, ${sendAfter?.toISOString() ?? null},
        ${m ? JSON.stringify(m) : null}::jsonb)
      returning id`);
    return r.rows[0]!.id;
  };
  for (const [channels, at] of [
    [plan.now, null],
    [plan.later, plan.resumeAt],
  ] as const) {
    for (const ch of channels) {
      if (ch === "sms") {
        const waits = plan.smsWaitsForWhatsApp && whatsappId;
        const after = waits ? new Date((at ?? now).getTime() + SMS_FALLBACK_WAIT_MS) : at;
        await queue(ch, after, {
          ...(sms ? { sms } : {}),
          ...(waits ? { fallbackOf: whatsappId! } : {}),
        });
      } else {
        const id = await queue(ch, at);
        if (ch === "whatsapp") whatsappId = id;
      }
    }
  }
}

/** What the customer is told when one of their shop orders moves. Statuses not listed here stay quiet. */
const ORDER_UPDATE: Partial<
  Record<
    OrderStatus,
    (no: string, store: string, note: string | null) => { title: string; body: string }
  >
> = {
  accepted: (no, store) => ({
    title: `${store} accepted order ${no}`,
    body: `${store} has accepted your order and is getting it ready.`,
  }),
  packed: (no, store) => ({
    title: `Order ${no} is packed`,
    body: `${store} has packed your order. A rider will pick it up soon.`,
  }),
  out_for_delivery: (no) => ({
    title: `Order ${no} is on the way`,
    body: `Your order is out for delivery. Keep your delivery code ready for the rider.`,
  }),
  delivered: (no) => ({
    title: `Order ${no} delivered`,
    body: `Your order has been delivered. We hope you like it. You can rate it from your orders page.`,
  }),
  rejected: (no, store, note) => ({
    title: `Order ${no} couldn't be accepted`,
    body: `${store} couldn't take your order${note ? `: ${note}` : "."} If you paid online, your refund has been started.`,
  }),
  cancelled: (no, _store, note) => ({
    title: `Order ${no} cancelled`,
    body: `Your order was cancelled${note ? `: ${note}` : "."} If you paid online, your refund has been started.`,
  }),
  delivery_failed: (no, _store, note) => ({
    title: `We couldn't deliver order ${no}`,
    body: `The rider couldn't deliver your order${note ? `: ${note}` : "."} We'll be in touch to try again.`,
  }),
  rto_initiated: (no) => ({
    title: `Order ${no} is going back to the shop`,
    body: `We couldn't deliver your order, so the rider is taking it back to the shop. If you paid online, we'll check your refund once it arrives.`,
  }),
  rto_delivered: (no, store) => ({
    title: `Order ${no} is back with ${store}`,
    body: `Your order is back at the shop. If you paid online, our team is checking your refund.`,
  }),
  return_approved: (no, store) => ({
    title: `Return approved for order ${no}`,
    body: `${store} approved your return. A rider will come to collect it. Keep the item and its packaging ready.`,
  }),
  return_rejected: (no, store, note) => ({
    title: `Return not approved for order ${no}`,
    body: `${store} couldn't accept your return${note ? `: ${note}` : "."} If you disagree, raise it from Help and our team will look again.`,
  }),
  return_picked: (no) => ({
    title: `Return picked up: order ${no}`,
    body: `The rider has collected your return and is taking it to the shop.`,
  }),
  return_received: (no, store) => ({
    title: `${store} received your return`,
    body: `Your return for order ${no} reached the shop. Our team will check the refund within 2 working days.`,
  }),
  refunded: (no) => ({
    title: `Refund sent for order ${no}`,
    body: `Your refund for order ${no} has been sent. Banks usually take 5–7 working days to show it.`,
  }),
};

/**
 * Called inside the status-change transaction. The in-app row is written at once; email and WhatsApp copies are
 * queued as notifications rows and sent by the worker after commit (sendQueuedNotifications), so a rolled-back
 * change never sends anything.
 */
export async function queueCustomerOrderUpdate(
  tx: Db | Tx,
  sellerOrderId: string,
  to: OrderStatus,
  note: string | null,
): Promise<void> {
  const make = ORDER_UPDATE[to];
  if (!make) return;
  const r = await tx.execute<{
    user_id: string;
    order_id: string;
    sub_order_no: string;
    store_name: string;
    owner_user_id: string;
  }>(sql`
    select o.user_id, o.id as order_id, so.sub_order_no, st.name as store_name, se.owner_user_id
    from seller_orders so join orders o on o.id = so.order_id join stores st on st.id = so.store_id
    join sellers se on se.id = so.seller_id where so.id = ${sellerOrderId}`);
  const row = r.rows[0];
  if (!row) return;
  const { title, body } = make(row.sub_order_no, row.store_name, note);
  const templateCode = `order.${to}`;
  const href = `/orders/${row.order_id}`;
  const no = { orderNo: row.sub_order_no };
  // Out for delivery carries the delivery code (critical: can't be switched off); delivered and refunds may go by SMS.
  const kind: NotifyKind =
    to === "out_for_delivery"
      ? "delivery_code"
      : to === "delivered"
        ? "order_delivered"
        : to === "refunded"
          ? "refund"
          : "order_update";
  const meta: DeliveryMeta | undefined =
    kind === "delivery_code"
      ? {
          deliveryCodeFor: sellerOrderId,
          sms: {
            template: await templateIdFor("order.out_for_delivery"),
            vars: no,
            kind: "delivery_code",
          },
        }
      : kind === "order_delivered"
        ? { sms: { template: await templateIdFor("order.delivered"), vars: no } }
        : kind === "refund"
          ? { sms: { template: await templateIdFor("order.refunded"), vars: no } }
          : undefined;
  await deliver(tx, {
    userId: row.user_id,
    kind,
    templateCode,
    title,
    body,
    href,
    meta,
    vars: { orderNo: row.sub_order_no, store: row.store_name },
  });

  if (to === "delivered") {
    // The invoice goes by email with the PDF attached (P16), and the shop hears the order arrived (P7).
    await deliver(tx, {
      userId: row.user_id,
      kind: "invoice",
      templateCode: "order.invoice",
      title: `Your invoice for order ${row.sub_order_no}`,
      body: `Thank you for shopping with ${row.store_name} on NEIKart. Your invoice for order ${row.sub_order_no} is attached.`,
      href,
      meta: { invoiceFor: sellerOrderId },
    });
    await deliver(tx, {
      userId: row.owner_user_id,
      kind: "seller_order_update",
      templateCode: "seller.order_delivered",
      title: `Delivered: ${row.sub_order_no}`,
      body: `Order ${row.sub_order_no} was delivered to the customer.`,
      href: `/orders?focus=${sellerOrderId}`,
    });
  }
}

/** Push copies go to the app that matches who the message is for. */
const pushAppFor = (templateCode: string): "customer" | "seller" =>
  // Riders use the seller app (rider mode); admin decisions go to the shop owner.
  /^(seller|rider|express)\./.test(templateCode) ? "seller" : "customer";

/** Where a queued email's link points: the seller website for shop messages, the admin panel for staff alerts. */
const linkFor = (templateCode: string, href: string): string =>
  /^(seller|express)\./.test(templateCode)
    ? `\n\nOpen it: ${env.SELLER_WEB_URL}${href}`
    : templateCode.startsWith("admin.")
      ? `\n\nOpen it: ${adminLink(href)}`
      : templateCode.startsWith("alert.")
        ? `\n\nSee it: ${env.WEB_URL}${href}`
        : `\n\nSee your order: ${env.WEB_URL}${href}`;

/** DLT template for a queued SMS by message kind (console fallback until MSG91 and the template are set). */
const smsTemplateFor = async (templateCode: string): Promise<string | undefined> =>
  templateCode === "seller.application_decision" ? templateIdFor(templateCode) : undefined;

/** The invoice PDF for a delivered shop order, or null when it has none (unpaid, cancelled). */
async function invoiceAttachment(db: Db, sellerOrderId: string) {
  // Imported lazily: the seller module imports this file.
  const [{ loadInvoice }, { invoicePdf }] = await Promise.all([
    import("../modules/seller/earnings"),
    import("../modules/seller/documents"),
  ]);
  const found = await db.transaction((tx) => loadInvoice(tx, sellerOrderId));
  if (!found) return null;
  return {
    filename: `neikart-invoice-${found.invoice.invoiceNo}.pdf`,
    content: invoicePdf(found.invoice),
    contentType: "application/pdf",
  };
}

/**
 * Worker job: sends queued email, app-push, WhatsApp and SMS copies of notifications whose time has come
 * (send_after: quiet hours, or an SMS waiting for the WhatsApp receipt). An SMS fallback whose WhatsApp copy
 * was delivered is marked skipped and never sent.
 */
async function sendQueuedBatch(db: Db): Promise<{ sent: number; failed: number; picked: number }> {
  await db.execute(sql`
    update notifications n set status = 'skipped'
    where n.status = 'queued' and n.channel = 'sms' and n.meta ? 'fallbackOf'
      and exists (select 1 from notifications w where w.id = (n.meta->>'fallbackOf')::uuid and w.delivery_status in ('delivered', 'read'))`);
  const r = await db.execute<{
    id: string;
    user_id: string;
    channel: string;
    template_code: string;
    title: string;
    body: string;
    href: string | null;
    meta: DeliveryMeta | null;
    email: string;
    phone_number: string | null;
  }>(sql`
    update notifications n set status = 'sent'
    from users u where u.id = n.user_id and n.id in (
      select id from notifications where status = 'queued' and channel in ('email', 'push', 'whatsapp', 'sms')
        and (send_after is null or send_after <= now())
      order by created_at limit 100 for update skip locked)
    returning n.id, n.user_id, n.channel, n.template_code, n.title, n.body, n.href, n.meta, u.email, u.phone_number`);
  let sent = 0;
  let failed = 0;
  for (const n of r.rows) {
    try {
      const link = n.href ? linkFor(n.template_code, n.href) : "";
      const legacyWhatsApp = n.channel === "push" && n.template_code.startsWith("whatsapp:");
      // The delivery code is derived here, at send time, so it is never written to the notifications table.
      const code = n.meta?.deliveryCodeFor ? deliveryOtp(n.meta.deliveryCodeFor) : null;
      const body = code ? `${n.body} Your delivery code is ${code}.` : n.body;
      let providerId: string | null = null;
      if (n.channel === "email") {
        const to = realEmail(n.email);
        const files = n.meta?.invoiceFor ? await invoiceAttachment(db, n.meta.invoiceFor) : null;
        if (to) await sendEmail(to, n.title, `${body}${link}`, files ? [files] : undefined);
      } else if (n.channel === "whatsapp" || legacyWhatsApp) {
        if (n.phone_number) providerId = await sendWhatsApp(n.phone_number, n.title, body);
      } else if (n.channel === "sms") {
        if (n.phone_number) {
          const sms = n.meta?.sms;
          providerId = sms
            ? await sendSms(
                n.phone_number,
                sms.template,
                { ...sms.vars, ...(code ? { code } : {}) },
                sms.kind ?? "other",
              )
            : await sendSms(n.phone_number, await smsTemplateFor(n.template_code), {
                title: n.title.slice(0, 60),
              });
        }
      } else if (n.channel === "push" && n.template_code.startsWith("admin.")) {
        // Staff alerts go to the admin panel in the browser, never to a phone app.
        await sendWebPushToUser(db, n.user_id, {
          title: n.title,
          body,
          href: n.href,
          tag: n.id,
        });
      } else if (n.channel === "push") {
        await sendPushToUser(
          db,
          n.user_id,
          {
            title: n.title,
            body,
            data: { href: n.href, templateCode: n.template_code },
            // A new order rings on the seller's loud channel (phase1plan.md, SA5).
            channelId: n.template_code === "seller.new_order" ? "new_orders" : "orders",
          },
          pushAppFor(n.template_code),
        );
      }
      if (providerId)
        await db.execute(
          sql`update notifications set provider_message_id = ${providerId}, delivery_status = coalesce(delivery_status, 'sent') where id = ${n.id}`,
        );
      sent++;
    } catch (e) {
      failed++;
      console.error(
        "sendQueuedNotifications",
        n.id,
        e instanceof Error ? e.message : "unknown error",
      );
      reportError(e, {
        tags: { kind: "notification", channel: n.channel, template: n.template_code },
      });
      await db.execute(sql`update notifications set status = 'failed' where id = ${n.id}`);
    }
  }
  return { sent, failed, picked: r.rows.length };
}

/** Drains what is due, 100 at a time, up to 1,000 per run (the job runs every minute). */
export async function sendQueuedNotifications(db: Db): Promise<{ sent: number; failed: number }> {
  let sent = 0;
  let failed = 0;
  for (let i = 0; i < 10; i++) {
    const b = await sendQueuedBatch(db);
    sent += b.sent;
    failed += b.failed;
    if (b.picked < 100) break;
  }
  return { sent, failed };
}

export type NotificationEvent =
  | {
      type: "order.placed";
      userId: string;
      email: string | null;
      phone: string | null;
      orderNo: string;
      totalPaise: number;
      orderId?: string;
      trackUrl?: string | null;
    }
  | {
      type: "seller.newOrder";
      userId: string;
      email: string | null;
      phone: string | null;
      storeName: string;
      orderNo: string;
      itemCount: number;
    }
  | {
      type: "admin.saleAlert";
      orderId: string;
      orderNo: string;
      totalPaise: number;
      /** Every shop in the order, in sub-order order. */
      shops: string[];
      /** How it was paid, in words ("Cash on delivery (COD)", "UPI", "Card"…). */
      payment: string;
    };

/** "₹250" or "₹249.50": whole rupees unless there are paise, the same as the websites. */
const rupees = (paise: number) =>
  `₹${(paise / 100).toLocaleString("en-IN", { minimumFractionDigits: paise % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;

/**
 * Email + SMS fan-out, on by default (phase1plan.md 9.6). Never thrown back at the caller — a notification
 * failure must not fail the order or the status change that triggered it.
 */
/** Fired once per order, regardless of payment method. */
export async function notifyOrderPlaced(
  db: Db,
  userId: string,
  orderNo: string,
  totalPaise: number,
): Promise<void> {
  const u = await db.execute<{
    email: string;
    phone_number: string | null;
    order_id: string | null;
  }>(sql`
    select email, phone_number, (select id from orders where order_no = ${orderNo} and user_id = ${userId}) as order_id
    from users where id = ${userId}`);
  const user = u.rows[0];
  if (!user) return;
  await sendNotification(db, {
    type: "order.placed",
    userId,
    email: realEmail(user.email),
    phone: user.phone_number,
    orderNo,
    totalPaise,
    orderId: user.order_id ?? undefined,
    trackUrl: user.order_id ? trackUrl(trackTokenFor(user.order_id)) : null,
  });
}

/** The shareable tracking page for an order: works without signing in and shows no personal details. */
export function trackUrl(token: string): string {
  return `${env.WEB_URL}/track/${token}`;
}

/** Fired once a seller order becomes confirmed — at placement for COD, once paid for an online order. */
export async function notifySellerOrdersConfirmed(db: Db, sellerOrderIds: string[]): Promise<void> {
  if (!sellerOrderIds.length) return;
  const rows = await db.execute<{
    sub_order_no: string;
    total_paise: string;
    store_name: string;
    owner_user_id: string;
    item_count: string;
  }>(sql`
    select so.sub_order_no, so.total_paise, st.name as store_name, sm.user_id as owner_user_id,
      (select count(*) from order_items oi where oi.seller_order_id = so.id) as item_count
    from seller_orders so
    join stores st on st.id = so.store_id
    join seller_members sm on sm.seller_id = so.seller_id and sm.role = 'owner'
    where so.id = any(${`{${sellerOrderIds.join(",")}}`}::uuid[])`);
  for (const r of rows.rows) {
    const u = await db.execute<{ email: string; phone_number: string | null }>(
      sql`select email, phone_number from users where id = ${r.owner_user_id}`,
    );
    const seller = u.rows[0];
    if (seller) {
      await sendNotification(db, {
        type: "seller.newOrder",
        userId: r.owner_user_id,
        email: seller.email,
        phone: seller.phone_number,
        storeName: r.store_name,
        orderNo: r.sub_order_no,
        itemCount: Number(r.item_count),
      });
    }
  }
  await notifyAdminSales(db, sellerOrderIds);
}

/**
 * The admin sale alert (phase1plan.md 9.6): ONE per customer order, however many shops it was split into,
 * with the order number, the order total, the shops and how it was paid. Claimed once per order in
 * idempotency_keys, so a payment confirmed twice (webhook and return page) never alerts twice.
 */
async function notifyAdminSales(db: Db, sellerOrderIds: string[]): Promise<void> {
  try {
    const orders = await db.execute<{
      order_id: string;
      order_no: string;
      total_paise: string;
      payment_method: "cod" | "online";
      provider_method: string | null;
      shops: string[];
    }>(sql`
      select o.id as order_id, o.order_no, o.total_paise, o.payment_method,
        (select p.method from payments p where p.order_id = o.id and p.status in ('captured', 'authorized')
          order by p.created_at desc limit 1) as provider_method,
        array_agg(st.name order by so.sub_order_no) as shops
      from seller_orders so join orders o on o.id = so.order_id join stores st on st.id = so.store_id
      where so.order_id in (select order_id from seller_orders where id = any(${`{${sellerOrderIds.join(",")}}`}::uuid[]))
        and so.status <> 'payment_pending'
        -- Staff test accounts are kept out of sale alerts (users.is_test_user).
        and not exists (select 1 from users tu where tu.id = o.user_id and tu.is_test_user)
      group by o.id`);
    for (const o of orders.rows) {
      const claimed = await db.execute(sql`
        insert into idempotency_keys (key, request_hash) values (${`notify:admin.sale:${o.order_id}`}, 'admin.sale')
        on conflict (key) do nothing returning key`);
      if (!claimed.rows[0]) continue;
      await sendNotification(db, {
        type: "admin.saleAlert",
        orderId: o.order_id,
        orderNo: o.order_no,
        totalPaise: Number(o.total_paise),
        shops: [...new Set(o.shops)],
        payment: paymentMethodLabel(o.payment_method, o.provider_method),
      });
    }
  } catch (e) {
    console.error("admin sale alert failed", e instanceof Error ? e.message : "unknown error");
  }
}

/**
 * The wording we send when an admin saved none, for the Notifications page preview (the senders above build the
 * same sentences). Null for events whose wording is the provider's approved template (SMS, WhatsApp).
 */
export function defaultCopy(code: string, v: Record<string, string>): { title: string; body: string } | null {
  if (code === "order.placed")
    return {
      title: `Order ${v.orderNo} placed`,
      body: `Your order ${v.orderNo} for ${v.total} has been placed. We'll let you know as it's packed and picked up.`,
    };
  if (code === "seller.new_order")
    return {
      title: `New order ${v.orderNo}`,
      body: `${v.store} has a new order ${v.orderNo} with ${v.itemCount} ${v.itemCount === "1" ? "item" : "items"}. Please accept it soon.`,
    };
  if (code === "admin.sale")
    return {
      title: `Sale: ${v.orderNo} · ${v.total}`,
      body: `Order ${v.orderNo} for ${v.total} from ${v.shops}. Payment: ${v.payment}.`,
    };
  if (code === "alert.back_in_stock")
    return { title: `Back in stock: ${v.product}`, body: `${v.product} is available again at ${v.price}.` };
  if (code === "alert.price_drop")
    return { title: `Price drop: ${v.product}`, body: `${v.product} is now ${v.price}.` };
  if (code.startsWith("order.")) {
    const make = ORDER_UPDATE[code.slice("order.".length) as OrderStatus];
    if (make) return make(v.orderNo ?? "", v.store ?? "", null);
  }
  return null;
}

/** A person on the "Who is told about each sale" list, with their channels. */
export type SaleAlertPerson = {
  user_id: string;
  push: boolean;
  email: "each" | "hourly" | "off";
  sms: boolean;
  whatsapp: boolean;
  address: string | null;
  phone_number: string | null;
};

/**
 * Who is told about each sale (Notifications → Sale alerts, phase2plan.md 4.13): the saved list, staff accounts only
 * and not blocked. With nobody saved (a fresh install), every admin and owner, with email and SMS on — the client's
 * default — so a sale is never silent.
 */
export async function saleAlertPeople(db: Db | Tx): Promise<SaleAlertPerson[]> {
  const saved = await db.execute<SaleAlertPerson>(sql`
    select u.id as user_id, r.push, r.email, r.sms, r.whatsapp, u.email as address, u.phone_number
    from sale_alert_recipients r join users u on u.id = r.user_id
    where not u.banned and (',' || u.role || ',') ~ ',(support|finance|catalog|admin|superadmin),'
    order by r.created_at`);
  if (saved.rows.length) return saved.rows;
  const all = await db.execute<SaleAlertPerson>(sql`
    select u.id as user_id, true as push, 'each' as email, true as sms, false as whatsapp, u.email as address, u.phone_number
    from users u where not u.banned and (',' || u.role || ',' like '%,admin,%' or ',' || u.role || ',' like '%,superadmin,%')`);
  return all.rows;
}

type SaleAlertEvent = Extract<NotificationEvent, { type: "admin.saleAlert" }>;

/** The sale alert's default wording and variables (also the preview's default). */
export function saleAlertCopy(e: Pick<SaleAlertEvent, "orderNo" | "totalPaise" | "shops" | "payment">) {
  const total = rupees(e.totalPaise);
  const shops = listOf(e.shops);
  return {
    title: `Sale: ${e.orderNo} · ${total}`,
    body: `Order ${e.orderNo} for ${total} from ${shops}. Payment: ${e.payment}.`,
    vars: { orderNo: e.orderNo, total, shops, payment: e.payment },
  };
}

/**
 * One sale, told once to each person on the list: the bell (and Sales feed) always; browser push, email (each order;
 * "hourly" people get the digest instead, lib/broadcasts.ts), SMS and WhatsApp as they chose. Everything but the bell
 * is queued and sent by the worker, so each copy is in the delivery log with its provider id. The extra addresses
 * (admin_alert_recipients / ADMIN_ALERT_EMAILS) still get an email each, unless the address belongs to someone on
 * the list (their own choice wins).
 */
async function notifyAdminSale(db: Db, event: SaleAlertEvent, opts: { onlyUserId?: string; test?: boolean } = {}) {
  const base = saleAlertCopy(event);
  const href = opts.test ? "/marketing/notifications?tab=alerts" : `/orders/${event.orderId}`;
  const code = opts.test ? "admin.test" : "admin.sale";
  const people = (await saleAlertPeople(db)).filter((p) => !opts.onlyUserId || p.user_id === opts.onlyUserId);
  const [whatsappOn, smsOn, smsTemplate] = await Promise.all([
    featureEnabled(db, WHATSAPP_FLAG).then(async (on) => on && (await channelOn("order.update", "whatsapp", db))),
    channelOn("admin.sale", "sms", db),
    templateIdFor("admin.sale"),
  ]);
  const used: string[] = [];
  const row = async (
    userId: string,
    channel: NotifyChannel,
    copy: { title: string; body: string } | null,
    meta: DeliveryMeta | null = null,
  ) => {
    if (!copy) return;
    await db.execute(sql`
      insert into notifications (user_id, channel, template_code, title, body, href, status, meta)
      values (${userId}, ${channel}, ${code}, ${copy.title}, ${copy.body}, ${href},
        ${channel === "inapp" ? "sent" : "queued"}, ${meta ? JSON.stringify(meta) : null}::jsonb)`);
    used.push(channel);
  };
  // Anyone on the list chose their own email setting (every order, hourly, off): the extra-address list never
  // overrides it, so their address is skipped there whatever they chose.
  const emailed = new Set(
    people.map((p) => realEmail(p.address)?.toLowerCase()).filter((a): a is string => Boolean(a)),
  );
  for (const p of people) {
    await row(p.user_id, "inapp", await wordingFor("admin.sale", "inapp", base, base.vars, db));
    if (p.push && webPushEnabled()) {
      const has = await db.execute(
        sql`select 1 from devices where user_id = ${p.user_id} and app = ${WEB_PUSH_APP} limit 1`,
      );
      if (has.rows[0]) await row(p.user_id, "push", await wordingFor("admin.sale", "push", base, base.vars, db));
    }
    const address = realEmail(p.address);
    if (p.email === "each" && address)
      await row(p.user_id, "email", await wordingFor("admin.sale", "email", base, base.vars, db));
    if (p.sms && smsOn && p.phone_number)
      await row(p.user_id, "sms", base, {
        sms: { template: smsTemplate, vars: { ...base.vars, shops: base.vars.shops.slice(0, 60) } },
      });
    if (p.whatsapp && whatsappOn && p.phone_number) await row(p.user_id, "whatsapp", base);
  }
  if (!opts.onlyUserId)
    for (const email of await adminAlertEmails(db))
      if (!emailed.has(email.toLowerCase()))
        await sendEmail(email, base.title, `${base.body}\n\nOpen it: ${adminLink(href)}`);
  return [...new Set(used)];
}

/** A sample sale alert to one staff member, on their own channels (Notifications → Sale alerts → Test). */
export async function sendTestSaleAlert(db: Db, userId: string): Promise<string[]> {
  return notifyAdminSale(
    db,
    {
      type: "admin.saleAlert",
      orderId: "00000000-0000-0000-0000-000000000000",
      orderNo: "TEST-0001",
      totalPaise: 124_000,
      shops: ["Lamka Fresh Mart", "Zomi Electronics"],
      payment: "Cash on delivery (COD)",
    },
    { onlyUserId: userId, test: true },
  );
}

/** "A", "A and B", "A, B and C". */
const listOf = (xs: string[]) =>
  xs.length <= 1 ? (xs[0] ?? "") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`;

export async function sendNotification(db: Db, event: NotificationEvent): Promise<void> {
  try {
    if (event.type === "order.placed") {
      const title = `Order ${event.orderNo} placed`;
      const body = `Your order ${event.orderNo} for ${rupees(event.totalPaise)} has been placed. We'll let you know as it's packed and picked up.${event.trackUrl ? ` Track it: ${event.trackUrl}` : ""}`;
      const href = event.orderId ? `/orders/${event.orderId}` : "/orders";
      // Channels are the ChannelRouter's choice: push, WhatsApp, email, and SMS unless WhatsApp got through.
      await deliver(db, {
        userId: event.userId,
        kind: "order_placed",
        templateCode: "order.placed",
        title,
        body,
        href,
        vars: { orderNo: event.orderNo, total: rupees(event.totalPaise) },
        meta: {
          sms: {
            template: await templateIdFor("order.placed"),
            vars: {
              orderNo: event.orderNo,
              total: rupees(event.totalPaise),
              ...(event.trackUrl ? { link: event.trackUrl } : {}),
            },
          },
        },
      });
    } else if (event.type === "seller.newOrder") {
      const title = `New order ${event.orderNo}`;
      const body = `${event.storeName} has a new order ${event.orderNo} with ${event.itemCount} ${event.itemCount === 1 ? "item" : "items"}. Please accept it soon.`;
      // Loud push, seller web list, email and SMS (SMS on by default: client requirement, 21 Dec).
      await deliver(db, {
        userId: event.userId,
        kind: "seller_new_order",
        templateCode: "seller.new_order",
        title,
        body,
        href: "/orders",
        vars: { orderNo: event.orderNo, store: event.storeName, itemCount: String(event.itemCount) },
        meta: {
          sms: {
            template: await templateIdFor("seller.new_order"),
            vars: { orderNo: event.orderNo, itemCount: String(event.itemCount) },
          },
        },
      });
    } else {
      await notifyAdminSale(db, event);
    }
  } catch (e) {
    console.error("sendNotification failed", event.type, e);
  }
}

/**
 * A customer's back-in-stock or price-drop alert fired (stock_alerts). Written to the in-site list, and sent by
 * email (when on file and not opted out) and SMS. Never throws: the alert job has already marked it notified.
 */
export async function notifyStockAlert(
  db: Db,
  a: {
    userId: string;
    kind: "back_in_stock" | "price_drop";
    productTitle: string;
    productSlug: string;
    pricePaise: number;
    oldPricePaise: number | null;
  },
): Promise<void> {
  try {
    const href = `/p/${a.productSlug}`;
    const title =
      a.kind === "back_in_stock"
        ? `Back in stock: ${a.productTitle}`
        : `Price drop: ${a.productTitle}`;
    const body =
      a.kind === "back_in_stock"
        ? `${a.productTitle} is available again at ${rupees(a.pricePaise)}.`
        : `${a.productTitle} is now ${rupees(a.pricePaise)}${a.oldPricePaise ? `, down from ${rupees(a.oldPricePaise)}` : ""}.`;
    const templateCode = `alert.${a.kind}`;
    // Router: list, push and email; no SMS or WhatsApp for alerts (cost; marketing needs its own opt-in).
    // Push waits for the end of quiet hours (22:00–08:00 IST).
    await deliver(db, {
      userId: a.userId,
      kind: "stock_alert",
      templateCode,
      title,
      body,
      href,
      vars: { product: a.productTitle, price: rupees(a.pricePaise) },
    });
  } catch (e) {
    console.error("notifyStockAlert failed", a.kind, e);
  }
}
