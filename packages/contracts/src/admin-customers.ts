import { oc } from "@orpc/contract";
import { ORDER_STATUSES } from "@toumun/domain";
import { z } from "zod";
import { TICKET_STATUSES } from "./account";
import { Paise, Uuid } from "./common";

/**
 * phase2plan.md 4.5 (customer care: grievances, disputes), 4.6 (customers, DPDP data requests) and 4.12 (review
 * moderation). Spread into adminContract (admin.ts). Personal data is masked in every output; full values only
 * through admin.reveal (logged, pii.reveal).
 *
 * Permissions: reading customers is customers.view (support, finance, admin); changing an account (block COD,
 * block, sign out, test user) and data requests are customers.manage (admin, owner); care queues, tickets and
 * review moderation are care.manage (support, admin).
 */

const HistoryEntry = z.object({
  id: Uuid,
  action: z.string(),
  actorName: z.string().nullable(),
  reason: z.string().nullable(),
  createdAt: z.string(),
});

const Reason = z.string().trim().min(3, "Write a short reason (at least 3 characters).").max(500);
const Note = z.string().trim().max(500);

// Customers ------------------------------------------------------------------------------------------------------

export const CUSTOMER_FILTERS = ["all", "blocked", "cod_blocked", "test", "staff"] as const;
export type CustomerFilter = (typeof CUSTOMER_FILTERS)[number];

export const AdminCustomerDetail = z.object({
  id: Uuid,
  name: z.string(),
  /** Masked ("••••••4567"); full value via admin.reveal. */
  phoneMasked: z.string().nullable(),
  phoneVerified: z.boolean(),
  emailMasked: z.string().nullable(),
  emailVerified: z.boolean(),
  roles: z.array(z.string()),
  locale: z.string(),
  joinedAt: z.string(),
  banned: z.boolean(),
  banReason: z.string().nullable(),
  codBlocked: z.boolean(),
  codBlockReason: z.string().nullable(),
  /** Refused deliveries reached the setting's limit: COD is off even without a manual block. */
  codAutoBlocked: z.boolean(),
  isTestUser: z.boolean(),
  /** Anonymised after a deletion request (name/contact gone; orders kept for the law). */
  erased: z.boolean(),
  /** What staff type to confirm blocking or erasing this account (the name, or BLOCK when there is none). */
  confirmWord: z.string(),
  /** Staff and shop accounts are managed elsewhere: blocking and erasing are refused here. */
  isStaffOrSeller: z.boolean(),
  stats: z.object({
    orders: z.number().int(),
    spentPaise: Paise,
    codOrders: z.number().int(),
    refusedCod: z.number().int(),
    returns: z.number().int(),
    refundsPaise: Paise,
    openTickets: z.number().int(),
    lastOrderAt: z.string().nullable(),
  }),
  addresses: z.array(
    z.object({
      id: Uuid,
      label: z.string().nullable(),
      name: z.string(),
      /** Locality, city and pincode only; house and phone via Reveal. */
      area: z.string(),
      lineMasked: z.string(),
      phoneMasked: z.string().nullable(),
      isDefault: z.boolean(),
    }),
  ),
  orders: z.array(
    z.object({
      id: Uuid,
      orderNo: z.string(),
      placedAt: z.string().nullable(),
      paymentMethod: z.enum(["online", "cod"]),
      paymentStatus: z.string(),
      totalPaise: Paise,
      shops: z.array(z.object({ name: z.string(), status: z.enum(ORDER_STATUSES) })),
    }),
  ),
  returns: z.array(
    z.object({
      id: Uuid,
      orderId: Uuid,
      subOrderNo: z.string(),
      reason: z.string(),
      status: z.string(),
      createdAt: z.string(),
    }),
  ),
  refunds: z.array(
    z.object({
      id: Uuid,
      orderId: Uuid,
      subOrderNo: z.string(),
      amountPaise: Paise,
      status: z.string(),
      reason: z.string(),
      createdAt: z.string(),
    }),
  ),
  /** Cash-on-delivery orders that were refused at the door or returned to the shop. */
  codHistory: z.array(
    z.object({
      orderId: Uuid,
      subOrderNo: z.string(),
      storeName: z.string(),
      totalPaise: Paise,
      status: z.enum(ORDER_STATUSES),
      at: z.string(),
    }),
  ),
  sessions: z.array(
    z.object({
      id: Uuid,
      /** "Chrome on Android", "NEIKart app (iOS)"… never the raw token. */
      device: z.string(),
      ipMasked: z.string().nullable(),
      createdAt: z.string(),
      lastActiveAt: z.string(),
      expiresAt: z.string(),
    }),
  ),
  devices: z.array(
    z.object({
      id: Uuid,
      platform: z.string(),
      app: z.string(),
      appVersion: z.string().nullable(),
      lastSeenAt: z.string().nullable(),
    }),
  ),
  tickets: z.array(
    z.object({
      id: Uuid,
      ticketNo: z.string(),
      subject: z.string(),
      kind: z.enum(["help", "grievance", "dispute"]),
      status: z.enum(TICKET_STATUSES),
      createdAt: z.string(),
    }),
  ),
  dataRequests: z.array(
    z.object({ id: Uuid, kind: z.string(), status: z.string(), dueAt: z.string(), createdAt: z.string() }),
  ),
  history: z.array(HistoryEntry),
});
export type AdminCustomerDetail = z.infer<typeof AdminCustomerDetail>;

// Data requests (DPDP) -------------------------------------------------------------------------------------------

export const DATA_REQUEST_KINDS = ["export", "correction", "deletion"] as const;
export type DataRequestKind = (typeof DATA_REQUEST_KINDS)[number];
export const DATA_REQUEST_STATUSES = ["open", "in_progress", "completed", "rejected"] as const;
export type DataRequestStatus = (typeof DATA_REQUEST_STATUSES)[number];
export const DATA_REQUEST_SOURCES = ["app", "email", "phone", "grievance", "staff"] as const;

/** Days allowed to complete a request (our privacy notice; DPDP Rules give at most 90). */
export const DATA_REQUEST_DUE_DAYS = 30;

export const AdminDataRequestRow = z.object({
  id: Uuid,
  kind: z.enum(DATA_REQUEST_KINDS),
  status: z.enum(DATA_REQUEST_STATUSES),
  source: z.string(),
  details: z.string().nullable(),
  resolution: z.string().nullable(),
  customer: z
    .object({
      id: Uuid,
      name: z.string(),
      phoneMasked: z.string().nullable(),
      erased: z.boolean(),
      /** What staff type to confirm erasing (see AdminCustomerDetail.confirmWord). */
      confirmWord: z.string(),
    })
    .nullable(),
  dueAt: z.string(),
  overdue: z.boolean(),
  handledBy: z.string().nullable(),
  exportId: Uuid.nullable(),
  exportStatus: z.string().nullable(),
  completedAt: z.string().nullable(),
  createdAt: z.string(),
});
export type AdminDataRequestRow = z.infer<typeof AdminDataRequestRow>;
export const AdminDataRequestDetail = AdminDataRequestRow.extend({ history: z.array(HistoryEntry) });
export type AdminDataRequestDetail = z.infer<typeof AdminDataRequestDetail>;

// Care: grievances and disputes ---------------------------------------------------------------------------------

export const TICKET_KINDS = ["help", "grievance", "dispute"] as const;
export type TicketKind = (typeof TICKET_KINDS)[number];
export const SLA_FILTERS = ["all", "due_soon", "overdue", "escalated"] as const;

export const CARE_ACTIONS = ["acknowledge", "escalate", "resolve", "close", "reopen", "assign_me"] as const;
export type CareAction = (typeof CARE_ACTIONS)[number];

export const DISPUTE_OUTCOMES = [
  "refund_full",
  "refund_partial",
  "replacement",
  "seller_wins",
  "withdrawn",
  "other",
] as const;
export type DisputeOutcome = (typeof DISPUTE_OUTCOMES)[number];

export const AdminCareRow = z.object({
  id: Uuid,
  ticketNo: z.string(),
  kind: z.enum(TICKET_KINDS),
  subject: z.string(),
  status: z.enum(TICKET_STATUSES),
  source: z.string(),
  customer: z.object({ id: Uuid, name: z.string(), phoneMasked: z.string().nullable() }).nullable(),
  order: z.object({ id: Uuid, orderNo: z.string(), subOrderNo: z.string(), storeName: z.string() }).nullable(),
  assignee: z.string().nullable(),
  acknowledgeBy: z.string().nullable(),
  resolveBy: z.string().nullable(),
  acknowledgedAt: z.string().nullable(),
  escalatedAt: z.string().nullable(),
  resolvedAt: z.string().nullable(),
  outcome: z.string().nullable(),
  /** "ack" while waiting for acknowledgement, "resolve" while waiting for a resolution, null when done. */
  clock: z.enum(["ack", "resolve"]).nullable(),
  /** Minutes until the running clock's deadline; negative once missed. */
  minutesLeft: z.number().int().nullable(),
  messageCount: z.number().int(),
  lastMessageAt: z.string().nullable(),
  createdAt: z.string(),
});
export type AdminCareRow = z.infer<typeof AdminCareRow>;

export const AdminDisputeDetail = AdminCareRow.extend({
  seller: z.object({ id: Uuid, name: z.string() }).nullable(),
  orderTotalPaise: Paise.nullable(),
  orderStatus: z.enum(ORDER_STATUSES).nullable(),
  messages: z.array(
    z.object({
      id: Uuid,
      body: z.string(),
      authorRole: z.enum(["customer", "seller", "staff", "system"]),
      author: z.string(),
      isInternal: z.boolean(),
      photos: z.array(z.object({ id: Uuid, url: z.string() })),
      createdAt: z.string(),
    }),
  ),
  refunds: z.array(z.object({ id: Uuid, amountPaise: Paise, status: z.string(), createdAt: z.string() })),
  history: z.array(HistoryEntry),
});
export type AdminDisputeDetail = z.infer<typeof AdminDisputeDetail>;

export const CareQueue = z.object({
  grievancesNearAck: z.number().int(),
  grievancesAckMissed: z.number().int(),
  grievancesOpen: z.number().int(),
  disputesOpen: z.number().int(),
  disputesPastSla: z.number().int(),
  ticketsWaiting: z.number().int(),
  dataRequestsOpen: z.number().int(),
  dataRequestsOverdue: z.number().int(),
  reviewsReported: z.number().int(),
  /** The most urgent few, for a dashboard list. */
  urgent: z.array(AdminCareRow),
});
export type CareQueue = z.infer<typeof CareQueue>;

// Review moderation ---------------------------------------------------------------------------------------------

export const AdminFlaggedReview = z.object({
  reviewId: Uuid,
  rating: z.number().int(),
  body: z.string(),
  authorName: z.string(),
  status: z.enum(["published", "hidden", "reported"]),
  sellerReply: z.string().nullable(),
  product: z.object({ id: Uuid, slug: z.string(), title: z.string() }),
  storeName: z.string(),
  matched: z.array(z.string()),
  createdAt: z.string(),
});
export type AdminFlaggedReview = z.infer<typeof AdminFlaggedReview>;

export const ReviewKeyword = z.object({
  id: Uuid,
  keyword: z.string(),
  reason: z.string().nullable(),
  isActive: z.boolean(),
  matches: z.number().int(),
  createdAt: z.string(),
});
export type ReviewKeyword = z.infer<typeof ReviewKeyword>;

// Contract ------------------------------------------------------------------------------------------------------

const Ok = z.object({ ok: z.literal(true) });

export const adminCustomersContract = {
  /** One customer: profile (masked), addresses, orders, returns, refunds, COD history, devices and sessions. */
  customer: {
    detail: oc.input(z.object({ id: Uuid }).strict()).output(AdminCustomerDetail),
    /** Switches cash on delivery off (or back on) for this customer; checkout refuses COD while blocked. */
    setCodBlock: oc
      .input(z.object({ id: Uuid, blocked: z.boolean(), reason: Reason }).strict())
      .output(z.object({ codBlocked: z.boolean() })),
    /** Blocks the account (signs it out everywhere; no sign-in, no orders) or unblocks it. Block needs the typed name. */
    setBlock: oc
      .input(
        z
          .object({ id: Uuid, blocked: z.boolean(), reason: Reason, confirm: z.string().trim().max(200).optional() })
          .strict(),
      )
      .output(z.object({ banned: z.boolean(), sessionsRevoked: z.number().int() })),
    /** Signs the customer out of one session, or every session when sessionId is left out. */
    revokeSessions: oc
      .input(z.object({ id: Uuid, sessionId: Uuid.optional(), reason: Reason }).strict())
      .output(z.object({ revoked: z.number().int() })),
    /** Test accounts are left out of reports, sales numbers, sale alerts and broadcasts. */
    setTestUser: oc
      .input(z.object({ id: Uuid, isTest: z.boolean(), reason: Note.optional() }).strict())
      .output(z.object({ isTestUser: z.boolean() })),
  },

  dataRequests: {
    list: oc
      .input(
        z
          .object({
            status: z.enum(DATA_REQUEST_STATUSES).optional(),
            kind: z.enum(DATA_REQUEST_KINDS).optional(),
            q: z.string().trim().max(80).optional(),
          })
          .strict(),
      )
      .output(
        z.object({
          items: z.array(AdminDataRequestRow),
          counts: z.record(z.enum(DATA_REQUEST_STATUSES), z.number().int()),
          overdue: z.number().int(),
        }),
      ),
    get: oc.input(z.object({ id: Uuid }).strict()).output(AdminDataRequestDetail),
    /** Logs a request that arrived by email, phone or letter. Due in 30 days. */
    create: oc
      .input(
        z
          .object({
            userId: Uuid,
            kind: z.enum(DATA_REQUEST_KINDS),
            source: z.enum(DATA_REQUEST_SOURCES).default("staff"),
            details: z.string().trim().min(3).max(2000),
          })
          .strict(),
      )
      .output(AdminDataRequestRow),
    /** Start working on it, or turn it down with a reason the customer is told. */
    update: oc
      .input(
        z
          .object({ id: Uuid, action: z.enum(["start", "reject", "reopen"]), note: Reason.optional() })
          .strict(),
      )
      .output(AdminDataRequestRow),
    /** Builds the personal-data file (private, link valid 15 minutes) and attaches it to the request. */
    makeExport: oc
      .input(z.object({ id: Uuid, format: z.enum(["xlsx", "pdf", "csv"]).default("xlsx") }).strict())
      .output(AdminDataRequestRow),
    /** Correction: fixes the name and/or email the customer asked to change, then completes the request. */
    correct: oc
      .input(
        z
          .object({
            id: Uuid,
            name: z.string().trim().min(2).max(80).optional(),
            email: z.email().max(254).optional(),
            note: Reason,
          })
          .strict(),
      )
      .output(AdminDataRequestRow),
    /** Deletion: anonymises the account (keeps orders, invoices and ledger for the law). Type the customer's name. */
    erase: oc
      .input(z.object({ id: Uuid, confirm: z.string().trim().min(1).max(200), note: Reason }).strict())
      .output(AdminDataRequestRow),
    /** Marks an export or other request done (e.g. after sending the file). */
    complete: oc.input(z.object({ id: Uuid, note: Reason }).strict()).output(AdminDataRequestRow),
  },

  care: {
    /** For the dashboard: grievances near the 48-hour deadline, disputes past SLA, waiting complaints. */
    queue: oc.input(z.object({}).strict()).output(CareQueue),
    list: oc
      .input(
        z
          .object({
            kind: z.enum(["grievance", "dispute"]),
            status: z.enum(TICKET_STATUSES).optional(),
            sla: z.enum(SLA_FILTERS).default("all"),
            q: z.string().trim().max(80).optional(),
          })
          .strict(),
      )
      .output(
        z.object({
          items: z.array(AdminCareRow),
          counts: z.record(z.enum(TICKET_STATUSES), z.number().int()),
          dueSoon: z.number().int(),
          overdue: z.number().int(),
        }),
      ),
    detail: oc.input(z.object({ id: Uuid }).strict()).output(AdminDisputeDetail),
    /** acknowledge (stamps acknowledged_at), escalate (to the grievance officer), resolve (outcome required for disputes), close, reopen, assign to me. */
    action: oc
      .input(
        z
          .object({
            id: Uuid,
            action: z.enum(CARE_ACTIONS),
            outcome: z.enum(DISPUTE_OUTCOMES).optional(),
            note: Note.optional(),
          })
          .strict(),
      )
      .output(AdminDisputeDetail),
    /** Opens a dispute on one shop's part of an order (the customer and the shop both see the thread). */
    openDispute: oc
      .input(
        z
          .object({
            sellerOrderId: Uuid,
            subject: z.string().trim().min(5).max(120),
            message: z.string().trim().min(10).max(2000),
            fromTicketId: Uuid.optional(),
          })
          .strict(),
      )
      .output(z.object({ id: Uuid, ticketNo: z.string() })),
    /** A message in the thread: to everyone, or an internal note. `onBehalfOf` records what a customer or shop said by phone. */
    message: oc
      .input(
        z
          .object({
            id: Uuid,
            body: z.string().trim().min(2).max(2000),
            internal: z.boolean().default(false),
            onBehalfOf: z.enum(["customer", "seller"]).optional(),
          })
          .strict(),
      )
      .output(AdminDisputeDetail),
    /** Seller orders of a customer that a dispute can be opened on (for the "Open dispute" form). */
    disputableOrders: oc
      .input(z.object({ q: z.string().trim().min(3).max(40) }).strict())
      .output(
        z.array(
          z.object({
            sellerOrderId: Uuid,
            subOrderNo: z.string(),
            orderNo: z.string(),
            storeName: z.string(),
            customerName: z.string(),
            status: z.enum(ORDER_STATUSES),
            totalPaise: Paise,
          }),
        ),
      ),
  },

  reviewModeration: {
    /** Published reviews whose text matches a keyword on the review list. */
    flagged: oc.input(z.object({}).strict()).output(z.object({ items: z.array(AdminFlaggedReview) })),
    keywords: oc.input(z.object({}).strict()).output(z.array(ReviewKeyword)),
    addKeyword: oc
      .input(
        z
          .object({
            keyword: z
              .string()
              .trim()
              .min(2)
              .max(40)
              .regex(/^[\p{L}\p{N}][\p{L}\p{N} '-]*$/u, "Letters, numbers, spaces, dashes and apostrophes only"),
            reason: Note.optional(),
          })
          .strict(),
      )
      .output(ReviewKeyword),
    removeKeyword: oc.input(z.object({ id: Uuid }).strict()).output(Ok),
    /** Hides any review (or shows it again) with a reason; open reports are closed with the same decision. */
    setHidden: oc
      .input(z.object({ reviewId: Uuid, hidden: z.boolean(), reason: Reason }).strict())
      .output(z.object({ status: z.enum(["published", "hidden", "reported"]) })),
  },
};
