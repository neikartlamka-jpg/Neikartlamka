import type { Paise } from "@toumun/utils/money";

export interface CodSettings {
  enabled: boolean;
  maxOrderPaise: Paise;
  /** Accounts younger than this many days count as new. */
  newAccountDays: number;
  maxOpenCodOrdersForNewAccounts: number;
  blockAfterRefusals: number;
}

export const DEFAULT_COD_SETTINGS: CodSettings = {
  enabled: true,
  maxOrderPaise: 300_000,
  newAccountDays: 30,
  maxOpenCodOrdersForNewAccounts: 1,
  blockAfterRefusals: 2,
};

export interface CodContext {
  orderTotal: Paise;
  accountCreatedAt: Date;
  openCodOrders: number;
  refusedDeliveries: number;
  codBlocked: boolean;
  pincodeAllowsCod: boolean;
  now: Date;
}

export type CodDecision = { allowed: true } | { allowed: false; reason: string };

/** Plain reasons are shown to the customer, so they say what to do instead. */
export function codEligibility(settings: CodSettings, ctx: CodContext): CodDecision {
  if (!settings.enabled) return { allowed: false, reason: "Cash on delivery is paused right now. Please pay online." };
  if (!ctx.pincodeAllowsCod) return { allowed: false, reason: "Cash on delivery isn't available at this address yet." };
  if (ctx.codBlocked || ctx.refusedDeliveries >= settings.blockAfterRefusals) {
    return { allowed: false, reason: "Cash on delivery is off for this account. Please pay online." };
  }
  if (ctx.orderTotal > settings.maxOrderPaise) {
    return { allowed: false, reason: `Cash on delivery is available for orders up to ₹${settings.maxOrderPaise / 100}.` };
  }
  const ageDays = (ctx.now.getTime() - ctx.accountCreatedAt.getTime()) / 86_400_000;
  if (ageDays < settings.newAccountDays && ctx.openCodOrders >= settings.maxOpenCodOrdersForNewAccounts) {
    return { allowed: false, reason: "You have a cash order on the way. Pay online for this one, or wait for it to arrive." };
  }
  return { allowed: true };
}
