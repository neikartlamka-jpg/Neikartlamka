import { oc } from "@orpc/contract";
import { z } from "zod";
import { Paise, Uuid } from "./common";

/**
 * The admin panel's shared core (phase2plan.md 2, 3, 5; docs/adr/016-admin-foundation.md): who am I and what may I
 * do, global search, revealing masked personal data, saved table views, internal notes, the two-person approval
 * inbox, the audit log and file exports. Spread into adminContract (admin.ts). Every procedure needs a staff
 * account; each checks its own permission on the server.
 */

// Me ------------------------------------------------------------------------------------------------------------

export const AdminMe = z.object({
  userId: Uuid,
  name: z.string(),
  /** Null when the account has no real email (phone-only sign-up). */
  email: z.string().nullable(),
  /** Every role on the account (customer, seller, rider, support, finance, catalog, admin, superadmin). */
  roles: z.array(z.string()),
  /** Every admin permission the roles give (packages/auth ADMIN_PERMISSIONS). The UI hides what isn't here. */
  permissions: z.array(z.string()),
});
export type AdminMe = z.infer<typeof AdminMe>;

// Global search -------------------------------------------------------------------------------------------------

/** Grouped search for the top bar and command palette. Sections the caller may not view are empty. Phones are masked. */
export const AdminGlobalSearch = z.object({
  orders: z.array(
    z.object({
      id: Uuid,
      orderNo: z.string(),
      customerName: z.string(),
      totalPaise: Paise,
      /** The order's status when all its shop parts agree, else "mixed". */
      status: z.string(),
    }),
  ),
  products: z.array(z.object({ id: Uuid, title: z.string(), shopName: z.string(), status: z.string() })),
  sellers: z.array(z.object({ id: Uuid, name: z.string(), status: z.string() })),
  customers: z.array(z.object({ id: Uuid, name: z.string(), phoneMasked: z.string().nullable() })),
});
export type AdminGlobalSearch = z.infer<typeof AdminGlobalSearch>;

// Reveal --------------------------------------------------------------------------------------------------------

export const REVEAL_ENTITY_TYPES = ["customer", "seller", "address", "order"] as const;
export const REVEAL_FIELDS = ["phone", "email", "address", "pan", "bank"] as const;

// Saved views ---------------------------------------------------------------------------------------------------

/** An admin page key: "orders", "sellers", "products/approvals", … */
const PageKey = z
  .string()
  .trim()
  .min(1)
  .max(60)
  .regex(/^[a-z0-9][a-z0-9/_-]*$/, "Use lower-case letters, digits, dashes and slashes only");

export const SavedView = z.object({ id: Uuid, name: z.string(), query: z.string() });
export type SavedView = z.infer<typeof SavedView>;

// Notes ---------------------------------------------------------------------------------------------------------

export const NOTE_ENTITY_TYPES = [
  "order",
  "seller_order",
  "seller",
  "customer",
  "product",
  "ticket",
  "refund",
  "return",
  "payout",
  "rider",
  "supplier",
  "approval",
] as const;

const EntityId = z.string().trim().min(1).max(80);

export const AdminNote = z.object({
  id: Uuid,
  body: z.string(),
  authorId: Uuid.nullable(),
  authorName: z.string().nullable(),
  createdAt: z.string(),
});
export type AdminNote = z.infer<typeof AdminNote>;

// Approvals -----------------------------------------------------------------------------------------------------

export const APPROVAL_STATUSES = ["pending", "approved", "rejected", "expired", "executed", "failed", "cancelled"] as const;
export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];

export const ApprovalRow = z.object({
  id: Uuid,
  kind: z.string(),
  /** Plain-English name of the kind ("Refund above the limit"). */
  kindLabel: z.string(),
  status: z.enum(APPROVAL_STATUSES),
  summary: z.string(),
  reason: z.string(),
  amountPaise: Paise.nullable(),
  entityType: z.string().nullable(),
  entityId: z.string().nullable(),
  /** The request's details as stored (what will run if approved). */
  payload: z.unknown(),
  requestedBy: z.object({ id: Uuid, name: z.string() }),
  requestedAt: z.string(),
  expiresAt: z.string(),
  decidedBy: z.object({ id: Uuid, name: z.string() }).nullable(),
  decidedAt: z.string().nullable(),
  decisionNote: z.string().nullable(),
  executedAt: z.string().nullable(),
  error: z.string().nullable(),
  /** True for the person who asked (they can't approve it). */
  mine: z.boolean(),
  /** True when the caller may approve or reject it now. */
  canDecide: z.boolean(),
});
export type ApprovalRow = z.infer<typeof ApprovalRow>;

// Audit ---------------------------------------------------------------------------------------------------------

export const AuditRow = z.object({
  id: Uuid,
  seq: z.number().int(),
  actorId: Uuid.nullable(),
  actorName: z.string().nullable(),
  actorRole: z.string(),
  action: z.string(),
  entityType: z.string(),
  entityId: z.string().nullable(),
  /** Personal data (phones, emails, PAN, account numbers, address lines) is masked. */
  before: z.unknown(),
  after: z.unknown(),
  reason: z.string().nullable(),
  ip: z.string().nullable(),
  requestId: z.string().nullable(),
  createdAt: z.string(),
});
export type AuditRow = z.infer<typeof AuditRow>;

export const AuditChainCheck = z.object({
  ok: z.boolean(),
  /** Rows checked. */
  checked: z.number().int(),
  /** The first row that doesn't fit the chain, or null. */
  brokenAt: z.number().int().nullable(),
  /** What is wrong, in plain words, or null. */
  problem: z.string().nullable(),
  checkedAt: z.string(),
});
export type AuditChainCheck = z.infer<typeof AuditChainCheck>;

// Exports -------------------------------------------------------------------------------------------------------

export const EXPORT_FORMATS = ["csv", "xlsx", "pdf"] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];
export const EXPORT_STATUSES = ["queued", "running", "ready", "failed", "expired"] as const;

export const ExportRow = z.object({
  id: Uuid,
  kind: z.string(),
  format: z.enum(EXPORT_FORMATS),
  title: z.string(),
  status: z.enum(EXPORT_STATUSES),
  fileName: z.string().nullable(),
  bytes: z.number().int().nullable(),
  rowCount: z.number().int().nullable(),
  /** Plain-English reason when it failed. */
  error: z.string().nullable(),
  createdAt: z.string(),
  finishedAt: z.string().nullable(),
  /** When the file is deleted. */
  expiresAt: z.string().nullable(),
});
export type ExportRow = z.infer<typeof ExportRow>;

export const ExportKindInfo = z.object({
  kind: z.string(),
  title: z.string(),
  description: z.string(),
  formats: z.array(z.enum(EXPORT_FORMATS)),
});
export type ExportKindInfo = z.infer<typeof ExportKindInfo>;

const Note = z.string().trim().max(500);

// Contract ------------------------------------------------------------------------------------------------------

export const adminCoreContract = {
  /** The signed-in staff member, their roles and permissions. Any staff role. */
  me: oc.input(z.object({}).strict()).output(AdminMe),
  /** Orders, products, sellers and customers matching `q`, at most 5 of each. */
  globalSearch: oc
    .input(z.object({ q: z.string().trim().min(1).max(80) }).strict())
    .output(AdminGlobalSearch),
  /** Shows one masked value in full. Needs pii.reveal; every reveal is in the audit log (without the value). */
  reveal: oc
    .input(
      z
        .object({
          entityType: z.enum(REVEAL_ENTITY_TYPES),
          entityId: Uuid,
          field: z.enum(REVEAL_FIELDS),
        })
        .strict(),
    )
    .output(z.object({ value: z.string() })),
  savedViews: {
    list: oc.input(z.object({ page: PageKey }).strict()).output(z.array(SavedView)),
    /** Saves (or replaces, by name) a view of a page for the signed-in staff member. */
    save: oc
      .input(
        z
          .object({
            page: PageKey,
            name: z.string().trim().min(1).max(60),
            query: z.string().trim().max(2000),
          })
          .strict(),
      )
      .output(SavedView),
    remove: oc.input(z.object({ id: Uuid }).strict()).output(z.object({ ok: z.literal(true) })),
  },
  notes: {
    list: oc
      .input(z.object({ entityType: z.enum(NOTE_ENTITY_TYPES), entityId: EntityId }).strict())
      .output(z.array(AdminNote)),
    add: oc
      .input(
        z
          .object({
            entityType: z.enum(NOTE_ENTITY_TYPES),
            entityId: EntityId,
            body: z.string().trim().min(1).max(4000),
          })
          .strict(),
      )
      .output(AdminNote),
  },
  approvals: {
    /** Requests the caller asked for or may decide, newest first. Default: pending. */
    list: oc
      .input(z.object({ status: z.enum(APPROVAL_STATUSES).optional() }).strict())
      .output(z.object({ items: z.array(ApprovalRow), pendingForMe: z.number().int() })),
    /** Approve (runs the action now, exactly once) or reject. The requester can never decide their own. */
    decide: oc
      .input(
        z
          .object({
            id: Uuid,
            decision: z.enum(["approve", "reject"]),
            note: Note,
          })
          .strict(),
      )
      .output(ApprovalRow),
  },
  audit: {
    list: oc
      .input(
        z
          .object({
            actorId: Uuid.optional(),
            entityType: z.string().trim().min(1).max(60).optional(),
            entityId: EntityId.optional(),
            action: z.string().trim().min(1).max(80).optional(),
            from: z.iso.date().optional(),
            to: z.iso.date().optional(),
            /** nextCursor from the previous page. */
            cursor: z.string().regex(/^\d{1,18}$/).optional(),
          })
          .strict(),
      )
      .output(z.object({ items: z.array(AuditRow), nextCursor: z.string().nullable() })),
    /** Walks the whole hash chain and says whether any row was changed, removed or reordered. */
    verifyChain: oc.input(z.object({}).strict()).output(AuditChainCheck),
  },
  exports: {
    /** The export kinds the caller may create. */
    kinds: oc.input(z.object({}).strict()).output(z.array(ExportKindInfo)),
    /** Queues a file; the worker builds it (usually within seconds). Audited. */
    create: oc
      .input(
        z
          .object({
            kind: z.string().trim().min(1).max(60),
            format: z.enum(EXPORT_FORMATS),
            params: z.record(z.string(), z.unknown()).default({}),
          })
          .strict(),
      )
      .output(ExportRow),
    /** The caller's recent exports, newest first. */
    list: oc.input(z.object({}).strict()).output(z.array(ExportRow)),
    /**
     * A link to the file, valid 15 minutes, for the same staff member only. `url` is an API path
     * (/admin/exports/<id>/file?…); the admin web app proxies it with the staff member's cookies.
     */
    download: oc
      .input(z.object({ id: Uuid }).strict())
      .output(z.object({ url: z.string(), fileName: z.string(), expiresAt: z.string() })),
  },
};
