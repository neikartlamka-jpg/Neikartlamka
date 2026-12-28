import { oc } from "@orpc/contract";
import { ORDER_STATUSES } from "@toumun/domain";
import { z } from "zod";
import { accountExtrasContract } from "./account";
import { LngLat, OfferInfo, Paise, Uuid } from "./common";
import { CancelRequest, CourierInfo, ItemCondition, TrackView } from "./order-flow";
import { ReturnInfo, ReturnOffer, ReturnRequestInput } from "./returns";

const Phone = z.string().regex(/^\+91[6-9]\d{9}$/, "Enter a 10-digit Indian mobile number");

export const Me = z.object({
  id: Uuid,
  name: z.string(),
  phone: z.string().nullable(),
  email: z.string().nullable(),
  roles: z.array(z.string()),
  createdAt: z.string(),
  /** True when this account hasn't accepted the terms, or the terms changed since it last did (phase1plan.md 9.9). */
  consentRequired: z.boolean(),
  marketingOptIn: z.boolean(),
});

export const Address = z.object({
  id: Uuid,
  label: z.string(),
  name: z.string(),
  phone: z.string(),
  line1: z.string(),
  line2: z.string().nullable(),
  landmark: z.string().nullable(),
  locality: z.string(),
  city: z.string(),
  pincode: z.string(),
  point: LngLat,
  isDefault: z.boolean(),
  serviceable: z.boolean(),
});
export type Address = z.infer<typeof Address>;

export const AddressInput = z
  .object({
    label: z.string().trim().min(1).max(20).default("Home"),
    name: z.string().trim().min(2).max(60),
    phone: Phone,
    line1: z.string().trim().min(3).max(120),
    line2: z.string().trim().max(120).optional(),
    /** Required: there is no map pin, so the rider finds the house by its landmark (phase1plan.md 9.2). */
    landmark: z
      .string()
      .trim()
      .min(3, "Add a landmark the rider can find (a church, shop or school nearby)")
      .max(120),
    localityId: Uuid,
    makeDefault: z.boolean().default(true),
  })
  .strict();

const CartLineInput = z.object({ variantId: Uuid, qty: z.number().int().min(1).max(10) }).strict();
const PaymentMethod = z.enum(["online", "cod"]);

export const QuoteLine = z.object({
  variantId: Uuid,
  productSlug: z.string(),
  title: z.string(),
  variantLabel: z.string().nullable(),
  imageKey: z.string().nullable(),
  qty: z.number().int(),
  available: z.number().int(),
  /** What one unit costs now, after any seller offer. */
  unitPricePaise: Paise,
  unitMrpPaise: Paise,
  /** A live, admin-approved seller offer on this item (phase1plan.md 8.2 Promotions). */
  offer: OfferInfo.nullable().default(null),
  lineTotalPaise: Paise,
  /** Plain-language problem with this line, if any ("Only 2 left", "No longer sold"). */
  problem: z.string().nullable(),
  /** Set for a second-hand item; null for new. */
  condition: ItemCondition.nullable().default(null),
});

export const QuoteStore = z.object({
  storeId: Uuid,
  name: z.string(),
  slug: z.string(),
  etaShort: z.string(),
  /** True when "Delivery within 1 hour" can be kept for this shop and address right now (phase1plan.md 9.12). */
  express: z.boolean().default(false),
  deliverable: z.boolean(),
  lines: z.array(QuoteLine),
  subtotalPaise: Paise,
  deliveryFeePaise: Paise,
  freeDeliveryAbovePaise: Paise.nullable(),
  minOrderPaise: Paise,
  belowMinOrder: z.boolean(),
});

export const Quote = z.object({
  stores: z.array(QuoteStore),
  itemCount: z.number().int(),
  mrpTotalPaise: Paise,
  /** After seller offers, before the coupon. */
  subtotalPaise: Paise,
  /** Seller offers already taken off the subtotal (the coupon then applies to what is left). */
  offerDiscountPaise: Paise.default(0),
  couponCode: z.string().nullable(),
  couponDiscountPaise: Paise,
  couponMessage: z.string().nullable(),
  deliveryFeePaise: Paise,
  codFeePaise: Paise,
  savingsPaise: Paise,
  totalPaise: Paise,
  cod: z.object({ allowed: z.boolean(), reason: z.string().nullable() }),
  /** Blocking problems — checkout is disabled while any exist. */
  problems: z.array(z.string()),
});
export type Quote = z.infer<typeof Quote>;

export const PaymentHandoff = z.object({
  provider: z.enum(["cashfree", "simulator"]),
  /** Cashfree checkout mode (from the server's CASHFREE_ENV); null for the simulator. */
  mode: z.enum(["sandbox", "production"]).nullable(),
  /** Cashfree payment_session_id that opens checkout; null for the simulator. */
  paymentSessionId: z.string().nullable(),
  /** The provider's order id (Cashfree order_id, or the simulator's). */
  providerOrderId: z.string(),
  amountPaise: Paise,
  currency: z.literal("INR"),
  prefill: z.object({ name: z.string(), contact: z.string() }),
});
export type PaymentHandoff = z.infer<typeof PaymentHandoff>;

const TimelineEvent = z.object({
  status: z.enum(ORDER_STATUSES),
  label: z.string(),
  at: z.string(),
  note: z.string().nullable(),
});

export const SellerOrderView = z.object({
  id: Uuid,
  subOrderNo: z.string(),
  status: z.enum(ORDER_STATUSES),
  statusLabel: z.string(),
  step: z.enum(["placed", "accepted", "packed", "on_the_way", "delivered"]),
  store: z.object({
    name: z.string(),
    slug: z.string(),
    phone: z.string(),
    locality: z.string(),
    /** For "Chat with the shop on WhatsApp". */
    whatsappPhone: z.string().nullable().default(null),
    /** For "<First name>'s Store is preparing your order". */
    ownerName: z.string().nullable().default(null),
  }),
  items: z.array(
    z.object({
      id: Uuid,
      title: z.string(),
      variantLabel: z.string().nullable(),
      imageKey: z.string().nullable(),
      productSlug: z.string(),
      qty: z.number().int(),
      lineTotalPaise: Paise,
      condition: ItemCondition.nullable().default(null),
    }),
  ),
  subtotalPaise: Paise,
  deliveryFeePaise: Paise,
  discountPaise: Paise,
  totalPaise: Paise,
  /** Give this to the rider at the door. Shown only to the customer, only until delivered. */
  deliveryOtp: z.string().nullable(),
  canCancel: z.boolean(),
  timeline: z.array(TimelineEvent),
  rejectReason: z.string().nullable(),
  cancelReason: z.string().nullable(),
  /** Packed but not yet with a rider: the customer can ask the shop to cancel. */
  canRequestCancel: z.boolean().default(false),
  cancelRequest: CancelRequest.nullable().default(null),
  /** 1-hour delivery deadline, when this part was promised within the hour. */
  promisedBy: z.string().nullable().default(null),
  courier: CourierInfo.nullable().default(null),
  /** The NEIKart rider carrying this part, while it is on its way. */
  rider: z.object({ name: z.string(), phone: z.string().nullable() }).nullable().default(null),
  /** Delivered and still inside the return window (or why not); null before delivery. */
  returnOffer: ReturnOffer.nullable().default(null),
  /** The return the customer asked for on this part, if any. */
  return: ReturnInfo.nullable().default(null),
});

export const OrderView = z.object({
  id: Uuid,
  orderNo: z.string(),
  placedAt: z.string(),
  paymentMethod: PaymentMethod,
  paymentStatus: z.string(),
  paymentLabel: z.string(),
  address: z.object({
    name: z.string(),
    phone: z.string(),
    line1: z.string(),
    line2: z.string().nullable().optional(),
    landmark: z.string().nullable().optional(),
    locality: z.string(),
    city: z.string(),
    pincode: z.string(),
  }),
  subtotalPaise: Paise,
  discountPaise: Paise,
  deliveryFeePaise: Paise,
  codFeePaise: Paise,
  totalPaise: Paise,
  couponCode: z.string().nullable(),
  sellerOrders: z.array(SellerOrderView),
  /** Present while an online payment is still owed (e.g. the customer closed the payment window). */
  payment: PaymentHandoff.nullable(),
  /** Secret for the shareable tracking page /track/<token>. */
  trackToken: z.string().nullable().default(null),
  /** Cash on delivery, still unpaid, and a payment provider is set up: offer "Pay online instead". */
  payOnlineInstead: z.boolean().default(false),
});
export type OrderView = z.infer<typeof OrderView>;

export const OrderSummary = z.object({
  id: Uuid,
  orderNo: z.string(),
  placedAt: z.string(),
  totalPaise: Paise,
  itemCount: z.number().int(),
  stores: z.array(z.string()),
  images: z.array(z.string()).max(4),
  statusLabel: z.string(),
  status: z.enum(ORDER_STATUSES),
});
export type OrderSummary = z.infer<typeof OrderSummary>;
export type Me = z.infer<typeof Me>;

export const accountContract = {
  me: oc.input(z.object({}).strict()).output(Me.nullable()),
  updateName: oc.input(z.object({ name: z.string().trim().min(2).max(60) }).strict()).output(Me),
  addresses: oc.input(z.object({}).strict()).output(z.array(Address)),
  addAddress: oc.input(AddressInput).output(Address),
  removeAddress: oc
    .input(z.object({ id: Uuid }).strict())
    .output(z.object({ ok: z.literal(true) })),
  /** Records acceptance of the terms of use and privacy notice at their current published version. */
  acceptConsent: oc
    .input(z.object({ channel: z.enum(["web", "app"]).default("web") }).strict())
    .output(Me),
  setMarketing: oc.input(z.object({ optIn: z.boolean() }).strict()).output(Me),
  ...accountExtrasContract,
};

export const checkoutContract = {
  /** Prices a cart on the server. Public: works for guests; coupon rules that need an account say so. */
  quote: oc
    .input(
      z
        .object({
          lines: z.array(CartLineInput).min(1).max(50),
          couponCode: z.string().trim().toUpperCase().max(20).optional(),
          paymentMethod: PaymentMethod.default("online"),
          addressId: Uuid.optional(),
          point: LngLat.optional(),
          /** A random id this browser or app install keeps (no personal data), for coupons limited per device. */
          deviceId: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/).optional(),
        })
        .strict(),
    )
    .output(Quote),
  place: oc
    .input(
      z
        .object({
          lines: z.array(CartLineInput).min(1).max(50),
          couponCode: z.string().trim().toUpperCase().max(20).optional(),
          paymentMethod: PaymentMethod,
          addressId: Uuid,
          idempotencyKey: z.string().min(16).max(64),
          /** A random id this browser or app install keeps (no personal data), for coupons limited per device. */
          deviceId: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/).optional(),
        })
        .strict(),
    )
    .output(
      z.object({
        orderId: Uuid,
        orderNo: z.string(),
        totalPaise: Paise,
        payment: PaymentHandoff.nullable(),
      }),
    ),
  /** After the Cashfree checkout closes: the server asks Cashfree for the order's status (never trusts the client). */
  confirmPayment: oc
    .input(
      z
        .object({
          orderId: Uuid,
          providerOrderId: z.string().max(64),
        })
        .strict(),
    )
    .output(z.object({ paid: z.boolean() })),
  /** Development only: completes or fails a simulated payment. Disabled when Cashfree keys are set. */
  simulatePayment: oc
    .input(z.object({ orderId: Uuid, outcome: z.enum(["success", "failure"]) }).strict())
    .output(z.object({ paid: z.boolean() })),
};

export const ordersContract = {
  list: oc.input(z.object({}).strict()).output(z.array(OrderSummary)),
  get: oc.input(z.object({ id: Uuid }).strict()).output(OrderView),
  cancel: oc
    .input(z.object({ sellerOrderId: Uuid, reason: z.string().trim().min(3).max(200) }).strict())
    .output(z.object({ ok: z.literal(true) })),
  /** After packing (before a rider takes it): asks the shop to cancel. The shop or admin approves or rejects. */
  requestCancel: oc
    .input(z.object({ sellerOrderId: Uuid, reason: z.string().trim().min(3).max(200) }).strict())
    .output(z.object({ ok: z.literal(true) })),
  /** Delivered, inside the window: asks the shop to take the whole part back. Photos come from POST /upload/return-photo. */
  requestReturn: oc.input(ReturnRequestInput).output(ReturnInfo),
  /** Public: order status by the secret tracking link. No personal details. */
  track: oc
    .input(
      z
        .object({
          token: z
            .string()
            .min(16)
            .max(64)
            .regex(/^[A-Za-z0-9_-]+$/),
        })
        .strict(),
    )
    .output(TrackView),
  /** Cash-on-delivery order: a hosted payment link to pay online instead (only when payOnlineInstead is true). */
  payOnlineLink: oc
    .input(z.object({ id: Uuid }).strict())
    .output(z.object({ url: z.string().url() })),
};
