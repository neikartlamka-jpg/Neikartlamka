import {
  ADMIN_PERMISSIONS,
  ROLE_PERMISSIONS,
  STAFF_ROLE_LABEL,
  STAFF_ROLES,
  type AdminPermission,
} from "./permissions";

/**
 * docs/admin-permissions.md is generated from the matrix in permissions.ts, so the doc can't drift from what the API
 * checks. Regenerate with `pnpm --filter @toumun/auth permissions:doc` (the test in write mode); permissions-doc.test.ts fails while it is stale.
 */
export const PERMISSION_DESCRIPTION: Record<AdminPermission, string> = {
  "orders.view": "See orders, returns, cancellations and the delivery board",
  "orders.manage": "Move orders along, cancel, reassign riders, handle returns",
  "refunds.create": "Issue refunds up to the limit (larger ones need a second person)",
  "refunds.approve": "Approve refunds above the limit asked for by someone else",
  "care.manage": "Support tickets, grievances, disputes and review moderation",
  "customers.view": "See customers (personal details masked)",
  "customers.manage": "Block or unblock customers, handle data requests",
  "sellers.view": "See sellers and their shops",
  "sellers.review": "Approve, reject or suspend sellers, review KYC",
  "catalog.manage": "Products, product approvals, categories, brands, the own store",
  "inventory.manage": "Stock, receipts, adjustments, transfers and counts",
  "commission.view": "See commission rules and the calculator",
  "commission.manage": "Propose commission changes (a second admin approves them)",
  "money.view": "See money: collections, payouts, ledger, tax, reconciliation",
  "money.manage": "Move money: payouts, holds, adjustments, journal entries",
  "marketing.manage": "Coupons, offers, ads, banners, homepage and help pages",
  "delivery.manage": "Delivery zones, fees, riders and shipments",
  "notifications.manage": "Message templates, broadcasts and sale alerts",
  "reports.view": "Reports and the live sales feed",
  "exports.create": "Download CSV, Excel and PDF exports (logged)",
  "pii.reveal": "Reveal a masked phone, email or PAN (each reveal is logged)",
  "settings.manage": "Platform settings and feature switches",
  "staff.manage": "Invite staff, change roles, deactivate, end sessions, reset MFA",
  "audit.view": "Read the audit log and check it is intact",
  "system.view": "System health, jobs and queues",
  "approvals.decide": "Approve or reject any request waiting for a second person",
};

export function renderPermissionsDoc(): string {
  const head = `| Permission | What it allows | ${STAFF_ROLES.map((r) => STAFF_ROLE_LABEL[r]).join(" | ")} |`;
  const rule = `| --- | --- | ${STAFF_ROLES.map(() => ":---:").join(" | ")} |`;
  const rows = ADMIN_PERMISSIONS.map(
    (p) =>
      `| \`${p}\` | ${PERMISSION_DESCRIPTION[p]} | ${STAFF_ROLES.map((r) => (ROLE_PERMISSIONS[r].includes(p) ? "✓" : "—")).join(" | ")} |`,
  );
  const counts = STAFF_ROLES.map(
    (r) =>
      `- **${STAFF_ROLE_LABEL[r]}** (\`${r}\`): ${ROLE_PERMISSIONS[r].length} of ${ADMIN_PERMISSIONS.length}`,
  );
  return [
    "# Admin roles and permissions",
    "",
    "<!-- Generated from packages/auth/src/permissions.ts by `pnpm --filter @toumun/auth permissions:doc`. Do not edit by hand: packages/auth/src/permissions-doc.test.ts fails when this file is stale. -->",
    "",
    "Who can do what in the NEIKart admin panel. The API checks these permissions on every call (default deny); the",
    "panel only hides what the API would refuse. A person with several roles can do what any of them allows.",
    "",
    "Rules that sit on top of the table:",
    "",
    "- Two-person actions (refunds above the limit, commission changes, payout changes) are approved by someone other",
    "  than the person who asked, in the approvals inbox.",
    "- The owner account (`ADMIN_EMAIL` on the server) can't be demoted, deactivated or reset from the panel, and nobody",
    "  can change their own roles or deactivate themselves.",
    "- Every staff sign-in needs a password, then an authenticator code, a passkey added on the Security page, or a",
    "  backup code. A passkey is never enough on its own. Sessions end after 15 minutes idle and 12 hours at most.",
    "",
    head,
    rule,
    ...rows,
    "",
    "## Totals",
    "",
    ...counts,
    "",
  ].join("\n");
}
