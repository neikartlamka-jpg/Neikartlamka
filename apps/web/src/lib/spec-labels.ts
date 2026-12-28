import type { Locale, MessageKey, Translate } from "@toumun/i18n";
import { specLabel } from "@toumun/utils/spec-labels";

/** Specification keys as people say them ("bestBefore" → "Best before"); shared with the apps. */
export { specLabel };

/** Common keys in the page's language; English (and unknown keys) as the shared helper says them. */
const KEYS: Record<string, MessageKey> = {
  netquantity: "web.spec.netquantity",
  netweight: "web.spec.netweight",
  material: "web.spec.material",
  origin: "web.spec.origin",
  fabric: "web.spec.fabric",
  warranty: "web.spec.warranty",
  capacity: "web.spec.capacity",
  bestbefore: "web.spec.bestbefore",
  usebefore: "web.spec.usebefore",
  expiry: "web.spec.expiry",
  mfgdate: "web.spec.mfgdate",
  manufacturer: "web.spec.manufacturer",
  packedby: "web.spec.packedby",
  importer: "web.spec.importer",
  customercare: "web.spec.customercare",
  mfgmonthyear: "web.spec.mfgmonthyear",
  shelflife: "web.spec.shelflife",
  ingredients: "web.spec.ingredients",
  dimensions: "web.spec.dimensions",
  colour: "web.spec.colour",
  size: "web.spec.size",
  storage: "web.spec.storage",
  weight: "web.spec.netquantity",
  expirydate: "web.spec.expiry",
  manufacturedate: "web.spec.mfgdate",
  packer: "web.spec.packedby",
  consumercare: "web.spec.customercare",
  color: "web.spec.colour",
};

export function specLabelIn(locale: Locale, key: string, t: Translate): string {
  if (locale === "en") return specLabel(key);
  const k = KEYS[key.replace(/[\s_-]/g, "").toLowerCase()];
  return k ? t(k) : specLabel(key);
}
