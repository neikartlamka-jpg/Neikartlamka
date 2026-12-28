import type { AdminStaffRole } from "@toumun/contracts";

/** Staff roles from least to most access: the order of the role pickers and the role list. */
export const ROLE_ORDER: AdminStaffRole[] = [
  "support",
  "catalog",
  "finance",
  "admin",
  "superadmin",
];
