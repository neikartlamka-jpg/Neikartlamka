/**
 * Plain constants (labels, lists, limits) shared by the API and the apps.
 *
 * No zod here: browser code imports `@toumun/contracts/constants` so a label doesn't pull every schema
 * (and zod itself) into the page. The package entry re-exports all of it, so server imports are unchanged.
 */
import type { LegalInput } from "./seller";

// from onboarding.ts

export const BUSINESS_TYPES = [
  "individual",
  "proprietorship",
  "partnership",
  "llp",
  "company",
] as const;

export const KYC_DOC_TYPES = [
  "pan",
  "gst_certificate",
  "shop_photo",
  "owner_photo",
  "address_proof",
  "fssai",
] as const;

/** Papers every shop must send before review. The rest are optional. */
export const REQUIRED_KYC_DOCS = [
  "pan",
  "shop_photo",
  "address_proof",
] as const satisfies readonly (typeof KYC_DOC_TYPES)[number][];

export const WEEK_DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;

/** Phase 1 serves one district: shops are in Churachandpur, Manipur (phase1plan.md 8.1). Shown read-only. */
export const SELLER_DISTRICT = "Churachandpur";

export const SELLER_STATE = "Manipur";

// from seller.ts

export const PRODUCT_CONDITIONS = ["like_new", "good", "fair", "for_parts"] as const;

export const CONDITION_LABEL: Record<(typeof PRODUCT_CONDITIONS)[number], string> = {
  like_new: "Like new",
  good: "Good",
  fair: "Fair",
  for_parts: "For parts or repair",
};

/** A 15-digit IMEI passes the Luhn check (the last digit is a check digit). */
export function isValidImei(imei: string): boolean {
  if (!/^\d{15}$/.test(imei)) return false;
  let sum = 0;
  for (let i = 0; i < 15; i++) {
    let d = Number(imei[14 - i]);
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return sum % 10 === 0;
}

/**
 * Specification rows, stored as products.attrs. The keys sellers pick from match apps/web lib/spec-labels.ts,
 * so the customer page shows "Material", "Shelf life"; a seller's own row keeps the label they typed.
 */
export const SPEC_SUGGESTIONS = [
  { key: "material", label: "Material" },
  { key: "fabric", label: "Fabric" },
  { key: "colour", label: "Colour" },
  { key: "size", label: "Size" },
  { key: "dimensions", label: "Dimensions" },
  { key: "capacity", label: "Capacity" },
  { key: "warranty", label: "Warranty" },
  { key: "ram", label: "RAM" },
  { key: "storage", label: "Storage" },
  { key: "ingredients", label: "Ingredients" },
  { key: "shelfLife", label: "Shelf life" },
  { key: "fssai", label: "FSSAI licence" },
] as const;

export const LEGAL_FIELDS: { key: keyof LegalInput; label: string; hint: string }[] = [
  {
    key: "manufacturer",
    label: "Manufacturer",
    hint: "Name and address of the maker, as printed on the pack.",
  },
  { key: "packer", label: "Packed by", hint: "If someone else packed it. Name and address." },
  { key: "importer", label: "Importer", hint: "For imported goods. Name and address." },
  { key: "netQuantity", label: "Net quantity", hint: "For example: 500 g, 1 litre, 6 pieces." },
  { key: "mfgMonthYear", label: "Month and year of manufacture", hint: "For example: Nov 2026." },
  { key: "bestBefore", label: "Best before", hint: "For example: 9 months from manufacture." },
  { key: "consumerCare", label: "Consumer care", hint: "Phone or email for complaints." },
];

export const MAX_DELIVERY_ATTEMPTS = 3;

// from reviews.ts

export const REVIEW_REPORT_REASONS = [
  "abusive",
  "spam",
  "off_topic",
  "personal_info",
  "fake",
  "other",
] as const;

/** Plain labels for the report form and the admin queue. */
export const REVIEW_REPORT_REASON_LABEL: Record<(typeof REVIEW_REPORT_REASONS)[number], string> = {
  abusive: "Abusive or hateful",
  spam: "Spam or advertising",
  off_topic: "Not about this product",
  personal_info: "Shares someone's personal details",
  fake: "Looks fake or paid for",
  other: "Something else",
};

// from staff.ts

/** Shop staff roles (plan.md: "Seller staff, scoped by owner"). Matches packages/db SELLER_ROLES. */
export const SELLER_ROLES = ["owner", "manager", "packer", "catalog"] as const;

/** Roles the owner can give to someone else. There is one owner per shop. */
export const STAFF_ROLES = ["manager", "packer", "catalog"] as const;

export const ROLE_LABEL: Record<(typeof SELLER_ROLES)[number], string> = {
  owner: "Owner",
  manager: "Manager",
  packer: "Packer",
  catalog: "Catalogue",
};

export const ROLE_HINT: Record<(typeof SELLER_ROLES)[number], string> = {
  owner: "Everything, including payouts and staff",
  manager: "Everything except payouts, bank details and staff",
  packer: "Orders and packing only. No earnings or bank details",
  catalog: "Products, stock, reviews and offers",
};

// from account.ts

export const TICKET_TOPICS = [
  "order",
  "payment",
  "refund",
  "delivery",
  "product",
  "account",
  "website",
  "other",
] as const;

export const TICKET_TOPIC_LABEL: Record<(typeof TICKET_TOPICS)[number], string> = {
  order: "An order",
  payment: "A payment",
  refund: "A refund or return",
  delivery: "Delivery",
  product: "A product or shop",
  account: "My account",
  website: "The website or app isn't working",
  other: "Something else",
};
