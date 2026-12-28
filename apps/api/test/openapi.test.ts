import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { openApiDocument } from "../src/lib/openapi";
import { procedurePaths } from "./procedures";

// phase3plan.md section 5, API9: the API inventory is generated from the contracts and kept current.

describe("API inventory (docs/api/openapi.json)", () => {
  it("lists every live procedure, with its rate-limit class", async () => {
    const doc = (await openApiDocument()) as { paths: Record<string, { post?: { operationId?: string; "x-rate-class"?: string } }> };
    const listed = new Set(Object.values(doc.paths).map((p) => p.post?.operationId));
    expect(procedurePaths().filter((p) => !listed.has(p))).toEqual([]);
    for (const p of Object.values(doc.paths)) expect(["read", "write", "sensitive"]).toContain(p.post?.["x-rate-class"]);
  });

  it("the committed file is up to date (run `pnpm --filter @toumun/api openapi` after changing a contract)", async () => {
    const committed = JSON.parse(readFileSync(resolve(import.meta.dirname, "../../../docs/api/openapi.json"), "utf8"));
    expect(committed).toEqual(JSON.parse(JSON.stringify(await openApiDocument())));
  });
});
