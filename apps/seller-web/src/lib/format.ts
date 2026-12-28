import { formatINR } from "@toumun/utils/money";
import { ts } from "@toumun/i18n/seller";

/** One money format across seller and admin: "₹2,640", or "₹340.50" only when there are paise. */
export const money = (paise: number) => formatINR(paise);

/** "12 min ago", "3 h ago", or a date for anything older than a day. */
export function ago(iso: string, now = Date.now()): string {
  const mins = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60_000));
  if (mins < 1) return ts("seller.common.justNow");
  if (mins < 60) return ts("seller.common.minutesAgo", { minutes: mins });
  if (mins < 60 * 24) return ts("seller.common.hoursAgo", { hours: Math.floor(mins / 60) });
  return new Intl.DateTimeFormat("en-IN", {
    day: "numeric",
    month: "short",
    timeZone: "Asia/Kolkata",
  }).format(new Date(iso));
}

export const km = (m: number) => `${(m / 1000).toFixed(m % 1000 === 0 ? 0 : 1)} km`;

/** "+91 98000 00101" for Indian mobiles; anything else as given. */
export function phone(p: string | null | undefined): string {
  if (!p) return "";
  const m = /^\+91(\d{5})(\d{5})$/.exec(p);
  return m ? `+91 ${m[1]} ${m[2]}` : p;
}
