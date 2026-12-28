/**
 * Specification keys as people say them. Sellers and the legal-metrology block store keys like
 * "bestBefore", "net_quantity" or "NetQuantity"; customers should read "Best before", "Net quantity".
 * One copy for the website and the apps (product specifications and the Legal Metrology block).
 */
const LABELS: Record<string, string> = {
  weight: "Net quantity",
  netquantity: "Net quantity",
  netweight: "Net weight",
  material: "Material",
  origin: "Made in",
  fabric: "Fabric",
  warranty: "Warranty",
  capacity: "Capacity",
  bestbefore: "Best before",
  usebefore: "Use before",
  expiry: "Expiry date",
  expirydate: "Expiry date",
  mfgdate: "Manufactured on",
  manufacturedate: "Manufactured on",
  manufacturer: "Manufacturer",
  packer: "Packed by",
  packedby: "Packed by",
  importer: "Importer",
  mrp: "MRP",
  hsn: "HSN code",
  hsncode: "HSN code",
  countryoforigin: "Country of origin",
  customercare: "Customer care",
  consumercare: "Consumer care",
  mfgmonthyear: "Month and year of manufacture",
  fssai: "FSSAI licence",
  fssailicence: "FSSAI licence",
  shelflife: "Shelf life",
  ingredients: "Ingredients",
  dimensions: "Dimensions",
  colour: "Colour",
  color: "Colour",
  size: "Size",
  ram: "RAM",
  storage: "Storage",
};

const ACRONYMS = new Set(["mrp", "hsn", "gst", "ram", "rom", "usb", "led", "fssai", "id"]);

/** "bestBefore" → "Best before"; unknown keys are split on case, "_" and "-" and sentence-cased. */
export function specLabel(key: string): string {
  const compact = key.replace(/[\s_-]/g, "").toLowerCase();
  const known = LABELS[compact];
  if (known) return known;
  const words = key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim()
    .split(/\s+/)
    .map((w) => (ACRONYMS.has(w.toLowerCase()) ? w.toUpperCase() : w.toLowerCase()));
  const s = words.join(" ");
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/**
 * Drops a row whose label and value repeat an earlier one: "weight" (attributes) and "netQuantity" (legal record)
 * both read "Net quantity", and a product often carries both with the same value. Shared by the website and apps.
 */
export function uniqueSpecs(rows: [string, string][]): [string, string][] {
  const seen = new Set<string>();
  return rows.filter(([label, value]) => {
    const id = `${label}\u0000${value.trim().toLowerCase()}`;
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}
