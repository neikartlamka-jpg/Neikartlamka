import { sql } from "drizzle-orm";
import type { NotifyEvent, NotifyTemplateChannel } from "@toumun/contracts";
import { db as appDb, type Db, type Tx } from "../db";

/**
 * The message catalogue admins see under Marketing & website → Notifications (phase2plan.md 4.13): every event we
 * send, the channels it can use, and the {{name}} variables its wording may contain.
 *
 * Saved rows live in `notification_templates` (code, channel): a switch (`enabled`), optional wording for in-app,
 * push and email (`title`, `body`), and for SMS / WhatsApp the provider template id, the DLT id and the approval
 * status. A missing row means "on, default wording". Read through a one-minute cache, cleared when an admin saves.
 */

type Exec = Db | Tx;

export interface EventDef extends NotifyEvent {
  /** Channels that can't be switched off: needed to finish an order or sign in. */
  locked: NotifyTemplateChannel[];
}

const WORDING: NotifyTemplateChannel[] = ["inapp", "push", "email"];

export const NOTIFY_EVENTS: readonly EventDef[] = [
  {
    code: "order.placed",
    label: "Order placed",
    description: "To the customer as soon as their order is placed (cash) or paid (online).",
    audience: "customer",
    variables: ["orderNo", "total"],
    sample: { orderNo: "NK-26-104213", total: "₹640" },
    channels: [...WORDING, "sms"],
    locked: ["inapp"],
  },
  {
    code: "order.accepted",
    label: "Order accepted by the shop",
    description: "When the shop accepts the order and starts getting it ready.",
    audience: "customer",
    variables: ["orderNo", "store"],
    sample: { orderNo: "NK-26-104213-1", store: "Lamka Fresh Mart" },
    channels: WORDING,
    locked: ["inapp"],
  },
  {
    code: "order.packed",
    label: "Order packed",
    description: "When the shop has packed the order and a rider is on the way to collect it.",
    audience: "customer",
    variables: ["orderNo", "store"],
    sample: { orderNo: "NK-26-104213-1", store: "Lamka Fresh Mart" },
    channels: WORDING,
    locked: ["inapp"],
  },
  {
    code: "order.out_for_delivery",
    label: "Out for delivery (with the delivery code)",
    description: "Carries the code the customer gives the rider, so it can't be switched off.",
    audience: "customer",
    variables: ["orderNo", "store"],
    sample: { orderNo: "NK-26-104213-1", store: "Lamka Fresh Mart" },
    channels: [...WORDING, "sms"],
    locked: ["inapp", "push", "email", "sms"],
  },
  {
    code: "order.delivered",
    label: "Delivered",
    description: "When the rider marks the order delivered.",
    audience: "customer",
    variables: ["orderNo", "store"],
    sample: { orderNo: "NK-26-104213-1", store: "Lamka Fresh Mart" },
    channels: [...WORDING, "sms"],
    locked: ["inapp"],
  },
  {
    code: "order.cancelled",
    label: "Order cancelled",
    description: "When an order is cancelled by the customer, the shop or our team.",
    audience: "customer",
    variables: ["orderNo", "store"],
    sample: { orderNo: "NK-26-104213-1", store: "Lamka Fresh Mart" },
    channels: WORDING,
    locked: ["inapp"],
  },
  {
    code: "order.refunded",
    label: "Refund sent",
    description: "When a refund leaves us. Customers need this, so it can't be switched off.",
    audience: "customer",
    variables: ["orderNo", "store"],
    sample: { orderNo: "NK-26-104213-1", store: "Lamka Fresh Mart" },
    channels: [...WORDING, "sms"],
    locked: ["inapp", "push", "email", "sms"],
  },
  {
    code: "order.update",
    label: "Order updates on WhatsApp",
    description:
      "One approved WhatsApp template carries every order update to customers who chose WhatsApp.",
    audience: "customer",
    variables: ["body"],
    sample: {
      body: "Lamka Fresh Mart has accepted your order NK-26-104213-1 and is getting it ready.",
    },
    channels: ["whatsapp"],
    locked: [],
  },
  {
    code: "alert.back_in_stock",
    label: "Back in stock",
    description: "A product a customer asked about is available again.",
    audience: "customer",
    variables: ["product", "price"],
    sample: { product: "Organic Kiwi (500 g)", price: "₹180" },
    channels: WORDING,
    locked: ["inapp"],
  },
  {
    code: "alert.price_drop",
    label: "Price drop",
    description: "A product a customer is watching got cheaper.",
    audience: "customer",
    variables: ["product", "price"],
    sample: { product: "Organic Kiwi (500 g)", price: "₹150" },
    channels: WORDING,
    locked: ["inapp"],
  },
  {
    code: "seller.new_order",
    label: "New order (shop)",
    description: "To the shop owner for every new order, loud on the seller app.",
    audience: "seller",
    variables: ["orderNo", "store", "itemCount"],
    sample: { orderNo: "NK-26-104213-1", store: "Lamka Fresh Mart", itemCount: "3" },
    channels: [...WORDING, "sms"],
    locked: ["inapp"],
  },
  {
    code: "seller.application_decision",
    label: "Shop application decision",
    description: "When we approve a shop, ask for changes or turn the application down.",
    audience: "seller",
    variables: ["title"],
    sample: { title: "Your shop is approved" },
    channels: ["sms"],
    locked: [],
  },
  {
    code: "security.payout_account_changed",
    label: "Payout account changed (security)",
    description:
      "To the shop owner whenever the payout account is changed. Payouts pause for 48 hours, so a takeover can be stopped. Always sent.",
    audience: "seller",
    variables: ["account"],
    sample: { account: "bank account ending 4821" },
    channels: [...WORDING, "sms"],
    locked: ["inapp", "email", "sms"],
  },
  {
    code: "security.new_device",
    label: "Sign-in from a new device (security)",
    description:
      "To shop owners, shop staff and NEIKart staff when their account signs in on a device it hasn't used before. Always sent.",
    audience: "everyone",
    variables: ["device", "when"],
    sample: { device: "Chrome on Android", when: "26 Dec, 6:40 pm" },
    channels: [...WORDING, "sms"],
    locked: ["inapp", "email"],
  },
  {
    code: "admin.sale",
    label: "Sale alert (staff)",
    description: 'One message per order to everyone on the "Who is told about each sale" list.',
    audience: "admin",
    variables: ["orderNo", "total", "shops", "payment"],
    sample: {
      orderNo: "NK-26-104213",
      total: "₹1,240",
      shops: "Lamka Fresh Mart and Zomi Electronics",
      payment: "Cash on delivery (COD)",
    },
    channels: [...WORDING, "sms"],
    locked: ["inapp"],
  },
  {
    code: "otp",
    label: "Sign-in code",
    description: "The one-time code for signing in. Always sent.",
    audience: "everyone",
    variables: ["otp"],
    sample: { otp: "482913" },
    channels: ["sms"],
    locked: ["sms"],
  },
];

export const notifyEvent = (code: string) => NOTIFY_EVENTS.find((e) => e.code === code);

export const isLocked = (code: string, channel: NotifyTemplateChannel) =>
  notifyEvent(code)?.locked.includes(channel) ?? false;

/** {{name}} placeholders in a piece of wording. */
export const placeholders = (text: string) =>
  [...text.matchAll(/\{\{\s*([A-Za-z][A-Za-z0-9_]*)\s*\}\}/g)].map((m) => m[1]!);

/** Fills {{name}} placeholders. Null when one has no value, so the caller falls back to the default wording. */
export function render(
  text: string,
  vars: Record<string, string | number | undefined>,
): string | null {
  let missing = false;
  const out = text.replace(/\{\{\s*([A-Za-z][A-Za-z0-9_]*)\s*\}\}/g, (_, k: string) => {
    const v = vars[k];
    if (v === undefined || v === null || v === "") {
      missing = true;
      return "";
    }
    return String(v);
  });
  return missing ? null : out;
}

export interface SavedTemplate {
  code: string;
  channel: NotifyTemplateChannel;
  templateId: string;
  dltTemplateId: string | null;
  title: string | null;
  body: string | null;
  approvalStatus: string | null;
  enabled: boolean;
  updatedAt: Date;
}

const CACHE_MS = 60_000;
let cache: { at: number; rows: Map<string, SavedTemplate> } | null = null;

export function clearTemplateOverrideCache() {
  cache = null;
}

export async function savedTemplateRows(
  db: Exec = appDb,
  fresh = false,
): Promise<Map<string, SavedTemplate>> {
  if (!fresh && cache && Date.now() - cache.at < CACHE_MS) return cache.rows;
  const r = await db.execute<{
    code: string;
    channel: NotifyTemplateChannel;
    template_id: string;
    dlt_template_id: string | null;
    title: string | null;
    body: string | null;
    approval_status: string | null;
    enabled: boolean;
    updated_at: Date;
  }>(
    sql`select code, channel, template_id, dlt_template_id, title, body, approval_status, enabled, updated_at from notification_templates`,
  );
  const rows = new Map(
    r.rows.map((x) => [
      `${x.channel}:${x.code}`,
      {
        code: x.code,
        channel: x.channel,
        templateId: x.template_id,
        dltTemplateId: x.dlt_template_id,
        title: x.title,
        body: x.body,
        approvalStatus: x.approval_status,
        enabled: x.enabled,
        updatedAt: x.updated_at,
      },
    ]),
  );
  cache = { at: Date.now(), rows };
  return rows;
}

/**
 * What to send for (event, channel): null = switched off by an admin; else the title and body, with saved wording
 * filled in when every variable it uses is known (otherwise the default wording). Never throws: a database hiccup
 * sends the default.
 */
export async function wordingFor(
  code: string,
  channel: NotifyTemplateChannel,
  fallback: { title: string; body: string },
  vars: Record<string, string | number | undefined> = {},
  db: Exec = appDb,
): Promise<{ title: string; body: string } | null> {
  try {
    const saved = (await savedTemplateRows(db)).get(`${channel}:${code}`);
    if (!saved) return fallback;
    if (!saved.enabled && !isLocked(code, channel)) return null;
    const all = { ...vars, title: fallback.title, body: fallback.body };
    return {
      title: (saved.title && render(saved.title, all)) || fallback.title,
      body: (saved.body && render(saved.body, all)) || fallback.body,
    };
  } catch (e) {
    console.warn("[templates] unavailable, default wording:", e instanceof Error ? e.message : e);
    return fallback;
  }
}

/** Whether a provider channel (SMS / WhatsApp) is switched on for this event. */
export async function channelOn(
  code: string,
  channel: NotifyTemplateChannel,
  db: Exec = appDb,
): Promise<boolean> {
  try {
    const saved = (await savedTemplateRows(db)).get(`${channel}:${code}`);
    return !saved || saved.enabled || isLocked(code, channel);
  } catch {
    return true;
  }
}
