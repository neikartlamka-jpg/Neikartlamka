/** Default return windows by top-level category, in days. 0 = not returnable. */
export const DEFAULT_RETURN_WINDOW_DAYS: Record<string, number> = {
  fashion: 7,
  electronics: 7,
  home: 7,
  beauty: 0,
  grocery: 0,
  local: 7,
};

export function returnDeadline(deliveredAt: Date, windowDays: number): Date | null {
  if (windowDays <= 0) return null;
  return new Date(deliveredAt.getTime() + windowDays * 86_400_000);
}

export function canRequestReturn(deliveredAt: Date | null, windowDays: number, now: Date): boolean {
  if (!deliveredAt) return false;
  const deadline = returnDeadline(deliveredAt, windowDays);
  return deadline !== null && now <= deadline;
}

export const RETURN_REASONS = [
  { code: "damaged", label: "Arrived damaged" },
  { code: "wrong_item", label: "Wrong item or size" },
  { code: "not_as_described", label: "Not as described" },
  { code: "quality", label: "Quality not as expected" },
  { code: "missing_parts", label: "Parts or items missing" },
] as const;

export const REJECT_REASONS = [
  { code: "out_of_stock", label: "Out of stock" },
  { code: "shop_closed", label: "Shop closed today" },
  { code: "price_changed", label: "Price has changed" },
  { code: "cannot_deliver", label: "Can't deliver to this area" },
] as const;

export type ReturnReasonCode = (typeof RETURN_REASONS)[number]["code"];
export const RETURN_REASON_CODES = RETURN_REASONS.map((r) => r.code) as [
  ReturnReasonCode,
  ...ReturnReasonCode[],
];
export const returnReasonLabel = (code: string): string =>
  RETURN_REASONS.find((r) => r.code === code)?.label ?? code;

/** Second-hand items (phase1plan.md 9.11): no return unless not as described, reported within 2 days, with photos. */
export const SECOND_HAND_RETURN_DAYS = 2;
export const MAX_RETURN_PHOTOS = 5;

const dayCount = (n: number) => `${n} ${n === 1 ? "day" : "days"}`;
const SECOND_HAND_RULE_BODY = `only if it is not as described, within ${dayCount(SECOND_HAND_RETURN_DAYS)} of delivery, with photos.`;

/**
 * The second-hand return rule in plain words (phase1plan.md 9.11: "printed on the product page before purchase").
 * Built from SECOND_HAND_RETURN_DAYS so the page, the apps and the return button never disagree.
 */
export const SECOND_HAND_RETURN_RULE = `Returns ${SECOND_HAND_RULE_BODY}`;
/** The same rule for a table cell, e.g. the compare page. */
export const SECOND_HAND_RETURN_SHORT = `${dayCount(SECOND_HAND_RETURN_DAYS)}, only if not as described`;

export interface ReturnEligibility {
  /** True while the customer may still ask for a return. */
  open: boolean;
  /** Last moment to ask, or null when the order can't be returned at all. */
  deadline: Date | null;
  /** Reasons the customer may pick. */
  reasons: ReturnReasonCode[];
  photosRequired: boolean;
  /** Plain-language rule shown next to the return button. */
  rule: string;
}

/**
 * Whether a delivered shop order can be returned. `returnBy` is set at delivery from the longest item window
 * (order_items.return_window_days); a second-hand item narrows it to 2 days and "Not as described" only.
 */
export function returnEligibility(opts: {
  deliveredAt: Date | null;
  returnBy: Date | null;
  secondHand: boolean;
  now: Date;
}): ReturnEligibility {
  const { deliveredAt, secondHand, now } = opts;
  let deadline = opts.returnBy;
  if (secondHand && deliveredAt) {
    const shDeadline = new Date(deliveredAt.getTime() + SECOND_HAND_RETURN_DAYS * 86_400_000);
    deadline = deadline && deadline < shDeadline ? deadline : shDeadline;
  }
  if (!deliveredAt || !deadline || deadline <= deliveredAt) {
    return {
      open: false,
      deadline: null,
      reasons: [],
      photosRequired: false,
      rule: "This order can't be returned.",
    };
  }
  const reasons: ReturnReasonCode[] = secondHand ? ["not_as_described"] : RETURN_REASON_CODES;
  const rule = secondHand
    ? `Second-hand item: returns ${SECOND_HAND_RULE_BODY}`
    : "Return within the window shown, with a reason. Photos help the shop decide faster.";
  return { open: now <= deadline, deadline, reasons, photosRequired: secondHand, rule };
}
