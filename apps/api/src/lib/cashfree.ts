import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { env } from "../env";

/**
 * Thin Cashfree REST client (fetch only, no SDK). Without CASHFREE_APP_ID / CASHFREE_SECRET_KEY the API runs
 * the local payment simulator instead (docs/adr/011). Amounts cross this boundary in paise; Cashfree takes
 * rupees with two decimals, so the conversion lives here and nowhere else.
 */
export const cashfreeEnabled = Boolean(env.CASHFREE_APP_ID && env.CASHFREE_SECRET_KEY);
export const cashfreeMode: "sandbox" | "production" = env.CASHFREE_ENV;
/** Payment Gateway API version (https://www.cashfree.com/docs/api-reference/payments/latest). */
export const CASHFREE_PG_API_VERSION = "2026-01-01";
/** Payouts API version (https://www.cashfree.com/docs/api-reference/payouts/v2). */
export const CASHFREE_PAYOUT_API_VERSION = "2024-01-01";

const host = () =>
  cashfreeMode === "production" ? "https://api.cashfree.com" : "https://sandbox.cashfree.com";

export const toRupees = (paise: number) => Math.round(paise) / 100;
export const toPaise = (rupees: number | string) => Math.round(Number(rupees) * 100);
/** Cashfree ids allow letters, digits, `_` and `-`. */
export const cashfreeSafeId = (s: string, max = 45) =>
  s.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, max);
/** Indian mobile number as Cashfree wants it: the last 10 digits. */
export const cashfreePhone = (phone: string) => phone.replace(/\D/g, "").slice(-10);

export class CashfreeError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
  }
}

/**
 * Every answer is checked against the fields we act on (phase3plan.md section 5, API10 "unsafe consumption of
 * APIs"): a payment is never marked paid, nor money sent, on a reply of the wrong shape. Extra fields are allowed,
 * so Cashfree adding some doesn't break us; a missing or mistyped one is an error like a failed call.
 */
async function call<T>(
  schema: z.ZodType<T>,
  base: "pg" | "payout" | "verification",
  method: "GET" | "POST",
  path: string,
  body?: unknown,
  opts: { idempotencyKey?: string } = {},
): Promise<T> {
  const payout = base !== "pg";
  const headers: Record<string, string> = {
    "x-client-id": (payout ? env.CASHFREE_PAYOUT_CLIENT_ID : env.CASHFREE_APP_ID) ?? "",
    "x-client-secret": (payout ? env.CASHFREE_PAYOUT_CLIENT_SECRET : env.CASHFREE_SECRET_KEY) ?? "",
    "x-api-version": payout ? CASHFREE_PAYOUT_API_VERSION : CASHFREE_PG_API_VERSION,
    accept: "application/json",
  };
  if (body !== undefined) headers["content-type"] = "application/json";
  if (opts.idempotencyKey) headers["x-idempotency-key"] = opts.idempotencyKey;
  const res = await fetch(`${host()}/${base}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  });
  const text = await res.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    /* non-JSON error page */
  }
  if (!res.ok) {
    const e = (json ?? {}) as { message?: string; code?: string };
    throw new CashfreeError(
      `Cashfree ${method} /${base}${path}: ${e.message ?? res.status}`,
      res.status,
      e.code,
    );
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success)
    throw new CashfreeError(
      `Cashfree ${method} /${base}${path}: unexpected reply (${parsed.error.issues
        .slice(0, 3)
        .map((i) => `${i.path.join(".") || "body"}: ${i.code}`)
        .join("; ")})`,
      502,
      "unexpected_reply",
    );
  return parsed.data;
}

const Id = z.union([z.string(), z.number()]);
const Amount = z.union([z.number(), z.string().regex(/^\d+(\.\d+)?$/).transform(Number)]);

// ---------------------------------------------------------------- Payment Gateway

const CashfreeOrderStatus = z.enum(["ACTIVE", "PAID", "EXPIRED", "TERMINATED", "TERMINATION_REQUESTED"]);
export type CashfreeOrderStatus = z.infer<typeof CashfreeOrderStatus>;
const CashfreeOrder = z.looseObject({
  cf_order_id: Id,
  order_id: z.string(),
  order_amount: Amount,
  order_currency: z.string(),
  order_status: CashfreeOrderStatus,
  payment_session_id: z.string(),
  order_expiry_time: z.string().nullish(),
});
export type CashfreeOrder = z.infer<typeof CashfreeOrder>;

export function createCashfreeOrder(input: {
  orderId: string;
  amountPaise: number;
  customer: { id: string; name: string; phone: string };
  returnUrl: string;
  notifyUrl: string | null;
  expiresAt: Date;
  tags: Record<string, string>;
}): Promise<CashfreeOrder> {
  const name = input.customer.name.trim();
  return call(CashfreeOrder, "pg", "POST", "/orders", {
    order_id: input.orderId,
    order_amount: toRupees(input.amountPaise),
    order_currency: "INR",
    customer_details: {
      customer_id: cashfreeSafeId(input.customer.id, 50),
      customer_phone: cashfreePhone(input.customer.phone),
      ...(name.length >= 3 ? { customer_name: name.slice(0, 100) } : {}),
    },
    order_meta: {
      return_url: input.returnUrl,
      ...(input.notifyUrl ? { notify_url: input.notifyUrl } : {}),
    },
    order_expiry_time: input.expiresAt.toISOString(),
    order_note: "NEIKart order",
    order_tags: input.tags,
  });
}

export const getCashfreeOrder = (orderId: string) =>
  call(CashfreeOrder, "pg", "GET", `/orders/${encodeURIComponent(orderId)}`);

const CashfreePayment = z.looseObject({
  cf_payment_id: Id,
  order_id: z.string(),
  payment_status: z.enum(["SUCCESS", "NOT_ATTEMPTED", "FAILED", "USER_DROPPED", "VOID", "CANCELLED", "PENDING"]),
  payment_amount: Amount,
  payment_currency: z.string().nullish(),
  payment_group: z.string().nullish(),
  payment_message: z.string().nullish(),
});
export type CashfreePayment = z.infer<typeof CashfreePayment>;

export const getCashfreeOrderPayments = (orderId: string) =>
  call(z.array(CashfreePayment), "pg", "GET", `/orders/${encodeURIComponent(orderId)}/payments`);

const CashfreeRefund = z.looseObject({
  cf_refund_id: Id,
  refund_id: z.string(),
  refund_status: z.enum(["SUCCESS", "PENDING", "PENDING_APPROVAL", "CANCELLED", "ONHOLD", "REJECTED"]),
});
export type CashfreeRefund = z.infer<typeof CashfreeRefund>;

/** Refund against a Cashfree order. `refundId` must be 3–40 letters/digits; the idempotency key is a UUID. */
export const createCashfreeRefund = (
  orderId: string,
  input: { refundId: string; amountPaise: number; note: string; idempotencyKey: string },
) =>
  call(
    CashfreeRefund,
    "pg",
    "POST",
    `/orders/${encodeURIComponent(orderId)}/refunds`,
    {
      refund_id: input.refundId,
      refund_amount: toRupees(input.amountPaise),
      refund_note: input.note
        .replace(/[^A-Za-z0-9 .,-]/g, " ")
        .trim()
        .slice(0, 100)
        .padEnd(3, "."),
      refund_speed: "STANDARD",
    },
    { idempotencyKey: input.idempotencyKey },
  );

/** One refund by our refund id (the status check before a refund is called failed; jobs.ts). */
export const getCashfreeRefund = (orderId: string, refundId: string) =>
  call(CashfreeRefund, "pg", "GET", `/orders/${encodeURIComponent(orderId)}/refunds/${encodeURIComponent(refundId)}`);

const CashfreeLink = z.looseObject({
  cf_link_id: Id,
  link_id: z.string(),
  link_url: z.url({ protocol: /^https$/ }),
  link_status: z.string(),
});
export type CashfreeLink = z.infer<typeof CashfreeLink>;

export const createCashfreeLink = (input: {
  linkId: string;
  amountPaise: number;
  purpose: string;
  customer: { name: string; phone: string };
  returnUrl: string;
  notifyUrl: string | null;
  expiresAt: Date;
  notes: Record<string, string>;
}) => {
  const name = input.customer.name.trim();
  return call(CashfreeLink, "pg", "POST", "/links", {
    link_id: cashfreeSafeId(input.linkId, 50),
    link_amount: toRupees(input.amountPaise),
    link_currency: "INR",
    link_purpose: input.purpose.slice(0, 500),
    customer_details: {
      customer_phone: cashfreePhone(input.customer.phone),
      ...(name ? { customer_name: name.slice(0, 100) } : {}),
    },
    link_notify: { send_sms: false, send_email: false },
    link_meta: {
      return_url: input.returnUrl,
      ...(input.notifyUrl ? { notify_url: input.notifyUrl } : {}),
    },
    link_notes: input.notes,
    link_expiry_time: input.expiresAt.toISOString(),
    link_partial_payments: false,
  });
};

/** Our webhook URL, when the API is reachable over https (Cashfree refuses plain http notify URLs). */
export const cashfreeNotifyUrl = (): string | null =>
  env.API_URL.startsWith("https://") ? `${env.API_URL}/webhooks/cashfree` : null;

// ---------------------------------------------------------------- Webhooks

/** Cashfree retries for a while (2, 10, 30 min by default; custom policies longer), so old timestamps are allowed this long. */
export const WEBHOOK_TOLERANCE_MS = 24 * 60 * 60 * 1000;

/**
 * x-webhook-signature = base64(HMAC-SHA256(x-webhook-timestamp + rawBody, secret)), where the secret is the
 * PG secret key (CASHFREE_WEBHOOK_SECRET overrides it). The timestamp is epoch milliseconds.
 */
export function verifyCashfreeWebhook(
  rawBody: string,
  signature: string,
  timestamp: string,
  now = Date.now(),
): "ok" | "invalid" | "stale" {
  // The current secret, and while a rotation is under way the previous one (both checked, in constant time).
  const secrets = [env.CASHFREE_WEBHOOK_SECRET || env.CASHFREE_SECRET_KEY, env.CASHFREE_WEBHOOK_SECRET_PREVIOUS].filter(
    (x): x is string => Boolean(x),
  );
  if (!secrets.length || !signature || !/^\d{10,16}$/.test(timestamp)) return "invalid";
  const given = Buffer.from(signature, "base64");
  const matches = secrets.map((secret) => {
    const expected = createHmac("sha256", secret).update(timestamp + rawBody).digest();
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
  if (!matches.some(Boolean)) return "invalid";
  // Seconds or milliseconds: Cashfree sends milliseconds, but accept either.
  const ts = timestamp.length <= 11 ? Number(timestamp) * 1000 : Number(timestamp);
  if (ts < now - WEBHOOK_TOLERANCE_MS || ts > now + 5 * 60_000) return "stale";
  return "ok";
}

// ---------------------------------------------------------------- Payouts and bank-account verification

export const cashfreePayoutsEnabled = Boolean(
  env.CASHFREE_PAYOUT_CLIENT_ID && env.CASHFREE_PAYOUT_CLIENT_SECRET,
);

const BankAccountCheck = z.looseObject({
  reference_id: z.number(),
  name_at_bank: z.string().nullable(),
  account_status: z.enum(["VALID", "INVALID"]),
  account_status_code: z.string(),
  name_match_result: z.string().nullish(),
});
export type BankAccountCheck = z.infer<typeof BankAccountCheck>;

/** Bank account verification (Cashfree Secure ID, sync): real-time IMPS check of account + IFSC and the name at the bank. */
export const verifyBankAccount = (input: { accountNumber: string; ifsc: string; name: string }) =>
  call(BankAccountCheck, "verification", "POST", "/bank-account/sync", {
    bank_account: input.accountNumber,
    ifsc: input.ifsc.toUpperCase(),
    name: input.name.replace(/[^A-Za-z0-9 .\-/&]/g, " ").trim(),
  });

const Beneficiary = z.looseObject({
  beneficiary_id: z.string(),
  beneficiary_status: z.enum(["VERIFIED", "INVALID", "INITIATED", "CANCELLED", "FAILED", "DELETED"]),
});
export type Beneficiary = z.infer<typeof Beneficiary>;

export const createBeneficiary = (input: {
  beneficiaryId: string;
  name: string;
  bank?: { accountNumber: string; ifsc: string };
  vpa?: string;
}) =>
  call(Beneficiary, "payout", "POST", "/beneficiary", {
    beneficiary_id: cashfreeSafeId(input.beneficiaryId, 50),
    beneficiary_name: input.name
      .replace(/[^A-Za-z ]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 100),
    beneficiary_instrument_details: input.bank
      ? { bank_account_number: input.bank.accountNumber, bank_ifsc: input.bank.ifsc.toUpperCase() }
      : { vpa: input.vpa },
  });

const Transfer = z.looseObject({
  transfer_id: z.string(),
  cf_transfer_id: Id,
  status: z.enum(["RECEIVED", "APPROVAL_PENDING", "PENDING", "VALIDATION_PENDING", "SUCCESS", "FAILED", "REJECTED", "REVERSED"]),
  transfer_utr: z.string().nullish(),
});
export type Transfer = z.infer<typeof Transfer>;

/**
 * Sends money to a verified beneficiary. On a 5xx do NOT retry blindly: read the transfer status first
 * (Cashfree's guidance), since the transfer may have gone through.
 */
export const createTransfer = (input: {
  transferId: string;
  beneficiaryId: string;
  amountPaise: number;
  remarks: string;
}) =>
  call(Transfer, "payout", "POST", "/transfers", {
    transfer_id: input.transferId.replace(/[^A-Za-z0-9_]/g, "_").slice(0, 40),
    transfer_amount: toRupees(input.amountPaise),
    transfer_currency: "INR",
    transfer_mode: "banktransfer",
    beneficiary_details: { beneficiary_id: input.beneficiaryId },
    transfer_remarks: input.remarks
      .replace(/[^A-Za-z0-9 ]/g, " ")
      .trim()
      .slice(0, 70),
  });

export const getTransfer = (transferId: string) =>
  call(Transfer, "payout", "GET", `/transfers?transfer_id=${encodeURIComponent(transferId)}`);
