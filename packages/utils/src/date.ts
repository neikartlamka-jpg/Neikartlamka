/** All user-facing dates are shown in India Standard Time. */
export const IST = "Asia/Kolkata";

const dateFmt = new Intl.DateTimeFormat("en-IN", { timeZone: IST, day: "numeric", month: "short", year: "numeric" });
const timeFmt = new Intl.DateTimeFormat("en-IN", { timeZone: IST, hour: "numeric", minute: "2-digit", hour12: true });
const dayFmt = new Intl.DateTimeFormat("en-IN", { timeZone: IST, weekday: "short", day: "numeric", month: "short" });

export const formatDate = (d: Date | string): string => dateFmt.format(new Date(d));
export const formatTime = (d: Date | string): string => timeFmt.format(new Date(d)).toLowerCase();
export const formatDay = (d: Date | string): string => dayFmt.format(new Date(d));
export const formatDateTime = (d: Date | string): string => `${formatDate(d)}, ${formatTime(d)}`;
const dayMonthFmt = new Intl.DateTimeFormat("en-IN", { timeZone: IST, day: "numeric", month: "short" });
/**
 * "25 Dec, 6:36 pm" and "Fri, 25 Dec, 6:36 pm". The same text on the server and in every browser: Node and browsers
 * disagree on "PM"/"pm" for en-IN, which breaks hydration, so am/pm always comes from formatTime (lower case).
 */
export const formatDayTime = (d: Date | string): string => `${dayMonthFmt.format(new Date(d))}, ${formatTime(d)}`;
export const formatWeekdayTime = (d: Date | string): string => `${formatDay(d)}, ${formatTime(d)}`;

/** "Today, 4:30 pm", "Yesterday, 9:05 am", otherwise "12 Dec 2026, 4:30 pm". */
export function formatRelativeDay(d: Date | string, now: Date = new Date()): string {
  const key = (x: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: IST }).format(x);
  const date = new Date(d);
  const yesterday = new Date(now.getTime() - 86_400_000);
  if (key(date) === key(now)) return `Today, ${formatTime(date)}`;
  if (key(date) === key(yesterday)) return `Yesterday, ${formatTime(date)}`;
  return formatDateTime(date);
}

/** Financial year label used in invoice numbering: 1 Apr – 31 Mar. "2026-27". */
export function financialYear(d: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: IST, year: "numeric", month: "numeric" }).formatToParts(d);
  const year = Number(parts.find((p) => p.type === "year")?.value);
  const month = Number(parts.find((p) => p.type === "month")?.value);
  const start = month >= 4 ? year : year - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, "0")}`;
}
