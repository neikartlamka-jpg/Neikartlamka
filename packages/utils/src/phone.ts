/** Indian mobile numbers only (+91, 10 digits starting 6–9). Stored as E.164. */
const INDIAN_MOBILE = /^[6-9]\d{9}$/;

export function normalizeIndianMobile(input: string): string | null {
  const digits = input.replace(/\D/g, "");
  const local = digits.length === 12 && digits.startsWith("91") ? digits.slice(2) : digits;
  const trimmed = local.length === 11 && local.startsWith("0") ? local.slice(1) : local;
  return INDIAN_MOBILE.test(trimmed) ? `+91${trimmed}` : null;
}

export function isIndianMobile(input: string): boolean {
  return normalizeIndianMobile(input) !== null;
}

/** "+91 98765 43210" */
export function formatPhone(e164: string): string {
  const local = e164.replace(/^\+91/, "");
  return `+91 ${local.slice(0, 5)} ${local.slice(5)}`;
}

/** "+91 ••••• •3210" for masked display in admin and receipts. */
export function maskPhone(e164: string): string {
  const local = e164.replace(/^\+91/, "");
  return `+91 ••••• •${local.slice(-4)}`;
}

/** A wa.me chat link for an Indian mobile, with a prefilled message. Null if the number isn't a mobile. */
export function whatsappLink(phone: string, text?: string): string | null {
  const e164 = normalizeIndianMobile(phone);
  if (!e164) return null;
  return `https://wa.me/${e164.slice(1)}${text ? `?text=${encodeURIComponent(text)}` : ""}`;
}
