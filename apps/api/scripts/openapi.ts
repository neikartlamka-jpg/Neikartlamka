import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { openApiDocument } from "../src/lib/openapi";

/** Writes docs/api/openapi.json from the contracts (src/lib/openapi.ts). */
const out = resolve(import.meta.dirname, "../../../docs/api/openapi.json");
writeFileSync(out, `${JSON.stringify(await openApiDocument(), null, 2)}\n`);
console.info(`Wrote ${out}`);
