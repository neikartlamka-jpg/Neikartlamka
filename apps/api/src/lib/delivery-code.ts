import { createHmac } from "node:crypto";
import { env } from "../env";

/** 4-digit delivery code, derived (never stored in plain text) so the rider can't read it from the database. */
export const deliveryOtp = (sellerOrderId: string): string => {
  const n = createHmac("sha256", env.BETTER_AUTH_SECRET)
    .update(`otp:${sellerOrderId}`)
    .digest()
    .readUInt32BE(0);
  return String(n % 10000).padStart(4, "0");
};
