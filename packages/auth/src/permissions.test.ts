import { describe, expect, it } from "vitest";
import {
  ADMIN_PERMISSIONS,
  approvalLimitsFrom,
  can,
  canAny,
  DEFAULT_APPROVAL_LIMITS,
  hasRole,
  isStaff,
  permissionsOf,
  REFUND_SELF_LIMIT_PAISE,
  ROLE_PERMISSIONS,
  STAFF_ROLES,
  type AdminPermission,
} from "./permissions";

/** phase2plan.md section 3, written out by hand so a change to the code can't silently change the expectation. */
const EXPECTED: Record<(typeof STAFF_ROLES)[number], AdminPermission[]> = {
  support: ["orders.view", "orders.manage", "refunds.create", "care.manage", "customers.view", "sellers.view", "pii.reveal", "exports.create"],
  finance: [
    "orders.view",
    "refunds.create",
    "refunds.approve",
    "customers.view",
    "sellers.view",
    "commission.view",
    "money.view",
    "money.manage",
    "reports.view",
    "exports.create",
    "pii.reveal",
    "approvals.decide",
  ],
  catalog: ["catalog.manage", "inventory.manage", "marketing.manage", "sellers.view", "reports.view"],
  admin: ADMIN_PERMISSIONS.filter((p) => p !== "settings.manage" && p !== "staff.manage" && p !== "money.manage"),
  superadmin: [...ADMIN_PERMISSIONS],
};

describe("permission matrix", () => {
  it("has exactly the agreed permission names", () => {
    expect([...ADMIN_PERMISSIONS].sort()).toEqual(
      [
        "orders.view",
        "orders.manage",
        "refunds.create",
        "refunds.approve",
        "care.manage",
        "customers.view",
        "customers.manage",
        "sellers.view",
        "sellers.review",
        "catalog.manage",
        "inventory.manage",
        "commission.view",
        "commission.manage",
        "money.view",
        "money.manage",
        "marketing.manage",
        "delivery.manage",
        "notifications.manage",
        "reports.view",
        "exports.create",
        "pii.reveal",
        "settings.manage",
        "staff.manage",
        "audit.view",
        "system.view",
        "approvals.decide",
      ].sort(),
    );
  });

  // Every role × every permission: allowed exactly when the table says so.
  for (const role of STAFF_ROLES) {
    for (const permission of ADMIN_PERMISSIONS) {
      const allowed = EXPECTED[role].includes(permission);
      it(`${role} ${allowed ? "may" : "may not"} ${permission}`, () => {
        expect(can(role, permission)).toBe(allowed);
      });
    }
  }

  it("permissionsOf lists the same set as can()", () => {
    for (const role of STAFF_ROLES) {
      expect(permissionsOf(role).sort()).toEqual([...EXPECTED[role]].sort());
      expect([...ROLE_PERMISSIONS[role]].sort()).toEqual([...EXPECTED[role]].sort());
    }
  });

  it("admin sees money but cannot move it, change settings or manage staff", () => {
    expect(can("admin", "money.view")).toBe(true);
    expect(can("admin", "money.manage")).toBe(false);
    expect(can("admin", "settings.manage")).toBe(false);
    expect(can("admin", "staff.manage")).toBe(false);
  });
});

describe("roles on users.role", () => {
  it("denies by default: nobody, customers, sellers and riders get nothing", () => {
    for (const role of [null, undefined, "", "customer", "seller", "rider", "customer,seller,rider", "owner", "Admin", " superadmin x"]) {
      expect(isStaff(role), String(role)).toBe(false);
      expect(permissionsOf(role)).toEqual([]);
      for (const p of ADMIN_PERMISSIONS) expect(can(role, p)).toBe(false);
    }
  });

  it("reads comma-separated roles, with spaces, and combines them", () => {
    expect(isStaff("customer, support")).toBe(true);
    expect(can("support,catalog", "catalog.manage")).toBe(true);
    expect(can("support,catalog", "orders.manage")).toBe(true);
    expect(can("support,catalog", "money.view")).toBe(false);
    expect(permissionsOf("admin,superadmin")).toEqual([...ADMIN_PERMISSIONS]);
    expect(can("seller,admin", "money.manage")).toBe(false);
    expect(can("seller,superadmin", "money.manage")).toBe(true);
  });

  it("refuses names that are not permissions", () => {
    expect(can("superadmin", "everything" as AdminPermission)).toBe(false);
  });

  it("canAny is true when one of the permissions is allowed", () => {
    expect(canAny("catalog", ["orders.view", "catalog.manage"])).toBe(true);
    expect(canAny("catalog", ["orders.view", "money.view"])).toBe(false);
    expect(canAny("catalog", [])).toBe(false);
  });

  it("hasRole keeps working for the older checks (superadmin passes every role check)", () => {
    expect(hasRole("superadmin", "admin")).toBe(true);
    expect(hasRole("support", "admin")).toBe(false);
    expect(hasRole(null, "customer")).toBe(true);
  });
});

describe("approval limits", () => {
  it("defaults to ₹2,000 for refunds", () => {
    expect(REFUND_SELF_LIMIT_PAISE).toBe(200_000);
    expect(approvalLimitsFrom(null)).toEqual(DEFAULT_APPROVAL_LIMITS);
  });

  it("takes sane values from the setting and ignores the rest", () => {
    expect(approvalLimitsFrom({ refundSelfLimitPaise: 50_000, expiryHours: 2 })).toEqual({
      ...DEFAULT_APPROVAL_LIMITS,
      refundSelfLimitPaise: 50_000,
      expiryHours: 2,
    });
    expect(approvalLimitsFrom({ refundSelfLimitPaise: -1, payoutRunLimitPaise: 1.5, adjustmentLimitPaise: "9", expiryHours: 0 })).toEqual(
      DEFAULT_APPROVAL_LIMITS,
    );
  });
});
