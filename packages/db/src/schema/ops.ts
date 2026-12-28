import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { citext, createdAt, id, updatedAt } from "./_columns";
import { users } from "./auth";

export const notifications = pgTable(
  "notifications",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    // Plain text in Postgres (no check constraint), so adding "whatsapp" needed no migration.
    channel: text("channel", { enum: ["push", "sms", "email", "inapp", "whatsapp"] }).notNull(),
    templateCode: text("template_code").notNull(),
    title: text("title").notNull(),
    body: text("body").notNull(),
    href: text("href"),
    // "skipped": an SMS fallback that wasn't needed (WhatsApp was delivered first).
    status: text("status", { enum: ["queued", "sent", "failed", "skipped"] })
      .notNull()
      .default("queued"),
    providerMessageId: text("provider_message_id"),
    /** From MSG91 / WhatsApp delivery receipts: sent, delivered, read, failed. Only ever moves forward. */
    deliveryStatus: text("delivery_status"),
    deliveredAt: timestamp("delivered_at", { withTimezone: true }),
    /** Not sent before this time (quiet hours, or an SMS waiting for the WhatsApp receipt). */
    sendAfter: timestamp("send_after", { withTimezone: true }),
    /** Worker hints: SMS template and variables, the WhatsApp copy an SMS falls back from, the invoice to attach. Never codes. */
    meta: jsonb("meta").$type<Record<string, unknown>>(),
    readAt: timestamp("read_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    index("notifications_user_idx").on(t.userId, t.createdAt),
    index("notifications_provider_msg_idx").on(t.providerMessageId),
    index("notifications_queued_idx").on(t.status, t.sendAfter),
  ],
);

/** Per person, per kind of message (topic) and channel. Only switched-off or switched-on overrides are stored. */
export const notificationPreferences = pgTable(
  "notification_preferences",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    topic: text("topic").notNull(),
    channel: text("channel").notNull(),
    enabled: boolean("enabled").notNull(),
    updatedAt: updatedAt(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.topic, t.channel] })],
);

/**
 * Provider template ids for SMS (MSG91 flow templates, each tied to a DLT-registered template) and WhatsApp
 * (approved template names), set by admins. A missing row means the matching environment variable is used
 * (apps/api/src/lib/message-templates.ts), so a fresh install works from .env alone.
 */
export const notificationTemplates = pgTable(
  "notification_templates",
  {
    /** Message kind, as in notifications.template_code: "order.placed", "otp", "admin.sale", … */
    code: text("code").notNull(),
    channel: text("channel", { enum: ["sms", "whatsapp", "email", "push", "inapp"] }).notNull(),
    /** MSG91 flow template id, or the WhatsApp template name. */
    templateId: text("template_id").notNull(),
    /** The 19-digit DLT template id the SMS template is registered under (for the record and support). */
    dltTemplateId: text("dlt_template_id"),
    /** Optional wording override for email / push / in-app ({{name}} placeholders). */
    title: text("title"),
    body: text("body"),
    /** WhatsApp (and DLT) approval: draft, submitted, approved, rejected. */
    approvalStatus: text("approval_status"),
    enabled: boolean("enabled").notNull().default(true),
    updatedBy: uuid("updated_by"),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ columns: [t.code, t.channel] }),
    check("notification_templates_channel_ck", sql`${t.channel} in ('sms', 'whatsapp', 'email', 'push', 'inapp')`),
  ],
);

/**
 * Who is e-mailed about every sale and operations alert. While the table is empty, ADMIN_ALERT_EMAILS is used
 * (apps/api/src/lib/message-templates.ts). Admin accounts also get an in-app row and SMS whatever this holds.
 */
export const adminAlertRecipients = pgTable("admin_alert_recipients", {
  id: id(),
  email: citext("email").notNull().unique(),
  createdBy: uuid("created_by"),
  createdAt: createdAt(),
});

/**
 * Append-only audit trail: UPDATE, DELETE and TRUNCATE are refused by a trigger (migration 0014). Hash-chained
 * (migration 0016): a BEFORE INSERT trigger takes an advisory lock, numbers the row (seq) and sets
 * hash = sha256(prev_hash || canonical row), so any edit or removal breaks the chain (admin.audit.verifyChain).
 */
export const auditLogs = pgTable(
  "audit_logs",
  {
    id: id(),
    actorId: uuid("actor_id"),
    actorRole: text("actor_role").notNull(),
    action: text("action").notNull(),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id"),
    before: jsonb("before"),
    after: jsonb("after"),
    reason: text("reason"),
    ip: text("ip"),
    requestId: text("request_id"),
    createdAt: createdAt(),
    /** Position in the chain; set by the insert trigger. */
    seq: bigint("seq", { mode: "number" }).notNull(),
    prevHash: text("prev_hash"),
    hash: text("hash").notNull(),
  },
  (t) => [
    index("audit_entity_idx").on(t.entityType, t.entityId),
    index("audit_actor_idx").on(t.actorId, t.createdAt),
    uniqueIndex("audit_seq_uq").on(t.seq),
    index("audit_action_idx").on(t.action, t.createdAt),
    index("audit_created_idx").on(t.createdAt),
  ],
);

/** The audit chain's head: the last seq and hash, one row, updated by the audit_logs insert trigger only. */
export const auditChainHead = pgTable(
  "audit_chain_head",
  {
    id: boolean("id").primaryKey().default(true),
    seq: bigint("seq", { mode: "number" }).notNull().default(0),
    hash: text("hash"),
  },
  (t) => [check("audit_chain_head_one_row_ck", sql`${t.id}`)],
);

/**
 * Hourly anchors of the audit chain (phase3plan.md section 4): the head (seq, hash) also written to a write-once
 * bucket (`object_key`), so rewriting the log and its head together is still caught by the anchors already sent.
 * Insert-only for the app's roles (migration 0027).
 */
export const auditAnchors = pgTable("audit_anchors", {
  seq: bigint("seq", { mode: "number" }).primaryKey(),
  hash: text("hash").notNull(),
  objectKey: text("object_key"),
  anchoredAt: createdAt(),
});

export const idempotencyKeys = pgTable("idempotency_keys", {
  key: text("key").primaryKey(),
  userId: uuid("user_id"),
  requestHash: text("request_hash").notNull(),
  response: jsonb("response"),
  createdAt: createdAt(),
});

/**
 * On/off switches. When enabled, a flag can still be narrowed (all set conditions must match): roles, localities,
 * platforms, minimum app version, and a stable percentage of users (hash of user id).
 */
export const featureFlags = pgTable(
  "feature_flags",
  {
    key: text("key").primaryKey(),
    description: text("description"),
    enabled: boolean("enabled").notNull().default(false),
    rules: jsonb("rules"),
    roles: text("roles").array().notNull().default(sql`'{}'::text[]`),
    localities: text("localities").array().notNull().default(sql`'{}'::text[]`),
    /** web, ios, android. Empty = all. */
    platforms: text("platforms").array().notNull().default(sql`'{}'::text[]`),
    minAppVersion: text("min_app_version"),
    /** 0–100; null = everyone who matches the other conditions. */
    percentage: integer("percentage"),
    updatedBy: uuid("updated_by"),
    updatedAt: updatedAt(),
  },
  (t) => [check("feature_flags_percentage_ck", sql`${t.percentage} is null or ${t.percentage} between 0 and 100`)],
);

/** Platform settings (COD limits, payout day, SLAs…) as typed JSON per key. */
export const settings = pgTable("settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  updatedBy: uuid("updated_by"),
  updatedAt: updatedAt(),
});

export const supportTickets = pgTable("support_tickets", {
  id: id(),
  ticketNo: text("ticket_no").notNull().unique(),
  userId: uuid("user_id").references(() => users.id),
  sellerOrderId: uuid("seller_order_id"),
  /** help = customer service; grievance = legal grievance (48 h acknowledge, 30 days resolve); dispute = customer vs seller, same thread. */
  kind: text("kind", { enum: ["help", "grievance", "dispute"] })
    .notNull()
    .default("help"),
  subject: text("subject").notNull(),
  status: text("status", { enum: ["open", "acknowledged", "resolved", "closed"] })
    .notNull()
    .default("open"),
  /** Acknowledgement due (grievance: 48 hours after it was raised). */
  acknowledgeBy: timestamp("acknowledge_by", { withTimezone: true }),
  /** Resolution due (grievance: one month). */
  resolveBy: timestamp("resolve_by", { withTimezone: true }),
  acknowledgedAt: timestamp("acknowledged_at", { withTimezone: true }),
  /** Raised to the grievance officer. */
  escalatedAt: timestamp("escalated_at", { withTimezone: true }),
  resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  assignedTo: uuid("assigned_to").references(() => users.id, { onDelete: "set null" }),
  /** Where it came from: app, report_problem, email, staff. */
  source: text("source").notNull().default("app"),
  /** Disputes: the decision (refund, replace, seller wins, …) in plain words. */
  outcome: text("outcome"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  index("support_tickets_queue_idx").on(t.kind, t.status, t.acknowledgeBy),
  index("support_tickets_seller_order_idx").on(t.sellerOrderId),
]);

export const ticketMessages = pgTable("ticket_messages", {
  id: id(),
  ticketId: uuid("ticket_id")
    .notNull()
    .references(() => supportTickets.id, { onDelete: "cascade" }),
  authorId: uuid("author_id"),
  /** customer, seller, staff or system (disputes show who said what). */
  authorRole: text("author_role"),
  body: text("body").notNull(),
  /** Evidence photos (media ids, owner_type "return"/private). */
  mediaIds: jsonb("media_ids").$type<string[]>().notNull().default([]),
  isInternal: boolean("is_internal").notNull().default(false),
  createdAt: createdAt(),
});

/**
 * Daily counters for the admin dashboard's "OTPs sent / sign-ins by method" (phase1plan.md 9.13).
 * event: otp_sent | sign_in; method: phone_otp, email, google, apple, passkey, admin_password, step_up, other.
 */
export const authDailyStats = pgTable(
  "auth_daily_stats",
  {
    day: date("day").notNull(),
    event: text("event").notNull(),
    method: text("method").notNull(),
    count: integer("count").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.day, t.event, t.method] })],
);
