"use client";

/**
 * Who is signed in, for client components. The admin layout fetches `admin.me` once per request (lib/staff.ts)
 * and wraps the panel in <StaffProvider>.
 *
 *   const staff = useStaff();                 // { userId, name, email, roles, permissions }
 *   const canRefund = useCan("refunds.create");
 *   <Can perm="money.manage"><RunPayoutsButton /></Can>
 *
 * Hiding is for clarity only: the API refuses anything the role can't do.
 */
import { createContext, useContext, type ReactNode } from "react";
import { can, type Permission, type Staff } from "@/lib/routes";

const Ctx = createContext<Staff | null>(null);

export function StaffProvider({ staff, children }: { staff: Staff; children: ReactNode }) {
  return <Ctx.Provider value={staff}>{children}</Ctx.Provider>;
}

export const useStaff = () => useContext(Ctx);
export const useCan = (perm?: Permission) => can(useContext(Ctx), perm);

/** Renders children only when the staff member has the permission (or `fallback`). */
export function Can({
  perm,
  children,
  fallback = null,
}: {
  perm: Permission;
  children: ReactNode;
  fallback?: ReactNode;
}) {
  return useCan(perm) ? children : fallback;
}
