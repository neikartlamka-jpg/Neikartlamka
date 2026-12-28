import { createHmac } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Authenticator codes for the admin second step in tests (RFC 6238: SHA-1, 6 digits, 30 seconds), from the
 * owner's development secret: E2E_ADMIN_TOTP_SECRET, else ADMIN_TOTP_SECRET in the repo's .env (development only;
 * the API refuses that variable in production). No bypass: the API checks a real code.
 */
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

function base32Decode(s: string): Buffer {
  let bits = "";
  for (const ch of s.replace(/[\s=]/g, "").toUpperCase()) {
    const v = ALPHABET.indexOf(ch);
    if (v < 0) throw new Error("The authenticator secret is not base32");
    bits += v.toString(2).padStart(5, "0");
  }
  const out: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) out.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(out);
}

export function totp(secret: string, at = Date.now()): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 30_000)));
  const h = createHmac("sha1", base32Decode(secret)).update(counter).digest();
  const o = h[h.length - 1]! & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

export function adminTotpSecret(): string | undefined {
  if (process.env.E2E_ADMIN_TOTP_SECRET) return process.env.E2E_ADMIN_TOTP_SECRET;
  const file = resolve(dirname(fileURLToPath(import.meta.url)), "../../../.env");
  if (!existsSync(file)) return undefined;
  return /^ADMIN_TOTP_SECRET=(.*)$/m.exec(readFileSync(file, "utf8"))?.[1]?.trim().replace(/^"|"$/g, "") || undefined;
}
