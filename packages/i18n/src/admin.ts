import { formatMessage, type Values } from "./format";
import { adminModules } from "./messages/admin";
import { admin as adminBase } from "./messages/en-admin";

/**
 * Admin panel copy (plan §3.10: copy lives in packages/i18n). English ships first; a translated catalogue can be
 * added later the same way as the customer languages. Kept apart from the customer catalogue so it never
 * reaches shoppers' browsers.
 *
 * WHERE TO ADD ADMIN COPY (Phase 2 convention)
 * - Each admin module owns one file in `messages/admin/<module>.ts` (orders, products, sellers, customers, money,
 *   marketing, website, delivery, reports, staff, settings, system, dashboard; `shell.ts` is the shared shell:
 *   menu, page titles + descriptions under `admin.route.<id>.*`, tables, dialogs). Add new keys to your own
 *   module's file only; they are merged into one catalogue here, so `ta()` works the same for every key.
 * - Keys start with `admin.` and then the module or page: `admin.payouts.runTitle`, `admin.coupons.codeHint`.
 * - `messages/en-admin.ts` holds the Phase 1 keys. Keep using them; don't move or rename them while other
 *   modules are being built. New copy never goes there.
 * - A key defined twice (in two files, or in a module file and en-admin.ts) fails `admin.test.ts`.
 * - Same message rules as en.ts: ICU subset (`{name}`, plurals), plain, warm sentence-case English.
 */
const admin = { ...adminBase, ...adminModules } as const;
export const adminMessages = admin;
export type AdminKey = keyof typeof admin;

/** Translate an admin message: `ta("admin.orders.title")`, `ta("admin.orders.count", { count: 3 })`. */
export function ta(key: AdminKey, values?: Values): string {
  return formatMessage(admin[key], values, "en");
}

/** Audit log action codes in plain words (labels live in messages/admin/staff.ts). */
export { AUDIT_ACTION_GROUPS, auditActionLabel, hasAuditActionLabel, humaniseAuditAction } from "./messages/admin/staff";
