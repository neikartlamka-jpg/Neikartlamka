/**
 * Development only: prints the current 6-digit authenticator code for the owner's (and the demo staff's) account,
 * from ADMIN_TOTP_SECRET in the repo .env. `pnpm --filter @toumun/api admin:code`. Refuses to run in production,
 * where ADMIN_TOTP_SECRET is not allowed and every staff member uses their own authenticator app.
 */
import { totpCode } from "../src/lib/totp";

if (process.env.NODE_ENV === "production") {
  console.error("admin:code is for development only.");
  process.exit(1);
}
const secret = process.env.ADMIN_TOTP_SECRET;
if (!secret) {
  console.error("ADMIN_TOTP_SECRET is not set in .env.");
  process.exit(1);
}
const left = 30 - (Math.floor(Date.now() / 1000) % 30);
console.info(`${totpCode(secret)}  (valid for ${left} more second${left === 1 ? "" : "s"})`);
