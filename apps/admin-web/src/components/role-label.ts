import { ta, type AdminKey } from "@toumun/i18n/admin";

const ROLE_KEY: Record<string, AdminKey> = {
  superadmin: "admin.role.superadmin",
  admin: "admin.role.admin",
  support: "admin.role.support",
  finance: "admin.role.finance",
  catalog: "admin.role.catalog",
};
const STAFF_ROLES = ["superadmin", "admin", "finance", "support", "catalog"];

/** The staff role(s) in words, most senior first: "Super admin", "Finance · Support". */
export function roleLabel(roles: readonly string[]): string {
  const mine = STAFF_ROLES.filter((r) => roles.includes(r));
  if (mine.includes("superadmin")) return ta("admin.role.superadmin");
  return mine.length ? mine.map((r) => ta(ROLE_KEY[r]!)).join(" · ") : ta("admin.role.staff");
}

