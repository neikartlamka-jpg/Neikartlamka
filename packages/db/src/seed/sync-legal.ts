/**
 * Updates the policy pages of a running database from legal.ts (pnpm --filter @toumun/db legal:sync).
 * Safe to run any number of times. Writing to production needs LEGAL_SYNC_PRODUCTION=1 on purpose: a changed terms or
 * privacy version asks every user to accept again.
 */
import "dotenv/config";
import { createDb } from "../index";
import { syncLegalPages } from "./legal-sync";

if (process.env.NODE_ENV === "production" && process.env.LEGAL_SYNC_PRODUCTION !== "1")
  throw new Error("Refusing to write policy texts to production without LEGAL_SYNC_PRODUCTION=1.");

const db = createDb();
try {
  for (const r of await syncLegalPages(db))
    console.info(`${r.slug.padEnd(14)} v${r.version}  ${r.action}`);
} finally {
  await db.$client.end();
}
