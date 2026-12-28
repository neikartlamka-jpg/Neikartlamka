import "server-only";
import { cache } from "react";
import { notFound } from "next/navigation";
import { can, type Permission, type Staff } from "./routes";
import { getAdminMe, requireAdmin } from "./session";

/**
 * The signed-in staff member with their roles and permissions (`admin.me`, packages/auth matrix), once per
 * request. The admin layout calls it and passes it to client components (<StaffProvider>); pages may call it
 * too (cached). It also runs the sign-in / live-session / consent checks (requireAdmin).
 */
export const getStaff = cache(async (): Promise<Staff> => {
  await requireAdmin();
  return getAdminMe();
});

/**
 * In a module page: `const staff = await requirePermission("money.view")`. Staff without it get "not found"
 * (the menu doesn't show them the page either). The API still checks every call.
 */
export async function requirePermission(perm: Permission): Promise<Staff> {
  const staff = await getStaff();
  if (!can(staff, perm)) notFound();
  return staff;
}
