/**
 * Masking personal data for staff screens and the audit log (phase2plan.md 2: "phone numbers, addresses, PAN and
 * bank details are masked by default"). Full values are only shown through admin.reveal, which is logged.
 */

const DOT = "•";

/** "+919812345678" → "••••••5678" (last 4 digits only). */
export function maskPhone(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, "");
  if (digits.length < 4) return DOT.repeat(4);
  return `${DOT.repeat(6)}${digits.slice(-4)}`;
}

/** "ruth.l@gmail.com" → "r•••@gmail.com". Placeholder addresses of phone-only accounts read as null. */
export function maskEmail(email: string | null | undefined): string | null {
  if (!email || isPlaceholderEmail(email)) return null;
  const at = email.lastIndexOf("@");
  if (at < 1) return DOT.repeat(4);
  return `${email[0]}${DOT.repeat(3)}${email.slice(at)}`;
}

/** Phone-only accounts get a made-up address (…@phone.toumunbazaar.local, …invalid); it isn't a real email. */
export const isPlaceholderEmail = (email: string) => /\.(local|invalid)$/i.test(email);

/** Anything else (PAN, account number, UPI id, IMEI, an address line): "••••1234", or "••••" when short. */
export function maskTail(value: string): string {
  const v = value.trim();
  return v.length > 6 ? `${DOT.repeat(4)}${v.slice(-4)}` : DOT.repeat(4);
}

/** Key words that mark a field as personal (matched against the key's camelCase / snake_case parts). */
const PII_WORDS = new Set([
  "phone",
  "mobile",
  "whatsapp",
  "email",
  "pan",
  "account",
  "acct",
  "ifsc",
  "upi",
  "aadhaar",
  "line1",
  "line2",
  "address",
  "landmark",
  "imei",
  "otp",
  "password",
  "token",
  "secret",
]);
/** Keys that look personal by their words but are not. */
const SAFE_KEYS = new Set(["accountType", "account_type", "panLast4", "pan_last4", "accountLast4", "account_last4"]);

const words = (key: string) =>
  key
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

export const isPiiKey = (key: string) => !SAFE_KEYS.has(key) && words(key).some((w) => PII_WORDS.has(w));

function maskValue(key: string, value: unknown): unknown {
  if (value === null || value === undefined || typeof value === "boolean") return value;
  if (typeof value === "string") {
    const w = words(key);
    if (w.includes("email")) return maskEmail(value) ?? value.replace(/./g, DOT).slice(0, 4);
    if (w.some((x) => x === "phone" || x === "mobile" || x === "whatsapp")) return maskPhone(value);
    return maskTail(value);
  }
  if (typeof value === "number") return DOT.repeat(4);
  // An address object, or a list of phones: mask every leaf.
  if (Array.isArray(value)) return value.map((v) => maskValue(key, v));
  if (typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, maskValue(key, v)]));
  return value;
}

/** A copy of `value` with every personal field masked, at any depth. Safe on anything JSON can hold. */
export function maskPii<T>(value: T): T {
  if (Array.isArray(value)) return value.map((v) => maskPii(v)) as T;
  if (value && typeof value === "object" && !(value instanceof Date)) {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, isPiiKey(k) ? maskValue(k, v) : maskPii(v)]),
    ) as T;
  }
  return value;
}
