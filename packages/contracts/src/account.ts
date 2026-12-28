import { oc } from "@orpc/contract";
import { z } from "zod";
import { NOTIFY_TOPICS, SWITCHABLE_CHANNELS } from "@toumun/domain";
import { Paise, Uuid } from "./common";
import { accountSecurityContract, StepUpCode } from "./account-security";

export * from "./account-security";
import { customerReviewsContract, MyReviewPhoto, ReviewPhotoIds } from "./reviews";
import { TICKET_TOPICS } from "./constants";

/**
 * The customer's own account pages (reviews, returns, refunds, payments, coupons, settings),
 * the notification centre and "Report a problem". Shared by the website and the customer app.
 */

const Empty = z.object({}).strict();
const Ok = z.object({ ok: z.literal(true) });

// Reviews ----------------------------------------------------------------------

export const MyReview = z.object({
  id: Uuid,
  rating: z.number().int().min(1).max(5),
  body: z.string(),
  status: z.enum(["published", "hidden", "reported"]),
  sellerReply: z.string().nullable(),
  createdAt: z.string(),
  product: z.object({
    id: Uuid,
    slug: z.string(),
    title: z.string(),
    imageKey: z.string().nullable(),
  }),
  storeName: z.string(),
  /** The delivered item this review is about (photos are uploaded against it). Null for an old seeded review. */
  orderItemId: Uuid.nullable().default(null),
  /** In display order, including any an admin hid (shown to me with a note). */
  photos: z.array(MyReviewPhoto).default([]),
});
export type MyReview = z.infer<typeof MyReview>;

// Returns and refunds ---------------------------------------------------------------

export const MY_RETURN_STATUSES = [
  "requested",
  "approved",
  "rejected",
  "picked",
  "received",
  "refunded",
] as const;
export const MyReturn = z.object({
  id: Uuid,
  status: z.enum(MY_RETURN_STATUSES),
  statusLabel: z.string(),
  reasonCode: z.string(),
  note: z.string().nullable(),
  decisionNote: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  orderId: Uuid,
  orderNo: z.string(),
  subOrderNo: z.string(),
  storeName: z.string(),
  items: z.array(
    z.object({ title: z.string(), qty: z.number().int(), imageKey: z.string().nullable() }),
  ),
});
export type MyReturn = z.infer<typeof MyReturn>;

export const MY_REFUND_STATUSES = [
  "awaiting_approval",
  "pending",
  "processed",
  "failed",
  "rejected",
] as const;
export const MyRefund = z.object({
  id: Uuid,
  amountPaise: Paise,
  status: z.enum(MY_REFUND_STATUSES),
  statusLabel: z.string(),
  /** Plain words on where the money goes and when to expect it. */
  note: z.string(),
  method: z.string(),
  reason: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  orderId: Uuid,
  orderNo: z.string(),
  subOrderNo: z.string(),
  storeName: z.string(),
});
export type MyRefund = z.infer<typeof MyRefund>;

// Payments ---------------------------------------------------------------------

export const MyPaymentAttempt = z.object({
  id: Uuid,
  provider: z.string(),
  method: z.string().nullable(),
  amountPaise: Paise,
  status: z.string(),
  statusLabel: z.string(),
  failureReason: z.string().nullable(),
  createdAt: z.string(),
  capturedAt: z.string().nullable(),
});
export const MyOrderPayments = z.object({
  orderId: Uuid,
  orderNo: z.string(),
  placedAt: z.string(),
  method: z.enum(["online", "cod"]),
  status: z.string(),
  statusLabel: z.string(),
  totalPaise: Paise,
  refundedPaise: Paise,
  attempts: z.array(MyPaymentAttempt),
});
export type MyOrderPayments = z.infer<typeof MyOrderPayments>;

// Coupons ----------------------------------------------------------------------

export const MyCoupon = z.object({
  code: z.string(),
  title: z.string(),
  /** One line a customer understands: "10% off up to ₹100 on orders above ₹500". */
  summary: z.string(),
  type: z.enum(["percent", "flat", "free_delivery"]),
  value: z.number().int(),
  maxDiscountPaise: Paise.nullable(),
  minOrderPaise: Paise,
  firstOrderOnly: z.boolean(),
  usesLeft: z.number().int(),
  validTo: z.string().nullable(),
  store: z.object({ name: z.string(), slug: z.string() }).nullable(),
});
export type MyCoupon = z.infer<typeof MyCoupon>;

// Settings ----------------------------------------------------------------------

export const AccountSettings = z.object({
  name: z.string(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  /** Order updates by email (on by default; needs an email on the account). */
  emailOrderUpdates: z.boolean(),
  /** Order updates on WhatsApp. Opt-in, and only offered while the WhatsApp channel is switched on. */
  whatsappOrderUpdates: z.boolean(),
  whatsappAvailable: z.boolean(),
  marketingOptIn: z.boolean(),
  /** An open account-deletion request, if any. */
  deletionRequest: z
    .object({ ticketNo: z.string(), status: z.string(), createdAt: z.string() })
    .nullable(),
});
export type AccountSettings = z.infer<typeof AccountSettings>;

export const UpdateSettingsInput = z
  .object({
    name: z.string().trim().min(2).max(60).optional(),
    /** Empty string removes the email. */
    email: z.union([z.literal(""), z.email().max(120)]).optional(),
    emailOrderUpdates: z.boolean().optional(),
    whatsappOrderUpdates: z.boolean().optional(),
    marketingOptIn: z.boolean().optional(),
    /** Required when the email changes to a different address (account.stepUpStart purpose "email"). */
    stepUpCode: StepUpCode.optional(),
  })
  .strict();

export const accountExtrasContract = {
  ...customerReviewsContract,
  reviews: oc.input(Empty).output(z.array(MyReview)),
  updateReview: oc
    .input(
      z
        .object({
          id: Uuid,
          rating: z.number().int().min(1).max(5),
          body: z.string().trim().max(2000),
          photoIds: ReviewPhotoIds.optional(),
        })
        .strict(),
    )
    .output(MyReview),
  deleteReview: oc.input(z.object({ id: Uuid }).strict()).output(Ok),
  returns: oc.input(Empty).output(z.array(MyReturn)),
  refunds: oc
    .input(Empty)
    .output(z.object({ items: z.array(MyRefund), pendingPaise: Paise, refundedPaise: Paise })),
  payments: oc.input(Empty).output(z.array(MyOrderPayments)),
  coupons: oc.input(Empty).output(z.array(MyCoupon)),
  settings: oc.input(Empty).output(AccountSettings),
  updateSettings: oc.input(UpdateSettingsInput).output(AccountSettings),
  /** Opens a deletion request with the support team. Accounts are not erased instantly (see the explanation in the UI). */
  requestDeletion: oc
    .input(
      z
        .object({
          reason: z.string().trim().max(500).optional(),
          stepUpCode: StepUpCode.optional(),
        })
        .strict(),
    )
    .output(z.object({ ticketNo: z.string() })),
  ...accountSecurityContract,
};

// Notification centre -------------------------------------------------------------

export const InAppNotification = z.object({
  id: Uuid,
  templateCode: z.string(),
  title: z.string(),
  body: z.string(),
  href: z.string().nullable(),
  readAt: z.string().nullable(),
  createdAt: z.string(),
});
export type InAppNotification = z.infer<typeof InAppNotification>;

export const NotifyPrefsAudience = z.enum(["customer", "seller"]);

export const NotificationPreferences = z.object({
  audience: NotifyPrefsAudience,
  topics: z.array(
    z.object({
      topic: z.enum(NOTIFY_TOPICS),
      label: z.string(),
      description: z.string(),
      /** Needed to complete an order: shown, but can't be switched off. */
      locked: z.boolean(),
      channels: z.array(
        z.object({
          channel: z.enum(SWITCHABLE_CHANNELS),
          enabled: z.boolean(),
          /** False when the person can't be reached this way (no email on file, WhatsApp not switched on, no app). */
          available: z.boolean(),
        }),
      ),
    }),
  ),
});
export type NotificationPreferences = z.infer<typeof NotificationPreferences>;

export const notificationsContract = {
  list: oc
    .input(
      z
        .object({
          unreadOnly: z.boolean().default(false),
          limit: z.number().int().min(1).max(100).default(50),
        })
        .strict(),
    )
    .output(z.object({ items: z.array(InAppNotification), unread: z.number().int() })),
  unreadCount: oc.input(Empty).output(z.object({ unread: z.number().int() })),
  markRead: oc
    .input(z.object({ ids: z.array(Uuid).min(1).max(100) }).strict())
    .output(z.object({ unread: z.number().int() })),
  markAllRead: oc.input(Empty).output(z.object({ unread: z.number().int() })),
  /** Per kind of message and channel (phase1plan.md 9.6). Locked kinds (delivery code, payments) can't be switched off. */
  preferences: oc
    .input(z.object({ audience: NotifyPrefsAudience.default("customer") }).strict())
    .output(NotificationPreferences),
  setPreference: oc
    .input(
      z
        .object({
          audience: NotifyPrefsAudience.default("customer"),
          topic: z.enum(NOTIFY_TOPICS),
          channel: z.enum(SWITCHABLE_CHANNELS),
          enabled: z.boolean(),
        })
        .strict(),
    )
    .output(NotificationPreferences),
};

// Push notifications --------------------------------------------------------------

/** An Expo push token, as returned by expo-notifications' getExpoPushTokenAsync(). */
export const ExpoPushToken = z
  .string()
  .regex(/^(ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]{10,}\]$/, "Not an Expo push token");

/** The customer and seller apps save their push token after sign-in and remove it on sign-out. */
export const devicesContract = {
  register: oc
    .input(
      z
        .object({
          token: ExpoPushToken,
          platform: z.enum(["ios", "android"]),
          app: z.enum(["customer", "seller"]),
          appVersion: z.string().trim().max(40).optional(),
        })
        .strict(),
    )
    .output(z.object({ ok: z.literal(true) })),
  unregister: oc
    .input(z.object({ token: ExpoPushToken }).strict())
    .output(z.object({ ok: z.literal(true) })),
};

// Support tickets ---------------------------------------------------------------

export const TICKET_STATUSES = ["open", "acknowledged", "resolved", "closed"] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];
export const TICKET_STATUS_LABEL: Record<TicketStatus, string> = {
  open: "Received",
  acknowledged: "Being looked at",
  resolved: "Resolved",
  closed: "Closed",
};

export const TicketMessage = z.object({
  id: Uuid,
  body: z.string(),
  fromSupport: z.boolean(),
  /** Disputes: who wrote it (customer, seller, staff, system). Null on older messages. */
  authorRole: z.enum(["customer", "seller", "staff", "system"]).nullable().default(null),
  createdAt: z.string(),
});

export const MyTicket = z.object({
  id: Uuid,
  ticketNo: z.string(),
  subject: z.string(),
  /** dispute: a customer–shop disagreement; the shop sees and answers the same thread. */
  kind: z.enum(["help", "grievance", "dispute"]),
  status: z.enum(TICKET_STATUSES),
  statusLabel: z.string(),
  order: z.object({ id: Uuid, orderNo: z.string(), subOrderNo: z.string() }).nullable(),
  acknowledgeBy: z.string().nullable(),
  resolveBy: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  messages: z.array(TicketMessage),
});
export type MyTicket = z.infer<typeof MyTicket>;

export const ReportProblemInput = z
  .object({
    topic: z.enum(TICKET_TOPICS),
    /** Optional: the order this is about (any of the customer's own orders). */
    orderId: Uuid.optional(),
    sellerOrderId: Uuid.optional(),
    message: z.string().trim().min(10, "Tell us a little more (at least 10 characters).").max(2000),
    /** Where the customer was when they reported it, e.g. "/orders/…". */
    page: z.string().max(200).optional(),
    grievance: z.boolean().default(false),
  })
  .strict();

export const supportContract = {
  report: oc.input(ReportProblemInput).output(
    z.object({
      id: Uuid,
      ticketNo: z.string(),
      acknowledgeBy: z.string(),
      resolveBy: z.string(),
    }),
  ),
  tickets: oc.input(Empty).output(z.array(MyTicket)),
  reply: oc
    .input(z.object({ id: Uuid, message: z.string().trim().min(2).max(2000) }).strict())
    .output(MyTicket),
};

// Admin: support desk ------------------------------------------------------------------

export const AdminTicketRow = z.object({
  id: Uuid,
  ticketNo: z.string(),
  subject: z.string(),
  kind: z.enum(["help", "grievance", "dispute"]),
  status: z.enum(TICKET_STATUSES),
  customer: z
    .object({
      id: Uuid,
      name: z.string(),
      phone: z.string().nullable(),
      email: z.string().nullable(),
    })
    .nullable(),
  order: z.object({ id: Uuid, orderNo: z.string(), subOrderNo: z.string() }).nullable(),
  preview: z.string(),
  messageCount: z.number().int(),
  acknowledgeBy: z.string().nullable(),
  resolveBy: z.string().nullable(),
  overdue: z.boolean(),
  /** Where it came from: app, report_problem, email, staff. */
  source: z.string().default("app"),
  acknowledgedAt: z.string().nullable().default(null),
  escalatedAt: z.string().nullable().default(null),
  resolvedAt: z.string().nullable().default(null),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type AdminTicketRow = z.infer<typeof AdminTicketRow>;

export const AdminTicketDetail = AdminTicketRow.extend({
  messages: z.array(TicketMessage.extend({ isInternal: z.boolean(), author: z.string() })),
});
export type AdminTicketDetail = z.infer<typeof AdminTicketDetail>;

export const adminSupportContract = {
  supportTickets: oc
    .input(
      z
        .object({
          status: z.enum(TICKET_STATUSES).optional(),
          kind: z.enum(["help", "grievance", "dispute"]).optional(),
          q: z.string().trim().max(80).optional(),
        })
        .strict(),
    )
    .output(
      z.object({
        items: z.array(AdminTicketRow),
        counts: z.record(z.enum(TICKET_STATUSES), z.number().int()),
      }),
    ),
  supportTicket: oc.input(z.object({ id: Uuid }).strict()).output(AdminTicketDetail),
  supportTicketUpdate: oc
    .input(
      z
        .object({
          id: Uuid,
          status: z.enum(TICKET_STATUSES).optional(),
          /** A reply the customer sees, or an internal note when `internal` is true. */
          message: z.string().trim().min(2).max(2000).optional(),
          internal: z.boolean().default(false),
        })
        .strict(),
    )
    .output(AdminTicketDetail),
};
