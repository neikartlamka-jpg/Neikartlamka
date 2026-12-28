import { oc } from "@orpc/contract";
import { z } from "zod";
import { Uuid } from "./common";

/**
 * Marketing & website → Notifications (phase2plan.md 4.13): message wording and provider templates per event and
 * channel, test sends (to the signed-in staff member only), broadcasts to a customer segment, the delivery log, and
 * "Who is told about each sale". Everything needs `notifications.manage`; every change is in the audit log.
 */

export const NOTIFY_TEMPLATE_CHANNELS = ["inapp", "push", "email", "sms", "whatsapp"] as const;
export type NotifyTemplateChannel = (typeof NOTIFY_TEMPLATE_CHANNELS)[number];

export const TEMPLATE_APPROVAL_STATUSES = ["draft", "submitted", "approved", "rejected"] as const;
export type TemplateApprovalStatus = (typeof TEMPLATE_APPROVAL_STATUSES)[number];

export const NOTIFY_AUDIENCES = ["customer", "seller", "admin", "everyone"] as const;

/** One kind of message (event) and the channels it can go out on. */
export const NotifyEvent = z.object({
  code: z.string(),
  label: z.string(),
  description: z.string(),
  audience: z.enum(NOTIFY_AUDIENCES),
  /** {{name}} placeholders the wording may use. */
  variables: z.array(z.string()),
  /** Example values used for the preview and test sends. */
  sample: z.record(z.string(), z.string()),
  channels: z.array(z.enum(NOTIFY_TEMPLATE_CHANNELS)),
});
export type NotifyEvent = z.infer<typeof NotifyEvent>;

/** An event on one channel: what is sent, whether it is on, and the provider template behind SMS / WhatsApp. */
export const NotifyTemplateRow = z.object({
  code: z.string(),
  channel: z.enum(NOTIFY_TEMPLATE_CHANNELS),
  /** Needed to finish an order or sign in: can't be switched off. */
  locked: z.boolean(),
  enabled: z.boolean(),
  /** Wording we send when nothing is saved (in-app, push, email). Null for SMS / WhatsApp: the approved template decides. */
  defaultTitle: z.string().nullable(),
  defaultBody: z.string().nullable(),
  /** Saved wording, or null for the default. */
  title: z.string().nullable(),
  body: z.string().nullable(),
  /** SMS: MSG91 flow template id. WhatsApp: the approved template name. Null for the other channels. */
  templateId: z.string().nullable(),
  dltTemplateId: z.string().nullable(),
  /** The server's environment value used when nothing is saved. */
  serverFallback: z.string().nullable(),
  approvalStatus: z.enum(TEMPLATE_APPROVAL_STATUSES).nullable(),
  updatedAt: z.string().nullable(),
});
export type NotifyTemplateRow = z.infer<typeof NotifyTemplateRow>;

const Wording = z.string().trim().max(1000);

export const SaveNotifyTemplateInput = z
  .object({
    code: z.string().trim().min(1).max(60),
    channel: z.enum(NOTIFY_TEMPLATE_CHANNELS),
    enabled: z.boolean(),
    /** Blank → back to the default wording. */
    title: z.string().trim().max(140).optional(),
    body: Wording.optional(),
    templateId: z
      .string()
      .trim()
      .max(80)
      .regex(/^[A-Za-z0-9_.-]*$/, "Use letters, digits, dots, dashes and underscores only")
      .optional(),
    dltTemplateId: z
      .string()
      .trim()
      .max(30)
      .regex(/^\d*$/, "The DLT template id is digits only")
      .optional(),
    approvalStatus: z.enum(TEMPLATE_APPROVAL_STATUSES).nullable().optional(),
  })
  .strict();
export type SaveNotifyTemplateInput = z.infer<typeof SaveNotifyTemplateInput>;

export const NotifyPreview = z.object({
  title: z.string(),
  body: z.string(),
  /** Placeholders in the wording that this event doesn't have (shown as a warning, refused on save). */
  unknownVariables: z.array(z.string()),
});

// Broadcasts -----------------------------------------------------------------------------------------------------

export const BROADCAST_STATUS_LIST = [
  "draft",
  "scheduled",
  "sending",
  "sent",
  "cancelled",
  "failed",
] as const;
export const BROADCAST_CHANNELS = ["push", "inapp"] as const;

export const BroadcastSegment = z
  .object({
    /** Customers with a saved address in one of these localities. Empty = every locality. */
    localities: z.array(z.string().trim().min(1).max(80)).max(50).default([]),
    /** Ordered in the last N days. */
    lastOrderWithinDays: z.number().int().min(1).max(365).nullable().default(null),
    /** Has not ordered in the last N days (win-back). */
    noOrderForDays: z.number().int().min(1).max(365).nullable().default(null),
  })
  .strict();
export type BroadcastSegment = z.infer<typeof BroadcastSegment>;

export const BroadcastRow = z.object({
  id: Uuid,
  title: z.string(),
  body: z.string(),
  href: z.string().nullable(),
  channels: z.array(z.enum(BROADCAST_CHANNELS)),
  segment: BroadcastSegment,
  /** "Customers in New Lamka, Bungmual · ordered in the last 30 days". */
  segmentLabel: z.string(),
  status: z.enum(BROADCAST_STATUS_LIST),
  scheduledAt: z.string().nullable(),
  startedAt: z.string().nullable(),
  finishedAt: z.string().nullable(),
  recipientCount: z.number().int(),
  sentCount: z.number().int(),
  failedCount: z.number().int(),
  createdBy: z.string().nullable(),
  createdAt: z.string(),
});
export type BroadcastRow = z.infer<typeof BroadcastRow>;

export const BroadcastLimits = z.object({
  /** Broadcasts that may go out per day (IST). */
  perDay: z.number().int(),
  /** Already sent or scheduled today. */
  usedToday: z.number().int(),
  /** A customer gets at most one broadcast in this many hours. */
  perPersonHours: z.number().int(),
  /** Messages handed to the sender per minute. */
  perMinute: z.number().int(),
});

export const CreateBroadcastInput = z
  .object({
    title: z.string().trim().min(3).max(65),
    body: z.string().trim().min(5).max(240),
    /** A page on the store: "/c/fruits", "/p/…". Never an outside site. */
    href: z
      .string()
      .trim()
      .max(200)
      .regex(/^\/[A-Za-z0-9/_\-?=&.%]*$/, "Use a store page that starts with /, like /offers")
      .nullable()
      .optional(),
    channels: z.array(z.enum(BROADCAST_CHANNELS)).min(1).max(2),
    segment: BroadcastSegment,
    /** Null = send now. Must be in the future, at most 30 days ahead. */
    sendAt: z.iso.datetime({ offset: true }).nullable().optional(),
  })
  .strict();
export type CreateBroadcastInput = z.infer<typeof CreateBroadcastInput>;

// Delivery log ---------------------------------------------------------------------------------------------------

export const NOTIFY_LOG_STATUSES = ["queued", "sent", "failed", "skipped"] as const;

export const NotifyLogRow = z.object({
  id: Uuid,
  createdAt: z.string(),
  code: z.string(),
  /** The event's name, or the code when it isn't in the catalogue. */
  label: z.string(),
  channel: z.string(),
  status: z.enum(NOTIFY_LOG_STATUSES),
  /** From provider receipts: sent, delivered, read, failed. */
  deliveryStatus: z.string().nullable(),
  providerMessageId: z.string().nullable(),
  /** "Customer · R*** · ••• 0101" — never the full name, number or address, never the message. */
  recipient: z.string(),
  role: z.string(),
});
export type NotifyLogRow = z.infer<typeof NotifyLogRow>;

// Sale alerts ----------------------------------------------------------------------------------------------------

export const SALE_EMAIL_MODES = ["each", "hourly", "off"] as const;

export const SaleAlertRecipient = z.object({
  userId: Uuid,
  name: z.string(),
  roleLabel: z.string(),
  isOwner: z.boolean(),
  emailMasked: z.string().nullable(),
  phoneMasked: z.string().nullable(),
  push: z.boolean(),
  email: z.enum(SALE_EMAIL_MODES),
  sms: z.boolean(),
  whatsapp: z.boolean(),
  /** Browsers where this person turned on panel alerts. */
  pushBrowsers: z.number().int(),
  updatedAt: z.string(),
});
export type SaleAlertRecipient = z.infer<typeof SaleAlertRecipient>;

export const SaleAlertsState = z.object({
  recipients: z.array(SaleAlertRecipient),
  /** Staff who could be added. */
  candidates: z.array(z.object({ userId: Uuid, name: z.string(), roleLabel: z.string() })),
  /** Extra addresses that get every sale email (admin_alert_recipients); empty → ADMIN_ALERT_EMAILS. */
  extraEmails: z.array(z.string()),
  serverEmails: z.array(z.string()),
  /** The WhatsApp Business switch (off until the account is approved). */
  whatsapp: z.object({ enabled: z.boolean(), connected: z.boolean() }),
  /** Browser push is set up on the server (VAPID keys). */
  pushReady: z.boolean(),
  /** SMS goes through MSG91 with a template (else it is only printed in the server log). */
  smsReady: z.boolean(),
  emailReady: z.boolean(),
  /** Sales in the last 24 hours, and alert messages that failed in that time. */
  last24h: z.object({
    sales: z.number().int(),
    alerts: z.number().int(),
    failed: z.number().int(),
  }),
});
export type SaleAlertsState = z.infer<typeof SaleAlertsState>;

export const SaleAlertInput = z
  .object({
    userId: Uuid,
    push: z.boolean(),
    email: z.enum(SALE_EMAIL_MODES),
    sms: z.boolean(),
    whatsapp: z.boolean(),
  })
  .strict();

const Reason = z.string().trim().min(3).max(300);


// SMS kill switch ------------------------------------------------------------------------------------------------------

/** "+9170000": +91 and 1 to 8 more digits (a range of numbers, never a single whole number). */
export const SmsPrefix = z.string().trim().regex(/^\+91[6-9]\d{0,7}$/, "Use +91 and the first digits of the range, e.g. +9170000.");
export const SmsSafetySettings = z.object({
  paused: z.object({ signIn: z.boolean(), stepUp: z.boolean(), optional: z.boolean() }).strict(),
  blockedPrefixes: z.array(SmsPrefix).max(50),
});
export type SmsSafetySettings = z.infer<typeof SmsSafetySettings>;
export const SmsSafetyState = SmsSafetySettings.extend({
  updatedAt: z.string().nullable(),
  /** Today's SMS spend so far (India time) and the daily cap, for context. */
  todaySpendPaise: z.number().int(),
  capPaise: z.number().int(),
});
export type SmsSafetyState = z.infer<typeof SmsSafetyState>;
export const SmsSafetyInput = SmsSafetySettings.extend({ reason: Reason }).strict();

export const adminNotificationsContract = {
  notifications: {
    /** Every event, and each event × channel with its wording, switch and provider template. */
    templates: oc
      .input(z.object({}).strict())
      .output(z.object({ events: z.array(NotifyEvent), rows: z.array(NotifyTemplateRow) })),
    saveTemplate: oc.input(SaveNotifyTemplateInput).output(NotifyTemplateRow),
    /** Wording filled in with the event's sample values (nothing is sent). */
    preview: oc
      .input(
        z
          .object({
            code: z.string().trim().min(1).max(60),
            channel: z.enum(NOTIFY_TEMPLATE_CHANNELS),
            title: z.string().max(140).optional(),
            body: z.string().max(1000).optional(),
          })
          .strict(),
      )
      .output(NotifyPreview),
    /** Sends the event with sample values to the signed-in staff member only (10 an hour). */
    testSend: oc
      .input(
        z
          .object({
            code: z.string().trim().min(1).max(60),
            channel: z.enum(NOTIFY_TEMPLATE_CHANNELS),
          })
          .strict(),
      )
      .output(z.object({ channel: z.string(), to: z.string() })),

    broadcasts: oc
      .input(z.object({ status: z.enum(BROADCAST_STATUS_LIST).optional() }).strict())
      .output(
        z.object({
          items: z.array(BroadcastRow),
          limits: BroadcastLimits,
          localities: z.array(z.string()),
        }),
      ),
    /** How many customers a segment reaches now (opted in, not test accounts, not messaged in the last day). */
    broadcastAudience: oc.input(z.object({ segment: BroadcastSegment }).strict()).output(
      z.object({
        count: z.number().int(),
        withApp: z.number().int(),
        heldBack: z.number().int(),
      }),
    ),
    createBroadcast: oc.input(CreateBroadcastInput).output(BroadcastRow),
    cancelBroadcast: oc.input(z.object({ id: Uuid, reason: Reason }).strict()).output(BroadcastRow),

    log: oc
      .input(
        z
          .object({
            channel: z.enum(NOTIFY_TEMPLATE_CHANNELS).optional(),
            status: z.enum(NOTIFY_LOG_STATUSES).optional(),
            code: z.string().trim().max(60).optional(),
            /** createdAt|id of the last row seen. */
            cursor: z.string().max(80).optional(),
            limit: z.number().int().min(10).max(100).default(50),
          })
          .strict(),
      )
      .output(
        z.object({
          items: z.array(NotifyLogRow),
          nextCursor: z.string().nullable(),
          /** Last 24 hours by status. */
          summary: z.object({
            sent: z.number().int(),
            failed: z.number().int(),
            queued: z.number().int(),
            skipped: z.number().int(),
          }),
        }),
      ),
  },
  /** The SMS kill switch (apps/api/src/lib/sms-safety.ts). Owner and admins with notifications.manage. */
  smsSafety: {
    get: oc.input(z.object({}).strict()).output(SmsSafetyState),
    save: oc.input(SmsSafetyInput).output(SmsSafetyState),
  },
  saleAlerts: {
    get: oc.input(z.object({}).strict()).output(SaleAlertsState),
    /** Adds a staff member to the list, or changes their channels. */
    save: oc.input(SaleAlertInput).output(SaleAlertRecipient),
    remove: oc.input(z.object({ userId: Uuid }).strict()).output(z.object({ ok: z.literal(true) })),
    /** A sample sale alert to the signed-in staff member on their own channels. */
    test: oc.input(z.object({}).strict()).output(z.object({ channels: z.array(z.string()) })),
    /** Turns WhatsApp messages on or off for the whole platform (needs the Business account connected). */
    setWhatsApp: oc
      .input(z.object({ enabled: z.boolean(), reason: Reason }).strict())
      .output(z.object({ enabled: z.boolean() })),
  },
};
