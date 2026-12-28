// drizzle-kit quotes custom types like "geography(Point, 4326)", which PostgreSQL rejects.
// Run after `drizzle-kit generate` to unquote them in every migration file.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";

const dir = new URL("../migrations/", import.meta.url);
for (const file of readdirSync(dir).filter((f) => f.endsWith(".sql"))) {
  const path = new URL(file, dir);
  const before = readFileSync(path, "utf8");
  const after = before.replace(/"(geography\([A-Za-z]+, 4326\))"/g, "$1");
  if (after !== before) writeFileSync(path, after);
}
