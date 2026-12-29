import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { ADMIN_PERMISSIONS, STAFF_ROLES } from "./permissions";
import { PERMISSION_DESCRIPTION, renderPermissionsDoc } from "./permissions-doc";

const DOC = fileURLToPath(new URL("../../../docs/admin-permissions.md", import.meta.url));

describe("docs/admin-permissions.md", () => {
  // docs/ is kept out of the repo, so on CI and fresh clones there is no file to compare against.
  it.skipIf(!existsSync(DOC) && process.env.UPDATE_PERMISSIONS_DOC !== "1")(
    "matches the matrix the API checks (run `pnpm --filter @toumun/auth permissions:doc` if this fails)",
    () => {
      // `permissions:doc` sets this to (re)write the file instead of checking it.
      if (process.env.UPDATE_PERMISSIONS_DOC === "1") writeFileSync(DOC, renderPermissionsDoc());
      expect(readFileSync(DOC, "utf8")).toBe(renderPermissionsDoc());
    },
  );

  it("describes every permission and lists every staff role", () => {
    for (const p of ADMIN_PERMISSIONS) expect(PERMISSION_DESCRIPTION[p], p).toBeTruthy();
    const doc = renderPermissionsDoc();
    for (const p of ADMIN_PERMISSIONS) expect(doc).toContain(`| \`${p}\` |`);
    for (const r of STAFF_ROLES) expect(doc).toContain(`(\`${r}\`)`);
  });
});
