import { env } from "../env";

/*
 * The sign-in code SMS (phase1plan.md "OTP fills itself in"). MSG91 sends the DLT-approved template; the API
 * only fills its variables, so the approved text must read exactly like otpSmsText() below:
 *
 *   ##otp## is your NEIKart sign-in code. It expires in 5 minutes. Don't share it with anyone.
 *   ##apphash##
 *   @neikart.in ###otp##
 *
 * - Line 2: the Android apps' SMS Retriever hashes (ANDROID_SMS_APP_HASH, comma-separated: customer and
 *   seller app). Android hands the SMS to the app whose hash it carries, with no SMS permission. Blank → the
 *   variable is sent empty and the line stays blank.
 * - Last line: WebOTP (`@<site host> #<code>`), which Chrome on Android reads for the website. It must stay the
 *   last line, so the hashes go above it.
 */

/** An SMS Retriever app hash: 11 characters of base64 (printed by the app in development, or keytool). */
const APP_HASH = /^[A-Za-z0-9+/]{11}$/;

/** The valid hashes from a comma-separated list, in order, without repeats. */
export function parseAppHashes(raw: string | undefined): string[] {
  const hashes = (raw ?? "")
    .split(",")
    .map((h) => h.trim())
    .filter((h) => APP_HASH.test(h));
  return [...new Set(hashes)];
}

export interface OtpSmsOptions {
  /** SMS Retriever hashes of the Android apps. */
  appHashes: string[];
  /** Host the WebOTP line names (the shop website, e.g. "neikart.in"). */
  webHost: string;
}

/** The defaults: ANDROID_SMS_APP_HASH and the shop website's host. */
export function otpSmsOptions(): OtpSmsOptions {
  return {
    appHashes: parseAppHashes(env.ANDROID_SMS_APP_HASH),
    webHost: new URL(env.WEB_URL).host,
  };
}

/** Template variables for the OTP SMS: ##otp## and ##apphash## (always sent, empty when not set). */
export function otpSmsVariables(
  code: string,
  opts: Pick<OtpSmsOptions, "appHashes"> = otpSmsOptions(),
): { otp: string; apphash: string } {
  return { otp: code, apphash: opts.appHashes.join(" ") };
}

/** The full SMS as the phone receives it (what the DLT template must produce). */
export function otpSmsText(code: string, opts: OtpSmsOptions = otpSmsOptions()): string {
  const lines = [
    `${code} is your NEIKart sign-in code. It expires in 5 minutes. Don't share it with anyone.`,
  ];
  if (opts.appHashes.length) lines.push(opts.appHashes.join(" "));
  lines.push(`@${opts.webHost} #${code}`);
  return lines.join("\n");
}
