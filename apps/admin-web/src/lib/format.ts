import { ta } from "@toumun/i18n/admin";
import { formatINR } from "@toumun/utils/money";

/** One money format across seller and admin: "₹2,640", or "₹340.50" only when there are paise. */
export const money = (paise: number) => formatINR(paise);

/** ₹1.2L / ₹12,345 — rounded, for headline numbers. */
export function moneyShort(paise: number): string {
  const r = paise / 100;
  if (r >= 1_00_00_000) return `₹${(r / 1_00_00_000).toFixed(2)}Cr`;
  if (r >= 1_00_000) return `₹${(r / 1_00_000).toFixed(r >= 10_00_000 ? 1 : 2)}L`;
  return `₹${Math.round(r).toLocaleString("en-IN")}`;
}

const TZ = "Asia/Kolkata";
const dtf = (o: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("en-IN", { timeZone: TZ, ...o });
const DATE = dtf({ day: "numeric", month: "short", year: "numeric" });
const DATE_SHORT = dtf({ day: "numeric", month: "short" });
const TIME = dtf({ hour: "numeric", minute: "2-digit", hour12: true });

export const date = (iso: string) => DATE.format(new Date(iso));
export const dateShort = (iso: string) => DATE_SHORT.format(new Date(iso));
export const time = (iso: string) => TIME.format(new Date(iso)).toLowerCase();
export const dateTime = (iso: string) => `${DATE_SHORT.format(new Date(iso))}, ${time(iso)}`;

/** "12 min ago", "3 h ago", "Yesterday", or a date. */
export function ago(iso: string, now = Date.now()): string {
  const mins = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60_000));
  if (mins < 1) return ta("admin.time.justNow");
  if (mins < 60) return ta("admin.time.minAgo", { mins });
  if (mins < 60 * 24) return ta("admin.time.hoursAgo", { hours: Math.floor(mins / 60) });
  if (mins < 60 * 48) return ta("admin.time.yesterday");
  return DATE_SHORT.format(new Date(iso));
}

/** +12% / −4% against a previous value; null when there is nothing to compare with. */
export function change(now: number, before: number): { pct: number; text: string } | null {
  if (!before) return null;
  const pct = Math.round(((now - before) / before) * 100);
  return { pct, text: `${pct > 0 ? "+" : pct < 0 ? "−" : ""}${Math.abs(pct)}%` };
}

/** "+91 98000 00101" */
export function phone(p: string | null | undefined): string {
  if (!p) return "—";
  const m = /^\+91(\d{5})(\d{5})$/.exec(p);
  return m ? `+91 ${m[1]} ${m[2]}` : p;
}

export const titleCase = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).replace(/_/g, " ");
