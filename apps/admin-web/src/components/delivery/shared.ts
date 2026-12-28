/** Small formatters shared by the delivery screens (client and server safe). */

/** "1,250.50" / "₹ 40" → paise; NaN when it isn't a number. */
export const rupeesToPaise = (v: unknown) => {
  const s = String(v ?? "").replace(/[,₹\s]/g, "");
  if (!s) return NaN;
  return Math.round(Number(s) * 100);
};
export const paiseToRupees = (p: number | null | undefined) => (p == null ? "" : String(p / 100));

/** IST minutes from midnight ↔ "HH:MM" for <input type="time">. */
export const minToHHMM = (m: number) => {
  const c = Math.max(0, Math.min(24 * 60 - 1, m));
  return `${String(Math.floor(c / 60)).padStart(2, "0")}:${String(c % 60).padStart(2, "0")}`;
};
export const hhmmToMin = (s: string) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(s.trim());
  return m ? Number(m[1]) * 60 + Number(m[2]) : NaN;
};

/** "8:00 am", "7:30 pm" from IST minutes. */
export function clock12(m: number): string {
  const h = Math.floor(m / 60) % 24;
  const mm = String(m % 60).padStart(2, "0");
  return `${h % 12 === 0 ? 12 : h % 12}:${mm} ${h < 12 ? "am" : "pm"}`;
}

/** Value for <input type="datetime-local"> in the browser's zone, from an ISO time. */
export function isoToLocalInput(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** Indian mobile number as typed → +91XXXXXXXXXX, or null. */
export function indianMobile(v: string): string | null {
  const digits = v.replace(/[^\d+]/g, "").replace(/^\+?91(?=\d{10}$)/, "");
  return /^[6-9]\d{9}$/.test(digits) ? `+91${digits}` : null;
}
