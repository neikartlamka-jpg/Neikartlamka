/**
 * Feature flags and app versions (phase2plan.md 4.15). Pure, no I/O: the API, the websites and the apps all use
 * these same functions, so a flag means the same thing everywhere.
 *
 * A flag is on for someone when it is switched on AND every condition that is set matches:
 *   roles (any of), localities (any of), platforms (any of), minimum app version, and a stable percentage.
 * Empty lists and null values mean "no condition". The percentage bucket comes from a hash of the flag key and the
 * person (user id, or device id for guests), so the same person always gets the same answer, and raising 10% → 20%
 * keeps the first 10% switched on.
 */

export const FLAG_PLATFORMS = ["web", "ios", "android"] as const;
export type FlagPlatform = (typeof FLAG_PLATFORMS)[number];

export interface FlagRule {
  key: string;
  enabled: boolean;
  roles: readonly string[];
  localities: readonly string[];
  platforms: readonly string[];
  minAppVersion: string | null;
  /** 0–100; null = everyone who matches the other conditions. */
  percentage: number | null;
}

export interface FlagSubject {
  /** Signed-in user id, else a device id; null when neither is known (then only 0% / 100% / null percentages decide). */
  id?: string | null;
  /** Comma-separated users.role or a list ("customer", "seller", "admin", …). Guests are "guest". */
  roles?: readonly string[] | string | null;
  locality?: string | null;
  platform?: FlagPlatform | null;
  /** The app's version ("1.4.2"); web has none. */
  appVersion?: string | null;
}

/** FNV-1a, 32 bit: tiny, fast and the same in Node, browsers and Hermes. */
export function fnv1a(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** The person's stable bucket for one flag, 0–99. */
export const flagBucket = (flagKey: string, subjectId: string) => fnv1a(`${flagKey}:${subjectId}`) % 100;

/** "1.10.0" > "1.9.3". Missing parts count as 0; anything after "-" or "+" is ignored. Bad input → null. */
export function compareVersions(a: string, b: string): number | null {
  const parse = (v: string) => {
    const core = v.trim().split(/[-+]/)[0] ?? "";
    if (!/^\d+(\.\d+){0,3}$/.test(core)) return null;
    return core.split(".").map(Number);
  };
  const x = parse(a);
  const y = parse(b);
  if (!x || !y) return null;
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d) return d > 0 ? 1 : -1;
  }
  return 0;
}

export const isVersion = (v: string) => compareVersions(v, "0") !== null;

const rolesOf = (r: FlagSubject["roles"]): string[] =>
  (Array.isArray(r) ? r : typeof r === "string" ? r.split(",") : []).map((x) => x.trim()).filter(Boolean);

/** Is this flag on for this person? */
export function evaluateFlag(flag: FlagRule, who: FlagSubject = {}): boolean {
  if (!flag.enabled) return false;
  if (flag.roles.length) {
    const mine = rolesOf(who.roles);
    const have = mine.length ? mine : ["guest"];
    if (!flag.roles.some((r) => have.includes(r))) return false;
  }
  if (flag.localities.length) {
    const loc = who.locality?.trim().toLowerCase();
    if (!loc || !flag.localities.some((l) => l.trim().toLowerCase() === loc)) return false;
  }
  if (flag.platforms.length && (!who.platform || !flag.platforms.includes(who.platform))) return false;
  if (flag.minAppVersion) {
    // Web has no app version: a version condition only narrows the apps.
    if (who.platform && who.platform !== "web") {
      const c = who.appVersion ? compareVersions(who.appVersion, flag.minAppVersion) : null;
      if (c === null || c < 0) return false;
    }
  }
  if (flag.percentage !== null && flag.percentage !== undefined) {
    if (flag.percentage <= 0) return false;
    if (flag.percentage < 100) {
      if (!who.id) return false;
      if (flagBucket(flag.key, who.id) >= flag.percentage) return false;
    }
  }
  return true;
}

/** Every flag's answer for one person: `{ whatsapp_updates: true, new_checkout: false }`. */
export function evaluateFlags(flags: readonly FlagRule[], who: FlagSubject = {}): Record<string, boolean> {
  return Object.fromEntries(flags.map((f) => [f.key, evaluateFlag(f, who)]));
}

/** An app below the minimum supported version must update before it can be used. */
export function mustUpdate(appVersion: string | null | undefined, minVersion: string | null | undefined): boolean {
  if (!minVersion || !appVersion) return false;
  const c = compareVersions(appVersion, minVersion);
  return c !== null && c < 0;
}
