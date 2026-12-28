import { applyBps, type Paise } from "@toumun/utils/money";

/**
 * Priority (phase2plan.md 4.7): platform default → category (inherits down the tree) → seller → seller + category →
 * time-boxed promotion. A promotion always has an end (valid_to) and may be narrowed to a category (and below)
 * and/or one seller; while it runs it beats every other rule that matches.
 */
export const COMMISSION_SCOPES = ["platform", "category", "seller", "seller_category", "promotion"] as const;
export type CommissionScope = (typeof COMMISSION_SCOPES)[number];

export interface CommissionRule {
  id: string;
  scope: CommissionScope;
  /** ltree path of the category, e.g. "fashion.women.shawls". Inherits down the tree. */
  categoryPath?: string | null;
  sellerId?: string | null;
  percentBps: number;
  /** Fixed fee per order line, in paise. */
  fixedPaise: number;
  minPaise?: number | null;
  maxPaise?: number | null;
  priority: number;
  validFrom: Date;
  validTo?: Date | null;
}

export interface CommissionInput {
  sellerId: string;
  categoryPath: string;
  /** Sale value of the line after seller-funded discounts. */
  saleValue: Paise;
  at: Date;
}

const isAncestorOrSelf = (ancestor: string, path: string): boolean =>
  path === ancestor || path.startsWith(`${ancestor}.`);

function specificity(rule: CommissionRule): number {
  const depth = rule.categoryPath ? rule.categoryPath.split(".").length : 0;
  switch (rule.scope) {
    case "seller_category":
      return 4000 + depth;
    case "seller":
      return 3000;
    case "category":
      return 2000 + depth;
    case "platform":
      return 1000;
    case "promotion":
      // Above every standing rule; among promotions, a seller's beats a general one, a deeper category beats a wider one.
      return 5000 + (rule.sellerId ? 100 : 0) + depth;
  }
}

function matches(rule: CommissionRule, input: CommissionInput): boolean {
  if (input.at < rule.validFrom) return false;
  if (rule.validTo && input.at >= rule.validTo) return false;
  const categoryOk = !rule.categoryPath || isAncestorOrSelf(rule.categoryPath, input.categoryPath);
  const sellerOk = !rule.sellerId || rule.sellerId === input.sellerId;
  switch (rule.scope) {
    case "platform":
      return true;
    case "category":
      return categoryOk && !!rule.categoryPath;
    case "seller":
      return sellerOk && !!rule.sellerId;
    case "seller_category":
      return sellerOk && categoryOk && !!rule.sellerId && !!rule.categoryPath;
    case "promotion":
      // Time-boxed only: a promotion without an end never applies.
      return sellerOk && categoryOk && !!rule.validTo;
  }
}

/** Most specific matching rule wins; ties are broken by priority (higher first). */
export function resolveCommissionRule(
  rules: readonly CommissionRule[],
  input: CommissionInput,
): CommissionRule | null {
  const candidates = rules.filter((r) => matches(r, input));
  candidates.sort((a, b) => specificity(b) - specificity(a) || b.priority - a.priority);
  return candidates[0] ?? null;
}

export function commissionFor(rule: CommissionRule | null, saleValue: Paise): Paise {
  if (!rule) return 0;
  let fee = applyBps(saleValue, rule.percentBps) + rule.fixedPaise;
  if (rule.minPaise != null) fee = Math.max(fee, rule.minPaise);
  if (rule.maxPaise != null) fee = Math.min(fee, rule.maxPaise);
  return Math.min(fee, saleValue);
}
