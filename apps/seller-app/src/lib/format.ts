import { formatRelativeDay } from "@toumun/utils/date";
import { ts } from "@toumun/i18n/seller";

/** "5 min ago", "2 hr ago", otherwise falls back to a relative-day timestamp. */
export function ago(value: string): string {
  const mins = Math.round((Date.now() - new Date(value).getTime()) / 60_000);
  if (mins < 1) return ts("seller.common.justNow");
  if (mins < 60) return ts("seller.common.minutesAgo", { minutes: mins });
  const hours = Math.round(mins / 60);
  if (hours < 24) return ts("seller.shell.hoursAgoHr", { hours });
  return formatRelativeDay(value);
}
