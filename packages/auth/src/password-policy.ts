/**
 * Server side of the password rules: the shared check (@toumun/domain/password) plus the optional Have I Been
 * Pwned range check (only the first 5 characters of the SHA-1 hash leave the server), on when
 * PASSWORD_BREACH_CHECK=hibp.
 */
export { MIN_PASSWORD_LENGTH, passwordProblem, type PasswordContext } from "@toumun/domain";

/** Have I Been Pwned range check. Fails open (returns false) if the service can't be reached. */
export async function seenInBreaches(password: string, timeoutMs = 3000): Promise<boolean> {
  try {
    const { createHash } = await import("node:crypto");
    const sha1 = createHash("sha1").update(password).digest("hex").toUpperCase();
    const res = await fetch(`https://api.pwnedpasswords.com/range/${sha1.slice(0, 5)}`, {
      headers: { "Add-Padding": "true", "User-Agent": "NEIKart password check" },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return false;
    const suffix = `${sha1.slice(5)}:`;
    for (const line of (await res.text()).split(/\r?\n/)) {
      if (line.toUpperCase().startsWith(suffix)) return Number(line.slice(suffix.length)) > 0;
    }
    return false;
  } catch {
    return false;
  }
}
