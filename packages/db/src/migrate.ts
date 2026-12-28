import "dotenv/config";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { createDb } from "./index";

// Production migrates as the table owner (MIGRATE_DATABASE_URL); the app itself connects as app_rw, which can't
// change the schema (infra/postgres/roles.sql, docs/adr/019-row-level-security.md).
const db = createDb(process.env.MIGRATE_DATABASE_URL || process.env.DATABASE_URL);
await migrate(db, { migrationsFolder: new URL("../migrations", import.meta.url).pathname });
console.info("Migrations applied.");
await db.$client.end();
