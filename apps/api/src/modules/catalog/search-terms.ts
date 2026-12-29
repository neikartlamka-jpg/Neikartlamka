import { sql, type SQL } from "drizzle-orm";

/**
 * Shopper words → the words sellers actually use. Keys and values are lower case and singular.
 * Covers everyday Indian English, Hindi in Latin letters and a few local (Lamka) words.
 */
const SYNONYMS: Record<string, string[]> = {
  mobile: ["phone", "smartphone", "mobiles"],
  cellphone: ["phone", "smartphone", "mobile"],
  phone: ["smartphone", "mobile"],
  smartphone: ["phone", "mobile"],
  charger: ["charging", "adapter", "power bank"],
  powerbank: ["power bank"],
  earphone: ["earbud", "headphone", "audio", "earphones"],
  earbud: ["earphone", "headphone", "audio"],
  headphone: ["earphone", "earbud", "audio"],
  speaker: ["audio", "bluetooth speaker"],
  tv: ["television"],
  television: ["tv"],
  bulb: ["light", "led", "lighting"],
  light: ["lighting", "lamp", "bulb", "torch"],
  torch: ["light", "flashlight"],
  laptop: ["computer", "notebook"],
  computer: ["laptop"],
  shoe: ["footwear", "sneaker", "sandal", "chappal", "slipper"],
  footwear: ["shoe", "sandal", "slipper"],
  chappal: ["slipper", "sandal", "footwear"],
  slipper: ["chappal", "sandal", "footwear"],
  sandal: ["chappal", "slipper", "footwear"],
  juta: ["shoe", "footwear"],
  bag: ["backpack", "handbag", "sling"],
  shirt: ["overshirt", "tshirt", "top"],
  tshirt: ["t-shirt", "tee", "shirt"],
  dress: ["kurti", "women"],
  kapda: ["clothing", "fashion", "shirt"],
  cloth: ["clothing", "fashion", "fabric"],
  clothes: ["clothing", "fashion"],
  puan: ["handloom", "shawl", "wrap"],
  shawl: ["puan", "handloom"],
  chawal: ["rice"],
  rice: ["chawal", "grain"],
  atta: ["flour", "wheat"],
  flour: ["atta"],
  dal: ["lentil", "pulse"],
  lentil: ["dal"],
  tel: ["oil"],
  oil: ["tel", "ghee"],
  ghee: ["oil", "butter"],
  chilli: ["chili", "mirchi", "chillies"],
  chili: ["chilli", "mirchi"],
  mirchi: ["chilli", "chili"],
  masala: ["spice", "spices"],
  spice: ["masala", "spices"],
  chai: ["tea"],
  tea: ["chai"],
  shahad: ["honey"],
  honey: ["shahad"],
  sabzi: ["vegetable", "vegetables"],
  vegetable: ["sabzi", "veg", "vegetables"],
  veg: ["vegetable", "vegetables"],
  fruit: ["fruits"],
  soap: ["bath", "body wash"],
  shampoo: ["hair care", "hair"],
  cream: ["skin care", "moisturiser", "lotion"],
  lotion: ["cream", "moisturiser"],
  moisturizer: ["moisturiser", "cream"],
  utensil: ["kitchen", "cookware", "pot", "pan"],
  bartan: ["utensil", "kitchen", "cookware"],
  kitchen: ["cookware", "utensil"],
  bedsheet: ["bed sheet", "furnishing"],
  curtain: ["furnishing"],
  book: ["books", "notebook", "stationery"],
  pen: ["stationery"],
  copy: ["notebook", "stationery"],
  furniture: ["chair", "table"],
  bamboo: ["cane"],
  cane: ["bamboo"],
  used: ["second hand", "pre-owned", "second_hand"],
  secondhand: ["second hand", "used"],
  old: ["used", "second hand"],
};

const IRREGULAR: Record<string, string> = {
  clothes: "cloth",
  knives: "knife",
  women: "women",
  men: "men",
  glasses: "glass",
  chillies: "chilli",
  batteries: "battery",
  accessories: "accessory",
};

/** Plural → singular for English shopping words ("phones" → "phone", "batteries" → "battery"). */
export function singular(word: string): string {
  if (IRREGULAR[word]) return IRREGULAR[word];
  if (word.length <= 3 || !/^[a-z]+$/.test(word)) return word;
  if (word.endsWith("ies")) return `${word.slice(0, -3)}y`;
  if (/(ches|shes|sses|xes|zes)$/.test(word)) return word.slice(0, -2);
  if (word.endsWith("ss") || word.endsWith("us")) return word;
  if (word.endsWith("s")) return word.slice(0, -1);
  return word;
}

const STOP = new Set(["for", "and", "the", "with", "of", "in", "a", "an", "to", "on", "buy", "best", "near", "me", "online", "price", "ka", "ki", "ke"]);

/** Normalised words of a query, each with the spellings that should count as a match. */
export function searchTerms(q: string): string[][] {
  const words = q
    .toLowerCase()
    .normalize("NFKC")
    .replace(/[^\p{L}\p{N}\s-]+/gu, " ")
    .split(/[\s-]+/)
    .filter(Boolean);
  const meaningful = words.filter((w) => !STOP.has(w));
  const list = (meaningful.length ? meaningful : words).slice(0, 8);
  return list.map((w) => {
    const one = singular(w);
    const set = new Set([w, one, ...(SYNONYMS[one] ?? []), ...(SYNONYMS[w] ?? [])]);
    return [...set].filter((v) => v.length > 0).slice(0, 8);
  });
}

const escapeLike = (v: string) => v.replace(/[\\%_]/g, (c) => `\\${c}`);
const escapeRegex = (v: string) => v.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * One word (any of its spellings) found in the product's title, brand, description, or the names of its
 * category and the sections above it. Expects the listing aliases `p` (product) and `c` (its category). Shop names are left out on purpose:
 * "chappal" → "footwear" must not list every product of "Kap Footwear & Fashion". Shops show in suggestions.
 * Very short words match whole words only, so "tv" doesn't hit every title with "tv" inside a word.
 */
/** Word-start pattern: "rice" matches "rice" and "rices" but not "price"; 3 letters or fewer match whole words. */
const wordRe = (v: string) => (v.length <= 3 ? `\\m${escapeRegex(v)}\\M` : `\\m${escapeRegex(v)}`);

function termMatch(variants: string[]): SQL {
  const parts = variants.map((v) => {
    const re = wordRe(v);
    return sql`(p.title ~* ${re} or coalesce(p.brand, '') ~* ${re} or p.description ~* ${re}
      or exists (select 1 from categories a where a.path @> c.path and (a.name ~* ${re} or replace(a.path::text, '_', ' ') ~* ${re})))`;
  });
  return sql`(${sql.join(parts, sql` or `)})`;
}

/** Title-only hit for a word, used to rank title matches above description or section matches. */
function titleHit(variants: string[]): SQL {
  const parts = variants.map((v) => sql`p.title ~* ${wordRe(v)}`);
  return sql`(case when ${sql.join(parts, sql` or `)} then 1 else 0 end)`;
}

export type SearchSql = { tiers: SQL[]; relevance: SQL };

/**
 * SQL for a shopper's query, as tiers tried in order until one finds something:
 * 1. every word matches somewhere (the normal result),
 * 2. typo-tolerant title match ("smartfone", "sticky rce"),
 * 3. at least one word matches.
 * `relevance` ranks title hits first, then the exact phrase, then fuzzy title similarity.
 */
export function searchSql(q: string): SearchSql | null {
  const terms = searchTerms(q);
  if (terms.length === 0) return null;
  const matches = terms.map(termMatch);
  const relevance = sql`(${sql.join(terms.map(titleHit), sql` + `)} + case when p.title ilike ${`%${escapeLike(q)}%`} then 2 else 0 end + word_similarity(${q}, p.title))`;
  const tiers = [sql`(${sql.join(matches, sql` and `)})`, sql`(word_similarity(${q}, p.title) > 0.45)`];
  if (matches.length > 1) tiers.push(sql`(${sql.join(matches, sql` or `)})`);
  return { tiers, relevance };
}
