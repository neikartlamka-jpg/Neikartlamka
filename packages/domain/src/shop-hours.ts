/**
 * A shop's opening hours as the shop page shows them (phase1plan.md Shop: hours): one row per day,
 * Monday first, "09:00–19:00" or "Closed", with today (IST) marked. Same data and wording on the website
 * and in the apps. `hours` is the stores.opening_hours record: { mon: ["09:00", "19:00"], sun: null, … }.
 */
export const WEEK_DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export type WeekDay = (typeof WEEK_DAYS)[number];

export const WEEK_DAY_LABEL: Record<WeekDay, string> = {
  mon: "Mon",
  tue: "Tue",
  wed: "Wed",
  thu: "Thu",
  fri: "Fri",
  sat: "Sat",
  sun: "Sun",
};

const WEEK_DAY_NAME: Record<WeekDay, string> = {
  mon: "Monday",
  tue: "Tuesday",
  wed: "Wednesday",
  thu: "Thursday",
  fri: "Friday",
  sat: "Saturday",
  sun: "Sunday",
};

export type OpeningHours = Record<string, readonly [string, string] | null> | null | undefined;

export interface HoursRow {
  day: WeekDay;
  /** "Mon". */
  label: string;
  /** "09:00–19:00" or "Closed". */
  text: string;
  /** For screen readers: "Monday, 09:00 to 19:00" or "Monday, closed". */
  spoken: string;
  /** Today in Lamka (IST). */
  today: boolean;
}

const istDay = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", weekday: "short" });

/** Today's day key in India time. */
export function istWeekDay(now: Date = new Date()): WeekDay {
  const key = istDay.format(now).slice(0, 3).toLowerCase();
  return (WEEK_DAYS as readonly string[]).includes(key) ? (key as WeekDay) : "mon";
}

/** One row per day, Monday first; null when the shop hasn't set its hours. */
export function weekHours(hours: OpeningHours, now: Date = new Date()): HoursRow[] | null {
  if (!hours) return null;
  const today = istWeekDay(now);
  return WEEK_DAYS.map((day) => {
    const h = hours[day];
    const open = Array.isArray(h) && h.length === 2 ? h : null;
    return {
      day,
      label: WEEK_DAY_LABEL[day],
      text: open ? `${open[0]}–${open[1]}` : "Closed",
      spoken: open
        ? `${WEEK_DAY_NAME[day]}, ${open[0]} to ${open[1]}`
        : `${WEEK_DAY_NAME[day]}, closed`,
      today: day === today,
    };
  });
}
