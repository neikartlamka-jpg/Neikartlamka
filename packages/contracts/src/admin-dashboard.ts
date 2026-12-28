import { oc } from "@orpc/contract";
import { ORDER_STATUSES } from "@toumun/domain";
import { z } from "zod";
import { Paise, Uuid } from "./common";
import { RunningLateRow, OnTimeToday } from "./admin-delivery";

/**
 * The dashboard (phase2plan.md 4.1): one call with everything the signed-in staff member's role may see. Sections
 * the role can't see come back null / empty, so a support agent never receives sales totals and a catalogue manager
 * never receives order data. Money is paise; days are India days.
 */

const Day = z.object({
  orders: z.number().int(),
  /** Everything customers paid for goods and delivery (GMV), cancelled and refused orders left out. */
  gmvPaise: Paise,
  aovPaise: Paise,
  newCustomers: z.number().int(),
  /** Shops with at least one order that day. */
  activeSellers: z.number().int(),
  /** Commission earned plus own-store sales. */
  revenuePaise: Paise,
});

export const DASHBOARD_EXCEPTIONS = [
  "kycWaiting",
  "pastSellerSla",
  "failedDeliveries",
  "returnsWaiting",
  "disputesPastSla",
  "failedPayouts",
  "reconciliation",
  "lowStockBestsellers",
  "grievancesNearDeadline",
] as const;
export type DashboardExceptionKey = (typeof DASHBOARD_EXCEPTIONS)[number];

export const DashboardException = z.object({
  key: z.enum(DASHBOARD_EXCEPTIONS),
  count: z.number().int(),
  /** The oldest item's time, so "waiting since 9:40 am" can be shown. */
  oldestAt: z.string().nullable(),
  href: z.string(),
});
export type DashboardException = z.infer<typeof DashboardException>;

export const DashboardFeedRow = z.object({
  orderId: Uuid,
  orderNo: z.string(),
  placedAt: z.string(),
  totalPaise: Paise,
  paymentMethod: z.enum(["online", "cod"]),
  shops: z.array(z.string()),
  locality: z.string(),
  status: z.enum(ORDER_STATUSES),
  express: z.boolean(),
});
export type DashboardFeedRow = z.infer<typeof DashboardFeedRow>;

export const DashboardSummary = z.object({
  /** "owner" sees everything; the others see their own work first. */
  focus: z.enum(["owner", "support", "finance", "catalog", "other"]),
  generatedAt: z.string(),
  /** Today so far, and the same weekday last week up to the same time. Null without reports.view. */
  today: Day.nullable(),
  lastWeek: Day.nullable(),
  /** Today's 1-hour deliveries (null without orders.view). */
  onTime: OnTimeToday.nullable(),
  /** Top of the exceptions queue (orders.view). */
  runningLate: z.array(RunningLateRow),
  exceptions: z.array(DashboardException),
  /** Orders and GMV per day for the last 30 days (reports.view). */
  trend: z.array(z.object({ date: z.string(), orders: z.number().int(), gmvPaise: Paise })),
  /** The latest sales, newest first (orders.view). */
  feed: z.array(DashboardFeedRow),
  support: z
    .object({
      complaintsWaiting: z.number().int(),
      complaintsOverdue: z.number().int(),
      returnsWaiting: z.number().int(),
      refundsWaiting: z.number().int(),
      refundsWaitingPaise: Paise,
      cancelRequests: z.number().int(),
    })
    .nullable(),
  finance: z
    .object({
      /** Delivered orders past their return window, not yet in a payout. */
      payoutsDuePaise: Paise,
      payoutsDueShops: z.number().int(),
      nextPayoutDate: z.string(),
      reconciliationOpen: z.number().int(),
      reconciliationPaise: Paise,
      /** Cash riders collected and haven't deposited yet. */
      codWithRidersPaise: Paise,
      codWithRidersCount: z.number().int(),
      approvalsWaiting: z.number().int(),
    })
    .nullable(),
  catalog: z
    .object({
      productsNew: z.number().int(),
      productEdits: z.number().int(),
      ownStoreLow: z.number().int(),
      ownStoreOut: z.number().int(),
      promotionsWaiting: z.number().int(),
    })
    .nullable(),
});
export type DashboardSummary = z.infer<typeof DashboardSummary>;

export const adminDashboardContract = {
  dashboard: {
    summary: oc.input(z.object({}).strict()).output(DashboardSummary),
  },
};
