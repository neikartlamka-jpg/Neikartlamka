/** Roles are stored comma-separated on users.role. */
export const ROLES = ["customer", "seller", "rider", "support", "finance", "catalog", "admin", "superadmin"] as const;
export type Role = (typeof ROLES)[number];

export const rolesOf = (role: string | null | undefined): Role[] =>
  (role ?? "customer").split(",").map((r) => r.trim()).filter((r): r is Role => (ROLES as readonly string[]).includes(r));

export const hasRole = (role: string | null | undefined, ...wanted: Role[]): boolean => {
  const mine = rolesOf(role);
  return mine.includes("superadmin") || wanted.some((w) => mine.includes(w));
};

// Staff permissions (phase2plan.md section 3, docs/adr/016-admin-foundation.md) -----------------------------------

/** Every action the admin panel can be allowed. The API checks these with can(); the UI only hides what the API refuses. */
export const ADMIN_PERMISSIONS = [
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
] as const;
export type AdminPermission = (typeof ADMIN_PERMISSIONS)[number];

/** Roles that may open the admin panel at all. */
export const STAFF_ROLES = ["support", "finance", "catalog", "admin", "superadmin"] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];

/** Plain-English names for the role picker and the signed-in badge. */
export const STAFF_ROLE_LABEL: Record<StaffRole, string> = {
  support: "Customer support",
  finance: "Finance",
  catalog: "Catalogue manager",
  admin: "Admin",
  superadmin: "Owner (super admin)",
};

const ADMIN_DENIED = new Set<AdminPermission>(["settings.manage", "staff.manage", "money.manage"]);

/** The matrix. Default deny: a permission not listed for a role is refused. Superadmin has everything. */
export const ROLE_PERMISSIONS: Record<StaffRole, readonly AdminPermission[]> = {
  support: [
    "orders.view",
    "orders.manage",
    "refunds.create",
    "care.manage",
    "customers.view",
    "sellers.view",
    "pii.reveal",
    "exports.create",
  ],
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
  admin: ADMIN_PERMISSIONS.filter((p) => !ADMIN_DENIED.has(p)),
  superadmin: ADMIN_PERMISSIONS,
};

const isPermission = (p: string): p is AdminPermission => (ADMIN_PERMISSIONS as readonly string[]).includes(p);

/** The staff roles in a users.role value (customer, seller and rider are not staff). */
export const staffRolesOf = (role: string | null | undefined): StaffRole[] =>
  (role ?? "")
    .split(",")
    .map((r) => r.trim())
    .filter((r): r is StaffRole => (STAFF_ROLES as readonly string[]).includes(r));

/** Whether this person may open the admin panel. */
export const isStaff = (role: string | null | undefined): boolean => staffRolesOf(role).length > 0;

/** Everything this person's staff roles allow, in matrix order. Empty for non-staff. */
export function permissionsOf(role: string | null | undefined): AdminPermission[] {
  const roles = staffRolesOf(role);
  if (roles.includes("superadmin")) return [...ADMIN_PERMISSIONS];
  const granted = new Set<AdminPermission>(roles.flatMap((r) => ROLE_PERMISSIONS[r]));
  return ADMIN_PERMISSIONS.filter((p) => granted.has(p));
}

/** Whether this person may do `permission`. Unknown permissions and non-staff are always refused. */
export function can(role: string | null | undefined, permission: AdminPermission): boolean {
  if (!isPermission(permission)) return false;
  const roles = staffRolesOf(role);
  if (roles.includes("superadmin")) return true;
  return roles.some((r) => ROLE_PERMISSIONS[r].includes(permission));
}

/** True when any one of `permissions` is allowed. */
export const canAny = (role: string | null | undefined, permissions: readonly AdminPermission[]): boolean =>
  permissions.some((p) => can(role, p));

// Second-approver limits -------------------------------------------------------------------------------------------

/**
 * Money limits above which a second person must approve (phase2plan.md 3 and 4.8). These are the defaults; the
 * live values are the `approvals` setting (apps/api/src/lib/approvals.ts getApprovalLimits), editable by the owner.
 */
export const REFUND_SELF_LIMIT_PAISE = 200_000; // ₹2,000
export const PAYOUT_RUN_SELF_LIMIT_PAISE = 5_000_000; // ₹50,000
/** Manual ledger adjustments always need a second person. */
export const ADJUSTMENT_SELF_LIMIT_PAISE = 0;
export const APPROVAL_EXPIRY_HOURS = 24;

export interface ApprovalLimits {
  refundSelfLimitPaise: number;
  payoutRunLimitPaise: number;
  adjustmentLimitPaise: number;
  expiryHours: number;
}

export const DEFAULT_APPROVAL_LIMITS: ApprovalLimits = {
  refundSelfLimitPaise: REFUND_SELF_LIMIT_PAISE,
  payoutRunLimitPaise: PAYOUT_RUN_SELF_LIMIT_PAISE,
  adjustmentLimitPaise: ADJUSTMENT_SELF_LIMIT_PAISE,
  expiryHours: APPROVAL_EXPIRY_HOURS,
};

/** Reads the `approvals` setting's JSON, keeping a default for anything missing or not a sane whole number. */
export function approvalLimitsFrom(value: unknown): ApprovalLimits {
  const v = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const pick = (k: keyof ApprovalLimits, max: number, min = 0) => {
    const x = v[k];
    return typeof x === "number" && Number.isSafeInteger(x) && x >= min && x <= max ? x : DEFAULT_APPROVAL_LIMITS[k];
  };
  return {
    refundSelfLimitPaise: pick("refundSelfLimitPaise", 100_000_000),
    payoutRunLimitPaise: pick("payoutRunLimitPaise", 10_000_000_000),
    adjustmentLimitPaise: pick("adjustmentLimitPaise", 100_000_000),
    expiryHours: pick("expiryHours", 24 * 7, 1),
  };
}
