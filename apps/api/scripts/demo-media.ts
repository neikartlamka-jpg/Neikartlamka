/**
 * Downloads the licensed demo photos (Unsplash / Pexels licence), re-encodes them with
 * sharp into square AVIF + WebP variants, and writes them under MEDIA_DIR.
 * Re-encoding strips metadata and anything hidden in the original file.
 * Demo only: real listings use sellers' own photos.  Run: pnpm --filter @toumun/api media:demo
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";

interface Photo { key: string; url: string; page: string; source: string; photographer: string }

const MEDIA_DIR = process.env.MEDIA_DIR ?? new URL("../.media", import.meta.url).pathname;
const SIZES = [200, 400, 800, 1600] as const;
const photos: Photo[] = JSON.parse(await readFile(new URL("./demo-photos.json", import.meta.url), "utf8"));

/** Category tiles reuse a representative product photo. */
const CATEGORY_TILES: Record<string, string> = {
  grocery: "rice", "rice-grains": "black-rice", spices: "king-chilli", oils: "mustard-oil", "tea-honey": "tea",
  "fruits-vegetables": "oranges", local: "shawl", handloom: "woven-bag", "bamboo-cane": "bamboo-basket",
  fashion: "jacket", men: "kurta", women: "shawl", footwear: "sneakers", bags: "backpack",
  electronics: "earbuds", mobiles: "phone", audio: "earbuds", lighting: "led-bulb",
  home: "kettle", kitchen: "pressure-cooker", furnishing: "cushion",
  beauty: "face-cream", skincare: "lip-balm", haircare: "shampoo", bath: "soap", stationery: "notebook",
  "second-hand": "thrift-rack", other: "thrift-rack", "mobiles-electronics": "phone", furniture: "cushion", books: "notebook",
};

async function writeVariants(source: Buffer, key: string) {
  const dir = join(MEDIA_DIR, key);
  await mkdir(dir, { recursive: true });
  for (const size of SIZES) {
    const base = sharp(source, { limitInputPixels: 80_000_000 }).rotate().resize(size, size, { fit: "cover", position: "attention" });
    await base.clone().webp({ quality: 78 }).toFile(join(dir, `${size}.webp`));
    await base.clone().avif({ quality: 52 }).toFile(join(dir, `${size}.avif`));
  }
}

const originals = new Map<string, Buffer>();
for (const photo of photos) {
  const res = await fetch(photo.url, { headers: { "user-agent": "toumun-bazaar-demo-seed" } });
  const type = res.headers.get("content-type") ?? "";
  if (!res.ok || !type.startsWith("image/")) {
    console.error(`skip ${photo.key}: ${res.status} ${type}`);
    continue;
  }
  const buf = Buffer.from(await res.arrayBuffer());
  originals.set(photo.key, buf);
  await writeVariants(buf, `demo/${photo.key}`);
  console.info(`ok ${photo.key}`);
}

for (const [slug, photoKey] of Object.entries(CATEGORY_TILES)) {
  const buf = originals.get(photoKey);
  if (buf) await writeVariants(buf, `categories/${slug}`);
}

const credits = photos.map((p) => `- ${p.key}: photo by ${p.photographer} on ${p.source} — ${p.page}`).join("\n");
await writeFile(join(MEDIA_DIR, "CREDITS.md"), `# Demo photo credits\n\nUsed under the Unsplash and Pexels licences for demo data only.\n\n${credits}\n`);
console.info(`Done: ${originals.size} photos, ${Object.keys(CATEGORY_TILES).length} category tiles → ${MEDIA_DIR}`);
