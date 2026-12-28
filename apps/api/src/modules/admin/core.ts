import { createHash } from "node:crypto";
import { ORPCError } from "@orpc/server";
import { sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { canAny, permissionsOf, rolesOf, type AdminPermission } from "@toumun/auth";
import type { ApprovalRow, AuditRow, NOTE_ENTITY_TYPES, SavedView } from "@toumun/contracts";
import { badRequest, notFound, os, requireStaff, recentSecondStep } from "../../orpc";
import type { Db } from "../../db";
import {
  approvalKind,
  decideApproval,
  expireApprovals,
  mayDecideKind,
  toRecord,
  type ApprovalRecord,
} from "../../lib/approvals";
import { createExport, exportKindsFor, exportLink, registerExport, toExportRow } from "../../lib/exports";
import { isPlaceholderEmail, maskPhone, maskPii } from "../../lib/pii";
import { audit, iso } from "./audit";
import { verifyAnchors } from "../../lib/audit-anchor";

/**
 * The admin panel's shared core (contract: packages/contracts/src/admin-core.ts; guide: docs/adr/016-admin-foundation.md).
 */

const IST = sql`'Asia/Kolkata'`;
const likeOf = (q: string) => `%${q.replace(/[%_\\]/g, (m) => `\\${m}`)}%`;

// Me ------------------------------------------------------------------------------------------------------------

const me = os.admin.me.use(requireStaff()).handler(async ({ context }) => {
  const r = await context.db.execute<{ id: string; name: string; email: string; role: string }>(
    sql`select id, name, email, role from users where id = ${context.user.id}`,
  );
  const u = r.rows[0];
  if (!u) throw notFound("Account");
  return {
    userId: u.id,
    name: u.name,
    email: u.email && !isPlaceholderEmail(u.email) ? u.email : null,
    roles: rolesOf(u.role),
    permissions: permissionsOf(u.role),
  };
});

// Global search -------------------------------------------------------------------------------------------------

const globalSearch = os.admin.globalSearch.use(requireStaff()).handler(async ({ input, context }) => {
  const { db, adminRole } = context;
  const q = input.q.trim();
  const like = likeOf(q);
  const prefix = `${q.replace(/[%_\\]/g, (m) => `\\${m}`)}%`;
  const digits = q.replace(/\D/g, "");
  const phoneLike = digits.length >= 4 ? `%${digits}%` : null;
  const may = (...p: AdminPermission[]) => canAny(adminRole, p);

  const [orders, products, sellers, customers] = await Promise.all([
    may("orders.view")
      ? db.execute<{ id: string; order_no: string; customer_name: string | null; total_paise: string; status: string | null }>(sql`
          select o.id, o.order_no, o.address->>'name' as customer_name, o.total_paise,
            case when count(distinct so.status) = 1 then min(so.status) when count(so.id) = 0 then 'placed' else 'mixed' end as status
          from orders o left join seller_orders so on so.order_id = o.id
          where o.order_no ilike ${like}
            or exists (select 1 from seller_orders x where x.order_id = o.id and x.sub_order_no ilike ${like})
            or (${phoneLike}::text is not null and regexp_replace(o.address->>'phone', '\\D', '', 'g') like ${phoneLike})
          group by o.id order by o.placed_at desc limit 5`)
      : null,
    may("sellers.view", "catalog.manage")
      ? db.execute<{ id: string; title: string; shop_name: string; status: string }>(sql`
          select p.id, p.title, st.name as shop_name, p.status from products p join stores st on st.id = p.store_id
          where p.deleted_at is null and (p.title ilike ${like} or p.brand ilike ${like})
          order by (p.title ilike ${prefix}) desc, p.updated_at desc limit 5`)
      : null,
    may("sellers.view")
      ? db.execute<{ id: string; name: string; status: string }>(sql`
          select se.id, coalesce(st.name, se.display_name) as name, se.status
          from sellers se left join stores st on st.seller_id = se.id and st.deleted_at is null
          where se.display_name ilike ${like} or se.legal_name ilike ${like} or st.name ilike ${like}
            or (${phoneLike}::text is not null and regexp_replace(st.phone, '\\D', '', 'g') like ${phoneLike})
          order by se.updated_at desc limit 5`)
      : null,
    may("customers.view")
      ? db.execute<{ id: string; name: string; phone_number: string | null }>(sql`
          select u.id, u.name, u.phone_number from users u
          where u.name ilike ${like}
            or (${phoneLike}::text is not null and u.phone_number like ${phoneLike})
            or (position('@' in ${q}) > 0 and u.email ilike ${like})
          order by (u.name ilike ${prefix}) desc, u.created_at desc limit 5`)
      : null,
  ]);
  return {
    orders: (orders?.rows ?? []).map((o) => ({
      id: o.id,
      orderNo: o.order_no,
      customerName: o.customer_name ?? "",
      totalPaise: Number(o.total_paise),
      status: o.status ?? "placed",
    })),
    products: (products?.rows ?? []).map((p) => ({ id: p.id, title: p.title, shopName: p.shop_name, status: p.status })),
    sellers: (sellers?.rows ?? []).map((s) => ({ id: s.id, name: s.name, status: s.status })),
    customers: (customers?.rows ?? []).map((c) => ({ id: c.id, name: c.name, phoneMasked: maskPhone(c.phone_number) })),
  };
});

// Reveal --------------------------------------------------------------------------------------------------------

type AddressLike = { line1?: string | null; line2?: string | null; landmark?: string | null; locality?: string | null; city?: string | null; district?: string | null; pincode?: string | null };
const formatAddress = (a: AddressLike) =>
  [a.line1, a.line2, a.landmark, a.locality, a.city, a.district, a.pincode].filter((x) => x && String(x).trim()).join(", ");

async function revealValue(db: Db, entityType: string, entityId: string, field: string): Promise<string | null> {
  if (entityType === "customer") {
    if (field === "pan" || field === "bank") throw badRequest("Customers don't have this.");
    const r = await db.execute<{ phone_number: string | null; email: string; address: AddressLike | null }>(sql`
      select u.phone_number, u.email,
        (select to_jsonb(a) from addresses a where a.user_id = u.id order by a.is_default desc, a.created_at desc limit 1) as address
      from users u where u.id = ${entityId}`);
    const u = r.rows[0];
    if (!u) throw notFound("Customer");
    if (field === "phone") return u.phone_number;
    if (field === "email") return u.email && !isPlaceholderEmail(u.email) ? u.email : null;
    return u.address ? formatAddress(u.address) : null;
  }
  if (entityType === "seller") {
    const r = await db.execute<{
      store_phone: string | null;
      owner_phone: string | null;
      contact_email: string | null;
      owner_email: string;
      pan_last4: string | null;
      pan_holder_name: string | null;
      store: AddressLike | null;
      payout: { method: string; holder_name: string; account_last4: string | null; ifsc: string | null; upi_id: string | null } | null;
    }>(sql`
      select st.phone as store_phone, u.phone_number as owner_phone, se.contact_email, u.email as owner_email, se.pan_last4, se.pan_holder_name,
        case when st.id is null then null else jsonb_build_object('line1', st.line1, 'locality', st.locality, 'city', st.city, 'district', st.district, 'pincode', st.pincode) end as store,
        (select to_jsonb(pa) from seller_payout_accounts pa where pa.seller_id = se.id order by pa.is_primary desc, pa.created_at desc limit 1) as payout
      from sellers se join users u on u.id = se.owner_user_id left join stores st on st.seller_id = se.id and st.deleted_at is null
      where se.id = ${entityId} limit 1`);
    const s = r.rows[0];
    if (!s) throw notFound("Seller");
    if (field === "phone") return [s.store_phone, s.owner_phone && s.owner_phone !== s.store_phone ? `owner ${s.owner_phone}` : null].filter(Boolean).join(" · ") || null;
    if (field === "email") return s.contact_email ?? (isPlaceholderEmail(s.owner_email) ? null : s.owner_email);
    if (field === "address") return s.store ? formatAddress(s.store) : null;
    // Only the last 4 of the PAN is stored (the full number is checked once at onboarding).
    if (field === "pan") return s.pan_last4 ? `PAN ending ${s.pan_last4}${s.pan_holder_name ? ` · ${s.pan_holder_name}` : ""}` : null;
    const p = s.payout;
    if (!p) return null;
    return p.method === "upi"
      ? `UPI ${p.upi_id ?? ""} · ${p.holder_name}`
      : `${p.holder_name} · account ending ${p.account_last4 ?? "????"}${p.ifsc ? ` · IFSC ${p.ifsc}` : ""}`;
  }
  if (entityType === "address") {
    if (field === "pan" || field === "bank" || field === "email") throw badRequest("Addresses don't have this.");
    const r = await db.execute<AddressLike & { phone: string | null }>(sql`
      select phone, line1, line2, landmark, locality, city, district, pincode from addresses where id = ${entityId}`);
    const a = r.rows[0];
    if (!a) throw notFound("Address");
    return field === "phone" ? a.phone : formatAddress(a);
  }
  // order: the delivery address snapshot taken at checkout, and the customer's email.
  if (field === "pan" || field === "bank") throw badRequest("Orders don't have this.");
  const r = await db.execute<{ address: AddressLike & { phone?: string | null }; email: string }>(sql`
    select o.address, u.email from orders o join users u on u.id = o.user_id where o.id = ${entityId}`);
  const o = r.rows[0];
  if (!o) throw notFound("Order");
  if (field === "phone") return o.address.phone ?? null;
  if (field === "email") return isPlaceholderEmail(o.email) ? null : o.email;
  return formatAddress(o.address);
}

const reveal = os.admin.reveal.use(requireStaff("pii.reveal")).handler(async ({ input, context }) => {
  const value = await revealValue(context.db, input.entityType, input.entityId, input.field);
  if (value === null || value === "") throw new ORPCError("NOT_FOUND", { message: "We don't hold that for this record." });
  // Logged without the value: who looked at what, when, from where.
  await audit(context.db, context, {
    action: "pii.reveal",
    entityType: input.entityType,
    entityId: input.entityId,
    after: { field: input.field },
  });
  return { value };
});

// Saved views ---------------------------------------------------------------------------------------------------

const MAX_VIEWS_PER_PAGE = 30;

const savedViewsList = os.admin.savedViews.list.use(requireStaff()).handler(async ({ input, context }) => {
  const r = await context.db.execute<SavedView>(sql`
    select id, name, query from saved_views where user_id = ${context.user.id} and page = ${input.page} order by name`);
  return r.rows;
});

const savedViewsSave = os.admin.savedViews.save.use(requireStaff()).handler(async ({ input, context }) => {
  const query = input.query.replace(/^\?/, "");
  return context.db.transaction(async (tx) => {
    const count = await tx.execute<{ n: number; exists: boolean }>(sql`
      select count(*)::int as n, bool_or(name = ${input.name}) as exists from saved_views where user_id = ${context.user.id} and page = ${input.page}`);
    const c = count.rows[0];
    if (c && !c.exists && c.n >= MAX_VIEWS_PER_PAGE)
      throw badRequest(`You can keep up to ${MAX_VIEWS_PER_PAGE} views on a page. Delete one first.`);
    const r = await tx.execute<SavedView>(sql`
      insert into saved_views (user_id, page, name, query) values (${context.user.id}, ${input.page}, ${input.name}, ${query})
      on conflict (user_id, page, name) do update set query = excluded.query, updated_at = now()
      returning id, name, query`);
    return r.rows[0]!;
  });
});

const savedViewsRemove = os.admin.savedViews.remove.use(requireStaff()).handler(async ({ input, context }) => {
  const r = await context.db.execute(sql`delete from saved_views where id = ${input.id} and user_id = ${context.user.id} returning id`);
  if (!r.rows[0]) throw notFound("Saved view");
  return { ok: true as const };
});

// Notes ---------------------------------------------------------------------------------------------------------

type NoteEntity = (typeof NOTE_ENTITY_TYPES)[number];
/** Who may read and write notes on each kind of object: the same people who can see the object. */
const NOTE_PERMISSIONS: Record<NoteEntity, AdminPermission[]> = {
  order: ["orders.view"],
  seller_order: ["orders.view"],
  refund: ["orders.view", "refunds.approve"],
  return: ["orders.view"],
  seller: ["sellers.view"],
  customer: ["customers.view"],
  product: ["catalog.manage", "sellers.view"],
  ticket: ["care.manage"],
  payout: ["money.view"],
  rider: ["delivery.manage", "orders.manage"],
  supplier: ["inventory.manage"],
  approval: ["approvals.decide", "refunds.approve", "commission.manage", "money.manage"],
};

function assertNoteAccess(role: string, entityType: NoteEntity) {
  if (!canAny(role, NOTE_PERMISSIONS[entityType]))
    throw new ORPCError("FORBIDDEN", { message: "Your role can't see notes on this." });
}

const notesList = os.admin.notes.list.use(requireStaff()).handler(async ({ input, context }) => {
  assertNoteAccess(context.adminRole, input.entityType);
  const r = await context.db.execute<{ id: string; body: string; author_id: string | null; author_name: string | null; created_at: Date }>(sql`
    select n.id, n.body, n.author_id, u.name as author_name, n.created_at from admin_notes n left join users u on u.id = n.author_id
    where n.entity_type = ${input.entityType} and n.entity_id = ${input.entityId} order by n.created_at desc limit 200`);
  return r.rows.map((n) => ({ id: n.id, body: n.body, authorId: n.author_id, authorName: n.author_name, createdAt: iso(n.created_at) }));
});

const notesAdd = os.admin.notes.add.use(requireStaff()).handler(async ({ input, context }) => {
  assertNoteAccess(context.adminRole, input.entityType);
  return context.db.transaction(async (tx) => {
    const r = await tx.execute<{ id: string; created_at: Date }>(sql`
      insert into admin_notes (entity_type, entity_id, author_id, body) values (${input.entityType}, ${input.entityId}, ${context.user.id}, ${input.body})
      returning id, created_at`);
    const n = r.rows[0]!;
    // The note's text stays out of the log (it may name people); the log says a note was added and where.
    await audit(tx, context, { action: "note.add", entityType: input.entityType, entityId: input.entityId, after: { noteId: n.id } });
    return { id: n.id, body: input.body, authorId: context.user.id, authorName: context.user.name, createdAt: iso(n.created_at) };
  });
});

// Approvals -----------------------------------------------------------------------------------------------------

type ApprovalDbRow = Parameters<typeof toRecord>[0] & { requester_name: string; decider_name: string | null };

function approvalOut(r: ApprovalRecord & { requesterName: string; deciderName: string | null }, me: { id: string; role: string }): ApprovalRow {
  const mine = r.requestedBy === me.id;
  return {
    id: r.id,
    kind: r.kind,
    kindLabel: approvalKind(r.kind)?.label ?? r.kind.replaceAll("_", " "),
    status: r.status,
    summary: r.summary,
    reason: r.reason,
    amountPaise: r.amountPaise,
    entityType: r.entityType,
    entityId: r.entityId,
    payload: maskPii(r.payload),
    requestedBy: { id: r.requestedBy, name: r.requesterName },
    requestedAt: r.requestedAt.toISOString(),
    expiresAt: r.expiresAt.toISOString(),
    decidedBy: r.decidedBy ? { id: r.decidedBy, name: r.deciderName ?? "" } : null,
    decidedAt: r.decidedAt?.toISOString() ?? null,
    decisionNote: r.decisionNote,
    executedAt: r.executedAt?.toISOString() ?? null,
    error: r.error,
    mine,
    canDecide: r.status === "pending" && !mine && r.expiresAt.getTime() > Date.now() && mayDecideKind(me.role, r.kind),
  };
}

async function loadApprovals(db: Db, where: SQL) {
  const r = await db.execute<ApprovalDbRow>(sql`
    select a.*, ru.name as requester_name, du.name as decider_name from approval_requests a
    join users ru on ru.id = a.requested_by left join users du on du.id = a.decided_by
    where ${where} order by a.requested_at desc limit 200`);
  return r.rows.map((x) => ({ ...toRecord(x), requesterName: x.requester_name, deciderName: x.decider_name }));
}

const approvalsList = os.admin.approvals.list.use(requireStaff()).handler(async ({ input, context }) => {
  await expireApprovals(context.db);
  const me = { id: context.user.id, role: context.adminRole };
  const rows = await loadApprovals(context.db, sql`a.status = ${input.status ?? "pending"}`);
  const items = rows
    .filter((r) => r.requestedBy === me.id || mayDecideKind(me.role, r.kind) || canAny(me.role, ["audit.view"]))
    .map((r) => approvalOut(r, me));
  return { items, pendingForMe: items.filter((i) => i.canDecide).length };
});

const approvalsDecide = os.admin.approvals.decide.use(requireStaff()).use(recentSecondStep).handler(async ({ input, context }) => {
  await decideApproval(context.db, { id: input.id, decision: input.decision, note: input.note, actor: context });
  const [row] = await loadApprovals(context.db, sql`a.id = ${input.id}`);
  return approvalOut(row!, { id: context.user.id, role: context.adminRole });
});

// Audit log -----------------------------------------------------------------------------------------------------

type AuditDbRow = {
  id: string;
  seq: string;
  actor_id: string | null;
  actor_name: string | null;
  actor_role: string;
  action: string;
  entity_type: string;
  entity_id: string | null;
  before: unknown;
  after: unknown;
  reason: string | null;
  ip: string | null;
  request_id: string | null;
  created_at: Date;
};

interface AuditFilter {
  actorId?: string;
  entityType?: string;
  entityId?: string;
  action?: string;
  from?: string;
  to?: string;
}

function auditWhere(f: AuditFilter, cursor?: string): SQL {
  const conds: SQL[] = [sql`true`];
  if (f.actorId) conds.push(sql`a.actor_id = ${f.actorId}`);
  if (f.entityType) conds.push(sql`a.entity_type = ${f.entityType}`);
  if (f.entityId) conds.push(sql`a.entity_id = ${f.entityId}`);
  // "refund" matches refund.approve, refund.reject…; "refund.approve" matches only that.
  // Wildcards are escaped, not dropped, so prefixes with underscores (own_store, data_request) still match.
  if (f.action) conds.push(f.action.includes(".") ? sql`a.action = ${f.action}` : sql`a.action like ${`${f.action.replace(/[%_\\]/g, "\\$&")}.%`} escape '\\'`);
  if (f.from) conds.push(sql`a.created_at >= (${f.from}::date)::timestamp at time zone ${IST}`);
  if (f.to) conds.push(sql`a.created_at < ((${f.to}::date + 1)::timestamp at time zone ${IST})`);
  if (cursor) conds.push(sql`a.seq < ${cursor}::bigint`);
  return sql.join(conds, sql` and `);
}

const toAuditRow = (a: AuditDbRow): AuditRow => ({
  id: a.id,
  seq: Number(a.seq),
  actorId: a.actor_id,
  actorName: a.actor_name,
  actorRole: a.actor_role,
  action: a.action,
  entityType: a.entity_type,
  entityId: a.entity_id,
  // Masked again on the way out: rows written before 0016 were stored as given.
  before: maskPii(a.before),
  after: maskPii(a.after),
  reason: a.reason,
  ip: a.ip,
  requestId: a.request_id,
  createdAt: iso(a.created_at),
});

const AUDIT_PAGE = 50;

const auditList = os.admin.audit.list.use(requireStaff("audit.view")).handler(async ({ input, context }) => {
  const r = await context.db.execute<AuditDbRow>(sql`
    select a.id, a.seq, a.actor_id, u.name as actor_name, a.actor_role, a.action, a.entity_type, a.entity_id, a.before, a.after,
      a.reason, a.ip, a.request_id, a.created_at
    from audit_logs a left join users u on u.id = a.actor_id
    where ${auditWhere(input, input.cursor)} order by a.seq desc limit ${AUDIT_PAGE + 1}`);
  const rows = r.rows.slice(0, AUDIT_PAGE);
  return {
    items: rows.map(toAuditRow),
    nextCursor: r.rows.length > AUDIT_PAGE ? String(rows[rows.length - 1]!.seq) : null,
  };
});

/**
 * Walks the chain in order and recomputes every hash here in Node from the row's canonical text (so a changed hash
 * function in the database can't hide an edit). Also checks numbering has no gaps and the head row matches.
 */
export async function verifyAuditChain(db: Db): Promise<{ ok: boolean; checked: number; brokenAt: number | null; problem: string | null }> {
  let lastSeq = 0;
  let lastHash: string | null = null;
  let checked = 0;
  const fail = (seq: number, problem: string) => ({ ok: false, checked, brokenAt: seq, problem });
  for (;;) {
    const r = await db.execute<{ seq: string; prev_hash: string | null; hash: string; canon: string }>(sql`
      select a.seq, a.prev_hash, a.hash, tb_audit_canonical(a) as canon from audit_logs a where a.seq > ${lastSeq} order by a.seq limit 2000`);
    if (!r.rows.length) break;
    for (const row of r.rows) {
      const seq = Number(row.seq);
      if (seq !== lastSeq + 1) return fail(lastSeq + 1, `Entry ${lastSeq + 1} is missing from the log.`);
      if ((row.prev_hash ?? null) !== lastHash) return fail(seq, `Entry ${seq} doesn't follow the entry before it.`);
      const expected = createHash("sha256").update(`${row.prev_hash ?? ""}${row.canon}`, "utf8").digest("hex");
      if (expected !== row.hash) return fail(seq, `Entry ${seq} was changed after it was written.`);
      lastSeq = seq;
      lastHash = row.hash;
      checked++;
    }
  }
  const head = await db.execute<{ seq: string; hash: string | null }>(sql`select seq, hash from audit_chain_head where id`);
  const h = head.rows[0];
  if (!h || Number(h.seq) !== lastSeq || (h.hash ?? null) !== lastHash)
    return fail(lastSeq + 1, "The newest entries are missing from the log.");
  // The hourly anchors in write-once storage (lib/audit-anchor.ts) catch a log rewritten together with its head.
  const anchors = await verifyAnchors(db);
  if (anchors.problem) return { ok: false, checked, brokenAt: null, problem: anchors.problem };
  return { ok: true, checked, brokenAt: null, problem: null };
}

const auditVerifyChain = os.admin.audit.verifyChain.use(requireStaff("audit.view")).handler(async ({ context }) => {
  const result = await verifyAuditChain(context.db);
  await audit(context.db, context, {
    action: "audit.verify",
    entityType: "audit_log",
    entityId: "chain",
    after: { ok: result.ok, checked: result.checked, brokenAt: result.brokenAt },
  });
  return { ...result, checkedAt: new Date().toISOString() };
});

// Exports -------------------------------------------------------------------------------------------------------

const exportsKinds = os.admin.exports.kinds.use(requireStaff("exports.create")).handler(({ context }) => exportKindsFor(context.adminRole));

const exportsCreate = os.admin.exports.create.use(requireStaff("exports.create")).use(recentSecondStep).handler(({ input, context }) =>
  createExport(context.db, context, input),
);

const exportsList = os.admin.exports.list.use(requireStaff("exports.create")).handler(async ({ context }) => {
  const r = await context.db.execute<Parameters<typeof toExportRow>[0]>(sql`
    select * from exports where requested_by = ${context.user.id} order by created_at desc limit 50`);
  return r.rows.map(toExportRow);
});

const exportsDownload = os.admin.exports.download.use(requireStaff("exports.create")).handler(({ input, context }) =>
  exportLink(context.db, context, input.id),
);

// The sample export kind: the audit log itself, for the owner's records -------------------------------------------

const AuditExportParams = z
  .object({
    from: z.iso.date().optional(),
    to: z.iso.date().optional(),
    actorId: z.uuid().optional(),
    entityType: z.string().trim().min(1).max(60).optional(),
    entityId: z.string().trim().min(1).max(80).optional(),
    action: z.string().trim().min(1).max(80).optional(),
  })
  .strict();

registerExport<z.infer<typeof AuditExportParams>, AuditDbRow>("audit_log", {
  permission: "audit.view",
  title: "Audit log",
  description: "Every action staff took in the admin panel: who, what, when and from where. Personal data is masked.",
  params: AuditExportParams,
  period: (p) => (p.from || p.to ? `${p.from ?? "the start"} to ${p.to ?? "today"}` : null),
  columns: [
    { header: "When", type: "datetime", width: 20, value: (a) => a.created_at },
    { header: "Entry", type: "integer", width: 8, value: (a) => Number(a.seq) },
    { header: "Staff member", type: "text", width: 22, value: (a) => a.actor_name ?? "System" },
    { header: "Role", type: "text", width: 16, value: (a) => a.actor_role },
    { header: "Action", type: "text", width: 24, value: (a) => a.action },
    { header: "Object", type: "text", width: 14, value: (a) => a.entity_type },
    { header: "Object id", type: "text", width: 38, value: (a) => a.entity_id },
    { header: "Reason", type: "text", width: 40, value: (a) => a.reason },
    { header: "From address", type: "text", width: 16, value: (a) => a.ip },
  ],
  rows: async (db, p) => {
    const r = await db.execute<AuditDbRow>(sql`
      select a.id, a.seq, a.actor_id, u.name as actor_name, a.actor_role, a.action, a.entity_type, a.entity_id, null as before, null as after,
        a.reason, a.ip, a.request_id, a.created_at
      from audit_logs a left join users u on u.id = a.actor_id
      where ${auditWhere(p)} order by a.seq desc limit 200001`);
    return r.rows;
  },
});

export const adminCoreRouter = {
  me,
  globalSearch,
  reveal,
  savedViews: { list: savedViewsList, save: savedViewsSave, remove: savedViewsRemove },
  notes: { list: notesList, add: notesAdd },
  approvals: { list: approvalsList, decide: approvalsDecide },
  audit: { list: auditList, verifyChain: auditVerifyChain },
  exports: { kinds: exportsKinds, create: exportsCreate, list: exportsList, download: exportsDownload },
};
