import { oc } from "@orpc/contract";
import { z } from "zod";
import { Uuid } from "./common";

/**
 * Staff and security (phase2plan.md 4.16): invite staff by email and phone with roles, change roles,
 * deactivate/reactivate, see and end each person's sessions, last sign-in time and address, reset a lost
 * authenticator. Only the owner (super admin, `staff.manage`). The owner's own account (ADMIN_EMAIL on the server)
 * can't be demoted, deactivated or reset here, and nobody can lock themselves out. Every change is audited.
 */

export const ADMIN_STAFF_ROLES = ["support", "finance", "catalog", "admin", "superadmin"] as const;
export type AdminStaffRole = (typeof ADMIN_STAFF_ROLES)[number];

const Reason = z.string().trim().min(3).max(500);
const Roles = z
  .array(z.enum(ADMIN_STAFF_ROLES))
  .min(1, "Pick at least one role.")
  .max(5)
  .refine((r) => new Set(r).size === r.length, "Each role once.");
const IndianMobile = z
  .string()
  .trim()
  .regex(/^(\+91)?[6-9]\d{9}$/, "Enter a 10-digit Indian mobile number.");

export const StaffMemberRow = z.object({
  id: Uuid,
  name: z.string(),
  email: z.string().nullable(),
  /** Masked (+91 98•••••301). */
  phoneMasked: z.string().nullable(),
  roles: z.array(z.enum(ADMIN_STAFF_ROLES)),
  status: z.enum(["active", "deactivated"]),
  /** The server's ADMIN_EMAIL account: can't be changed here. */
  owner: z.boolean(),
  /** The signed-in person (can't change their own roles or deactivate themselves). */
  me: z.boolean(),
  mfaEnabled: z.boolean(),
  lastSignInAt: z.string().nullable(),
  lastSignInIp: z.string().nullable(),
  /** Admin-panel sessions still open (signed in with the second step, not expired). */
  activeSessions: z.number().int(),
  createdAt: z.string(),
});
export type StaffMemberRow = z.infer<typeof StaffMemberRow>;

export const StaffInviteRow = z.object({
  id: Uuid,
  email: z.string(),
  phone: z.string().nullable(),
  name: z.string().nullable(),
  roles: z.array(z.enum(ADMIN_STAFF_ROLES)),
  status: z.enum(["pending", "accepted", "expired", "revoked"]),
  invitedBy: z.string().nullable(),
  createdAt: z.string(),
  expiresAt: z.string(),
  acceptedAt: z.string().nullable(),
});
export type StaffInviteRow = z.infer<typeof StaffInviteRow>;

export const StaffSessionRow = z.object({
  id: Uuid,
  createdAt: z.string(),
  lastSeenAt: z.string(),
  expiresAt: z.string(),
  ip: z.string().nullable(),
  /** "Chrome on Mac", "Safari on iPhone"… or "Unknown device". */
  device: z.string(),
  /** Signed in to the admin panel with the second step (otherwise a shop-site session). */
  admin: z.boolean(),
  /** The caller's own current session. */
  current: z.boolean(),
});
export type StaffSessionRow = z.infer<typeof StaffSessionRow>;

export const StaffActivityRow = z.object({
  id: Uuid,
  action: z.string(),
  actorName: z.string().nullable(),
  reason: z.string().nullable(),
  ip: z.string().nullable(),
  createdAt: z.string(),
});

export const StaffDetail = z.object({
  member: StaffMemberRow,
  sessions: z.array(StaffSessionRow),
  /** Changes to this account and its sign-ins, newest first. */
  activity: z.array(StaffActivityRow),
});
export type StaffDetail = z.infer<typeof StaffDetail>;

/** What each role may do, straight from packages/auth (so the page can't drift from the API's checks). */
export const StaffRoleMatrixRow = z.object({
  role: z.enum(ADMIN_STAFF_ROLES),
  label: z.string(),
  permissions: z.array(z.string()),
});
export type StaffRoleMatrixRow = z.infer<typeof StaffRoleMatrixRow>;

export const adminStaffContract = {
  staff: {
    /** Everyone with a staff role, the invitations and the role matrix. staff.manage. */
    list: oc
      .input(z.object({ q: z.string().trim().max(80).optional() }).strict())
      .output(
        z.object({
          members: z.array(StaffMemberRow),
          invites: z.array(StaffInviteRow),
          roles: z.array(StaffRoleMatrixRow),
        }),
      ),
    /** Names of everyone who has (or had) a staff role, for the audit log's "Who" filter. audit.view or staff.manage. */
    directory: oc
      .input(z.object({}).strict())
      .output(z.array(z.object({ id: Uuid, name: z.string(), roles: z.array(z.string()) }))),
    detail: oc.input(z.object({ id: Uuid }).strict()).output(StaffDetail),
    /**
     * Invites someone by email (and phone) with roles. Sends the invitation email (link valid 72 hours, single use).
     * `devLink` is filled only outside production, so the link can be opened without a mail server.
     */
    invite: oc
      .input(
        z
          .object({
            email: z.email().max(120),
            phone: IndianMobile.optional(),
            name: z.string().trim().min(2).max(80),
            roles: Roles,
          })
          .strict(),
      )
      .output(z.object({ invite: StaffInviteRow, devLink: z.string().nullable() })),
    /** A new link (the old one stops working) and a fresh 72 hours. */
    resendInvite: oc
      .input(z.object({ id: Uuid }).strict())
      .output(z.object({ invite: StaffInviteRow, devLink: z.string().nullable() })),
    revokeInvite: oc.input(z.object({ id: Uuid, reason: Reason }).strict()).output(StaffInviteRow),
    /** Replaces the person's staff roles (their customer/seller/rider roles stay). */
    setRoles: oc
      .input(z.object({ id: Uuid, roles: Roles, reason: Reason }).strict())
      .output(StaffMemberRow),
    /** Blocks the account and ends every session. `confirmName` must be typed exactly as the person's name. */
    deactivate: oc
      .input(z.object({ id: Uuid, reason: Reason, confirmName: z.string().trim().min(1).max(80) }).strict())
      .output(StaffMemberRow),
    reactivate: oc.input(z.object({ id: Uuid, reason: Reason }).strict()).output(StaffMemberRow),
    /** Ends one session (signs that device out). */
    revokeSession: oc
      .input(z.object({ id: Uuid, sessionId: Uuid }).strict())
      .output(z.object({ ok: z.literal(true) })),
    /** Ends every session of the person (not the caller's own current one). */
    revokeAllSessions: oc
      .input(z.object({ id: Uuid, reason: Reason }).strict())
      .output(z.object({ ended: z.number().int() })),
    /** Lost phone: turns the authenticator off and ends their sessions; they set it up again at next sign-in. */
    resetMfa: oc.input(z.object({ id: Uuid, reason: Reason }).strict()).output(StaffMemberRow),
  },
};

/** What the invitation page shows before the person sets a password (public, by token). */
export const StaffInvitePreview = z.object({
  email: z.string(),
  name: z.string().nullable(),
  roles: z.array(z.enum(ADMIN_STAFF_ROLES)),
  status: z.enum(["pending", "accepted", "expired", "revoked"]),
  expiresAt: z.string(),
});
export type StaffInvitePreview = z.infer<typeof StaffInvitePreview>;
