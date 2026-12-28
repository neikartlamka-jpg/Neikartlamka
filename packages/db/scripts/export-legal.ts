/**
 * Writes each draft policy page in src/seed/legal.ts to docs/legal/<slug>.md for the client's lawyer, plus an
 * index. Run after changing legal.ts: pnpm --filter @toumun/db legal:export. The copies are generated; edit
 * legal.ts, never the .md files (the data privacy annex is the one hand-written file there).
 */
import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { format, resolveConfig } from "prettier";
import { LEGAL_PAGES } from "../src/seed/legal";

const dir = new URL("../../../docs/legal/", import.meta.url);
const HANDWRITTEN = new Set(["README.md", "service-agreement-data-privacy-annex.md"]);
const header = (source: string) =>
  `<!-- Generated from packages/db/src/seed/legal.ts by \`pnpm --filter @toumun/db legal:export\`. ${source} -->\n\n`;

/** Written the way the pre-commit hook (prettier --check) expects, so a fresh export never fails it. */
async function write(name: string, markdown: string) {
  const file = new URL(name, dir);
  const options = (await resolveConfig(fileURLToPath(file))) ?? {};
  writeFileSync(file, await format(markdown, { ...options, filepath: fileURLToPath(file) }));
}

mkdirSync(dir, { recursive: true });
// Drop copies of pages that no longer exist, keep the hand-written files.
for (const f of readdirSync(dir))
  if (f.endsWith(".md") && !HANDWRITTEN.has(f)) rmSync(new URL(f, dir));

for (const p of LEGAL_PAGES) {
  const body = `${header("Do not edit here: change legal.ts, raise the version, and run the export again.")}# ${p.title}\n\nVersion ${p.version} · shown at \`/legal/${p.slug}\`\n\n${p.bodyMd.trim()}\n`;
  await write(`${p.slug}.md`, body);
}

const index = `${header("Do not edit here.")}# Legal drafts

**Drafts for review by NEIKart's lawyer and CA. Not legal advice and not in force.** The developers wrote them
from the rules built into the website and apps so the lawyer can see what the product actually does; the
client's final texts replace them before launch (phase3plan.md §10).

## Policy pages (shown on the website and in the apps)

| Page | Version | File |
|---|---|---|
${LEGAL_PAGES.map((p) => `| ${p.title} | ${p.version} | [${p.slug}.md](${p.slug}.md) |`).join("\n")}

These copies are generated from \`packages/db/src/seed/legal.ts\`, which is also what the database is seeded
with. To change a page: edit legal.ts, raise its version, then run \`pnpm --filter @toumun/db legal:sync\`
(updates a running database) and \`pnpm --filter @toumun/db legal:export\` (rewrites these files).

## Service agreement

- [Data privacy annex (draft)](service-agreement-data-privacy-annex.md): client point W9. Hand-written; not generated.
`;
await write("README.md", index);
console.info(`Wrote ${LEGAL_PAGES.length} policy drafts and README.md to docs/legal/`);
