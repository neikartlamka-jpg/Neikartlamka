import { oc } from "@orpc/contract";
import { ORDER_STATUSES } from "@toumun/domain";
import { z } from "zod";
import { adminSupportContract } from "./account";
import { Paise, Uuid } from "./common";
import { KYC_DOC_TYPES, PRODUCT_CONDITIONS } from "./constants";
import { PROMOTION_STATUSES } from "./seller";
import { CancelDecisionInput, CancelRequest, CourierInfo, ItemCondition } from "./order-flow";
import { adminReviewsContract } from "./reviews";
import { adminReturnsContract } from "./returns";
import { adminOpsContract } from "./admin-ops";
import { adminCoreContract } from "./admin-core";
import { adminMarketingContract } from "./admin-marketing";
import { adminWebsiteContract } from "./admin-website";
import { adminDashboardContract } from "./admin-dashboard";
import { adminReportsContract } from "./admin-reports";
import { adminNotificationsContract } from "./admin-notifications";
import { adminSettingsContract } from "./admin-settings";
import { adminSystemContract } from "./admin-system";
import { adminCustomersContract } from "./admin-customers";
import { adminSellersContract } from "./admin-sellers";
import { adminCatalogContract } from "./admin-catalog";
import { adminOwnStoreContract } from "./admin-own-store";
import { adminInventoryContract } from "./admin-inventory";
import { adminMoneyContract } from "./admin-money";
import { adminOrderActionsContract } from "./admin-orders-ext";
import { adminDeliveryContract } from "./admin-delivery";
import { adminCommissionContract } from "./admin-commission";
import { adminStaffContract } from "./admin-staff";
import { adminSecurityContract } from "./admin-security";

/**
 * The admin panel (apps/admin-web). Every procedure needs an admin or superadmin account,
 * checked against the database on every call. Money is integer paise, dates are ISO strings.
 */

export const ADMIN_SELLER_STATUSES = [
  "draft",
  "kyc_pending",
  "needs_changes",
  "active",
  "suspended",
  "rejected",
] as const;
export type AdminSellerStatus = (typeof ADMIN_SELLER_STATUSES)[number];
export const ADMIN_SELLER_ACTIONS = [
  "approve",
  "request_changes",
  "reject",
  "suspend",
  "reactivate",
] as const;
export type AdminSellerAction = (typeof ADMIN_SELLER_ACTIONS)[number];

const Note = z.string().trim().min(3).max(500);
const Search = z.string().trim().max(80).optional();
const PageIn = {
  page: z.number().int().min(1).max(1000).default(1),
  pageSize: z.number().int().min(10).max(100).default(25),
};

const Counts = <T extends readonly [string, ...string[]]>(keys: T) =>
  z.record(z.enum(keys), z.number().int());

// Overview -------------------------------------------------------------------

export const AdminTrendPoint = z.object({
  date: z.string(),
  orders: z.number().int(),
  gmvPaise: Paise,
});

export const AdminOverview = z.object({
  today: z.object({
    orders: z.number().int(),
    gmvPaise: Paise,
    aovPaise: Paise,
    newCustomers: z.number().int(),
  }),
  /** The same weekday last week, up to the same time of day. */
  lastWeekSameDay: z.object({
    orders: z.number().int(),
    gmvPaise: Paise,
    aovPaise: Paise,
    newCustomers: z.number().int(),
  }),
  week: z.object({ orders: z.number().int(), gmvPaise: Paise, commissionPaise: Paise }),
  previousWeek: z.object({ orders: z.number().int(), gmvPaise: Paise, commissionPaise: Paise }),
  trend: z.array(AdminTrendPoint),
  byStatus: z.array(
    z.object({ status: z.enum(ORDER_STATUSES), label: z.string(), count: z.number().int() }),
  ),
  queues: z.object({
    sellerApplications: z.number().int(),
    productsNew: z.number().int(),
    productEdits: z.number().int(),
    promotions: z.number().int(),
    refundsPending: z.number().int(),
    ordersWaiting: z.number().int(),
    deliveryFailed: z.number().int(),
  }),
  activeSellers: z.number().int(),
  liveProducts: z.number().int(),
  topShops: z.array(
    z.object({
      storeId: Uuid,
      sellerId: Uuid,
      name: z.string(),
      orders: z.number().int(),
      gmvPaise: Paise,
    }),
  ),
  recentOrders: z.array(
    z.object({
      id: Uuid,
      orderNo: z.string(),
      placedAt: z.string(),
      customerName: z.string(),
      totalPaise: Paise,
      paymentMethod: z.enum(["online", "cod"]),
      shops: z.array(z.string()),
      status: z.enum(ORDER_STATUSES),
    }),
  ),
});
export type AdminOverview = z.infer<typeof AdminOverview>;

/**
 * A 1-hour order whose next deadline (accept by, packed by or delivered by) is within 10 minutes
 * or has already passed, and which hasn't been delivered.
 */
export const AdminExpressAtRiskRow = z.object({
  sellerOrderId: Uuid,
  orderId: Uuid,
  subOrderNo: z.string(),
  storeName: z.string(),
  status: z.enum(ORDER_STATUSES),
  statusLabel: z.string(),
  /** Which promise is at risk: the shop accepting, the shop packing, or the delivery itself. */
  stage: z.enum(["accept", "pack", "deliver"]),
  dueAt: z.string(),
  /** Whole minutes until the deadline; negative once it has passed. */
  minutesLeft: z.number().int(),
  promisedBy: z.string(),
  href: z.string(),
});
export type AdminExpressAtRiskRow = z.infer<typeof AdminExpressAtRiskRow>;

// Sellers --------------------------------------------------------------------

export const AdminSellerRow = z.object({
  id: Uuid,
  displayName: z.string(),
  legalName: z.string(),
  storeName: z.string().nullable(),
  storeSlug: z.string().nullable(),
  locality: z.string().nullable(),
  ownerName: z.string(),
  ownerPhone: z.string().nullable(),
  businessType: z.string(),
  status: z.enum(ADMIN_SELLER_STATUSES),
  isPlatformOwned: z.boolean(),
  productCount: z.number().int(),
  documentCount: z.number().int(),
  gmvPaise: Paise,
  createdAt: z.string(),
  submittedAt: z.string().nullable(),
  approvedAt: z.string().nullable(),
});
export type AdminSellerRow = z.infer<typeof AdminSellerRow>;

export const AdminKycDocument = z.object({
  id: Uuid,
  docType: z.enum(KYC_DOC_TYPES),
  /** "pdf" or "image": decides how the viewer shows it. The file itself comes from /admin/kyc/:id. */
  kind: z.enum(["pdf", "image"]),
  status: z.enum(["pending", "approved", "rejected"]),
  rejectReason: z.string().nullable(),
  uploadedAt: z.string(),
});

export const AdminAuditEntry = z.object({
  id: Uuid,
  action: z.string(),
  actorName: z.string().nullable(),
  reason: z.string().nullable(),
  createdAt: z.string(),
});
export type AdminAuditEntry = z.infer<typeof AdminAuditEntry>;

export const AdminSellerDetail = z.object({
  id: Uuid,
  status: z.enum(ADMIN_SELLER_STATUSES),
  reviewNote: z.string().nullable(),
  isPlatformOwned: z.boolean(),
  createdAt: z.string(),
  approvedAt: z.string().nullable(),
  business: z.object({
    legalName: z.string(),
    displayName: z.string(),
    businessType: z.string(),
    panLast4: z.string().nullable(),
    panHolderName: z.string().nullable(),
    gstin: z.string().nullable(),
    gstEnrolmentNo: z.string().nullable(),
    contactEmail: z.string().nullable(),
  }),
  owner: z.object({
    userId: Uuid,
    name: z.string(),
    phone: z.string().nullable(),
    joinedAt: z.string(),
  }),
  store: z
    .object({
      id: Uuid,
      name: z.string(),
      slug: z.string(),
      tagline: z.string().nullable(),
      ownerName: z.string(),
      phone: z.string(),
      address: z.string(),
      locality: z.string(),
      pincode: z.string(),
      deliveryRadiusM: z.number().int(),
      prepMinutes: z.number().int(),
      deliveryFeePaise: Paise,
      freeDeliveryAbovePaise: Paise.nullable(),
      isOpen: z.boolean(),
      ratingAvg: z.number(),
      ratingCount: z.number().int(),
    })
    .nullable(),
  payout: z
    .object({
      method: z.enum(["bank", "upi"]),
      holderName: z.string(),
      masked: z.string(),
      ifsc: z.string().nullable(),
      verified: z.boolean(),
    })
    .nullable(),
  documents: z.array(AdminKycDocument),
  stats: z.object({
    products: z.number().int(),
    liveProducts: z.number().int(),
    orders: z.number().int(),
    gmvPaise: Paise,
  }),
  actions: z.array(z.enum(ADMIN_SELLER_ACTIONS)),
  history: z.array(AdminAuditEntry),
});
export type AdminSellerDetail = z.infer<typeof AdminSellerDetail>;

// Products -------------------------------------------------------------------

export const ADMIN_PRODUCT_QUEUES = ["new", "edits", "live", "rejected", "all"] as const;

export const AdminProductRow = z.object({
  id: Uuid,
  title: z.string(),
  slug: z.string(),
  status: z.string(),
  hasPendingChanges: z.boolean(),
  imageKey: z.string().nullable(),
  storeName: z.string(),
  sellerId: Uuid,
  categoryName: z.string(),
  isSecondHand: z.boolean(),
  pricePaise: Paise.nullable(),
  mrpPaise: Paise.nullable(),
  onHand: z.number().int(),
  updatedAt: z.string(),
  rejectReason: z.string().nullable(),
});
export type AdminProductRow = z.infer<typeof AdminProductRow>;

const ProductVersion = z.object({
  title: z.string(),
  description: z.string(),
  categoryName: z.string(),
  imageKeys: z.array(z.string()),
  secondHand: z
    .object({
      condition: z.enum(PRODUCT_CONDITIONS),
      conditionNote: z.string(),
      priceWhenNewPaise: Paise.nullable(),
      hasBillAndBox: z.boolean(),
      usedAge: z.string().default(""),
      warrantyLeft: z.string().default(""),
      /** Phones: kept private from customers; shown here so the reviewer can check it. */
      imei: z.string().default(""),
      ownershipDeclared: z.boolean().default(false),
    })
    .nullable(),
  specs: z.array(z.object({ key: z.string(), value: z.string() })).default([]),
  legal: z.record(z.string(), z.string()).default({}),
  countryOfOrigin: z.string().default("India"),
});
export type AdminProductVersion = z.infer<typeof ProductVersion>;

export const AdminProductDetail = z.object({
  id: Uuid,
  slug: z.string(),
  status: z.string(),
  rejectReason: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  store: z.object({
    id: Uuid,
    name: z.string(),
    slug: z.string(),
    sellerId: Uuid,
    sellerStatus: z.string(),
  }),
  brand: z.string().nullable(),
  hsnCode: z.string().nullable(),
  gstRateBps: z.number().int(),
  isSecondHand: z.boolean(),
  current: ProductVersion,
  /** What the seller wants to change on a live product. Null when nothing is waiting. */
  pending: ProductVersion.nullable(),
  variants: z.array(
    z.object({
      id: Uuid,
      label: z.string(),
      sku: z.string(),
      pricePaise: Paise,
      mrpPaise: Paise,
      onHand: z.number().int(),
      isActive: z.boolean(),
    }),
  ),
  stats: z.object({
    soldCount: z.number().int(),
    ratingAvg: z.number(),
    ratingCount: z.number().int(),
  }),
  history: z.array(AdminAuditEntry),
});
export type AdminProductDetail = z.infer<typeof AdminProductDetail>;

// Promotions -----------------------------------------------------------------

export const AdminPromotionRow = z.object({
  id: Uuid,
  title: z.string(),
  kind: z.enum(["percent", "flat"]),
  value: z.number().int(),
  startsAt: z.string(),
  endsAt: z.string(),
  status: z.enum(PROMOTION_STATUSES),
  rejectReason: z.string().nullable(),
  storeName: z.string(),
  sellerId: Uuid,
  createdAt: z.string(),
  products: z.array(
    z.object({
      id: Uuid,
      title: z.string(),
      imageKey: z.string().nullable(),
      pricePaise: Paise.nullable(),
    }),
  ),
});
export type AdminPromotionRow = z.infer<typeof AdminPromotionRow>;

// Orders ---------------------------------------------------------------------

export const PAYMENT_STATUSES = [
  "pending",
  "paid",
  "failed",
  "refunded",
  "partially_refunded",
  "cod_pending",
  "cod_collected",
] as const;

export const AdminOrderRow = z.object({
  id: Uuid,
  orderNo: z.string(),
  placedAt: z.string(),
  customerName: z.string(),
  customerPhone: z.string().nullable(),
  locality: z.string(),
  paymentMethod: z.enum(["online", "cod"]),
  paymentStatus: z.enum(PAYMENT_STATUSES),
  totalPaise: Paise,
  itemCount: z.number().int(),
  shops: z.array(z.object({ name: z.string(), status: z.enum(ORDER_STATUSES) })),
  /** Customer cancellation requests waiting for a decision. */
  pendingCancelRequests: z.number().int().default(0),
  /** Earliest open 1-hour deadline on this order. */
  promisedBy: z.string().nullable().default(null),
  pincode: z.string().default(""),
  /** late: a deadline (accept, pack or the 1-hour promise) has passed on an open part · due: one is within 10 minutes. */
  sla: z.enum(["late", "due"]).nullable().default(null),
  hasReturn: z.boolean().default(false),
  hasDispute: z.boolean().default(false),
});
export type AdminOrderRow = z.infer<typeof AdminOrderRow>;

export const AdminOrderDetail = z.object({
  id: Uuid,
  orderNo: z.string(),
  placedAt: z.string(),
  paymentMethod: z.enum(["online", "cod"]),
  paymentStatus: z.enum(PAYMENT_STATUSES),
  couponCode: z.string().nullable(),
  customer: z.object({
    id: Uuid,
    name: z.string(),
    phone: z.string().nullable(),
    orderCount: z.number().int(),
  }),
  address: z.object({
    name: z.string(),
    phone: z.string(),
    text: z.string(),
    landmark: z.string().nullable(),
  }),
  money: z.object({
    subtotalPaise: Paise,
    discountPaise: Paise,
    deliveryFeePaise: Paise,
    codFeePaise: Paise,
    taxPaise: Paise,
    totalPaise: Paise,
  }),
  payments: z.array(
    z.object({
      id: Uuid,
      provider: z.string(),
      method: z.string().nullable(),
      amountPaise: Paise,
      status: z.string(),
      createdAt: z.string(),
      /** Cashfree order and payment ids (link to the Cashfree dashboard). */
      providerOrderId: z.string().nullable().default(null),
      providerPaymentId: z.string().nullable().default(null),
      failureReason: z.string().nullable().default(null),
    }),
  ),
  sellerOrders: z.array(
    z.object({
      id: Uuid,
      subOrderNo: z.string(),
      status: z.enum(ORDER_STATUSES),
      statusLabel: z.string(),
      store: z.object({ id: Uuid, name: z.string(), phone: z.string(), sellerId: Uuid }),
      items: z.array(
        z.object({
          id: Uuid.optional(),
          title: z.string(),
          variantLabel: z.string().nullable(),
          sku: z.string(),
          qty: z.number().int(),
          unitPricePaise: Paise,
          lineTotalPaise: Paise,
          imageKey: z.string().nullable(),
          condition: ItemCondition.nullable().default(null),
          /** Snapshot at checkout: MRP, GST rate, coupon share and the commission on this line. */
          unitMrpPaise: Paise.default(0),
          gstRateBps: z.number().int().default(0),
          discountPaise: Paise.default(0),
          commissionPaise: Paise.default(0),
        }),
      ),
      shipments: z
        .array(
          z.object({
            id: Uuid,
            kind: z.enum(["forward", "return"]),
            carrier: z.enum(["platform_rider", "seller", "courier"]),
            courierName: z.string().nullable(),
            trackingNo: z.string().nullable(),
            trackingUrl: z.string().nullable(),
            riderName: z.string().nullable(),
            attempts: z.number().int(),
            failedReason: z.string().nullable(),
            pickedAt: z.string().nullable(),
            deliveredAt: z.string().nullable(),
            /** Proof-of-delivery photo (private; opened through /proof-photo/<id>, logged). */
            proofPhotoId: Uuid.nullable(),
          }),
        )
        .default([]),
      /** The customer's 4-digit handover code: its state only, never the code. */
      deliveryCode: z
        .enum(["not_needed", "waiting", "sent", "checked", "skipped_by_staff"])
        .default("not_needed"),
      /** Return for this part, if the customer started one. */
      returnInfo: z.object({ id: Uuid, status: z.string() }).nullable().default(null),
      /** "Mark delivered" (exceptional) can be used on this part: out for delivery. */
      canMarkDelivered: z.boolean().default(false),
      canRefund: z.boolean().default(false),
      canCancel: z.boolean().default(false),
      subtotalPaise: Paise,
      deliveryFeePaise: Paise,
      totalPaise: Paise,
      commissionPaise: Paise,
      /** GST on commission, TCS and TDS held back from the shop. */
      taxesPaise: Paise.default(0),
      /** Payment fee on an online order (docs/adr/017-payment-fee.md), its GST, and the rate fixed when it was placed. */
      paymentFeePaise: Paise.default(0),
      gstOnPaymentFeePaise: Paise.default(0),
      paymentFeeBps: z.number().int().default(0),
      payablePaise: Paise,
      rider: z
        .object({
          id: Uuid.nullable().default(null),
          name: z.string(),
          phone: z.string().nullable(),
        })
        .nullable(),
      /** Whether an admin can give this delivery to a rider now (platform rider, not yet delivered). */
      canAssignRider: z.boolean().default(false),
      promisedBy: z.string().nullable(),
      acceptBy: z.string().nullable().default(null),
      packBy: z.string().nullable().default(null),
      deliveredAt: z.string().nullable(),
      rejectReason: z.string().nullable(),
      cancelReason: z.string().nullable(),
      cancelRequest: CancelRequest.nullable().default(null),
      courier: CourierInfo.nullable().default(null),
      /** What an admin may move this sub-order to, from the shared state machine. */
      transitions: z.array(z.object({ to: z.enum(ORDER_STATUSES), label: z.string() })),
      timeline: z.array(
        z.object({
          from: z.string().nullable(),
          to: z.string(),
          label: z.string(),
          actor: z.string(),
          note: z.string().nullable(),
          at: z.string(),
        }),
      ),
      refunds: z.array(
        z.object({
          id: Uuid,
          amountPaise: Paise,
          status: z.string(),
          reason: z.string(),
          createdAt: z.string(),
          /** Cashfree refund id once sent; a link to the Cashfree dashboard is built from it. */
          providerRefundId: z.string().nullable().default(null),
          initiatedBy: z.string().nullable().default(null),
          decidedBy: z.string().nullable().default(null),
          /** The second-approver request when it was above the limit. */
          approvalId: Uuid.nullable().default(null),
        }),
      ),
    }),
  ),
  /** Disputes and support tickets about this order. */
  tickets: z.array(z.object({ id: Uuid, ticketNo: z.string(), kind: z.string(), status: z.string() })).default([]),
  /** Every admin action on the order and its parts, newest first. */
  history: z.array(AdminAuditEntry).default([]),
});
export type AdminOrderDetail = z.infer<typeof AdminOrderDetail>;

// People ---------------------------------------------------------------------

export const AdminCustomerRow = z.object({
  id: Uuid,
  name: z.string(),
  phone: z.string().nullable(),
  email: z.string().nullable(),
  roles: z.array(z.string()),
  banned: z.boolean(),
  codBlocked: z.boolean(),
  /** Staff test account: left out of reports and sales numbers. */
  isTestUser: z.boolean().default(false),
  orders: z.number().int(),
  spentPaise: Paise,
  lastOrderAt: z.string().nullable(),
  joinedAt: z.string(),
});
export type AdminCustomerRow = z.infer<typeof AdminCustomerRow>;

export const AdminRiderRow = z.object({
  id: Uuid,
  name: z.string(),
  phone: z.string().nullable(),
  onDuty: z.boolean(),
  activeJobs: z.number().int(),
  deliveredToday: z.number().int(),
  deliveredTotal: z.number().int(),
  cashInHandPaise: Paise,
  lastSeenAt: z.string().nullable(),
});
export type AdminRiderRow = z.infer<typeof AdminRiderRow>;

/** awaiting_approval: outside the automatic rules (phase1plan.md 9.3), an admin approves (→ pending, sent by the worker) or rejects. */
export const REFUND_STATUSES = [
  "awaiting_approval",
  "pending",
  "processed",
  "failed",
  "rejected",
] as const;
export type RefundStatus = (typeof REFUND_STATUSES)[number];

export const AdminRefundRow = z.object({
  id: Uuid,
  amountPaise: Paise,
  status: z.enum(REFUND_STATUSES),
  method: z.string(),
  reason: z.string(),
  orderId: Uuid,
  orderNo: z.string(),
  subOrderNo: z.string(),
  storeName: z.string(),
  customerName: z.string(),
  providerRefundId: z.string().nullable(),
  /** Admin decision on a refund that needed approval. */
  decisionNote: z.string().nullable().default(null),
  decidedAt: z.string().nullable().default(null),
  decidedBy: z.string().nullable().default(null),
  /** Who started it (staff name; null for automatic refunds) and, above the limit, the second-approver request. */
  initiatedBy: z.string().nullable().default(null),
  approvalId: Uuid.nullable().default(null),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type AdminRefundRow = z.infer<typeof AdminRefundRow>;

// Settings -------------------------------------------------------------------

export const PlatformSettings = z
  .object({
    legalName: z.string().trim().min(2).max(120),
    grievanceOfficer: z.string().trim().min(2).max(120),
    supportPhone: z.string().trim().min(6).max(20),
    supportEmail: z.email(),
    address: z.string().trim().min(5).max(200),
  })
  .strict();
export type PlatformSettings = z.infer<typeof PlatformSettings>;

export const CodSettingsInput = z
  .object({
    enabled: z.boolean(),
    maxOrderPaise: z.number().int().min(0).max(10_000_000),
    feePaise: z.number().int().min(0).max(100_000),
    newAccountDays: z.number().int().min(0).max(365),
    maxOpenCodOrdersForNewAccounts: z.number().int().min(0).max(20),
    blockAfterRefusals: z.number().int().min(1).max(20),
  })
  .strict();
export type CodSettingsInput = z.infer<typeof CodSettingsInput>;

export const StoreDeliveryRow = z.object({
  storeId: Uuid,
  name: z.string(),
  locality: z.string(),
  deliveryFeePaise: Paise,
  freeDeliveryAbovePaise: Paise.nullable(),
  minOrderPaise: Paise,
  deliveryRadiusM: z.number().int(),
});
export type StoreDeliveryRow = z.infer<typeof StoreDeliveryRow>;

/** A provider message template (MSG91 flow template tied to a DLT registration, or a WhatsApp template name). */
export const MessageTemplateRow = z.object({
  code: z.string(),
  channel: z.enum(["sms", "whatsapp"]),
  label: z.string(),
  /** Variables the approved template must use. */
  variables: z.array(z.string()),
  /** Saved by an admin; null → the server setting below is used. */
  templateId: z.string().nullable(),
  dltTemplateId: z.string().nullable(),
  /** The server's environment value used when nothing is saved (null → messages of this kind are not sent). */
  serverFallback: z.string().nullable(),
});
export type MessageTemplateRow = z.infer<typeof MessageTemplateRow>;

export const MessageTemplatesInput = z
  .object({
    templates: z
      .array(
        z
          .object({
            code: z.string().trim().min(1).max(60),
            channel: z.enum(["sms", "whatsapp"]),
            /** Blank removes the saved value (back to the server setting). */
            templateId: z
              .string()
              .trim()
              .max(80)
              .regex(/^[A-Za-z0-9_.-]*$/, "Use letters, digits, dots, dashes and underscores only"),
            dltTemplateId: z
              .string()
              .trim()
              .max(30)
              .regex(/^\d*$/, "The DLT template id is digits only"),
          })
          .strict(),
      )
      .max(30),
  })
  .strict();
export type MessageTemplatesInput = z.infer<typeof MessageTemplatesInput>;

export const AlertRecipients = z.object({
  /** Saved by admins. Empty → the server's list below is used. */
  emails: z.array(z.string()),
  serverFallback: z.array(z.string()),
});
export type AlertRecipients = z.infer<typeof AlertRecipients>;

export const AlertRecipientsInput = z
  .object({ emails: z.array(z.email().max(254)).max(20) })
  .strict();

/** A browser's push subscription as PushSubscription.toJSON() gives it (base64url keys). */
export const WebPushSubscriptionInput = z
  .object({
    endpoint: z.url().max(1000),
    expirationTime: z.number().nullable().optional(),
    keys: z
      .object({
        p256dh: z.string().regex(/^[A-Za-z0-9_-]{80,100}={0,2}$/),
        auth: z.string().regex(/^[A-Za-z0-9_-]{16,32}={0,2}$/),
      })
      .strict(),
  })
  .strict();
export type WebPushSubscriptionInput = z.infer<typeof WebPushSubscriptionInput>;

export const AdminSettings = z.object({
  platform: PlatformSettings,
  cod: CodSettingsInput,
  delivery: z.array(StoreDeliveryRow),
  alertRecipients: AlertRecipients,
  messageTemplates: z.array(MessageTemplateRow),
  updatedAt: z.record(z.string(), z.string()),
});
export type AdminSettings = z.infer<typeof AdminSettings>;

export const SearchHit = z.object({
  kind: z.enum(["order", "seller", "product", "customer"]),
  id: Uuid,
  title: z.string(),
  subtitle: z.string(),
  href: z.string(),
});
export type SearchHit = z.infer<typeof SearchHit>;

// Contract -------------------------------------------------------------------

const Paged = <T extends z.ZodType>(item: T) =>
  z.object({
    items: z.array(item),
    total: z.number().int(),
    page: z.number().int(),
    pageSize: z.number().int(),
  });

export const adminContract = {
  ...adminCoreContract,
  ...adminMarketingContract,
  ...adminWebsiteContract,
  ...adminReviewsContract,
  ...adminSupportContract,
  ...adminOpsContract,
  ...adminDashboardContract,
  ...adminReportsContract,
  ...adminNotificationsContract,
  ...adminSettingsContract,
  ...adminSystemContract,
  ...adminCustomersContract,
  ...adminSellersContract,
  ...adminCatalogContract,
  ...adminOwnStoreContract,
  ...adminInventoryContract,
  ...adminMoneyContract,
  ...adminOrderActionsContract,
  ...adminDeliveryContract,
  ...adminCommissionContract,
  ...adminStaffContract,
  ...adminSecurityContract,
  overview: oc.input(z.object({}).strict()).output(AdminOverview),
  /** 1-hour orders close to missing (or already past) a deadline, most urgent first. */
  expressAtRisk: oc.input(z.object({}).strict()).output(z.array(AdminExpressAtRiskRow)),
  search: oc
    .input(z.object({ q: z.string().trim().min(2).max(80) }).strict())
    .output(z.array(SearchHit)),

  sellers: oc
    .input(z.object({ status: z.enum(ADMIN_SELLER_STATUSES).optional(), q: Search }).strict())
    .output(z.object({ items: z.array(AdminSellerRow), counts: Counts(ADMIN_SELLER_STATUSES) })),
  seller: oc.input(z.object({ id: Uuid }).strict()).output(AdminSellerDetail),
  sellerAction: oc
    .input(
      z.object({ id: Uuid, action: z.enum(ADMIN_SELLER_ACTIONS), note: Note.optional() }).strict(),
    )
    .output(z.object({ status: z.enum(ADMIN_SELLER_STATUSES) })),

  products: oc
    .input(
      z
        .object({ queue: z.enum(ADMIN_PRODUCT_QUEUES).default("new"), q: Search, ...PageIn })
        .strict(),
    )
    .output(Paged(AdminProductRow).extend({ counts: Counts(ADMIN_PRODUCT_QUEUES) })),
  product: oc.input(z.object({ id: Uuid }).strict()).output(AdminProductDetail),
  productDecision: oc
    .input(
      z
        .object({ id: Uuid, decision: z.enum(["approve", "reject"]), reason: Note.optional() })
        .strict(),
    )
    .output(z.object({ status: z.string(), hasPendingChanges: z.boolean() })),

  promotions: oc
    .input(z.object({ status: z.enum(PROMOTION_STATUSES).optional() }).strict())
    .output(z.object({ items: z.array(AdminPromotionRow), counts: Counts(PROMOTION_STATUSES) })),
  promotionDecision: oc
    .input(
      z
        .object({ id: Uuid, decision: z.enum(["approve", "reject"]), reason: Note.optional() })
        .strict(),
    )
    .output(z.object({ status: z.enum(PROMOTION_STATUSES) })),

  orders: oc
    .input(
      z
        .object({
          q: Search,
          status: z.enum(ORDER_STATUSES).optional(),
          payment: z.enum(["online", "cod"]).optional(),
          storeId: Uuid.optional(),
          from: z.iso.date().optional(),
          to: z.iso.date().optional(),
          /** Only orders with a cancellation request waiting for a decision. */
          cancelRequests: z.boolean().optional(),
          locality: z.string().trim().max(80).optional(),
          pincode: z.string().regex(/^[1-9]\d{5}$/).optional(),
          hasReturn: z.boolean().optional(),
          hasDispute: z.boolean().optional(),
          /** Only orders past (late) or close to (due) a deadline. */
          sla: z.enum(["late", "due"]).optional(),
          sort: z.enum(["placed", "total"]).optional(),
          dir: z.enum(["asc", "desc"]).optional(),
          ...PageIn,
        })
        .strict(),
    )
    .output(
      Paged(AdminOrderRow).extend({
        stores: z.array(z.object({ id: Uuid, name: z.string() })),
        localities: z.array(z.string()).default([]),
      }),
    ),
  order: oc.input(z.object({ id: Uuid }).strict()).output(AdminOrderDetail),
  orderTransition: oc
    .input(
      z.object({ sellerOrderId: Uuid, to: z.enum(ORDER_STATUSES), note: Note.optional() }).strict(),
    )
    .output(z.object({ from: z.enum(ORDER_STATUSES), to: z.enum(ORDER_STATUSES) })),
  /** Decides a customer's cancellation request when the shop hasn't (or can't). */
  orderCancelRequestDecision: oc
    .input(CancelDecisionInput.extend({ sellerOrderId: Uuid }))
    .output(z.object({ status: z.enum(["approved", "rejected"]) })),

  /** Search by name, phone, email or order number; `filter` narrows to blocked, COD-blocked, test or staff accounts. */
  customers: oc
    .input(
      z
        .object({
          q: Search,
          filter: z.enum(["all", "blocked", "cod_blocked", "test", "staff"]).optional(),
          ...PageIn,
        })
        .strict(),
    )
    .output(Paged(AdminCustomerRow)),
  riders: oc.input(z.object({}).strict()).output(z.array(AdminRiderRow)),
  refunds: oc.input(z.object({ status: z.enum(REFUND_STATUSES).optional() }).strict()).output(
    z.object({
      items: z.array(AdminRefundRow),
      counts: Counts(REFUND_STATUSES),
      pendingPaise: Paise,
      /** Total waiting for an admin decision. */
      awaitingPaise: Paise.default(0),
    }),
  ),
  /** Approve (→ pending; the worker sends it) or reject a refund waiting for approval. Audited. */
  refundDecision: oc
    .input(
      z
        .object({
          id: Uuid,
          decision: z.enum(["approve", "reject"]),
          note: z.string().trim().max(500).optional(),
        })
        .strict(),
    )
    .output(AdminRefundRow),
  /** Returns with the customer's photos and the shop's view, next to their refund (phase1plan.md 9.3). */
  ...adminReturnsContract,

  settings: oc.input(z.object({}).strict()).output(AdminSettings),
  updatePlatform: oc.input(PlatformSettings).output(PlatformSettings),
  updateCod: oc.input(CodSettingsInput).output(CodSettingsInput),
  /** Who gets the sale and operations alert e-mails (replaces the list; empty → ADMIN_ALERT_EMAILS). */
  updateAlertRecipients: oc.input(AlertRecipientsInput).output(AlertRecipients),
  /** SMS (DLT) and WhatsApp template ids per message kind (blank → the server's environment value). */
  updateMessageTemplates: oc.input(MessageTemplatesInput).output(z.array(MessageTemplateRow)),
  updateStoreDelivery: oc
    .input(
      z
        .object({
          storeId: Uuid,
          deliveryFeePaise: z.number().int().min(0).max(100_000),
          freeDeliveryAbovePaise: z.number().int().min(0).max(10_000_000).nullable(),
        })
        .strict(),
    )
    .output(StoreDeliveryRow),
  /** Browser push for sale alerts: the server's VAPID public key, or null when push isn't set up (control hidden). */
  webPushKey: oc
    .input(z.object({}).strict())
    .output(z.object({ publicKey: z.string().nullable() })),
  /** Saves this browser's push subscription (PushSubscription.toJSON()) for the signed-in admin. */
  webPushSubscribe: oc.input(WebPushSubscriptionInput).output(z.object({ ok: z.literal(true) })),
  /** Stops pushing to this browser. */
  webPushUnsubscribe: oc
    .input(z.object({ endpoint: z.url().max(1000) }).strict())
    .output(z.object({ ok: z.literal(true) })),
};
