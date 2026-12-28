import { ORPCError } from "@orpc/server";
import { sql } from "drizzle-orm";
import { can, REFUND_SELF_LIMIT_PAISE } from "@toumun/auth";
import { z } from "zod";
import {
  GATEWAY_FEE_POLICIES,
  type ApprovalLimitsPending,
  type AppSettings,
  type BusinessSettings,
  type FeatureFlagRow,
  type MoneySettings,
  type MoneySettingsView,
  type OrderSettings,
  type PaymentFeePending,
} from "@toumun/contracts";
import { feePercentLabel, PAYMENT_FEE_MAX_BPS, paymentFeeRiseNeedsApproval } from "@toumun/domain";
import type { Db, Tx } from "../../db";
import { getApprovalLimits, registerApprovalKind, requestApproval } from "../../lib/approvals";
import { clearMessageSettingsCache } from "../../lib/message-settings";
import {
  APP_KEY,
  BUSINESS_DEFAULT,
  MONEY_KEY,
  ORDERS_DEFAULT,
  ORDERS_KEY,
  UNPAID_CANCEL_MINUTES,
  clearPlatformConfigCache,
  readAppSettings,
  readFlags,
  readPaymentFeeSetting,
  readSetting,
} from "../../lib/platform-config";
import { badRequest, conflict, notFound, os, requireStaff } from "../../orpc";
import { audit, iso, type AdminActor } from "./audit";
import { getPayoutSettings } from "./money-service";

/**
 * Settings (phase2plan.md 4.15). Super admin only (settings.manage). Every save writes the settings row(s) in one
 * transaction with an audit entry holding before and after; caches that read them are cleared afterwards.
 */

type Ctx = AdminActor & { db: Parameters<typeof readSetting>[0] };
type Exec = Db | Tx;

/** Writes one settings row. `merge` keeps keys this form doesn't own (e.g. orders.deliveryOtp). */
async function put(tx: Tx, actor: AdminActor, key: string, value: object, merge: boolean) {
  await tx.execute(sql`
    insert into settings (key, value, updated_by, updated_at) values (${key}, ${JSON.stringify(value)}::jsonb, ${actor.user.id}, now())
    on conflict (key) do update set value = ${merge ? sql`settings.value || excluded.value` : sql`excluded.value`},
      updated_by = excluded.updated_by, updated_at = now()`);
}

async function lock(tx: Tx, keys: string[]) {
  // Two owners saving the same section at once: the second waits, then sees the first one's "before".
  for (const k of [...keys].sort()) await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`settings:${k}`}))`);
}

const pickBusiness = (v: Partial<BusinessSettings>): BusinessSettings => ({
  legalName: v.legalName ?? BUSINESS_DEFAULT.legalName,
  tradeName: v.tradeName ?? "",
  gstin: v.gstin ?? "",
  address: v.address ?? BUSINESS_DEFAULT.address,
  supportPhone: v.supportPhone ?? "",
  supportEmail: v.supportEmail ?? BUSINESS_DEFAULT.supportEmail,
  grievanceOfficer: v.grievanceOfficer ?? BUSINESS_DEFAULT.grievanceOfficer,
  grievanceEmail: v.grievanceEmail ?? "",
  grievancePhone: v.grievancePhone ?? "",
  reportProblemEmails: Array.isArray(v.reportProblemEmails) ? v.reportProblemEmails : [],
});

async function readBusiness(db: Ctx["db"]) {
  return pickBusiness(await readSetting<Partial<BusinessSettings>>(db, "platform", {}));
}

/** The payment fee as saved (a row saved before the fee was applied has no paymentFeeBps and means the default). */
async function readFee(db: Exec): Promise<Pick<MoneySettings, "gatewayFeePolicy" | "paymentFeeBps">> {
  const f = await readPaymentFeeSetting(db);
  return { gatewayFeePolicy: f.policy, paymentFeeBps: f.bps };
}

async function pendingFee(db: Exec, viewerId: string | null): Promise<PaymentFeePending | null> {
  const r = await db.execute<{ id: string; payload: FeePayload; requested_by: string; name: string | null; expires_at: Date }>(sql`
    select a.id, a.payload, a.requested_by, u.name, a.expires_at from approval_requests a left join users u on u.id = a.requested_by
    where a.kind = ${FEE_KIND} and a.status = 'pending' and a.expires_at > now() order by a.requested_at desc limit 1`);
  const x = r.rows[0];
  if (!x) return null;
  return {
    approvalId: x.id,
    gatewayFeePolicy: x.payload.gatewayFeePolicy,
    paymentFeeBps: x.payload.paymentFeeBps,
    requestedBy: x.name,
    expiresAt: iso(x.expires_at),
    mine: x.requested_by === viewerId,
  };
}

async function pendingLimits(db: Exec, viewerId: string | null): Promise<ApprovalLimitsPending | null> {
  const r = await db.execute<{ id: string; payload: LimitsPayload; requested_by: string; name: string | null; expires_at: Date }>(sql`
    select a.id, a.payload, a.requested_by, u.name, a.expires_at from approval_requests a left join users u on u.id = a.requested_by
    where a.kind = ${LIMITS_KIND} and a.status = 'pending' and a.expires_at > now() order by a.requested_at desc limit 1`);
  const x = r.rows[0];
  if (!x) return null;
  return {
    approvalId: x.id,
    refundSelfLimitPaise: x.payload.refundSelfLimitPaise,
    payoutRunLimitPaise: x.payload.payoutRunLimitPaise,
    adjustmentLimitPaise: x.payload.adjustmentLimitPaise,
    requestedBy: x.name,
    expiresAt: iso(x.expires_at),
    mine: x.requested_by === viewerId,
  };
}

async function readMoney(db: Exec, viewerId: string | null = null): Promise<MoneySettingsView> {
  const [payouts, limits, fee, pending, limitsPending] = await Promise.all([
    getPayoutSettings(db),
    getApprovalLimits(db),
    readFee(db),
    pendingFee(db, viewerId),
    pendingLimits(db, viewerId),
  ]);
  return {
    ...fee,
    payoutWeekday: payouts.weekday,
    minPayoutPaise: payouts.minPayoutPaise,
    newSellerHoldDays: payouts.newSellerHoldDays,
    refundSelfLimitPaise: limits.refundSelfLimitPaise,
    payoutRunLimitPaise: limits.payoutRunLimitPaise,
    adjustmentLimitPaise: limits.adjustmentLimitPaise,
    approvalExpiryHours: limits.expiryHours,
    paymentFeePending: pending,
    approvalLimitsPending: limitsPending,
  };
}

// Two-person rule on money settings (docs/adr/017-payment-fee.md) -----------------------------------------------------
// Commission changes always need a second person (admin/commission.ts), so ANY payment fee rise does too, and so does
// a switch from "NEIKart absorbs" to "shops pay". Raising a second-approver limit (refunds, payout runs, adjustments)
// loosens the two-person rule itself, so it needs a second person as well. Lowering any of them is stricter or
// cheaper and saves straight away. A fee change only affects orders placed afterwards: checkout snapshots the rate.

const FEE_KIND = "payment_fee_change";
const FeePayload = z
  .object({ gatewayFeePolicy: z.enum(GATEWAY_FEE_POLICIES), paymentFeeBps: z.number().int().min(0).max(PAYMENT_FEE_MAX_BPS) })
  .strict();
type FeePayload = z.infer<typeof FeePayload>;

const feeWords = (f: FeePayload) =>
  f.gatewayFeePolicy === "seller" ? `shops pay ${feePercentLabel(f.paymentFeeBps)} + GST on online orders` : "NEIKart absorbs the payment fee";

async function writeFee(tx: Tx, actor: AdminActor, after: FeePayload, extra: Record<string, unknown> = {}) {
  await lock(tx, [MONEY_KEY]);
  const before = await readFee(tx);
  await put(tx, actor, MONEY_KEY, after, true);
  await audit(tx, actor, { action: "settings.payment_fee", entityType: "settings", entityId: MONEY_KEY, before, after: { ...after, ...extra } });
  return { before, after };
}

/**
 * Re-checked when a settings request runs: the person who asked must still be allowed to change settings (an owner
 * demoted or blocked since asking can't have their change applied by someone else).
 */
async function assertRequesterStillOwner(tx: Tx, requestedBy: string) {
  const r = await tx.execute<{ role: string; banned: boolean | null }>(sql`select role, banned from users where id = ${requestedBy}`);
  const u = r.rows[0];
  if (!u || u.banned || !can(u.role, "settings.manage"))
    throw new ORPCError("FORBIDDEN", { message: "The person who asked for this can no longer change settings, so it can't be applied. Ask the owner to request it again." });
}

registerApprovalKind<FeePayload>(FEE_KIND, {
  label: "Payment fee rise",
  permission: "settings.manage",
  schema: FeePayload,
  execute: async (tx, payload, { approver, request }) => {
    await assertRequesterStillOwner(tx, request.requestedBy);
    const r = await writeFee(tx, approver, payload, { approvalId: request.id });
    return { ...r.after, from: r.before };
  },
});

const LIMITS_KIND = "approval_limits_change";
const LimitsPayload = z
  .object({
    refundSelfLimitPaise: z.number().int().min(0).max(100_000_000),
    payoutRunLimitPaise: z.number().int().min(0).max(1_000_000_000),
    adjustmentLimitPaise: z.number().int().min(0).max(100_000_000),
  })
  .strict();
type LimitsPayload = z.infer<typeof LimitsPayload>;
const LIMIT_KEYS = ["refundSelfLimitPaise", "payoutRunLimitPaise", "adjustmentLimitPaise"] as const;
const LIMIT_WORDS: Record<(typeof LIMIT_KEYS)[number], string> = {
  refundSelfLimitPaise: "refunds",
  payoutRunLimitPaise: "payout runs",
  adjustmentLimitPaise: "adjustments",
};
const rupees = (p: number) => `₹${(p / 100).toLocaleString("en-IN")}`;
const limitsWords = (from: LimitsPayload, to: LimitsPayload) =>
  LIMIT_KEYS.filter((k) => from[k] !== to[k])
    .map((k) => `${LIMIT_WORDS[k]} ${rupees(from[k])} → ${rupees(to[k])}`)
    .join(", ");

registerApprovalKind<LimitsPayload>(LIMITS_KIND, {
  label: "Second-approver limits raised",
  permission: "settings.manage",
  schema: LimitsPayload,
  execute: async (tx, payload, { approver, request }) => {
    await assertRequesterStillOwner(tx, request.requestedBy);
    await lock(tx, ["payouts", "approvals"]);
    const { minPayoutPaise } = await getPayoutSettings(tx);
    if (payload.payoutRunLimitPaise > 0 && payload.payoutRunLimitPaise < minPayoutPaise)
      throw conflict("The payout run limit would be below the minimum payout. Reject this and ask again.");
    const limits = await getApprovalLimits(tx);
    const before: LimitsPayload = {
      refundSelfLimitPaise: limits.refundSelfLimitPaise,
      payoutRunLimitPaise: limits.payoutRunLimitPaise,
      adjustmentLimitPaise: limits.adjustmentLimitPaise,
    };
    await put(tx, approver, "approvals", payload, true);
    await audit(tx, approver, {
      action: "settings.approval_limits",
      entityType: "settings",
      entityId: "approvals",
      before,
      after: { ...payload, approvalId: request.id },
      reason: request.reason,
    });
    return { ...payload, from: before };
  },
});

async function readOrders(db: Ctx["db"]): Promise<OrderSettings> {
  const v = await readSetting<Partial<OrderSettings>>(db, ORDERS_KEY, {});
  const m = Number(v.sellerAcceptMinutes);
  return {
    sellerAcceptMinutes: Number.isInteger(m) && m >= 10 && m <= 240 ? m : ORDERS_DEFAULT.sellerAcceptMinutes,
    lateDeliveryOffer: typeof v.lateDeliveryOffer === "string" ? v.lateDeliveryOffer : "",
  };
}

const toFlagRow = (f: Awaited<ReturnType<typeof readFlags>>[number]): FeatureFlagRow => ({
  key: f.key,
  description: f.description,
  enabled: f.enabled,
  roles: [...f.roles],
  localities: [...f.localities],
  platforms: [...f.platforms],
  minAppVersion: f.minAppVersion,
  percentage: f.percentage,
  updatedAt: iso(f.updatedAt),
  updatedBy: f.updatedBy,
});

const get = os.admin.platform.get.use(requireStaff("settings.manage")).handler(async ({ context }) => {
  const { db } = context;
  const [business, money, orders, apps, flags, localities, changed] = await Promise.all([
    readBusiness(db),
    readMoney(db, context.user.id),
    readOrders(db),
    readAppSettings(db),
    readFlags(db),
    db.execute<{ name: string }>(sql`select name from localities order by name`),
    db.execute<{ key: string; updated_at: Date; name: string | null }>(sql`
      select s.key, s.updated_at, u.name from settings s left join users u on u.id = s.updated_by`),
  ]);
  return {
    business,
    money,
    orders: { ...orders, unpaidCancelMinutes: UNPAID_CANCEL_MINUTES },
    apps,
    flags: flags.map(toFlagRow),
    localities: localities.rows.map((l) => l.name),
    changed: Object.fromEntries(changed.rows.map((r) => [r.key, { at: iso(r.updated_at), by: r.name }])),
    refundLimitDefaultPaise: REFUND_SELF_LIMIT_PAISE,
  };
});

const saveBusiness = os.admin.platform.saveBusiness.use(requireStaff("settings.manage")).handler(async ({ input, context }) => {
  const after = pickBusiness({ ...input, reportProblemEmails: [...new Set(input.reportProblemEmails.map((e) => e.toLowerCase()))] });
  await context.db.transaction(async (tx) => {
    await lock(tx, ["platform"]);
    const before = await readBusiness(tx);
    await put(tx, context, "platform", after, true);
    await audit(tx, context, { action: "settings.business", entityType: "settings", entityId: "platform", before, after });
  });
  // The support address is every email's Reply-To (lib/message-settings.ts).
  clearMessageSettingsCache();
  return after;
});

const saveMoney = os.admin.platform.saveMoney.use(requireStaff("settings.manage")).handler(async ({ input, context }) => {
  if (input.payoutRunLimitPaise > 0 && input.payoutRunLimitPaise < input.minPayoutPaise)
    throw badRequest("The payout run limit can't be below the minimum payout.");
  const { paymentFeeReason, ...settings } = input;
  const fee: FeePayload = { gatewayFeePolicy: settings.gatewayFeePolicy, paymentFeeBps: settings.paymentFeeBps };
  const asked: LimitsPayload = {
    refundSelfLimitPaise: input.refundSelfLimitPaise,
    payoutRunLimitPaise: input.payoutRunLimitPaise,
    adjustmentLimitPaise: input.adjustmentLimitPaise,
  };
  await context.db.transaction(async (tx) => {
    await lock(tx, ["payouts", "approvals", MONEY_KEY]);
    const before = await readMoney(tx);
    const feeChanged = before.gatewayFeePolicy !== fee.gatewayFeePolicy || before.paymentFeeBps !== fee.paymentFeeBps;
    if (feeChanged && before.paymentFeePending)
      throw conflict("A payment fee change is already waiting for approval. Approve or reject it in Approvals first.");
    const limitsChanged = LIMIT_KEYS.some((k) => before[k] !== asked[k]);
    if (limitsChanged && before.approvalLimitsPending)
      throw conflict("A change to the second-approver limits is already waiting for approval. Approve or reject it in Approvals first.");
    const needsApproval =
      feeChanged &&
      paymentFeeRiseNeedsApproval({ policy: before.gatewayFeePolicy, bps: before.paymentFeeBps }, { policy: fee.gatewayFeePolicy, bps: fee.paymentFeeBps });
    // Raising any limit loosens the two-person rule: it waits for a second person. Lowered limits apply now.
    const limitsRise = LIMIT_KEYS.some((k) => asked[k] > before[k]);
    const keptLimits = Object.fromEntries(LIMIT_KEYS.map((k) => [k, Math.min(before[k], asked[k])])) as LimitsPayload;
    if (limitsRise && keptLimits.payoutRunLimitPaise > 0 && keptLimits.payoutRunLimitPaise < input.minPayoutPaise)
      throw badRequest("The payout run limit can't be below the minimum payout.");
    await put(tx, context, "payouts", { weekday: input.payoutWeekday, minPayoutPaise: input.minPayoutPaise, newSellerHoldDays: input.newSellerHoldDays }, true);
    await put(tx, context, "approvals", { ...keptLimits, expiryHours: input.approvalExpiryHours }, true);
    // A rise waits for a second person; until then the current fee stays (and is what is saved here).
    const kept = needsApproval ? { gatewayFeePolicy: before.gatewayFeePolicy, paymentFeeBps: before.paymentFeeBps } : fee;
    await put(tx, context, MONEY_KEY, kept, true);
    const { paymentFeePending: _p, approvalLimitsPending: _l, ...beforeSettings } = before;
    await audit(tx, context, {
      action: "settings.money",
      entityType: "settings",
      entityId: "money",
      before: beforeSettings,
      after: {
        ...settings,
        ...keptLimits,
        ...kept,
        ...(needsApproval ? { paymentFeeRequested: fee } : {}),
        ...(limitsRise ? { approvalLimitsRequested: asked } : {}),
      },
    });
    if (needsApproval)
      await requestApproval(tx, {
        kind: FEE_KIND,
        payload: fee,
        reason: paymentFeeReason,
        requestedBy: context,
        summary: `Payment fee: ${feeWords(fee)} (now ${feeWords({ gatewayFeePolicy: before.gatewayFeePolicy, paymentFeeBps: before.paymentFeeBps })}). Applies to orders placed after approval.`.slice(0, 300),
        entityType: "settings",
        entityId: MONEY_KEY,
      });
    if (limitsRise)
      await requestApproval(tx, {
        kind: LIMITS_KIND,
        payload: asked,
        reason: paymentFeeReason,
        requestedBy: context,
        summary: `Raise second-approver limits: ${limitsWords(keptLimits, asked)}.`.slice(0, 300),
        entityType: "settings",
        entityId: "approvals",
      });
  });
  return readMoney(context.db, context.user.id);
});

const saveOrders = os.admin.platform.saveOrders.use(requireStaff("settings.manage")).handler(async ({ input, context }) => {
  await context.db.transaction(async (tx) => {
    await lock(tx, [ORDERS_KEY]);
    const before = await readOrders(tx);
    await put(tx, context, ORDERS_KEY, input, true);
    await audit(tx, context, { action: "settings.orders", entityType: "settings", entityId: ORDERS_KEY, before, after: input });
  });
  return readOrders(context.db);
});

const saveApps = os.admin.platform.saveApps.use(requireStaff("settings.manage")).handler(async ({ input, context }) => {
  await context.db.transaction(async (tx) => {
    await lock(tx, [APP_KEY]);
    const before = await readAppSettings(tx);
    await put(tx, context, APP_KEY, input, false);
    await audit(tx, context, { action: "settings.apps", entityType: "settings", entityId: APP_KEY, before, after: input });
  });
  clearPlatformConfigCache();
  return readAppSettings(context.db) as Promise<AppSettings>;
});

// Feature flags -----------------------------------------------------------------------------------------------------

const listFlags = os.admin.flags.list.use(requireStaff("settings.manage")).handler(async ({ context }) => (await readFlags(context.db)).map(toFlagRow));

const saveFlag = os.admin.flags.save.use(requireStaff("settings.manage")).handler(async ({ input, context }) => {
  const f = input.flag;
  const value = {
    description: f.description || null,
    enabled: f.enabled,
    roles: [...new Set(f.roles)],
    localities: [...new Set(f.localities)],
    platforms: [...new Set(f.platforms)],
    minAppVersion: f.minAppVersion || null,
    percentage: f.percentage,
  };
  const row = await context.db.transaction(async (tx) => {
    const was = (await readFlags(tx)).find((x) => x.key === f.key);
    if (input.isNew && was) throw conflict(`A flag called ${f.key} already exists. Open it to change it.`);
    if (!input.isNew && !was) throw notFound("Flag");
    await tx.execute(sql`
      insert into feature_flags (key, description, enabled, roles, localities, platforms, min_app_version, percentage, updated_by, updated_at)
      values (${f.key}, ${value.description}, ${value.enabled}, ${`{${value.roles.map((x) => JSON.stringify(x)).join(",")}}`}::text[],
        ${`{${value.localities.map((x) => JSON.stringify(x)).join(",")}}`}::text[], ${`{${value.platforms.join(",")}}`}::text[],
        ${value.minAppVersion}, ${value.percentage}, ${context.user.id}, now())
      on conflict (key) do update set description = excluded.description, enabled = excluded.enabled, roles = excluded.roles,
        localities = excluded.localities, platforms = excluded.platforms, min_app_version = excluded.min_app_version,
        percentage = excluded.percentage, updated_by = excluded.updated_by, updated_at = now()`);
    const before = was ? toFlagRow(was) : null;
    await audit(tx, context, {
      action: was ? "flag.update" : "flag.create",
      entityType: "feature_flag",
      entityId: f.key,
      before: before && { ...before, updatedAt: undefined, updatedBy: undefined },
      after: value,
    });
    return (await readFlags(tx)).find((x) => x.key === f.key)!;
  });
  clearPlatformConfigCache();
  return toFlagRow(row);
});

const removeFlag = os.admin.flags.remove.use(requireStaff("settings.manage")).handler(async ({ input, context }) => {
  await context.db.transaction(async (tx) => {
    const was = (await readFlags(tx)).find((x) => x.key === input.key);
    if (!was) throw notFound("Flag");
    await tx.execute(sql`delete from feature_flags where key = ${input.key}`);
    await audit(tx, context, {
      action: "flag.delete",
      entityType: "feature_flag",
      entityId: input.key,
      before: { ...toFlagRow(was), updatedAt: undefined, updatedBy: undefined },
      reason: input.reason,
    });
  });
  clearPlatformConfigCache();
  return { ok: true as const };
});

export const platformSettingsRouter = {
  platform: { get, saveBusiness, saveMoney, saveOrders, saveApps },
  flags: { list: listFlags, save: saveFlag, remove: removeFlag },
};
