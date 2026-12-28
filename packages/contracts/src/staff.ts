import { oc } from "@orpc/contract";
import { z } from "zod";
import { Uuid } from "./common";
import { SELLER_ROLES, STAFF_ROLES } from "./constants";

export type SellerRole = (typeof SELLER_ROLES)[number];
export type StaffRole = (typeof STAFF_ROLES)[number];

/**
 * What a shop member may do. Enforced by the API on every call (apps/api/src/orpc.ts sellerCan), and used by the
 * seller web and app to hide what a role can't open.
 * - orders: order inbox, accept/pack/hand over, packing slips and invoices
 * - catalog: products, stock, reviews and promotions
 * - reports: sales figures and reports
 * - settings: shop page, opening hours, open/closed
 * - payouts: earnings, statements, bank details and payouts
 * - staff: invite, change and remove staff
 */
export const SELLER_PERMISSIONS = ["orders", "catalog", "reports", "settings", "payouts", "staff"] as const;
export type SellerPermission = (typeof SELLER_PERMISSIONS)[number];

export const ROLE_PERMISSIONS: Record<SellerRole, readonly SellerPermission[]> = {
  owner: SELLER_PERMISSIONS,
  manager: ["orders", "catalog", "reports", "settings"],
  packer: ["orders"],
  catalog: ["catalog"],
};

export const sellerCan = (role: string | null | undefined, permission: SellerPermission): boolean =>
  !!role && (ROLE_PERMISSIONS[role as SellerRole]?.includes(permission) ?? false);

export const StaffMember = z.object({
  userId: Uuid,
  name: z.string(),
  phone: z.string().nullable(),
  email: z.string().nullable(),
  role: z.enum(SELLER_ROLES),
  since: z.string(),
  isYou: z.boolean(),
});
export type StaffMember = z.infer<typeof StaffMember>;

export const StaffInvite = z.object({
  id: Uuid,
  phone: z.string().nullable(),
  email: z.string().nullable(),
  role: z.enum(SELLER_ROLES),
  createdAt: z.string(),
});
export type StaffInvite = z.infer<typeof StaffInvite>;

export const StaffList = z.object({ members: z.array(StaffMember), invites: z.array(StaffInvite) });
export type StaffList = z.infer<typeof StaffList>;

export const StaffMe = z.object({
  role: z.enum(SELLER_ROLES),
  permissions: z.array(z.enum(SELLER_PERMISSIONS)),
  shopName: z.string(),
});
export type StaffMe = z.infer<typeof StaffMe>;

const IndianPhone = z
  .string()
  .trim()
  .transform((s) => s.replace(/[\s-]/g, ""))
  .transform((s) => (/^\d{10}$/.test(s) ? `+91${s}` : /^91\d{10}$/.test(s) ? `+${s}` : s))
  .pipe(z.string().regex(/^\+91[6-9]\d{9}$/, "Enter a 10-digit mobile number."));

export const StaffInviteInput = z
  .object({
    phone: IndianPhone.optional(),
    email: z.string().trim().toLowerCase().pipe(z.email("Enter a valid email.")).optional(),
    role: z.enum(STAFF_ROLES),
    /** Step-up code (account.stepUpStart purpose "staff"): adding someone to the shop is confirmed by the owner. */
    stepUpCode: z.string().trim().max(12).optional(),
  })
  .strict()
  .refine((v) => Boolean(v.phone) !== Boolean(v.email), { message: "Give a phone number or an email." });

export const staffContract = {
  /** The signed-in member's own role and permissions. Any shop member. */
  me: oc.input(z.object({}).strict()).output(StaffMe),
  /** Owner only. */
  list: oc.input(z.object({}).strict()).output(StaffList),
  invite: oc.input(StaffInviteInput).output(StaffInvite),
  cancelInvite: oc.input(z.object({ id: Uuid }).strict()).output(z.object({ ok: z.literal(true) })),
  setRole: oc.input(z.object({ userId: Uuid, role: z.enum(STAFF_ROLES) }).strict()).output(StaffMember),
  remove: oc.input(z.object({ userId: Uuid }).strict()).output(z.object({ ok: z.literal(true) })),
};
