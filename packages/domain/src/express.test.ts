import { describe, expect, it } from "vitest";
import {
  DEFAULT_EXPRESS_CONFIG,
  deliveredLate,
  expressClock,
  expressConfigFrom,
  expressDeadlines,
  expressEligible,
  expressWindowOpen,
  insideDeliveryHours,
  istDayOfWeek,
  type ExpressConfig,
} from "./delivery";

/** One-hour delivery settings, the clock and lateness (phase2plan.md 4.11 and section 7). */

const ist = (hhmm: string, day = "2026-12-17") => new Date(`${day}T${hhmm}:00+05:30`); // a Thursday
const MIN = 60_000;
const ok = { localityIsExpress: true, storeOpen: true, prepMinutes: 15, ridersOnDuty: 1, now: ist("10:00") };

describe("one-hour settings", () => {
  it("fall back to the defaults for missing or broken values", () => {
    expect(expressConfigFrom(null)).toEqual(DEFAULT_EXPRESS_CONFIG);
    expect(expressConfigFrom({ acceptMinutes: "x", hours: [1, 2] })).toEqual(DEFAULT_EXPRESS_CONFIG);
    expect(expressConfigFrom({ acceptMinutes: 7 }).acceptMinutes).toBe(7);
  });

  it("reads the weekday in IST, not the server's zone", () => {
    expect(istDayOfWeek(ist("10:00"))).toBe(4);
    // 23:30 UTC on Wednesday is already Thursday morning in IST.
    expect(istDayOfWeek(new Date("2026-12-16T23:30:00Z"))).toBe(4);
  });

  it("deadlines are minutes after placement from the settings", () => {
    expect(expressDeadlines(DEFAULT_EXPRESS_CONFIG)).toMatchObject({ acceptMinutes: 5, packByMinute: 20, promiseMinutes: 60 });
    expect(expressDeadlines({ ...DEFAULT_EXPRESS_CONFIG, acceptMinutes: 8, packMinutes: 20 })).toMatchObject({ acceptMinutes: 8, packByMinute: 28 });
  });
});

describe("“within 1 hour” is only offered when it can be kept", () => {
  it("is offered inside hours with an open shop, a rider and a short preparation", () => {
    expect(expressEligible(ok)).toBe(true);
  });

  it("is hidden when the shop is closed, outside town, with no rider or a long preparation", () => {
    expect(expressEligible({ ...ok, storeOpen: false })).toBe(false);
    expect(expressEligible({ ...ok, localityIsExpress: false })).toBe(false);
    expect(expressEligible({ ...ok, ridersOnDuty: 0 })).toBe(false);
    expect(expressEligible({ ...ok, prepMinutes: 21 })).toBe(false);
    expect(expressEligible({ ...ok, prepMinutes: 25, config: { ...DEFAULT_EXPRESS_CONFIG, maxPrepMinutes: 30 } })).toBe(true);
  });

  it("is hidden outside hours, on a closed day, after the last order time, and when the hour would end after closing", () => {
    expect(expressEligible({ ...ok, now: ist("07:59") })).toBe(false);
    expect(expressEligible({ ...ok, now: ist("18:30") })).toBe(true);
    expect(expressEligible({ ...ok, now: ist("18:31") })).toBe(false); // 18:31 + 60 > 19:30
    const closedThursday: ExpressConfig = { ...DEFAULT_EXPRESS_CONFIG, hours: DEFAULT_EXPRESS_CONFIG.hours.map((h, i) => (i === 4 ? { ...h, open: false } : h)) };
    expect(expressEligible({ ...ok, config: closedThursday })).toBe(false);
    expect(insideDeliveryHours(closedThursday, ist("10:00"))).toBe(false);
    const lastOrder: ExpressConfig = { ...DEFAULT_EXPRESS_CONFIG, lastOrderMin: 17 * 60 };
    expect(expressWindowOpen(lastOrder, ist("17:00"))).toBe(true);
    expect(expressWindowOpen(lastOrder, ist("17:01"))).toBe(false);
  });
});

describe("the clock and lateness", () => {
  const placedAt = ist("10:00");
  const promisedBy = new Date(placedAt.getTime() + 60 * MIN);

  it("is on track, then at risk after 40 minutes, then late after 60", () => {
    expect(expressClock({ placedAt, promisedBy }, new Date(placedAt.getTime() + 39 * MIN)).state).toBe("on_track");
    expect(expressClock({ placedAt, promisedBy }, new Date(placedAt.getTime() + 40 * MIN)).state).toBe("at_risk");
    expect(expressClock({ placedAt, promisedBy }, new Date(placedAt.getTime() + 60 * MIN)).state).toBe("at_risk");
    const late = expressClock({ placedAt, promisedBy }, new Date(placedAt.getTime() + 61 * MIN));
    expect(late).toMatchObject({ state: "late", minutesGone: 61, minutesLeft: -1 });
  });

  it("delivered at minute 60 is on time; at minute 61 it is late", () => {
    expect(deliveredLate(new Date(placedAt.getTime() + 60 * MIN), promisedBy)).toBe(false);
    expect(deliveredLate(new Date(placedAt.getTime() + 61 * MIN), promisedBy)).toBe(true);
  });
});
