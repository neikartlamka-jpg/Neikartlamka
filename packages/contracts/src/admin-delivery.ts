import { oc } from "@orpc/contract";
import { ORDER_STATUSES } from "@toumun/domain";
import { z } from "zod";
import { LngLat, Paise, Uuid } from "./common";

/**
 * Delivery and riders in the admin panel (phase2plan.md 4.11, one-hour delivery from 21 Dec): delivery areas
 * (pincodes, zones drawn as polygons, Lamka town localities), one-hour settings, the fee preview, riders, the day's
 * assignment board, the live one-hour board, couriers and shipments. Spread into adminContract as `delivery`.
 * Money is integer paise; times are ISO strings; minutes of the day are IST minutes from midnight.
 */

const Reason = z.string().trim().min(3).max(500);
const Pincode = z.string().regex(/^[1-9]\d{5}$/);
const MinuteOfDay = z.number().int().min(0).max(24 * 60);

// Areas ------------------------------------------------------------------------------------------------------------

export const DeliveryPincodeRow = z.object({
  pincode: z.string(),
  locality: z.string(),
  district: z.string(),
  serviceable: z.boolean(),
  codAllowed: z.boolean(),
  /** Named localities inside it, and how many of them are in Lamka town (one-hour delivery). */
  localities: z.number().int(),
  townLocalities: z.number().int(),
  /** Orders to this pincode in the last 30 days. */
  orders30d: z.number().int(),
});
export type DeliveryPincodeRow = z.infer<typeof DeliveryPincodeRow>;

export const DeliveryLocality = z.object({
  id: Uuid,
  name: z.string(),
  pincode: z.string(),
  lng: z.number(),
  lat: z.number(),
  /** Inside Lamka town: the one-hour promise applies. */
  isExpress: z.boolean(),
});
export type DeliveryLocality = z.infer<typeof DeliveryLocality>;

export const DeliveryZoneRow = z.object({
  id: Uuid,
  name: z.string(),
  /** Outer ring of the polygon, first point not repeated at the end. */
  ring: z.array(LngLat),
  feePaise: Paise,
  minOrderPaise: Paise,
  etaMinutes: z.number().int(),
  active: z.boolean(),
  /** Area in square kilometres, rounded to 0.01. */
  areaKm2: z.number(),
  /** Localities whose point is inside the zone. */
  localityNames: z.array(z.string()),
  riders: z.number().int(),
  feeRules: z.number().int(),
  updatedAt: z.string(),
});
export type DeliveryZoneRow = z.infer<typeof DeliveryZoneRow>;

export const DeliveryZoneInput = z
  .object({
    id: Uuid.optional(),
    name: z.string().trim().min(2).max(60),
    /** 3 to 200 corners in order around the area (WGS84). */
    ring: z.array(LngLat).min(3).max(200),
    feePaise: z.number().int().min(0).max(100_000),
    minOrderPaise: z.number().int().min(0).max(10_000_000),
    etaMinutes: z.number().int().min(10).max(24 * 60),
    active: z.boolean().default(true),
  })
  .strict();
export type DeliveryZoneInput = z.infer<typeof DeliveryZoneInput>;

// One-hour delivery settings ---------------------------------------------------------------------------------------

export const DayHoursSchema = z
  .object({ open: z.boolean(), startMin: MinuteOfDay, endMin: MinuteOfDay })
  .strict()
  .refine((d) => d.endMin > d.startMin, { message: "Closing time must be after opening time", path: ["endMin"] });

export const ExpressSettingsInput = z
  .object({
    /** Sunday first: 7 days. */
    hours: z.array(DayHoursSchema).length(7),
    /** Last time a 1-hour order may be placed; null = whenever the whole hour still fits before closing. */
    lastOrderMin: MinuteOfDay.nullable(),
    acceptMinutes: z.number().int().min(1).max(30),
    packMinutes: z.number().int().min(1).max(45),
    maxPrepMinutes: z.number().int().min(0).max(60),
    cancelGraceMinutes: z.number().int().min(0).max(60),
    atRiskMinutes: z.number().int().min(10).max(59),
  })
  .strict()
  .refine((s) => s.acceptMinutes + s.packMinutes < 60, {
    message: "Accepting and packing together must leave time for the ride (less than 60 minutes)",
    path: ["packMinutes"],
  });
export type ExpressSettingsInput = z.infer<typeof ExpressSettingsInput>;

export const ExpressSettings = z.object({
  hours: z.array(z.object({ open: z.boolean(), startMin: z.number().int(), endMin: z.number().int() })),
  lastOrderMin: z.number().int().nullable(),
  acceptMinutes: z.number().int(),
  packMinutes: z.number().int(),
  maxPrepMinutes: z.number().int(),
  cancelGraceMinutes: z.number().int(),
  atRiskMinutes: z.number().int(),
  updatedAt: z.string().nullable(),
  updatedBy: z.string().nullable(),
});
export type ExpressSettings = z.infer<typeof ExpressSettings>;

// Fee preview ------------------------------------------------------------------------------------------------------

export const FeePreviewInput = z
  .object({
    /** Up to 5 shops, each with its part of a sample cart. */
    shops: z.array(z.object({ storeId: Uuid, subtotalPaise: z.number().int().min(0).max(10_000_000) }).strict()).min(1).max(5),
    /** Where the sample customer is: a locality from the list, or a map point. */
    localityId: Uuid.optional(),
    point: LngLat.optional(),
  })
  .strict();

export const FeePreview = z.object({
  shops: z.array(
    z.object({
      storeId: Uuid,
      storeName: z.string(),
      subtotalPaise: Paise,
      /** What the rule says before "free above". */
      feePaise: Paise,
      /** What the customer pays for this shop's part. */
      chargedPaise: Paise,
      freeAbovePaise: Paise.nullable(),
      /** "store" = this shop's exception, "zone", "platform", or "shop" (no rule: the shop's own admin-set fee). */
      source: z.enum(["store", "zone", "platform", "shop"]),
      ruleId: Uuid.nullable(),
      distanceKm: z.number().int().nullable(),
    }),
  ),
  totalPaise: Paise,
  pointLabel: z.string(),
});
export type FeePreview = z.infer<typeof FeePreview>;

// Riders -----------------------------------------------------------------------------------------------------------

export const AdminDeliveryRider = z.object({
  id: Uuid,
  name: z.string(),
  /** Masked ("+91 98•••••101"); call or reveal for the full number. */
  phoneMasked: z.string().nullable(),
  /** Full number for "Call the rider" (riders are NEIKart's own delivery staff). */
  phone: z.string().nullable(),
  /** Inactive riders keep their history but get no jobs and can't open the rider app. */
  active: z.boolean(),
  onDuty: z.boolean(),
  zones: z.array(z.object({ id: Uuid, name: z.string() })),
  activeJobs: z.number().int(),
  deliveredToday: z.number().int(),
  cashInHandPaise: Paise,
  lastSeenAt: z.string().nullable(),
  /** Last 30 days. */
  delivered30d: z.number().int(),
  onTimePercent30d: z.number().int().nullable(),
  avgDeliverMinutes30d: z.number().int().nullable(),
  failed30d: z.number().int(),
});
export type AdminDeliveryRider = z.infer<typeof AdminDeliveryRider>;

export const AdminRiderJob = z.object({
  sellerOrderId: Uuid,
  orderId: Uuid,
  subOrderNo: z.string(),
  storeName: z.string(),
  dropLocality: z.string(),
  status: z.enum(ORDER_STATUSES),
  statusLabel: z.string(),
  express: z.boolean(),
  promisedBy: z.string().nullable(),
  pickedAt: z.string().nullable(),
  deliveredAt: z.string().nullable(),
  /** Cash to collect (COD), 0 for paid orders. */
  codPaise: Paise,
});
export type AdminRiderJob = z.infer<typeof AdminRiderJob>;

export const AdminRiderDetail = AdminDeliveryRider.extend({
  jobsToday: z.array(AdminRiderJob),
  cash: z.array(z.object({ sellerOrderId: Uuid, subOrderNo: z.string(), amountPaise: Paise, collectedAt: z.string() })),
});
export type AdminRiderDetail = z.infer<typeof AdminRiderDetail>;

// Assignment board -------------------------------------------------------------------------------------------------

export const BoardJob = z.object({
  sellerOrderId: Uuid,
  orderId: Uuid,
  subOrderNo: z.string(),
  storeName: z.string(),
  storeLocality: z.string(),
  dropLocality: z.string(),
  status: z.enum(ORDER_STATUSES),
  statusLabel: z.string(),
  express: z.boolean(),
  promisedBy: z.string().nullable(),
  placedAt: z.string(),
  riderId: Uuid.nullable(),
  riderName: z.string().nullable(),
  codPaise: Paise,
});
export type BoardJob = z.infer<typeof BoardJob>;

export const AssignmentBoard = z.object({
  /** Platform-rider deliveries accepted by the shop and not yet given to a rider, most urgent first. */
  unassigned: z.array(BoardJob),
  /** Given to a rider and not yet delivered. */
  assigned: z.array(BoardJob),
  riders: z.array(
    z.object({ id: Uuid, name: z.string(), onDuty: z.boolean(), activeJobs: z.number().int(), zones: z.array(z.string()) }),
  ),
});
export type AssignmentBoard = z.infer<typeof AssignmentBoard>;

// Live one-hour board ----------------------------------------------------------------------------------------------

export const EXPRESS_CLOCK_STATES = ["on_track", "at_risk", "late"] as const;
/** Where an open 1-hour order is waiting. */
export const LIVE_STAGES = ["accept", "pack", "rider", "pickup", "deliver"] as const;

export const LiveOrder = z.object({
  sellerOrderId: Uuid,
  orderId: Uuid,
  subOrderNo: z.string(),
  storeName: z.string(),
  storePhone: z.string().nullable(),
  locality: z.string(),
  status: z.enum(ORDER_STATUSES),
  statusLabel: z.string(),
  /** accept: shop hasn't accepted · pack: shop is packing · rider: no rider yet · pickup: rider going to the shop · deliver: on the way. */
  stage: z.enum(LIVE_STAGES),
  placedAt: z.string(),
  promisedBy: z.string(),
  minutesGone: z.number().int(),
  /** Negative once late. */
  minutesLeft: z.number().int(),
  state: z.enum(EXPRESS_CLOCK_STATES),
  rider: z.object({ id: Uuid, name: z.string(), phone: z.string().nullable() }).nullable(),
});
export type LiveOrder = z.infer<typeof LiveOrder>;

export const OnDutyRider = z.object({
  id: Uuid,
  name: z.string(),
  phone: z.string().nullable(),
  since: z.string().nullable(),
  activeJobs: z.number().int(),
  currentJob: z
    .object({ sellerOrderId: Uuid, orderId: Uuid, subOrderNo: z.string(), storeName: z.string(), status: z.enum(ORDER_STATUSES), statusLabel: z.string() })
    .nullable(),
});
export type OnDutyRider = z.infer<typeof OnDutyRider>;

export const LiveBoard = z.object({
  now: z.string(),
  insideHours: z.boolean(),
  /** Whether a 1-hour order can be placed right now (hours, last order time). */
  windowOpen: z.boolean(),
  hoursToday: z.object({ open: z.boolean(), startMin: z.number().int(), endMin: z.number().int() }),
  lastOrderMin: z.number().int().nullable(),
  /** Inside delivery hours with nobody on duty: the site is not showing "within 1 hour". */
  noRiderWarning: z.boolean(),
  atRiskMinutes: z.number().int(),
  orders: z.array(LiveOrder),
  riders: z.array(OnDutyRider),
  counts: z.object({ onTrack: z.number().int(), atRisk: z.number().int(), late: z.number().int() }),
});
export type LiveBoard = z.infer<typeof LiveBoard>;

export const RunningLateRow = z.object({
  sellerOrderId: Uuid,
  orderId: Uuid,
  subOrderNo: z.string(),
  storeName: z.string(),
  storePhone: z.string().nullable(),
  /** not_accepted: 5+ minutes without the shop accepting · not_picked_up: 40+ minutes gone and no rider has it · late: past the hour. */
  reason: z.enum(["not_accepted", "not_picked_up", "late"]),
  minutesGone: z.number().int(),
  promisedBy: z.string(),
  rider: z.object({ id: Uuid, name: z.string(), phone: z.string().nullable() }).nullable(),
  canAssignRider: z.boolean(),
  href: z.string(),
});
export type RunningLateRow = z.infer<typeof RunningLateRow>;

export const OnTimeToday = z.object({
  /** 1-hour orders delivered today (IST). */
  delivered: z.number().int(),
  onTime: z.number().int(),
  late: z.number().int(),
  /** Whole percent, null when nothing was delivered yet today. */
  percent: z.number().int().nullable(),
  /** 1-hour orders still open now. */
  open: z.number().int(),
});
export type OnTimeToday = z.infer<typeof OnTimeToday>;

// Couriers and shipments -------------------------------------------------------------------------------------------

export const AdminCourierRow = z.object({
  id: Uuid,
  name: z.string(),
  code: z.string(),
  /** `{awb}` is replaced by the tracking number; without it the link opens the courier's tracking page. */
  trackingUrlPattern: z.string().nullable(),
  isActive: z.boolean(),
  sort: z.number().int(),
  shipments: z.number().int(),
});
export type AdminCourierRow = z.infer<typeof AdminCourierRow>;

export const AdminCourierInput = z
  .object({
    id: Uuid.optional(),
    name: z.string().trim().min(2).max(60),
    code: z.string().trim().min(2).max(30).regex(/^[a-z0-9_-]+$/, "Use lower-case letters, digits, - and _"),
    trackingUrlPattern: z
      .string()
      .trim()
      .max(300)
      .regex(/^https:\/\/[^\s]+$/, "Start with https:// and leave no spaces")
      .nullable(),
    isActive: z.boolean().default(true),
    sort: z.number().int().min(0).max(999).default(0),
  })
  .strict();
export type AdminCourierInput = z.infer<typeof AdminCourierInput>;

export const SHIPMENT_CARRIERS = ["platform_rider", "seller", "courier"] as const;

export const ShipmentRow = z.object({
  id: Uuid,
  sellerOrderId: Uuid,
  orderId: Uuid,
  subOrderNo: z.string(),
  storeName: z.string(),
  kind: z.enum(["forward", "return"]),
  carrier: z.enum(SHIPMENT_CARRIERS),
  courierName: z.string().nullable(),
  trackingNo: z.string().nullable(),
  /** The courier's tracking page for this number, when its pattern is known. */
  trackingUrl: z.string().nullable(),
  riderName: z.string().nullable(),
  status: z.enum(ORDER_STATUSES),
  statusLabel: z.string(),
  attempts: z.number().int(),
  createdAt: z.string(),
  pickedAt: z.string().nullable(),
  deliveredAt: z.string().nullable(),
});
export type ShipmentRow = z.infer<typeof ShipmentRow>;

// Contract ---------------------------------------------------------------------------------------------------------

const Ok = z.object({ ok: z.literal(true) });

export const adminDeliveryContract = {
  delivery: {
    /** Pincodes the platform knows, Churachandpur district first. */
    pincodes: oc
      .input(z.object({ q: z.string().trim().max(60).optional(), serviceable: z.boolean().optional() }).strict())
      .output(z.object({ items: z.array(DeliveryPincodeRow), on: z.number().int(), off: z.number().int() })),
    /** Switches delivery to a pincode on or off. A reason is required and logged. */
    setPincode: oc
      .input(z.object({ pincode: Pincode, serviceable: z.boolean(), reason: Reason }).strict())
      .output(DeliveryPincodeRow),
    zones: oc
      .input(z.object({}).strict())
      .output(z.object({ items: z.array(DeliveryZoneRow), localities: z.array(DeliveryLocality) })),
    saveZone: oc.input(DeliveryZoneInput).output(DeliveryZoneRow),
    /** The localities of the serviceable pincodes, for the Lamka town editor. */
    localities: oc.input(z.object({}).strict()).output(z.array(DeliveryLocality)),
    /** Sets which localities are Lamka town (the one-hour promise): the full list, replacing the old one. */
    setTownLocalities: oc
      .input(z.object({ ids: z.array(Uuid).max(500), reason: Reason }).strict())
      .output(z.object({ added: z.number().int(), removed: z.number().int(), total: z.number().int() })),
    addLocality: oc
      .input(
        z
          .object({ name: z.string().trim().min(2).max(60), pincode: Pincode, lng: z.number().min(-180).max(180), lat: z.number().min(-90).max(90), isExpress: z.boolean().default(false) })
          .strict(),
      )
      .output(DeliveryLocality),
    expressSettings: oc.input(z.object({}).strict()).output(ExpressSettings),
    /** Changes apply to orders placed from now on; deadlines of orders already placed never move. */
    saveExpressSettings: oc.input(ExpressSettingsInput).output(ExpressSettings),
    /** What a sample order would be charged for delivery right now, shop by shop. */
    feePreview: oc.input(FeePreviewInput).output(FeePreview),

    riders: oc
      .input(z.object({}).strict())
      .output(z.object({ items: z.array(AdminDeliveryRider), zones: z.array(z.object({ id: Uuid, name: z.string() })) })),
    rider: oc.input(z.object({ id: Uuid }).strict()).output(AdminRiderDetail),
    /** Adds a rider by phone number: an existing account gets the rider role, or a new account is made. They sign in with that phone. */
    inviteRider: oc
      .input(
        z
          .object({
            name: z.string().trim().min(2).max(80),
            phone: z.string().trim().regex(/^(\+91)?[6-9]\d{9}$/, "Enter a 10-digit Indian mobile number"),
            zoneIds: z.array(Uuid).max(20).default([]),
          })
          .strict(),
      )
      .output(z.object({ id: Uuid, created: z.boolean() })),
    updateRider: oc
      .input(z.object({ id: Uuid, active: z.boolean().optional(), zoneIds: z.array(Uuid).max(20).optional(), reason: Reason }).strict())
      .output(AdminDeliveryRider),

    board: oc.input(z.object({}).strict()).output(AssignmentBoard),
    live: oc.input(z.object({}).strict()).output(LiveBoard),
    /** For the dashboard: 1-hour orders not accepted after 5 minutes, 40+ minutes gone without pickup, or late. */
    runningLate: oc.input(z.object({}).strict()).output(z.array(RunningLateRow)),
    /** For the dashboard: today's on-time rate of 1-hour deliveries. */
    onTimeToday: oc.input(z.object({}).strict()).output(OnTimeToday),

    couriers: oc.input(z.object({}).strict()).output(z.array(AdminCourierRow)),
    saveCourier: oc.input(AdminCourierInput).output(AdminCourierRow),
    shipments: oc
      .input(
        z
          .object({
            q: z.string().trim().max(80).optional(),
            carrier: z.enum(SHIPMENT_CARRIERS).optional(),
            courierId: Uuid.optional(),
            kind: z.enum(["forward", "return"]).optional(),
            open: z.boolean().optional(),
            page: z.number().int().min(1).default(1),
            pageSize: z.number().int().min(10).max(100).default(25),
          })
          .strict(),
      )
      .output(
        z.object({
          items: z.array(ShipmentRow),
          total: z.number().int(),
          page: z.number().int(),
          pageSize: z.number().int(),
          couriers: z.array(z.object({ id: Uuid, name: z.string() })),
        }),
      ),
    /** Turns a rider off duty (e.g. they went home with the app on). Logged. */
    setRiderDuty: oc.input(z.object({ id: Uuid, onDuty: z.literal(false), reason: Reason }).strict()).output(Ok),
  },
};
