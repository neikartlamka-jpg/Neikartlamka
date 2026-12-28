/**
 * Development only: demo feature switches for admin Settings → Feature switches (phase2plan.md 4.15). Safe to run
 * again: a switch that already exists is left exactly as it is (the owner may have changed it).
 *
 *   pnpm --filter @toumun/api settings:demo
 */
import { sql } from "drizzle-orm";
import { db } from "../src/db";
import { env } from "../src/env";

if (env.NODE_ENV === "production") {
  console.error("settings:demo is for development only.");
  process.exit(1);
}

const FLAGS = [
  {
    key: "whatsapp_updates",
    description: "Order updates by WhatsApp instead of SMS. Turn on once the WhatsApp Business account is approved.",
    enabled: false,
    roles: ["customer"],
    localities: [] as string[],
    platforms: [] as string[],
    min: null as string | null,
    pct: null as number | null,
  },
  {
    key: "new_checkout",
    description: "The one-page checkout, tried with a tenth of customers in the apps first.",
    enabled: true,
    roles: ["customer"],
    localities: [],
    platforms: ["ios", "android"],
    min: "1.2.0",
    pct: 10,
  },
  {
    key: "express_lamka_town",
    description: "\"Delivery within 1 hour\" badges for shops in Lamka town.",
    enabled: true,
    roles: [],
    localities: ["New Lamka", "Hiangtam Lamka", "Zenhang Lamka"],
    platforms: [],
    min: null,
    pct: null,
  },
];

const arr = (xs: string[]) => `{${xs.map((x) => JSON.stringify(x)).join(",")}}`;
let added = 0;
for (const f of FLAGS) {
  const r = await db.execute(sql`
    insert into feature_flags (key, description, enabled, roles, localities, platforms, min_app_version, percentage)
    values (${f.key}, ${f.description}, ${f.enabled}, ${arr(f.roles)}::text[], ${arr(f.localities)}::text[], ${arr(f.platforms)}::text[], ${f.min}, ${f.pct})
    on conflict (key) do nothing returning key`);
  added += r.rows.length;
}
console.info(`settings:demo: ${added} feature switch(es) added, ${FLAGS.length - added} already there.`);
process.exit(0);
