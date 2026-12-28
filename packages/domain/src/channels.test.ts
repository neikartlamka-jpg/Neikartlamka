import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  inQuietHours,
  KIND_RULES,
  NOTIFY_KINDS,
  quietHoursEnd,
  routeNotification,
  SWITCHABLE_CHANNELS,
  topicChannels,
  topicsFor,
  type NotifyPrefs,
  type Reach,
} from "./channels";

const all: Reach = { push: true, whatsapp: true, email: true, sms: true };
const none: Reach = { push: false, whatsapp: false, email: false, sms: false };
// 14:00 IST and 23:30 IST.
const day = new Date("2026-12-20T08:30:00Z");
const night = new Date("2026-12-20T18:00:00Z");

describe("routeNotification", () => {
  it("always writes the in-app list first, then push, WhatsApp, email, SMS", () => {
    const p = routeNotification({ kind: "order_placed", reach: all, now: day });
    expect(p.now).toEqual(["inapp", "push", "whatsapp", "email", "sms"]);
    expect(p.later).toEqual([]);
  });

  it("only writes the in-app list when nothing else reaches the person", () => {
    const p = routeNotification({ kind: "delivery_code", reach: none, now: day });
    expect(p.now).toEqual(["inapp"]);
  });

  it("never sends SMS for plain order updates or stock alerts", () => {
    expect(routeNotification({ kind: "order_update", reach: all, now: day }).now).not.toContain(
      "sms",
    );
    expect(routeNotification({ kind: "stock_alert", reach: all, now: day }).now).toEqual([
      "inapp",
      "push",
      "email",
    ]);
  });

  it("customer SMS for out-for-delivery, delivered and refund waits for WhatsApp when WhatsApp is used", () => {
    for (const kind of ["delivery_code", "order_delivered", "refund"] as const) {
      expect(routeNotification({ kind, reach: all, now: day }).smsWaitsForWhatsApp).toBe(true);
      const noWa = routeNotification({ kind, reach: { ...all, whatsapp: false }, now: day });
      expect(noWa.now).toContain("sms");
      expect(noWa.smsWaitsForWhatsApp).toBe(false);
    }
  });

  it("seller new-order SMS goes out even with WhatsApp (client requirement)", () => {
    const p = routeNotification({ kind: "seller_new_order", reach: all, now: day });
    expect(p.now).toContain("sms");
    expect(p.smsWaitsForWhatsApp).toBe(false);
  });

  it("respects a person's switches for ordinary topics", () => {
    const prefs: NotifyPrefs = { order_updates: { email: false, sms: false } };
    const p = routeNotification({ kind: "order_delivered", reach: all, prefs, now: day });
    expect(p.now).toEqual(["inapp", "push", "whatsapp"]);
  });

  it("critical messages (delivery code, refunds, invoices) ignore switches", () => {
    const off: NotifyPrefs = {
      delivery: { push: false, whatsapp: false, email: false, sms: false },
      payments: { email: false, sms: false },
    };
    expect(
      routeNotification({ kind: "delivery_code", reach: all, prefs: off, now: day }).now,
    ).toEqual(["inapp", "push", "whatsapp", "email", "sms"]);
    expect(routeNotification({ kind: "invoice", reach: all, prefs: off, now: day }).now).toEqual([
      "inapp",
      "email",
    ]);
  });

  it("holds loud channels of quiet kinds until quiet hours end", () => {
    const p = routeNotification({ kind: "stock_alert", reach: all, now: night });
    expect(p.now).toEqual(["inapp", "email"]);
    expect(p.later).toEqual(["push"]);
    // 08:00 IST next day = 02:30 UTC.
    expect(p.resumeAt?.toISOString()).toBe("2026-12-21T02:30:00.000Z");
    expect(
      routeNotification({ kind: "stock_alert", reach: all, now: night, quietHours: null }).later,
    ).toEqual([]);
  });

  it("never holds order messages at night", () => {
    const p = routeNotification({ kind: "delivery_code", reach: all, now: night });
    expect(p.later).toEqual([]);
    expect(routeNotification({ kind: "seller_new_order", reach: all, now: night }).later).toEqual(
      [],
    );
  });

  it("only ever picks channels the kind allows and the person can be reached on", () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...NOTIFY_KINDS),
        fc.record({
          push: fc.boolean(),
          whatsapp: fc.boolean(),
          email: fc.boolean(),
          sms: fc.boolean(),
        }),
        fc.date({ min: new Date("2026-01-01"), max: new Date("2027-12-31"), noInvalidDate: true }),
        (kind, reach, now) => {
          const p = routeNotification({ kind, reach, now });
          const picked = [...p.now, ...p.later];
          expect(picked[0]).toBe("inapp");
          expect(new Set(picked).size).toBe(picked.length);
          for (const c of picked) {
            if (c === "inapp") continue;
            expect(reach[c]).toBe(true);
            expect(KIND_RULES[kind].channels).toContain(c);
          }
          if (KIND_RULES[kind].sms === "never") expect(picked).not.toContain("sms");
        },
      ),
    );
  });
});

describe("quiet hours", () => {
  it("wraps midnight in IST", () => {
    expect(inQuietHours(day)).toBe(false);
    expect(inQuietHours(night)).toBe(true);
    expect(inQuietHours(new Date("2026-12-20T01:00:00Z"))).toBe(true); // 06:30 IST
    expect(inQuietHours(new Date("2026-12-20T02:30:00Z"))).toBe(false); // 08:00 IST
  });

  it("ends at the next 08:00 IST", () => {
    expect(quietHoursEnd(new Date("2026-12-20T01:00:00Z")).toISOString()).toBe(
      "2026-12-20T02:30:00.000Z",
    );
  });
});

describe("settings grid", () => {
  it("lists customer and seller topics with their channels", () => {
    expect(topicsFor("customer")).toEqual(["order_updates", "delivery", "payments", "alerts"]);
    expect(topicsFor("seller")).toEqual([
      "seller_orders",
      "seller_stock",
      "seller_account",
      "seller_payouts",
    ]);
    expect(topicChannels("alerts")).toEqual(["push", "email"]);
    expect(topicChannels("order_updates")).toEqual([...SWITCHABLE_CHANNELS]);
  });
});
