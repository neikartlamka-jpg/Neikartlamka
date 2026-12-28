import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  AUDIT_ACTION_GROUPS,
  auditActionLabel,
  hasAuditActionLabel,
  humaniseAuditAction,
} from "../../../packages/i18n/src/messages/admin/staff";
import { auditActionCodes } from "./audit-action-codes";

/** The audit log shows plain words, not codes: every action the API writes needs a label (packages/i18n messages/admin/staff.ts; imported by path, the API doesn't depend on the i18n package). */
const SRC = fileURLToPath(new URL("../src", import.meta.url));

describe("audit action labels", () => {
  const found = auditActionCodes(SRC);

  it("finds the audit actions in the API source", () => {
    // A sanity floor, so a broken scanner can't pass by finding nothing.
    expect(found.length).toBeGreaterThan(150);
    expect(found.map((f) => f.code)).toEqual(
      expect.arrayContaining([
        "commission.propose",
        "seller.product.hide",
        "data_request.complete",
        "refund.*",
      ]),
    );
  });

  it("has a label for every action code the API writes", () => {
    const missing = [
      ...new Set(
        found.filter((f) => !hasAuditActionLabel(f.code)).map((f) => `${f.code} (${f.file})`),
      ),
    ];
    expect(
      missing,
      "Add these to packages/i18n/src/messages/admin/staff.ts as admin.auditAction.<code>",
    ).toEqual([]);
  });

  it("has a filter group for every code prefix", () => {
    const groups = new Set(AUDIT_ACTION_GROUPS.map((g) => g.value));
    const prefixes = [...new Set(found.map((f) => f.code.split(".")[0]!).filter((p) => p !== "*"))];
    expect(prefixes.filter((p) => !groups.has(p))).toEqual([]);
  });

  it("reads known codes in plain words and humanises unknown ones", () => {
    expect(auditActionLabel("commission.propose")).toBe("Proposed a commission rate");
    expect(auditActionLabel("seller.approve")).toBe("Approved the shop");
    expect(auditActionLabel("money.payout_run.something_new")).toBe(
      "Money payout run: something new",
    );
    expect(humaniseAuditAction("widget")).toBe("Widget");
    expect(hasAuditActionLabel("refund.*")).toBe(true);
    expect(hasAuditActionLabel("nothing.*")).toBe(false);
  });
});
