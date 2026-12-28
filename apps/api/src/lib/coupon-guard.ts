import { env } from "../env";
import { sharedValkey, valkeyShortStore, type ShortStore } from "./valkey";

/**
 * Coupon code guessing (phase3plan.md section 5, API6 "velocity rules on … coupons"). The cart's price check is an
 * ordinary read (300 a minute), which would let a script try codes until one works. So wrong codes are counted per
 * person (or per client address for guests): after `MAX_MISSES` wrong codes in `WINDOW_MS`, codes are not looked up
 * at all until the window ends, not even correct ones, so the answer gives nothing away. Real shoppers mistype a
 * code once or twice, nowhere near ten.
 */
export const COUPON_GUESS = { maxMisses: 10, windowMs: 15 * 60_000 } as const;

let store: ShortStore = valkeyShortStore(sharedValkey(env.VALKEY_URL), `tb:${env.NODE_ENV}:coupon-miss:`);

export async function resetCouponGuardForTests(s?: ShortStore) {
  if (s) store = s;
  await store.reset();
}

const keyFor = (who: { userId: string | null; ip: string | null }) =>
  who.userId ? `u:${who.userId}` : who.ip ? `ip:${who.ip}` : null;

/** True when this person has tried too many wrong codes lately. */
export async function couponGuessingBlocked(who: { userId: string | null; ip: string | null }): Promise<boolean> {
  const key = keyFor(who);
  if (!key) return false;
  return Number((await store.get(key)) ?? 0) >= COUPON_GUESS.maxMisses;
}

export async function noteCouponMiss(who: { userId: string | null; ip: string | null }): Promise<void> {
  const key = keyFor(who);
  if (key) await store.incr(key, COUPON_GUESS.windowMs);
}

export const COUPON_GUESS_MESSAGE =
  "Too many codes that didn't work. Please try a code again in a few minutes.";
