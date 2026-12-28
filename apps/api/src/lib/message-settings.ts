import { sql } from "drizzle-orm";
import { db as appDb, type Db, type Tx } from "../db";
import { env } from "../env";

/**
 * Message settings admins can change without a redeploy (phase1plan.md section 4, gaps P14):
 *  - provider template ids per message kind (`notification_templates`): MSG91 flow templates tied to DLT
 *    registrations, and the WhatsApp template name;
 *  - who gets the sale and operations alert e-mails (`admin_alert_recipients`).
 *
 * Environment variables stay the fallback: a template with no row uses its MSG91_*_TEMPLATE_ID, and an empty
 * recipients table uses ADMIN_ALERT_EMAILS, so a fresh install works from .env alone. Read through a one-minute
 * cache (cleared at once in the process that saves a change).
 */

type Exec = Db | Tx;

export type TemplateChannel = "sms" | "whatsapp";

export interface TemplateDef {
  code: string;
  channel: TemplateChannel;
  label: string;
  /** Variables the approved template must contain (MSG91 ##name## / WhatsApp body parameter). */
  variables: string[];
  /** Fallback when no row is saved. */
  envValue: () => string | undefined;
  envName: string;
}

/** Every message kind sent through a provider template. Codes match notifications.template_code. */
export const MESSAGE_TEMPLATES: readonly TemplateDef[] = [
  {
    code: "otp",
    channel: "sms",
    label: "Sign-in code",
    // ##apphash##: Android SMS Retriever line, above the WebOTP line (lib/otp-sms.ts).
    variables: ["otp", "apphash"],
    envName: "MSG91_OTP_TEMPLATE_ID",
    envValue: () => env.MSG91_OTP_TEMPLATE_ID,
  },
  {
    code: "order.placed",
    channel: "sms",
    label: "Order placed (customer)",
    variables: ["orderNo", "total", "link"],
    envName: "MSG91_ORDER_PLACED_TEMPLATE_ID",
    envValue: () => env.MSG91_ORDER_PLACED_TEMPLATE_ID,
  },
  {
    code: "order.out_for_delivery",
    channel: "sms",
    label: "Out for delivery, with the delivery code",
    variables: ["orderNo", "code"],
    envName: "MSG91_OUT_FOR_DELIVERY_TEMPLATE_ID",
    envValue: () => env.MSG91_OUT_FOR_DELIVERY_TEMPLATE_ID,
  },
  {
    code: "order.delivered",
    channel: "sms",
    label: "Delivered",
    variables: ["orderNo"],
    envName: "MSG91_DELIVERED_TEMPLATE_ID",
    envValue: () => env.MSG91_DELIVERED_TEMPLATE_ID,
  },
  {
    code: "order.refunded",
    channel: "sms",
    label: "Refund sent",
    variables: ["orderNo"],
    envName: "MSG91_REFUND_TEMPLATE_ID",
    envValue: () => env.MSG91_REFUND_TEMPLATE_ID,
  },
  {
    code: "seller.new_order",
    channel: "sms",
    label: "New order (shop)",
    variables: ["orderNo", "itemCount"],
    envName: "MSG91_SELLER_NEW_ORDER_TEMPLATE_ID",
    envValue: () => env.MSG91_SELLER_NEW_ORDER_TEMPLATE_ID,
  },
  {
    code: "seller.application_decision",
    channel: "sms",
    label: "Shop application decision",
    variables: ["title"],
    envName: "MSG91_SELLER_DECISION_TEMPLATE_ID",
    envValue: () => env.MSG91_SELLER_DECISION_TEMPLATE_ID,
  },
  {
    code: "admin.sale",
    channel: "sms",
    label: "Sale alert (admins)",
    variables: ["orderNo", "total"],
    envName: "MSG91_ADMIN_SALE_TEMPLATE_ID",
    envValue: () => env.MSG91_ADMIN_SALE_TEMPLATE_ID,
  },
  {
    code: "order.update",
    channel: "whatsapp",
    label: "Order update (WhatsApp)",
    variables: ["body"],
    envName: "WHATSAPP_ORDER_TEMPLATE",
    envValue: () => env.WHATSAPP_ORDER_TEMPLATE,
  },
];

export const templateDef = (code: string, channel: TemplateChannel) =>
  MESSAGE_TEMPLATES.find((t) => t.code === code && t.channel === channel);

const CACHE_MS = 60_000;
let templates: {
  at: number;
  rows: Map<string, { templateId: string; dltTemplateId: string | null }>;
} | null = null;
let recipients: { at: number; emails: string[] } | null = null;
let replyTo: { at: number; email: string | null } | null = null;

/** Forget cached values (after an admin saves, and in tests). */
export function clearMessageSettingsCache() {
  templates = null;
  recipients = null;
  replyTo = null;
}

const fresh = (c: { at: number } | null): boolean => c !== null && Date.now() - c.at < CACHE_MS;

async function savedTemplates(db: Exec) {
  if (fresh(templates)) return templates!.rows;
  const r = await db.execute<{
    code: string;
    channel: string;
    template_id: string;
    dlt_template_id: string | null;
  }>(sql`select code, channel, template_id, dlt_template_id from notification_templates`);
  const rows = new Map(
    r.rows.map((x) => [
      `${x.channel}:${x.code}`,
      { templateId: x.template_id, dltTemplateId: x.dlt_template_id },
    ]),
  );
  templates = { at: Date.now(), rows };
  return rows;
}

/**
 * The provider template id for a message kind: the admin's saved value, else the environment variable.
 * Undefined → no template (the SMS is printed to the console, as before). A database hiccup falls back to env.
 */
export async function templateIdFor(
  code: string,
  channel: TemplateChannel = "sms",
  db: Exec = appDb,
): Promise<string | undefined> {
  const def = templateDef(code, channel);
  try {
    const saved = (await savedTemplates(db)).get(`${channel}:${code}`);
    if (saved?.templateId) return saved.templateId;
  } catch (e) {
    console.warn(
      "[message-settings] templates unavailable, using env:",
      e instanceof Error ? e.message : e,
    );
  }
  return def?.envValue() || undefined;
}

/** For the admin settings page: every template with what is saved and whether the server has a fallback. */
export async function templateSettings(db: Exec) {
  const rows = await savedTemplates(db);
  return MESSAGE_TEMPLATES.map((t) => {
    const saved = rows.get(`${t.channel}:${t.code}`);
    return {
      code: t.code,
      channel: t.channel,
      label: t.label,
      variables: t.variables,
      templateId: saved?.templateId ?? null,
      dltTemplateId: saved?.dltTemplateId ?? null,
      serverFallback: t.envValue() || null,
    };
  });
}

const envAlertEmails = () =>
  (env.ADMIN_ALERT_EMAILS ?? "")
    .split(",")
    .map((e) => e.trim())
    .filter(Boolean);

/** Addresses saved by admins (empty → none saved). */
export async function savedAlertEmails(db: Exec): Promise<string[]> {
  if (fresh(recipients)) return recipients!.emails;
  const r = await db.execute<{ email: string }>(
    sql`select email from admin_alert_recipients order by created_at, email`,
  );
  recipients = { at: Date.now(), emails: r.rows.map((x) => x.email) };
  return recipients.emails;
}

/** Who gets the sale and operations alert e-mails: the saved list, else ADMIN_ALERT_EMAILS. */
export async function adminAlertEmails(db: Exec = appDb): Promise<string[]> {
  try {
    const saved = await savedAlertEmails(db);
    if (saved.length) return saved;
  } catch (e) {
    console.warn(
      "[message-settings] alert recipients unavailable, using env:",
      e instanceof Error ? e.message : e,
    );
  }
  return envAlertEmails();
}

export const serverAlertEmails = envAlertEmails;

/**
 * The Reply-To on every outgoing email (plan.md: "support email … used as the reply-to on every email"): the
 * support address admins saved in Settings → Business details (settings.platform.supportEmail). Null when
 * none is saved, so the email goes out without a Reply-To rather than with a made-up address.
 */
export async function supportReplyTo(db: Exec = appDb): Promise<string | null> {
  if (fresh(replyTo)) return replyTo!.email;
  try {
    const r = await db.execute<{ email: string | null }>(
      sql`select value->>'supportEmail' as email from settings where key = 'platform'`,
    );
    const email = r.rows[0]?.email?.trim() || null;
    replyTo = {
      at: Date.now(),
      email: email && /^[^\s@<>,;]+@[^\s@<>,;]+$/.test(email) ? email : null,
    };
    return replyTo.email;
  } catch (e) {
    console.warn(
      "[message-settings] support address unavailable, no reply-to:",
      e instanceof Error ? e.message : e,
    );
    return null;
  }
}
