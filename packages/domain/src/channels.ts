/**
 * ChannelRouter (phase1plan.md 9.6): the one place that decides how a message reaches a person.
 * The API and the worker never pick channels themselves, so web, Android and iOS behave the same.
 *
 * Cheapest channel first: the in-app list is always written, push is free, WhatsApp is cheap,
 * email is nearly free, SMS is the paid fallback and is only used where the plan says so.
 */
import { istMinutesOfDay } from "./delivery";

export const NOTIFY_CHANNELS = ["inapp", "push", "whatsapp", "email", "sms"] as const;
export type NotifyChannel = (typeof NOTIFY_CHANNELS)[number];
/** Channels a person can switch on or off. The in-app list is always kept. */
export const SWITCHABLE_CHANNELS = ["push", "whatsapp", "email", "sms"] as const;
export type SwitchableChannel = (typeof SWITCHABLE_CHANNELS)[number];

export type NotifyAudience = "customer" | "seller" | "admin";

/** Kinds of message as a person sees them in their settings (preferences are stored per topic and channel). */
export const NOTIFY_TOPICS = [
  "order_updates",
  "delivery",
  "payments",
  "alerts",
  "seller_orders",
  "seller_stock",
  "seller_account",
  "seller_payouts",
  "admin_sales",
  "admin_ops",
] as const;
export type NotifyTopic = (typeof NOTIFY_TOPICS)[number];

export interface TopicInfo {
  audience: NotifyAudience;
  label: string;
  description: string;
  /** Needed to complete an order (delivery code, payments, refunds): can't be switched off. */
  locked: boolean;
}

export const TOPIC_INFO: Record<NotifyTopic, TopicInfo> = {
  order_updates: {
    audience: "customer",
    label: "Order updates",
    description: "Placed, accepted, packed, delivered, cancelled and return decisions.",
    locked: false,
  },
  delivery: {
    audience: "customer",
    label: "Delivery code",
    description: "When your order is out for delivery, with the code you give the rider.",
    locked: true,
  },
  payments: {
    audience: "customer",
    label: "Payments, refunds and invoices",
    description: "Refunds sent and your invoice after delivery.",
    locked: true,
  },
  alerts: {
    audience: "customer",
    label: "Price drops and back in stock",
    description: "Alerts you set on products.",
    locked: false,
  },
  seller_orders: {
    audience: "seller",
    label: "Orders",
    description: "New orders, cancellation and return requests, delivered orders.",
    locked: false,
  },
  seller_stock: {
    audience: "seller",
    label: "Low stock",
    description: "When products are running low.",
    locked: false,
  },
  seller_account: {
    audience: "seller",
    label: "Shop and products",
    description: "Application decisions, product approvals and rejections.",
    locked: false,
  },
  seller_payouts: {
    audience: "seller",
    label: "Payouts",
    description: "When a payout is sent to your bank.",
    locked: true,
  },
  admin_sales: {
    audience: "admin",
    label: "Sales",
    description: "Every order placed.",
    locked: false,
  },
  admin_ops: {
    audience: "admin",
    label: "Operations",
    description: "Applications, approvals, refunds waiting, complaints.",
    locked: false,
  },
};

/**
 * - `never`: no SMS for this kind.
 * - `fallback`: SMS only when WhatsApp isn't used or wasn't delivered (the worker waits for the receipt).
 * - `always`: SMS on by default (client requirement for new orders, payouts, application decisions, sales).
 */
export type SmsRule = "never" | "fallback" | "always";

export interface KindRule {
  topic: NotifyTopic;
  /** Channels this kind may use at all, besides the in-app list. */
  channels: readonly SwitchableChannel[];
  sms: SmsRule;
  /** Held back during quiet hours (push, WhatsApp, SMS only; the list and email are silent anyway). */
  quiet: boolean;
}

export const NOTIFY_KINDS = [
  "order_placed",
  "order_update",
  "delivery_code",
  "order_delivered",
  "refund",
  "invoice",
  "stock_alert",
  "seller_new_order",
  "seller_order_update",
  "seller_low_stock",
  "seller_product",
  "seller_application",
  "seller_payout",
  "admin_sale",
  "admin_ops",
] as const;
export type NotifyKind = (typeof NOTIFY_KINDS)[number];

export const KIND_RULES: Record<NotifyKind, KindRule> = {
  order_placed: {
    topic: "order_updates",
    channels: ["push", "whatsapp", "email", "sms"],
    sms: "fallback",
    quiet: false,
  },
  order_update: {
    topic: "order_updates",
    channels: ["push", "whatsapp", "email"],
    sms: "never",
    quiet: false,
  },
  delivery_code: {
    topic: "delivery",
    channels: ["push", "whatsapp", "email", "sms"],
    sms: "fallback",
    quiet: false,
  },
  order_delivered: {
    topic: "order_updates",
    channels: ["push", "whatsapp", "email", "sms"],
    sms: "fallback",
    quiet: false,
  },
  refund: {
    topic: "payments",
    channels: ["push", "whatsapp", "email", "sms"],
    sms: "fallback",
    quiet: false,
  },
  invoice: { topic: "payments", channels: ["email"], sms: "never", quiet: false },
  // Price drop / back in stock: no SMS and no WhatsApp (cost, and marketing needs its own opt-in).
  stock_alert: { topic: "alerts", channels: ["push", "email"], sms: "never", quiet: true },
  seller_new_order: {
    topic: "seller_orders",
    channels: ["push", "whatsapp", "email", "sms"],
    sms: "always",
    quiet: false,
  },
  seller_order_update: {
    topic: "seller_orders",
    channels: ["push", "email"],
    sms: "never",
    quiet: false,
  },
  seller_low_stock: {
    topic: "seller_stock",
    channels: ["push", "email"],
    sms: "never",
    quiet: true,
  },
  seller_product: {
    topic: "seller_account",
    channels: ["push", "email"],
    sms: "never",
    quiet: false,
  },
  seller_application: {
    topic: "seller_account",
    channels: ["push", "email", "sms"],
    sms: "always",
    quiet: false,
  },
  seller_payout: {
    topic: "seller_payouts",
    channels: ["push", "email", "sms"],
    sms: "always",
    quiet: false,
  },
  admin_sale: {
    topic: "admin_sales",
    channels: ["push", "whatsapp", "email", "sms"],
    sms: "always",
    quiet: false,
  },
  admin_ops: { topic: "admin_ops", channels: ["push", "email"], sms: "never", quiet: false },
};

/** Stored choices: topic → channel → on/off. Anything missing is on (the defaults in KIND_RULES). */
export type NotifyPrefs = Partial<Record<NotifyTopic, Partial<Record<SwitchableChannel, boolean>>>>;

/** Whether the person can be reached on each channel at all (app installed, WhatsApp opted in, phone, real email). */
export type Reach = Record<SwitchableChannel, boolean>;

/** Quiet hours in IST minutes of the day, wrapping midnight. Default 22:00–08:00. */
export interface QuietHours {
  startMin: number;
  endMin: number;
}
export const DEFAULT_QUIET_HOURS: QuietHours = { startMin: 22 * 60, endMin: 8 * 60 };

export interface RouteInput {
  kind: NotifyKind;
  reach: Reach;
  prefs?: NotifyPrefs;
  now?: Date;
  /** null switches quiet hours off. */
  quietHours?: QuietHours | null;
}

export interface RoutePlan {
  /** Ordered: in-app, push, WhatsApp, email, SMS. */
  now: NotifyChannel[];
  /** Held for quiet hours; send at `resumeAt`. */
  later: NotifyChannel[];
  resumeAt: Date | null;
  /** The SMS waits for the WhatsApp delivery receipt and is skipped when WhatsApp was delivered. */
  smsWaitsForWhatsApp: boolean;
}

export const topicLocked = (topic: NotifyTopic): boolean => TOPIC_INFO[topic].locked;

/** A person's choice for one topic and channel. Locked topics are always on. */
export function prefOn(
  prefs: NotifyPrefs | undefined,
  topic: NotifyTopic,
  channel: SwitchableChannel,
): boolean {
  if (topicLocked(topic)) return true;
  return prefs?.[topic]?.[channel] ?? true;
}

export function inQuietHours(now: Date, q: QuietHours = DEFAULT_QUIET_HOURS): boolean {
  const m = istMinutesOfDay(now);
  return q.startMin <= q.endMin ? m >= q.startMin && m < q.endMin : m >= q.startMin || m < q.endMin;
}

/** The next moment quiet hours end (IST), as an instant. */
export function quietHoursEnd(now: Date, q: QuietHours = DEFAULT_QUIET_HOURS): Date {
  const m = istMinutesOfDay(now);
  const wait = (q.endMin - m + 24 * 60) % (24 * 60) || 24 * 60;
  const at = new Date(now.getTime() + wait * 60_000);
  at.setUTCSeconds(0, 0);
  return at;
}

const ORDER: Record<NotifyChannel, number> = { inapp: 0, push: 1, whatsapp: 2, email: 3, sms: 4 };

export function routeNotification(input: RouteInput): RoutePlan {
  const rule = KIND_RULES[input.kind];
  const critical = topicLocked(rule.topic);
  const picked: SwitchableChannel[] = [];
  for (const ch of rule.channels) {
    if (!input.reach[ch]) continue;
    if (!prefOn(input.prefs, rule.topic, ch)) continue;
    if (ch === "sms" && rule.sms === "never") continue;
    picked.push(ch);
  }

  const smsWaitsForWhatsApp =
    rule.sms === "fallback" && picked.includes("sms") && picked.includes("whatsapp");

  const now = input.now ?? new Date();
  const quiet = input.quietHours === undefined ? DEFAULT_QUIET_HOURS : input.quietHours;
  const hold = rule.quiet && !critical && quiet !== null && inQuietHours(now, quiet);
  const loud = new Set<NotifyChannel>(["push", "whatsapp", "sms"]);
  const all: NotifyChannel[] = ["inapp", ...picked];
  all.sort((a, b) => ORDER[a] - ORDER[b]);
  const nowList = hold ? all.filter((c) => !loud.has(c)) : all;
  const later = hold ? all.filter((c) => loud.has(c)) : [];
  return {
    now: nowList,
    later,
    resumeAt: later.length && quiet ? quietHoursEnd(now, quiet) : null,
    smsWaitsForWhatsApp,
  };
}

/** The topics a person of this audience sees in their settings, in display order. */
export function topicsFor(audience: NotifyAudience): NotifyTopic[] {
  return NOTIFY_TOPICS.filter((t) => TOPIC_INFO[t].audience === audience);
}

/** The switchable channels any kind in this topic can use (what the settings grid shows). */
export function topicChannels(topic: NotifyTopic): SwitchableChannel[] {
  const set = new Set<SwitchableChannel>();
  for (const k of NOTIFY_KINDS) {
    const r = KIND_RULES[k];
    if (r.topic !== topic) continue;
    for (const c of r.channels) if (c !== "sms" || r.sms !== "never") set.add(c);
  }
  return SWITCHABLE_CHANNELS.filter((c) => set.has(c));
}
