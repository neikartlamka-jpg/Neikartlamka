/**
 * Close-up photos for the demo catalogue (src/seed/demo-catalog.ts): a centre crop of each product's main photo,
 * written as demo-detail/<key>/{200,400,800,1600}.{avif,webp} like every other media rendition. The main photos
 * are used under the Unsplash and Pexels licences (apps/api/.media/CREDITS.md), which allow edits such as crops.
 *
 *   node packages/db/scripts/demo-photos.mjs <media dir>    (e.g. apps/api/.media)
 */
import { readFileSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.join(here, "../../../apps/api/package.json"));
const sharp = require("sharp");
const mediaDir = process.argv[2] ?? path.join(here, "../../../apps/api/.media");
const src = readFileSync(path.join(here, "../src/seed/demo-catalog.ts"), "utf8");
const keys = [...new Set([...src.matchAll(/photo: "([a-z0-9/-]+)"/g)].map((m) => m[1]))];

for (const key of keys) {
  const input = path.join(mediaDir, key, "1600.webp");
  const img = sharp(input);
  const { width, height } = await img.metadata();
  const w = Math.round(width * 0.62);
  const h = Math.round(height * 0.62);
  const crop = await img
    .extract({
      left: Math.round((width - w) / 2),
      top: Math.round((height - h) / 2),
      width: w,
      height: h,
    })
    .toBuffer();
  const out = path.join(mediaDir, "demo-detail", key.replace("/", "-"));
  mkdirSync(out, { recursive: true });
  for (const size of [200, 400, 800, 1600]) {
    const r = sharp(crop).resize({
      width: size,
      height: Math.round((size * height) / width),
      fit: "cover",
    });
    await r
      .clone()
      .webp({ quality: 80 })
      .toFile(path.join(out, `${size}.webp`));
    await r
      .clone()
      .avif({ quality: 55 })
      .toFile(path.join(out, `${size}.avif`));
  }
  console.info(`demo-detail/${key.replace("/", "-")}`);
}
console.info(`${keys.length} close-up photos written to ${path.join(mediaDir, "demo-detail")}`);
