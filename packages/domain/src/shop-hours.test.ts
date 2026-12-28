import { describe, expect, it } from "vitest";
import { istWeekDay, weekHours } from "./shop-hours";

// Sunday 20 Dec 2026, 20:00 UTC is Monday 21 Dec, 01:30 in Lamka.
const lateSundayUtc = new Date("2026-12-20T20:00:00Z");
// Wednesday 23 Dec 2026, 10:00 IST.
const wednesday = new Date("2026-12-23T04:30:00Z");

describe("shop hours", () => {
  it("uses the day in India, not the server's", () => {
    expect(istWeekDay(lateSundayUtc)).toBe("mon");
    expect(istWeekDay(wednesday)).toBe("wed");
  });

  it("lists the week Monday first with closed days and today marked", () => {
    const rows = weekHours(
      { mon: ["09:00", "19:00"], tue: ["09:00", "19:00"], wed: ["10:00", "18:30"], sun: null },
      wednesday,
    );
    expect(rows?.map((r) => r.label)).toEqual(["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]);
    expect(rows?.[2]).toEqual({
      day: "wed",
      label: "Wed",
      text: "10:00–18:30",
      spoken: "Wednesday, 10:00 to 18:30",
      today: true,
    });
    expect(rows?.[3]).toMatchObject({ text: "Closed", spoken: "Thursday, closed", today: false });
    expect(rows?.[6]).toMatchObject({ day: "sun", text: "Closed" });
    expect(rows?.filter((r) => r.today)).toHaveLength(1);
  });

  it("is null when the shop hasn't set hours", () => {
    expect(weekHours(null)).toBeNull();
    expect(weekHours(undefined)).toBeNull();
  });

  it("defaults to now", () => {
    expect(weekHours({})?.filter((r) => r.today)).toHaveLength(1);
    expect(istWeekDay()).toMatch(/^(mon|tue|wed|thu|fri|sat|sun)$/);
  });
});
