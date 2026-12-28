/**
 * Updates the policy pages of a running database from legal.ts (pnpm --filter @toumun/db legal:sync).
 * Safe to run any number of times. The texts are drafts, so this refuses to touch production.
 */
import "dotenv/config";
import { createDb } from "../index";
import { syncLegalPages } from "./legal-sync";

if (process.env.NODE_ENV === "production")
  throw new Error("Refusing to write draft policy texts to a production database.");

const db = createDb();
try {
  for (const r of await syncLegalPages(db))
    console.info(`${r.slug.padEnd(14)} v${r.version}  ${r.action}`);
} finally {
  await db.$client.end();
}
