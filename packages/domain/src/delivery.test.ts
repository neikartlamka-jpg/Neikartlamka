import { describe, expect, it } from "vitest";
import {
  deliveryEstimate,
  DELIVERY_SLOT_MINUTES,
  expressEligible,
  firstDeliverySlot,
  hourRangeLabel,
  madeToOrderLeadDays,
  MAX_MADE_TO_ORDER_DAYS,
  RIDER_HOURS,
} from "./delivery";
import { SELLER_CHAT_DAYS_AFTER_DELIVERY, sellerCanChatCustomer } from "./order-state";

const ist = (hhmm: string, day = "2026-12-17") => new Date(`${day}T${hhmm}:00+05:30`);
const DAY = 86_400_000;

describe("outside delivery hours (CW6)", () => {
  it("labels hour ranges plainly", () => {
    expect(hourRangeLabel(8 * 60, 9 * 60)).toBe("8–9 am");
    expect(hourRangeLabel(11 * 60, 12 * 60)).toBe("11 am–12 pm");
    expect(hourRangeLabel(12 * 60, 13 * 60)).toBe("12–1 pm");
    expect(hourRangeLabel(8 * 60 + 30, 9 * 60 + 30)).toBe("8:30–9:30 am");
  });

  it("promises the first delivery hour, from the one delivery-hours constant", () => {
    expect(RIDER_HOURS.startMin).toBe(8 * 60);
    expect(DELIVERY_SLOT_MINUTES).toBe(60);
    expect(firstDeliverySlot(40)).toEqual({ fromMin: 480, toMin: 540, label: "8–9 am" });
  });

  it("after the last slot: tomorrow, 8–9 am", () => {
    const e = deliveryEstimate({ prepMinutes: 15, distanceM: 1200, now: ist("19:05") });
    expect(e).toMatchObject({ kind: "tomorrow", short: "Tomorrow, 8–9 am", minMinutes: null });
    expect(e.long).toBe("Tomorrow, 8–9 am, in the first delivery hour");
    expect(deliveryEstimate({ prepMinutes: 15, distanceM: 1200, now: ist("23:50") }).short).toBe("Tomorrow, 8–9 am");
  });

  it("before riders start (after midnight): today, 8–9 am", () => {
    const e = deliveryEstimate({ prepMinutes: 15, distanceM: 1200, now: ist("00:30") });
    expect(e).toMatchObject({ kind: "today", short: "Today, 8–9 am" });
  });

  it("a slow shop gets the first whole hour it can keep, never an earlier one", () => {
    // 60 min preparation + 3 km: 80–90 minutes after riders start.
    const e = deliveryEstimate({ prepMinutes: 60, distanceM: 3000, now: ist("20:00") });
    expect(e.short).toBe("Tomorrow, 9–10 am");
    expect(e.long).toBe("Tomorrow, 9–10 am");
  });

  it("never says 'by 1 pm' or 'by 10 am' any more", () => {
    for (const t of ["00:10", "06:00", "07:59", "19:25", "19:30", "22:00"]) {
      const e = deliveryEstimate({ prepMinutes: 10, distanceM: 500, now: ist(t) });
      expect(e.short).not.toMatch(/by \d/);
    }
  });
});

describe("made-to-order items (CW5)", () => {
  it("show their own time, never today or a minute range", () => {
    for (const t of ["06:00", "10:00", "19:25"]) {
      const e = deliveryEstimate({ prepMinutes: 10, distanceM: 500, now: ist(t), madeToOrderDays: 12 });
      expect(e).toEqual({
        kind: "made_to_order",
        minMinutes: null,
        maxMinutes: null,
        readyInDays: 12,
        short: "Ready in 12 days",
        long: "Made to order: ready in 12 days, then delivered",
      });
    }
    expect(deliveryEstimate({ prepMinutes: 10, distanceM: 500, madeToOrderDays: 1 }).short).toBe("Ready in 1 day");
  });

  it("treat null, zero and nonsense as in stock, and cap the lead time", () => {
    expect(madeToOrderLeadDays(null)).toBeNull();
    expect(madeToOrderLeadDays(0)).toBeNull();
    expect(madeToOrderLeadDays(2.5)).toBeNull();
    expect(madeToOrderLeadDays(500)).toBe(MAX_MADE_TO_ORDER_DAYS);
    expect(deliveryEstimate({ prepMinutes: 10, distanceM: 2000, now: ist("10:00"), madeToOrderDays: null }).short).toBe(
      "30–40 min",
    );
  });

  it("are never offered 1-hour delivery", () => {
    const ok = { localityIsExpress: true, storeOpen: true, prepMinutes: 15, ridersOnDuty: 1, now: ist("10:00") };
    expect(expressEligible(ok)).toBe(true);
    expect(expressEligible({ ...ok, madeToOrderDays: null })).toBe(true);
    expect(expressEligible({ ...ok, madeToOrderDays: 3 })).toBe(false);
  });
});

describe("seller's WhatsApp chat with the customer (CW8)", () => {
  const delivered = ist("12:00", "2026-12-10");

  it("is open while the order is active", () => {
    for (const status of ["accepted", "packed", "ready_for_pickup", "out_for_delivery", "delivery_failed"] as const)
      expect(sellerCanChatCustomer({ status, deliveredAt: null })).toBe(true);
  });

  it("stays open for 7 days after delivery, then closes", () => {
    expect(SELLER_CHAT_DAYS_AFTER_DELIVERY).toBe(7);
    const at = (ms: number) => new Date(delivered.getTime() + ms);
    expect(sellerCanChatCustomer({ status: "delivered", deliveredAt: delivered, now: at(DAY) })).toBe(true);
    expect(sellerCanChatCustomer({ status: "delivered", deliveredAt: delivered, now: at(7 * DAY) })).toBe(true);
    expect(sellerCanChatCustomer({ status: "delivered", deliveredAt: delivered, now: at(7 * DAY + 60_000) })).toBe(false);
    // A return started after delivery keeps the same window.
    expect(sellerCanChatCustomer({ status: "return_requested", deliveredAt: delivered, now: at(3 * DAY) })).toBe(true);
    expect(sellerCanChatCustomer({ status: "refunded", deliveredAt: delivered, now: at(8 * DAY) })).toBe(false);
  });

  it("is never open for new, cancelled, rejected or returned-to-shop orders", () => {
    for (const status of ["payment_pending", "confirmed", "cancelled", "rejected", "rto_initiated", "rto_delivered"] as const)
      expect(sellerCanChatCustomer({ status, deliveredAt: null, now: delivered })).toBe(false);
    // Even with a delivery time on record, a cancelled order stays closed.
    expect(sellerCanChatCustomer({ status: "cancelled", deliveredAt: delivered, now: delivered })).toBe(false);
  });
});
