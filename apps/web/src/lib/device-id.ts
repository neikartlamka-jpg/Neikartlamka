/**
 * A random id this browser keeps (localStorage), sent with checkout so coupons limited "per device" can be
 * enforced (phase2plan.md 4.9). It identifies nothing else, is never shared with anyone, and is only read in the
 * browser. When storage is blocked it lives in memory for this visit, so it is always sent (a code limited per
 * device is refused without one). Undefined only while rendering on the server.
 */
const KEY = "nk_device_id";
const VALID = /^[A-Za-z0-9_-]{8,64}$/;
let memory: string | null = null;

const freshId = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");

export function deviceId(): string | undefined {
  if (typeof window === "undefined") return undefined;
  try {
    const stored = window.localStorage.getItem(KEY);
    if (stored && VALID.test(stored)) return stored;
    const fresh = memory ?? freshId();
    window.localStorage.setItem(KEY, fresh);
    return fresh;
  } catch {
    memory ??= freshId();
    return memory;
  }
}
