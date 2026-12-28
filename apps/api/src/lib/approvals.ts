/**
 * Two-person approval (phase2plan.md 3, 4.7, 4.8, 5; docs/adr/016-admin-foundation.md).
 *
 * A money or policy action above its limit is not done straight away: the module calls requestApproval() with the
 * exact payload, and a second staff member approves it in the inbox (admin.approvals). Approving runs the kind's
 * executor in the same transaction, exactly once. Rules:
 *  - the requester can never approve their own request (also a CHECK in the database);
 *  - requests expire (24 hours by default) and an expired request can't be approved;
 *  - the payload is stored with its SHA-256; if the stored payload no longer matches, it is refused;
 *  - the approver needs `approvals.decide` or the kind's own permission.
 *
 * Module agents register kinds at import time:
 *   registerApprovalKind("refund_over_limit", { label, permission: "refunds.approve", schema, execute })
 */
import { createHash } from "node:crypto";
import { ORPCError } from "@orpc/server";
import { sql } from "drizzle-orm";
import type { z } from "zod";
import { approvalLimitsFrom, can, type AdminPermission, type ApprovalLimits } from "@toumun/auth";
import type { ApprovalStatus } from "@toumun/contracts";
import type { Db, Tx } from "../db";
import { audit, type AdminActor } from "../modules/admin/audit";

type Exec = Db | Tx;

export interface ApprovalKind<P = unknown> {
  /** Plain-English name for the inbox: "Refund above the limit". */
  label: string;
  /** Who besides approvals.decide holders may approve: e.g. refunds.approve, commission.manage, money.manage. */
  permission: AdminPermission;
  /** Checked when the request is made and again before it runs. */
  schema?: z.ZodType<P>;
  /**
   * Does the approved action. Runs inside the approval's transaction with the approver as actor; whatever it
   * returns is stored as the request's result. Throwing rolls everything back and the request stays pending.
   */
  execute: (tx: Tx, payload: P, ctx: { approver: AdminActor; request: ApprovalRecord }) => Promise<unknown>;
  /**
   * Optional: closes whatever was waiting on the request when it is rejected (e.g. the held refund), in the same
   * transaction, with the rejecting person as actor and their note. Throwing rolls the rejection back.
   */
  onReject?: (tx: Tx, payload: P, ctx: { actor: AdminActor; request: ApprovalRecord; note: string }) => Promise<void>;
}

export interface ApprovalRecord {
  id: string;
  kind: string;
  status: ApprovalStatus;
  summary: string;
  payload: unknown;
  payloadHash: string;
  amountPaise: number | null;
  reason: string;
  entityType: string | null;
  entityId: string | null;
  requestedBy: string;
  requestedAt: Date;
  expiresAt: Date;
  decidedBy: string | null;
  decidedAt: Date | null;
  decisionNote: string | null;
  executedAt: Date | null;
  result: unknown;
  error: string | null;
}

const registry = new Map<string, ApprovalKind<never>>();

/** Adds a kind of request. Call once at module load; registering the same kind twice is a programming error. */
export function registerApprovalKind<P>(kind: string, def: ApprovalKind<P>): void {
  if (!/^[a-z][a-z0-9_]{1,59}$/.test(kind)) throw new Error(`Bad approval kind name "${kind}"`);
  if (registry.has(kind)) throw new Error(`Approval kind "${kind}" is registered twice`);
  registry.set(kind, def as unknown as ApprovalKind<never>);
}

export const approvalKind = (kind: string): ApprovalKind<unknown> | undefined =>
  registry.get(kind) as ApprovalKind<unknown> | undefined;

/** For tests only: forget a kind registered by the test. */
export function unregisterApprovalKind(kind: string): void {
  registry.delete(kind);
}

/** JSON with object keys sorted at every depth, so the same payload always gives the same text (and hash). */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map((v) => canonicalJson(v)).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
}

/** What the hash covers: the kind, who asked, the amount and the payload. Changing any of them breaks it. */
export const approvalHash = (r: { kind: string; requestedBy: string; amountPaise: number | null; payload: unknown }) =>
  createHash("sha256")
    .update(canonicalJson({ kind: r.kind, requestedBy: r.requestedBy, amountPaise: r.amountPaise, payload: r.payload }))
    .digest("hex");

/** The owner's limits above which a second person must approve (settings key "approvals"; defaults in @toumun/auth). */
export async function getApprovalLimits(db: Exec): Promise<ApprovalLimits> {
  const r = await db.execute<{ value: unknown }>(sql`select value from settings where key = 'approvals'`);
  return approvalLimitsFrom(r.rows[0]?.value);
}

/**
 * Stores a request for a second person. Validates the payload against the kind's schema, hashes it, sets the expiry
 * and writes an audit entry. Returns the new request's id. Use inside the module's own transaction.
 */
export async function requestApproval<P>(
  tx: Exec,
  input: {
    kind: string;
    payload: P;
    reason: string;
    requestedBy: AdminActor;
    amountPaise?: number | null;
    /** One line for the inbox; defaults to the kind's label. */
    summary?: string;
    entityType?: string;
    entityId?: string;
    /** Hours until it expires; defaults to the owner's setting (24). */
    expiresInHours?: number;
  },
): Promise<{ id: string; expiresAt: Date }> {
  const def = approvalKind(input.kind);
  if (!def) throw new Error(`Approval kind "${input.kind}" is not registered`);
  const reason = input.reason.trim();
  if (reason.length < 3) throw new ORPCError("BAD_REQUEST", { message: "Write why this is needed. The approver sees it." });
  const payload = def.schema ? def.schema.parse(input.payload) : input.payload;
  const amountPaise = input.amountPaise ?? null;
  if (amountPaise !== null && (!Number.isSafeInteger(amountPaise) || amountPaise < 0))
    throw new Error("amountPaise must be a whole number of paise");
  const hours = input.expiresInHours ?? (await getApprovalLimits(tx)).expiryHours;
  const requestedBy = input.requestedBy.user.id;
  const hash = approvalHash({ kind: input.kind, requestedBy, amountPaise, payload });
  const r = await tx.execute<{ id: string; expires_at: Date }>(sql`
    insert into approval_requests (kind, summary, payload, payload_hash, amount_paise, reason, entity_type, entity_id, requested_by, expires_at)
    values (${input.kind}, ${input.summary ?? def.label}, ${JSON.stringify(payload)}::jsonb, ${hash}, ${amountPaise}, ${reason},
      ${input.entityType ?? null}, ${input.entityId ?? null}, ${requestedBy}, now() + make_interval(hours => ${hours}))
    returning id, expires_at`);
  const row = r.rows[0]!;
  await audit(tx, input.requestedBy, {
    action: "approval.request",
    entityType: "approval",
    entityId: row.id,
    after: { kind: input.kind, amountPaise, summary: input.summary ?? def.label, entityType: input.entityType, entityId: input.entityId },
    reason,
  });
  return { id: row.id, expiresAt: new Date(row.expires_at) };
}

type Row = {
  id: string;
  kind: string;
  status: ApprovalStatus;
  summary: string;
  payload: unknown;
  payload_hash: string;
  amount_paise: string | null;
  reason: string;
  entity_type: string | null;
  entity_id: string | null;
  requested_by: string;
  requested_at: Date;
  expires_at: Date;
  decided_by: string | null;
  decided_at: Date | null;
  decision_note: string | null;
  executed_at: Date | null;
  result: unknown;
  error: string | null;
};

export const toRecord = (r: Row): ApprovalRecord => ({
  id: r.id,
  kind: r.kind,
  status: r.status,
  summary: r.summary,
  payload: r.payload,
  payloadHash: r.payload_hash,
  amountPaise: r.amount_paise === null ? null : Number(r.amount_paise),
  reason: r.reason,
  entityType: r.entity_type,
  entityId: r.entity_id,
  requestedBy: r.requested_by,
  requestedAt: new Date(r.requested_at),
  expiresAt: new Date(r.expires_at),
  decidedBy: r.decided_by,
  decidedAt: r.decided_at ? new Date(r.decided_at) : null,
  decisionNote: r.decision_note,
  executedAt: r.executed_at ? new Date(r.executed_at) : null,
  result: r.result,
  error: r.error,
});

/** Whether this staff member may approve or reject requests of this kind (ignoring who asked). */
export function mayDecideKind(role: string, kind: string): boolean {
  const def = approvalKind(kind);
  if (!def) return false;
  return can(role, "approvals.decide") || can(role, def.permission);
}

/** Marks pending requests past their expiry as expired. Run by the worker; safe to call any time. */
export async function expireApprovals(db: Exec): Promise<number> {
  const r = await db.execute(sql`
    update approval_requests set status = 'expired' where status = 'pending' and expires_at <= now() returning id`);
  return r.rows.length;
}

/**
 * Approves (and runs) or rejects a request. Own transaction: the row is locked, so two people pressing Approve at
 * once can't run it twice. Throws an ORPCError with a plain message when it can't be decided.
 */
export async function decideApproval(
  db: Db,
  input: { id: string; decision: "approve" | "reject"; note: string; actor: AdminActor },
): Promise<ApprovalRecord> {
  const note = input.note.trim();
  if (input.decision === "reject" && note.length < 3)
    throw new ORPCError("BAD_REQUEST", { message: "Write why you are rejecting it. The person who asked sees it." });
  // Expire first, outside the decision, so an expired request reads "expired" even though the decision is refused.
  await db.execute(sql`
    update approval_requests set status = 'expired' where id = ${input.id} and status = 'pending' and expires_at <= now()`);
  return db.transaction(async (tx) => {
    const r = await tx.execute<Row>(sql`select * from approval_requests where id = ${input.id} for update`);
    const row = r.rows[0];
    if (!row) throw new ORPCError("NOT_FOUND", { message: "Approval request not found." });
    const req = toRecord(row);
    if (req.status === "expired")
      throw new ORPCError("CONFLICT", { message: "This request has expired. Ask for it again if it is still needed." });
    if (req.status !== "pending")
      throw new ORPCError("CONFLICT", { message: "This request has already been decided. Refresh the page." });
    if (req.requestedBy === input.actor.user.id)
      throw new ORPCError("FORBIDDEN", { message: "You asked for this, so someone else has to approve or reject it." });
    const def = approvalKind(req.kind);
    if (!def) throw new ORPCError("CONFLICT", { message: "This kind of request can't be decided here yet." });
    if (!mayDecideKind(input.actor.adminRole, req.kind))
      throw new ORPCError("FORBIDDEN", { message: "Your role can't approve this kind of request. Ask the owner." });
    const expected = approvalHash({ kind: req.kind, requestedBy: req.requestedBy, amountPaise: req.amountPaise, payload: req.payload });
    if (expected !== req.payloadHash) {
      console.error("approval payload hash mismatch", { id: req.id, kind: req.kind });
      throw new ORPCError("CONFLICT", {
        message: "This request was changed after it was made, so it can't be approved. Ask for it again.",
      });
    }

    if (input.decision === "reject") {
      const done = await tx.execute<Row>(sql`
        update approval_requests set status = 'rejected', decided_by = ${input.actor.user.id}, decided_at = now(), decision_note = ${note}
        where id = ${req.id} returning *`);
      await audit(tx, input.actor, { action: "approval.reject", entityType: "approval", entityId: req.id, after: { kind: req.kind }, reason: note });
      if (def.onReject) {
        const payload = def.schema ? def.schema.parse(req.payload) : req.payload;
        await def.onReject(tx, payload as never, { actor: input.actor, request: req, note });
      }
      return toRecord(done.rows[0]!);
    }

    const payload = def.schema ? def.schema.parse(req.payload) : req.payload;
    await tx.execute(sql`
      update approval_requests set status = 'approved', decided_by = ${input.actor.user.id}, decided_at = now(), decision_note = ${note || null}
      where id = ${req.id}`);
    const result = await def.execute(tx, payload as never, { approver: input.actor, request: req });
    const done = await tx.execute<Row>(sql`
      update approval_requests set status = 'executed', executed_at = now(), result = ${JSON.stringify(result ?? null)}::jsonb
      where id = ${req.id} returning *`);
    await audit(tx, input.actor, {
      action: "approval.approve",
      entityType: "approval",
      entityId: req.id,
      after: { kind: req.kind, amountPaise: req.amountPaise, entityType: req.entityType, entityId: req.entityId },
      reason: note || null,
    });
    return toRecord(done.rows[0]!);
  });
}
