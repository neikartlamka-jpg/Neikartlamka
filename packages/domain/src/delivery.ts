/**
 * One honest delivery estimate, used by the API, the websites and the apps.
 * Travel is town traffic on a bike (~15 km/h) plus a pickup buffer.
 */

/**
 * Delivery hours, IST, in minutes from midnight: riders work 08:00–19:30 (phase1plan.md "Outside delivery hours").
 * The admin will set these in Phase 2; until then this is the one place they live.
 */
export const RIDER_HOURS = { startMin: 8 * 60, endMin: 19 * 60 + 30 } as const;

/** An order placed outside delivery hours is promised for the first slot of this length on the next delivery day. */
export const DELIVERY_SLOT_MINUTES = 60;

/** Longest lead time a seller may give a made-to-order item (the products.made_to_order_days check). */
export const MAX_MADE_TO_ORDER_DAYS = 60;

export interface DeliveryEstimate {
  /** "made_to_order": the seller makes it first, so no same-day or 1-hour promise. */
  kind: "today" | "tomorrow" | "made_to_order";
  /** Minutes from now, for a same-day minute range; null otherwise. */
  minMinutes: number | null;
  maxMinutes: number | null;
  /** Days the seller needs before delivery, for made-to-order items; null otherwise. */
  readyInDays: number | null;
  /** Short label for cards: "30–40 min", "Tomorrow, 8–9 am" or "Ready in 12 days". */
  short: string;
  /** Sentence for product and checkout pages. */
  long: string;
}

const round5 = (n: number) => Math.ceil(n / 5) * 5;

export function istMinutesOfDay(now: Date): number {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(now);
  const h = Number(parts.find((p) => p.type === "hour")?.value ?? 0) % 24;
  const m = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
  return h * 60 + m;
}

/** "8–9 am", "11:30 am–12:30 pm", "12–1 pm" for two times given in minutes from midnight. */
export function hourRangeLabel(fromMin: number, toMin: number): string {
  const part = (min: number) => {
    const h24 = Math.floor(min / 60) % 24;
    const m = min % 60;
    const h = h24 % 12 === 0 ? 12 : h24 % 12;
    return { text: m ? `${h}:${String(m).padStart(2, "0")}` : String(h), ap: h24 < 12 ? "am" : "pm" };
  };
  const a = part(fromMin);
  const b = part(toMin);
  return a.ap === b.ap ? `${a.text}–${b.text} ${b.ap}` : `${a.text} ${a.ap}–${b.text} ${b.ap}`;
}

/**
 * The slot an order placed outside delivery hours is promised for: the first delivery hour of the next delivery
 * day (phase1plan.md L777–779). A shop whose preparation and travel need longer gets the first whole hour that fits.
 */
export function firstDeliverySlot(maxMinutes: number): { fromMin: number; toMin: number; label: string } {
  const firstEnd = RIDER_HOURS.startMin + DELIVERY_SLOT_MINUTES;
  const earliest = RIDER_HOURS.startMin + maxMinutes;
  const toMin = earliest <= firstEnd ? firstEnd : Math.ceil(earliest / 60) * 60;
  const fromMin = toMin - DELIVERY_SLOT_MINUTES;
  return { fromMin, toMin, label: hourRangeLabel(fromMin, toMin) };
}

/** A made-to-order lead time worth showing: a whole number of days from 1 up; anything else means "in stock". */
export function madeToOrderLeadDays(days: number | null | undefined): number | null {
  return days != null && Number.isInteger(days) && days >= 1 ? Math.min(days, MAX_MADE_TO_ORDER_DAYS) : null;
}

/** Checks what a seller typed as "Days to make it" (seller website and app): null when it is fine. */
export function madeToOrderDaysError(text: string): string | null {
  const t = text.trim();
  const n = Number(t);
  return t && Number.isInteger(n) && n >= 1 && n <= MAX_MADE_TO_ORDER_DAYS
    ? null
    : `Enter how many days you need to make it, from 1 to ${MAX_MADE_TO_ORDER_DAYS}.`;
}

/** The estimate for a made-to-order item: its own time, never today or within the hour. */
export function madeToOrderEstimate(days: number): DeliveryEstimate {
  const n = madeToOrderLeadDays(days) ?? 1;
  const d = n === 1 ? "1 day" : `${n} days`;
  return {
    kind: "made_to_order",
    minMinutes: null,
    maxMinutes: null,
    readyInDays: n,
    short: `Ready in ${d}`,
    long: `Made to order: ready in ${d}, then delivered`,
  };
}

/**
 * The ETA as a phrase for the cart, checkout and product page: "Arrives in 35–45 min", "Arrives tomorrow, 8–9 am".
 * A made-to-order label ("Ready in 12 days", "Made to order: …") is already a full phrase and stays as it is.
 */
export function arrivalText(eta: string): string {
  if (/^\d/.test(eta)) return `Arrives in ${eta}`;
  if (/^(Ready in|Made to order)/.test(eta)) return eta;
  return `Arrives ${eta.charAt(0).toLowerCase()}${eta.slice(1)}`;
}

export function deliveryEstimate({
  prepMinutes,
  distanceM,
  now = new Date(),
  madeToOrderDays = null,
}: {
  prepMinutes: number;
  distanceM: number | null;
  now?: Date;
  /** Set for a made-to-order item (or the longest one in a shop's part of the cart). */
  madeToOrderDays?: number | null;
}): DeliveryEstimate {
  const lead = madeToOrderLeadDays(madeToOrderDays);
  if (lead) return madeToOrderEstimate(lead);

  const km = (distanceM ?? 3000) / 1000;
  const min = round5(prepMinutes + 8 + km * 4);
  const max = min + 10;
  const nowMin = istMinutesOfDay(now);

  if (nowMin >= RIDER_HOURS.startMin && nowMin + max <= RIDER_HOURS.endMin) {
    return { kind: "today", minMinutes: min, maxMinutes: max, readyInDays: null, short: `${min}–${max} min`, long: `Today, in ${min}–${max} minutes` };
  }
  // Outside delivery hours: the first delivery hour of the next delivery day (today, before riders start).
  const slot = firstDeliverySlot(max);
  const first = slot.fromMin === RIDER_HOURS.startMin ? ", in the first delivery hour" : "";
  const day = nowMin < RIDER_HOURS.startMin ? "Today" : "Tomorrow";
  return {
    kind: day === "Today" ? "today" : "tomorrow",
    minMinutes: null,
    maxMinutes: null,
    readyInDays: null,
    short: `${day}, ${slot.label}`,
    long: `${day}, ${slot.label}${first}`,
  };
}

/**
 * 1-hour delivery in Lamka town (phase1plan.md 9.12). The hour is split: the shop accepts within 5 minutes,
 * packs by minute 20, and the rider delivers by minute 60. All deadlines are fixed when the order is placed.
 */
export const EXPRESS = {
  promiseMinutes: 60,
  acceptMinutes: 5,
  packByMinute: 20,
  /** A shop has to keep its preparation time at or under this to offer the hour. */
  maxPrepMinutes: 20,
  /** After the accept deadline the admin is alerted; the order is cancelled (and refunded) this much later. */
  cancelGraceMinutes: 10,
} as const;

/**
 * Whether "Delivery within 1 hour" can honestly be promised now: the address is in Lamka town, the shop is open
 * with a short preparation time, a rider is on duty, and the whole hour fits inside rider hours.
 */
export function expressEligible(opts: {
  localityIsExpress: boolean;
  storeOpen: boolean;
  prepMinutes: number;
  ridersOnDuty: number;
  /** Made-to-order items are never promised within the hour. */
  madeToOrderDays?: number | null;
  now?: Date;
  /** The admin's one-hour settings (hours per weekday, last order time, longest preparation). Defaults to the constants. */
  config?: ExpressConfig;
}): boolean {
  const now = opts.now ?? new Date();
  const cfg = opts.config ?? DEFAULT_EXPRESS_CONFIG;
  return (
    madeToOrderLeadDays(opts.madeToOrderDays) == null &&
    opts.localityIsExpress &&
    opts.storeOpen &&
    opts.prepMinutes <= cfg.maxPrepMinutes &&
    opts.ridersOnDuty > 0 &&
    expressWindowOpen(cfg, now)
  );
}

// One-hour delivery settings (phase2plan.md 4.11 and 4.15, added 21 Dec) ------------------------------------------

/** One weekday's delivery hours, IST, in minutes from midnight. */
export interface DayHours {
  open: boolean;
  startMin: number;
  endMin: number;
}

/**
 * What the admin sets for "Delivery within 1 hour" (settings key `express`). The defaults are the Phase 1
 * constants above, so nothing changes until the owner edits them.
 */
export interface ExpressConfig {
  /** Sunday first (index = day of the week, 0–6), like Date.getDay(). */
  hours: DayHours[];
  /** Last time of day (minutes from midnight) a 1-hour order may be placed; null = the hour must fit before closing. */
  lastOrderMin: number | null;
  /** Minutes the shop has to accept (default 5). */
  acceptMinutes: number;
  /** Minutes the shop has to pack after the accept deadline (default 15, so packed by minute 20). */
  packMinutes: number;
  /** Longest preparation time a shop may have and still show "within 1 hour" (default 20). */
  maxPrepMinutes: number;
  /** An unanswered 1-hour order is cancelled this many minutes after the accept deadline (default 10). */
  cancelGraceMinutes: number;
  /** On the live board an order is "at risk" from this many minutes after it was placed (default 40). */
  atRiskMinutes: number;
}

export const DEFAULT_EXPRESS_CONFIG: ExpressConfig = {
  hours: Array.from({ length: 7 }, () => ({ open: true, startMin: RIDER_HOURS.startMin, endMin: RIDER_HOURS.endMin })),
  lastOrderMin: null,
  acceptMinutes: EXPRESS.acceptMinutes,
  packMinutes: EXPRESS.packByMinute - EXPRESS.acceptMinutes,
  maxPrepMinutes: EXPRESS.maxPrepMinutes,
  cancelGraceMinutes: EXPRESS.cancelGraceMinutes,
  atRiskMinutes: 40,
};

const wholeIn = (v: unknown, min: number, max: number): v is number =>
  typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;

/** Reads the stored setting, keeping the default for anything missing or out of range. Never throws. */
export function expressConfigFrom(value: unknown): ExpressConfig {
  const v = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const d = DEFAULT_EXPRESS_CONFIG;
  const hoursIn = Array.isArray(v.hours) ? v.hours : [];
  const hours = d.hours.map((def, i) => {
    const h = (hoursIn[i] && typeof hoursIn[i] === "object" ? hoursIn[i] : {}) as Record<string, unknown>;
    const startMin = wholeIn(h.startMin, 0, 24 * 60) ? h.startMin : def.startMin;
    const endMin = wholeIn(h.endMin, 0, 24 * 60) ? h.endMin : def.endMin;
    const ok = endMin > startMin;
    return {
      open: typeof h.open === "boolean" ? h.open : def.open,
      startMin: ok ? startMin : def.startMin,
      endMin: ok ? endMin : def.endMin,
    };
  });
  const pick = (k: Exclude<keyof ExpressConfig, "hours" | "lastOrderMin">, min: number, max: number) =>
    wholeIn(v[k], min, max) ? (v[k] as number) : d[k];
  return {
    hours,
    lastOrderMin: v.lastOrderMin === null ? null : wholeIn(v.lastOrderMin, 0, 24 * 60) ? v.lastOrderMin : d.lastOrderMin,
    acceptMinutes: pick("acceptMinutes", 1, 30),
    packMinutes: pick("packMinutes", 1, 45),
    maxPrepMinutes: pick("maxPrepMinutes", 0, 60),
    cancelGraceMinutes: pick("cancelGraceMinutes", 0, 60),
    atRiskMinutes: pick("atRiskMinutes", 10, 59),
  };
}

/** Day of the week in India (0 = Sunday). */
export function istDayOfWeek(now: Date): number {
  const wd = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", weekday: "short" }).format(now);
  return ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(wd);
}

/** Today's delivery hours in India. */
export const deliveryHoursOn = (cfg: ExpressConfig, now: Date): DayHours => cfg.hours[istDayOfWeek(now)] ?? DEFAULT_EXPRESS_CONFIG.hours[0]!;

/** Whether riders are working right now (inside today's delivery hours). */
export function insideDeliveryHours(cfg: ExpressConfig, now: Date): boolean {
  const h = deliveryHoursOn(cfg, now);
  const m = istMinutesOfDay(now);
  return h.open && m >= h.startMin && m < h.endMin;
}

/**
 * Whether a 1-hour order may be placed now: today is a delivery day, riders have started, it is not past the last
 * order time, and the whole hour fits before riders stop.
 */
export function expressWindowOpen(cfg: ExpressConfig, now: Date): boolean {
  const h = deliveryHoursOn(cfg, now);
  const m = istMinutesOfDay(now);
  return (
    h.open &&
    m >= h.startMin &&
    m + EXPRESS.promiseMinutes <= h.endMin &&
    (cfg.lastOrderMin === null || m <= cfg.lastOrderMin)
  );
}

/** The deadlines fixed when a 1-hour order is placed, in minutes after placement. */
export const expressDeadlines = (cfg: ExpressConfig) => ({
  acceptMinutes: cfg.acceptMinutes,
  packByMinute: cfg.acceptMinutes + cfg.packMinutes,
  promiseMinutes: EXPRESS.promiseMinutes,
});

export type ExpressClockState = "on_track" | "at_risk" | "late";

/**
 * The live board's clock for an open 1-hour order: on track, at risk after `atRiskMinutes` (40), late once the
 * promised time has passed (60). The promised time is fixed at placement and never moves.
 */
export function expressClock(
  o: { placedAt: Date; promisedBy: Date },
  now: Date,
  atRiskMinutes: number = DEFAULT_EXPRESS_CONFIG.atRiskMinutes,
): { state: ExpressClockState; minutesGone: number; minutesLeft: number } {
  const minutesGone = Math.floor((now.getTime() - o.placedAt.getTime()) / 60_000);
  const msLeft = o.promisedBy.getTime() - now.getTime();
  const minutesLeft = msLeft >= 0 ? Math.floor(msLeft / 60_000) : -Math.ceil(-msLeft / 60_000);
  const state: ExpressClockState = msLeft < 0 ? "late" : minutesGone >= atRiskMinutes ? "at_risk" : "on_track";
  return { state, minutesGone, minutesLeft };
}

/** Delivered after the promised time = late (minute 61 is late, minute 60 is on time). */
export const deliveredLate = (deliveredAt: Date, promisedBy: Date): boolean => deliveredAt.getTime() > promisedBy.getTime();
