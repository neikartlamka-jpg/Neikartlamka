import { describe, expect, it } from "vitest";
import { adminMessages, ta } from "./admin";
import { adminModuleCatalogues } from "./messages/admin";
import { admin as adminBase } from "./messages/en-admin";

const sources: [string, Record<string, string>][] = [
  ["en-admin.ts", adminBase],
  ...Object.entries(adminModuleCatalogues).map(
    ([name, cat]) =>
      [`admin/${name}.ts`, cat as Record<string, string>] as [string, Record<string, string>],
  ),
];

describe("admin catalogue", () => {
  it("never defines a key in two files", () => {
    const seen = new Map<string, string>();
    const dupes: string[] = [];
    for (const [file, cat] of sources)
      for (const key of Object.keys(cat)) {
        const before = seen.get(key);
        if (before) dupes.push(`${key} (${before} and ${file})`);
        else seen.set(key, file);
      }
    expect(dupes).toEqual([]);
  });

  it("uses admin.* keys with non-empty text", () => {
    for (const [key, text] of Object.entries(adminMessages)) {
      expect(key.startsWith("admin."), key).toBe(true);
      expect(typeof text === "string" && text.trim().length > 0, key).toBe(true);
    }
  });

  it("keeps Phase 1 keys and merges module keys", () => {
    expect(ta("admin.nav.orders")).toBe(adminBase["admin.nav.orders"]);
    expect(ta("admin.section.money")).toBe("Money");
    expect(ta("admin.table.selected", { count: 3 })).toBe("3 selected");
  });

  it("has a title and a description for every page", () => {
    const titles = Object.keys(adminMessages).filter((k) => /^admin\.route\.\w+\.title$/.test(k));
    for (const t of titles) expect(adminMessages, t).toHaveProperty(t.replace(/\.title$/, ".desc"));
  });
});
