import { ORPCError } from "@orpc/server";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { can } from "@toumun/auth";
import type { CommissionCalcResult, CommissionRuleInput, CommissionRuleRow } from "@toumun/contracts";
import { commissionFor, resolveCommissionRule, sellerPayable, type CommissionRule } from "@toumun/domain";
import { badRequest, conflict, notFound, os, requireStaff } from "../../orpc";
import type { Db, Tx } from "../../db";
import { registerApprovalKind, requestApproval } from "../../lib/approvals";
import { readPaymentFeeSetting } from "../../lib/platform-config";
import { audit, iso, isoOrNull } from "./audit";

/**
 * Commission rules (phase2plan.md 4.7; contract packages/contracts/src/admin-commission.ts).
 *
 * A change never edits a rule in place. Proposing makes a `pending_approval` row plus an approval request
 * (`commission_change`); a second staff member approves it in the inbox, and only then does it become `active`.
 * Checkout prices with active rules whose dates cover the moment of the order and stores the result on the order
 * (seller_orders.commission_paise …), so a change only ever affects orders placed after it starts: a replacement
 * ends the old rule exactly when the new one starts, and nothing already ordered is recalculated. Overlapping active
 * rules for the same scope, category and seller are refused by the database (commission_rules_no_overlap).
 */

type Exec = Db | Tx;

type RuleDbRow = {
  id: string;
  scope: CommissionRuleRow["scope"];
  category_path: string | null;
  seller_id: string | null;
  percent_bps: number;
  fixed_paise: string;
  min_paise: string | null;
  max_paise: string | null;
  priority: number;
  valid_from: Date;
  valid_to: Date | null;
  note: string | null;
  status: CommissionRuleRow["status"];
  created_by: string | null;
  approved_by: string | null;
  approved_at: Date | null;
  retired_at: Date | null;
  created_at: Date;
};

const toDomain = (r: RuleDbRow): CommissionRule => ({
  id: r.id,
  scope: r.scope,
  categoryPath: r.category_path,
  sellerId: r.seller_id,
  percentBps: r.percent_bps,
  fixedPaise: Number(r.fixed_paise ?? 0),
  minPaise: r.min_paise == null ? null : Number(r.min_paise),
  maxPaise: r.max_paise == null ? null : Number(r.max_paise),
  priority: r.priority,
  validFrom: new Date(r.valid_from),
  validTo: r.valid_to ? new Date(r.valid_to) : null,
});

/** "Grocery › Rice" for every category path, so rules read in plain words. */
async function categoryNames(db: Exec) {
  const r = await db.execute<{ path: string; name: string; depth: number; gst: number; active: boolean }>(sql`
    select c.path::text as path, coalesce(string_agg(a.name, ' › ' order by a.depth), c.name) as name, c.depth,
      c.default_gst_rate_bps as gst, c.is_active as active
    from categories c left join categories a on a.path @> c.path
    group by c.id order by c.path::text`);
  return r.rows;
}

const pct = (bps: number) => `${(bps / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}%`;
const rupees = (p: number) => `₹${(p / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const day = (d: Date) =>
  d.toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" });

const SCOPE_WORDS: Record<CommissionRuleRow["scope"], string> = {
  platform: "Platform default",
  category: "Category",
  seller: "Shop",
  seller_category: "Shop + category",
  promotion: "Promotion",
};

function describeRule(r: { scope: CommissionRuleRow["scope"]; percentBps: number; fixedPaise: number }, cat: string | null, seller: string | null) {
  const target = [seller, cat].filter(Boolean).join(", ");
  const fee = [pct(r.percentBps), r.fixedPaise ? `+ ${rupees(r.fixedPaise)} per item` : null].filter(Boolean).join(" ");
  return `${SCOPE_WORDS[r.scope]}${target ? ` (${target})` : ""}: ${fee}`;
}

// The approval kind --------------------------------------------------------------------------------------------

const ChangePayload = z.object({
  action: z.enum(["add", "replace", "end"]),
  ruleId: z.uuid(),
  replacesId: z.uuid().nullable().default(null),
  /** add/replace: start when approved instead of at the stored valid_from. */
  startOnApproval: z.boolean().default(false),
  /** end: when it stops (ISO), or null = when approved. */
  endAt: z.string().nullable().default(null),
});
type ChangePayload = z.infer<typeof ChangePayload>;

function overlapError(e: unknown): never {
  const code = (e as { code?: string; cause?: { code?: string } })?.code ?? (e as { cause?: { code?: string } })?.cause?.code;
  if (code === "23P01")
    throw conflict(
      "This rule overlaps another active rule for the same shop and category. End or change that rule first, then ask again.",
    );
  throw e;
}

async function executeChange(tx: Tx, p: ChangePayload, approverId: string) {
  const rule = (await tx.execute<RuleDbRow>(sql`select * from commission_rules where id = ${p.ruleId} for update`)).rows[0];
  if (!rule) throw notFound("Commission rule");
  if (p.action === "end") {
    if (rule.status !== "active") throw conflict("This rule is no longer active.");
    const endAt = p.endAt ? new Date(Math.max(Date.parse(p.endAt), Date.now())) : new Date();
    if (rule.valid_to && new Date(rule.valid_to) <= endAt) return { ruleId: rule.id, endedAt: iso(rule.valid_to) };
    // A rule that hadn't started yet is simply retired; otherwise it stops pricing new orders at endAt.
    if (new Date(rule.valid_from) >= endAt)
      await tx.execute(sql`update commission_rules set status = 'retired', retired_at = now(), retired_by = ${approverId} where id = ${rule.id}`);
    else
      await tx.execute(sql`
        update commission_rules set valid_to = ${endAt}, retired_at = now(), retired_by = ${approverId} where id = ${rule.id}`);
    return { ruleId: rule.id, endedAt: endAt.toISOString() };
  }
  if (rule.status !== "pending_approval") throw conflict("This rule was already decided.");
  // Never back-dated: it starts at its time, or now if approval came later.
  const start = new Date(Math.max(new Date(rule.valid_from).getTime(), Date.now()));
  if (p.startOnApproval || start.getTime() !== new Date(rule.valid_from).getTime()) {
    if (rule.valid_to && new Date(rule.valid_to) <= start)
      throw conflict("This rule's end date has already passed. Ask again with new dates.");
    await tx.execute(sql`update commission_rules set valid_from = ${start} where id = ${rule.id}`);
  }
  if (p.action === "replace" && p.replacesId) {
    const old = (await tx.execute<RuleDbRow>(sql`select * from commission_rules where id = ${p.replacesId} for update`)).rows[0];
    if (old && old.status === "active") {
      if (new Date(old.valid_from) >= start)
        await tx.execute(sql`update commission_rules set status = 'retired', retired_at = now(), retired_by = ${approverId} where id = ${old.id}`);
      else if (!old.valid_to || new Date(old.valid_to) > start)
        await tx.execute(sql`
          update commission_rules set valid_to = ${start}, retired_at = now(), retired_by = ${approverId} where id = ${old.id}`);
    }
  }
  await tx.execute(sql`savepoint commission_activate`);
  try {
    await tx.execute(sql`
      update commission_rules set status = 'active', approved_by = ${approverId}, approved_at = now() where id = ${rule.id}`);
  } catch (e) {
    await tx.execute(sql`rollback to savepoint commission_activate`);
    overlapError(e);
  }
  return { ruleId: rule.id, startsAt: start.toISOString() };
}

registerApprovalKind<ChangePayload>("commission_change", {
  label: "Commission rule change",
  permission: "commission.manage",
  schema: ChangePayload,
  execute: async (tx, payload, { approver, request }) => {
    const result = await executeChange(tx, payload, approver.user.id);
    await audit(tx, approver, {
      action: payload.action === "end" ? "commission.end" : "commission.activate",
      entityType: "commission_rule",
      entityId: payload.ruleId,
      after: { ...result, replacesId: payload.replacesId, approvalId: request.id },
      reason: request.reason,
    });
    return result;
  },
});

// Reading ------------------------------------------------------------------------------------------------------

const rules = os.admin.commission.rules.use(requireStaff("commission.view")).handler(async ({ input, context }) => {
  const { db } = context;
  const statusWhere =
    input.status === "current"
      ? sql`r.status = 'active' and (r.valid_to is null or r.valid_to > now())`
      : input.status === "pending"
        ? sql`r.status = 'pending_approval'`
        : input.status === "retired"
          ? sql`(r.status = 'retired' or (r.status = 'active' and r.valid_to <= now()))`
          : sql`true`;
  const [rows, counts, cats, sellers, pending] = await Promise.all([
    db.execute<RuleDbRow & { seller_name: string | null; created_name: string | null; approved_name: string | null }>(sql`
      select r.*, se.display_name as seller_name, cu.name as created_name, au.name as approved_name
      from commission_rules r
      left join sellers se on se.id = r.seller_id
      left join users cu on cu.id = r.created_by
      left join users au on au.id = r.approved_by
      where ${statusWhere}
        ${input.scope ? sql`and r.scope = ${input.scope}` : sql``}
        ${input.sellerId ? sql`and (r.seller_id = ${input.sellerId} or r.seller_id is null)` : sql``}
      order by case r.scope when 'platform' then 1 when 'category' then 2 when 'seller' then 3 when 'seller_category' then 4 else 5 end,
        r.category_path nulls first, se.display_name nulls first, r.valid_from desc
      limit 500`),
    db.execute<{ current: number; pending: number; retired: number }>(sql`
      select count(*) filter (where status = 'active' and (valid_to is null or valid_to > now()))::int as current,
        count(*) filter (where status = 'pending_approval')::int as pending,
        count(*) filter (where status = 'retired' or (status = 'active' and valid_to <= now()))::int as retired
      from commission_rules`),
    categoryNames(db),
    db.execute<{ id: string; name: string; status: string; own: boolean }>(sql`
      select id, display_name as name, status, is_platform_owned as own from sellers
      where status in ('active', 'suspended', 'kyc_pending', 'needs_changes') order by display_name limit 1000`),
    db.execute<{ id: string; requested_by: string; payload: ChangePayload }>(sql`
      select id, requested_by, payload from approval_requests where kind = 'commission_change' and status = 'pending' and expires_at > now()`),
  ]);
  const catName = new Map(cats.map((c) => [c.path, c.name]));
  const pendingFor = new Map<string, { id: string; action: ChangePayload["action"]; mine: boolean; replacesId: string | null }>();
  for (const p of pending.rows) {
    const mine = p.requested_by === context.user.id;
    pendingFor.set(p.payload.ruleId, { id: p.id, action: p.payload.action, mine, replacesId: p.payload.replacesId ?? null });
    if (p.payload.replacesId) pendingFor.set(p.payload.replacesId, { id: p.id, action: "replace", mine, replacesId: null });
  }
  const now = Date.now();
  const items: CommissionRuleRow[] = rows.rows.map((r) => {
    const from = new Date(r.valid_from).getTime();
    const to = r.valid_to ? new Date(r.valid_to).getTime() : Infinity;
    const pend = pendingFor.get(r.id) ?? null;
    return {
      id: r.id,
      scope: r.scope,
      categoryPath: r.category_path,
      categoryName: r.category_path ? (catName.get(r.category_path) ?? r.category_path) : null,
      sellerId: r.seller_id,
      sellerName: r.seller_name,
      percentBps: r.percent_bps,
      fixedPaise: Number(r.fixed_paise ?? 0),
      minPaise: r.min_paise == null ? null : Number(r.min_paise),
      maxPaise: r.max_paise == null ? null : Number(r.max_paise),
      priority: r.priority,
      validFrom: iso(r.valid_from),
      validTo: isoOrNull(r.valid_to),
      note: r.note,
      status: r.status,
      live: r.status === "active" && from <= now && to > now,
      scheduled: r.status === "active" && from > now,
      createdBy: r.created_name,
      approvedBy: r.approved_name,
      approvedAt: isoOrNull(r.approved_at),
      retiredAt: isoOrNull(r.retired_at),
      createdAt: iso(r.created_at),
      pendingApprovalId: pend?.id ?? null,
      pendingAction: pend ? (pend.action === "add" && r.status === "active" ? null : pend.action) : null,
      replacesId: pend && r.status === "pending_approval" ? pend.replacesId : null,
      pendingMine: pend?.mine ?? false,
    };
  });
  return {
    items,
    counts: counts.rows[0] ?? { current: 0, pending: 0, retired: 0 },
    categories: cats
      .filter((c) => c.active)
      .map((c) => ({ path: c.path, name: c.name, depth: c.depth, gstRateBps: c.gst })),
    sellers: sellers.rows.map((s) => ({ id: s.id, name: s.name, status: s.status, ownStore: s.own })),
    canManage: can(context.adminRole, "commission.manage"),
  };
});

// Proposing ----------------------------------------------------------------------------------------------------

const MAX_AHEAD_MS = 2 * 365 * 24 * 60 * 60_000;

/** Checks the rule as the database will, in plain words, before anyone is asked to approve it. */
async function validateRule(db: Exec, r: CommissionRuleInput) {
  const needsCat = r.scope === "category" || r.scope === "seller_category";
  const needsSeller = r.scope === "seller" || r.scope === "seller_category";
  if (needsCat && !r.categoryPath) throw badRequest("Pick the category this rule is for.");
  if (needsSeller && !r.sellerId) throw badRequest("Pick the shop this rule is for.");
  if (r.scope === "platform" && (r.categoryPath || r.sellerId))
    throw badRequest("The platform default applies to everything: leave the shop and category empty.");
  if (r.scope === "category" && r.sellerId) throw badRequest("A category rule has no shop. Use “Shop + category”.");
  if (r.scope === "seller" && r.categoryPath) throw badRequest("A shop rule has no category. Use “Shop + category”.");
  if (r.scope === "promotion" && !r.validTo) throw badRequest("A promotion needs an end date.");
  if (r.minPaise != null && r.maxPaise != null && r.maxPaise < r.minPaise)
    throw badRequest("The most it can be is less than the least it can be. Check the minimum and maximum.");
  const now = Date.now();
  const from = r.validFrom ? Date.parse(r.validFrom) : now;
  if (from < now - 60_000) throw badRequest("A rule can't start in the past: orders already placed keep their commission.");
  if (from > now + MAX_AHEAD_MS) throw badRequest("Pick a start within the next two years.");
  if (r.validTo && Date.parse(r.validTo) <= from) throw badRequest("The end must be after the start.");
  if (r.categoryPath) {
    const c = await db.execute(sql`select 1 from categories where path::text = ${r.categoryPath}`);
    if (!c.rows[0]) throw badRequest("That category doesn't exist any more. Pick another.");
  }
  if (r.sellerId) {
    const s = await db.execute(sql`select 1 from sellers where id = ${r.sellerId}`);
    if (!s.rows[0]) throw notFound("Shop");
  }
  return { from: new Date(from), to: r.validTo ? new Date(r.validTo) : null };
}

/** Another active rule for the same scope, category and shop whose dates overlap (ignoring `exceptId`). */
async function findOverlap(db: Exec, r: CommissionRuleInput, from: Date, to: Date | null, exceptId: string | null) {
  const res = await db.execute<{ id: string; valid_from: Date; valid_to: Date | null }>(sql`
    select id, valid_from, valid_to from commission_rules
    where status = 'active' and scope = ${r.scope}
      and coalesce(category_path, '') = ${r.categoryPath ?? ""} and coalesce(seller_id::text, '') = ${r.sellerId ?? ""}
      and tstzrange(valid_from, valid_to, '[)') && tstzrange(${from}::timestamptz, ${to}::timestamptz, '[)')
      ${exceptId ? sql`and id <> ${exceptId}` : sql``}
    limit 1`);
  return res.rows[0] ?? null;
}

async function pendingFor(db: Exec, ruleId: string) {
  const r = await db.execute<{ id: string }>(sql`
    select id from approval_requests where kind = 'commission_change' and status = 'pending' and expires_at > now()
      and (payload->>'ruleId' = ${ruleId} or payload->>'replacesId' = ${ruleId}) limit 1`);
  return r.rows[0]?.id ?? null;
}

const propose = os.admin.commission.propose.use(requireStaff("commission.manage")).handler(async ({ input, context }) => {
  const r = input.rule;
  return context.db.transaction(async (tx) => {
    const { from, to } = await validateRule(tx, r);
    let replaced: RuleDbRow | null = null;
    if (input.replacesId) {
      replaced = (await tx.execute<RuleDbRow>(sql`select * from commission_rules where id = ${input.replacesId} for update`)).rows[0] ?? null;
      if (!replaced) throw notFound("Commission rule");
      if (replaced.status !== "active" || (replaced.valid_to && new Date(replaced.valid_to) <= new Date()))
        throw conflict("Only a current or scheduled rule can be replaced.");
      if (
        replaced.scope !== r.scope ||
        (replaced.category_path ?? null) !== (r.categoryPath ?? null) ||
        (replaced.seller_id ?? null) !== (r.sellerId ?? null)
      )
        throw badRequest("A replacement keeps the same kind, shop and category. Add a new rule for a different one.");
      if (await pendingFor(tx, replaced.id))
        throw conflict("A change to this rule is already waiting for approval. Approve, reject or withdraw it first.");
    }
    const clash = await findOverlap(tx, r, from, to, replaced?.id ?? null);
    if (clash)
      throw conflict(
        `This overlaps an active rule for the same ${r.scope === "platform" ? "platform default" : "shop and category"} from ${day(new Date(clash.valid_from))}${clash.valid_to ? ` to ${day(new Date(clash.valid_to))}` : ""}. Replace that rule instead, or pick dates that don't overlap.`,
      );
    const ins = await tx.execute<{ id: string }>(sql`
      insert into commission_rules (scope, category_path, seller_id, percent_bps, fixed_paise, min_paise, max_paise, priority,
        valid_from, valid_to, note, status, created_by)
      values (${r.scope}, ${r.categoryPath}, ${r.sellerId}, ${r.percentBps}, ${r.fixedPaise}, ${r.minPaise}, ${r.maxPaise}, ${r.priority},
        ${from}, ${to}, ${r.note}, 'pending_approval', ${context.user.id})
      returning id`);
    const ruleId = ins.rows[0]!.id;
    const names = await tx.execute<{ cat: string | null; seller: string | null }>(sql`
      select (select name from categories where path::text = ${r.categoryPath ?? ""}) as cat,
        (select display_name from sellers where id = ${r.sellerId ?? null}::uuid) as seller`);
    const n = names.rows[0];
    const what = describeRule(r, n?.cat ?? null, n?.seller ?? null);
    const when = r.validFrom ? `from ${day(from)}` : "from approval";
    const summary = replaced
      ? `Change commission: ${what} (was ${pct(replaced.percent_bps)}${Number(replaced.fixed_paise) ? ` + ${rupees(Number(replaced.fixed_paise))}` : ""}), ${when}`
      : `New commission rule: ${what}, ${when}${to ? ` until ${day(to)}` : ""}`;
    const req = await requestApproval(tx, {
      kind: "commission_change",
      payload: { action: replaced ? "replace" : "add", ruleId, replacesId: replaced?.id ?? null, startOnApproval: !r.validFrom, endAt: null },
      reason: input.reason,
      requestedBy: context,
      summary: summary.slice(0, 300),
      entityType: "commission_rule",
      entityId: ruleId,
    });
    await audit(tx, context, {
      action: "commission.propose",
      entityType: "commission_rule",
      entityId: ruleId,
      before: replaced
        ? { id: replaced.id, percentBps: replaced.percent_bps, fixedPaise: Number(replaced.fixed_paise), validTo: isoOrNull(replaced.valid_to) }
        : undefined,
      after: { ...r, approvalId: req.id },
      reason: input.reason,
    });
    return { ruleId, approvalId: req.id, expiresAt: req.expiresAt.toISOString() };
  });
});

const end = os.admin.commission.end.use(requireStaff("commission.manage")).handler(async ({ input, context }) => {
  return context.db.transaction(async (tx) => {
    const rule = (await tx.execute<RuleDbRow & { seller_name: string | null; cat: string | null }>(sql`
      select r.*, se.display_name as seller_name, c.name as cat from commission_rules r
      left join sellers se on se.id = r.seller_id left join categories c on c.path::text = r.category_path
      where r.id = ${input.id} for update of r`)).rows[0];
    if (!rule) throw notFound("Commission rule");
    if (rule.status !== "active" || (rule.valid_to && new Date(rule.valid_to) <= new Date()))
      throw conflict("This rule has already ended.");
    if (rule.scope === "platform" && !rule.valid_to) {
      const others = await tx.execute(sql`
        select 1 from commission_rules where scope = 'platform' and status = 'active' and id <> ${rule.id}
          and (valid_to is null or valid_to > now()) limit 1`);
      if (!others.rows[0])
        throw badRequest("The platform default can't simply end: replace it with a new default instead.");
    }
    if (input.endAt && Date.parse(input.endAt) < Date.now() - 60_000)
      throw badRequest("A rule can't end in the past: orders already placed keep their commission.");
    if (await pendingFor(tx, rule.id))
      throw conflict("A change to this rule is already waiting for approval. Approve, reject or withdraw it first.");
    const when = input.endAt ? `on ${day(new Date(input.endAt))}` : "when approved";
    const what = describeRule(
      { scope: rule.scope, percentBps: rule.percent_bps, fixedPaise: Number(rule.fixed_paise) },
      rule.cat,
      rule.seller_name,
    );
    const req = await requestApproval(tx, {
      kind: "commission_change",
      payload: { action: "end", ruleId: rule.id, replacesId: null, startOnApproval: false, endAt: input.endAt },
      reason: input.reason,
      requestedBy: context,
      summary: `End commission rule: ${what}, ${when}`.slice(0, 300),
      entityType: "commission_rule",
      entityId: rule.id,
    });
    await audit(tx, context, {
      action: "commission.propose_end",
      entityType: "commission_rule",
      entityId: rule.id,
      after: { endAt: input.endAt, approvalId: req.id },
      reason: input.reason,
    });
    return { approvalId: req.id, expiresAt: req.expiresAt.toISOString() };
  });
});

const withdraw = os.admin.commission.withdraw.use(requireStaff("commission.manage")).handler(async ({ input, context }) => {
  return context.db.transaction(async (tx) => {
    const r = await tx.execute<{ id: string; status: string; requested_by: string; payload: ChangePayload; kind: string }>(sql`
      select id, status, requested_by, payload, kind from approval_requests where id = ${input.approvalId} for update`);
    const req = r.rows[0];
    if (!req || req.kind !== "commission_change") throw notFound("Request");
    if (req.requested_by !== context.user.id)
      throw new ORPCError("FORBIDDEN", { message: "Only the person who asked can withdraw it. Others can reject it." });
    if (req.status !== "pending") throw conflict("This request has already been decided.");
    await tx.execute(sql`update approval_requests set status = 'cancelled', decided_at = now(), decision_note = 'Withdrawn by the requester' where id = ${req.id}`);
    if (req.payload.action !== "end")
      await tx.execute(sql`
        update commission_rules set status = 'retired', retired_at = now(), retired_by = ${context.user.id}
        where id = ${req.payload.ruleId} and status = 'pending_approval'`);
    await audit(tx, context, {
      action: "commission.withdraw",
      entityType: "commission_rule",
      entityId: req.payload.ruleId,
      after: { approvalId: req.id },
    });
    return { ok: true as const };
  });
});

// The calculator -----------------------------------------------------------------------------------------------

/** What a sale pays, worked out exactly as checkout does (apps/api/src/modules/checkout/router.ts). */
export async function calculateCommission(
  db: Exec,
  input: { saleValuePaise: number; categoryPath: string; sellerId: string | null; at: Date; paymentMethod?: "online" | "cod" },
): Promise<CommissionCalcResult> {
  const cats = await categoryNames(db);
  const cat = cats.find((c) => c.path === input.categoryPath);
  if (!cat) throw badRequest("Pick a category from the list.");
  const seller = input.sellerId
    ? (
        await db.execute<{ id: string; name: string; gstin: string | null; pan_last4: string | null; tds_exempt: boolean; own: boolean }>(sql`
          select id, display_name as name, gstin, pan_last4, tds_exempt, is_platform_owned as own from sellers where id = ${input.sellerId}`)
      ).rows[0]
    : undefined;
  if (input.sellerId && !seller) throw notFound("Shop");
  const at = input.at;
  const ruleRows = await db.execute<RuleDbRow>(sql`
    select * from commission_rules where status = 'active' and valid_from <= ${at} and (valid_to is null or valid_to > ${at})`);
  const rulesNow = ruleRows.rows.map(toDomain);
  const ownStore = Boolean(seller?.own);
  // The same functions checkout uses. Without a shop, a shop that has no special rules is assumed.
  const rule = ownStore
    ? null
    : resolveCommissionRule(rulesNow, {
        sellerId: seller?.id ?? "00000000-0000-0000-0000-000000000000",
        categoryPath: input.categoryPath,
        saleValue: input.saleValuePaise,
        at,
      });
  const commission = rule ? commissionFor(rule, input.saleValuePaise) : 0;
  const flags = {
    gstRegistered: Boolean(seller?.gstin),
    hasPan: seller ? Boolean(seller.pan_last4) : true,
    tdsExempt: seller?.tds_exempt ?? false,
  };
  // The payment fee as checkout would fix it now (the setting today; the calculator can't look back in time for it).
  const paymentMethod = input.paymentMethod ?? "online";
  const fee = await readPaymentFeeSetting(db);
  const pay = sellerPayable({
    lines: [{ saleValue: input.saleValuePaise, gstRateBps: cat.gst, commission }],
    seller: { ...flags, platformOwned: ownStore },
    paymentFee: { ...fee, paymentMethod },
  });
  const ruleRow = rule ? ruleRows.rows.find((r) => r.id === rule.id)! : null;
  const sellerName = ruleRow?.seller_id
    ? (await db.execute<{ name: string }>(sql`select display_name as name from sellers where id = ${ruleRow.seller_id}`)).rows[0]?.name ?? null
    : null;
  return {
    saleValuePaise: input.saleValuePaise,
    rule: rule
      ? {
          id: rule.id,
          scope: rule.scope,
          label: describeRule(rule, rule.categoryPath ? (cats.find((c) => c.path === rule.categoryPath)?.name ?? null) : null, sellerName),
          percentBps: rule.percentBps,
          fixedPaise: rule.fixedPaise,
          minPaise: rule.minPaise ?? null,
          maxPaise: rule.maxPaise ?? null,
        }
      : null,
    ownStore,
    commissionPaise: pay.commission,
    gstOnCommissionPaise: pay.gstOnCommission,
    tcsPaise: pay.tcs,
    tdsPaise: pay.tds,
    paymentMethod,
    paymentFeePaise: pay.paymentFee,
    gstOnPaymentFeePaise: pay.gstOnPaymentFee,
    paymentFeeBps: pay.paymentFee > 0 ? fee.bps : 0,
    sellerGetsPaise: pay.payable,
    gstRateBps: cat.gst,
    seller: seller ? { id: seller.id, name: seller.name, ...flags } : null,
    categoryName: cat.name,
    at: at.toISOString(),
  };
}

const calculate = os.admin.commission.calculate.use(requireStaff("commission.view")).handler(async ({ input, context }) =>
  calculateCommission(context.db, {
    saleValuePaise: input.saleValuePaise,
    categoryPath: input.categoryPath,
    sellerId: input.sellerId,
    at: input.at ? new Date(input.at) : new Date(),
    paymentMethod: input.paymentMethod,
  }),
);

export const adminCommissionRouter = {
  commission: { rules, propose, end, withdraw, calculate },
};
