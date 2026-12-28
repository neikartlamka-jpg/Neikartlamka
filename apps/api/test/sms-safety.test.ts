import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { SmsSafetyState } from "@toumun/contracts";
import { app } from "../src/app";
import { allowSms } from "../src/lib/sms-budget";
import { clearSmsSafetyCache, SIGN_IN_PAUSED_MESSAGE, SMS_SAFETY_DEFAULT, useSmsSafetyForTests } from "../src/lib/sms-safety";
import { expectError, newCustomer, newPhone, ok, ORIGIN, q, rpc, signIn } from "./helpers";

// phase3plan.md section 12/13: the SMS kill switch (runbook infra/runbooks/sms-pumping.md).
// Only a number range reserved for this file is blocked in the shared database; the three pauses are checked with
// an in-process setting so other test files running at the same time keep sending codes.

const RANGE = "+9179990"; // newPhone() never makes these
const OWNER_PHONE = "+919800000300";
let owner: string;

const sendOtp = (phoneNumber: string) =>
  app.request("/api/auth/phone-number/send-otp", {
    method: "POST",
    headers: { "content-type": "application/json", origin: ORIGIN, "x-forwarded-for": `10.77.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}` },
    body: JSON.stringify({ phoneNumber }),
  });

beforeAll(async () => {
  owner = await signIn(OWNER_PHONE);
});

afterAll(async () => {
  useSmsSafetyForTests(null);
  await ok("admin.smsSafety.save", { ...SMS_SAFETY_DEFAULT, reason: "Test finished, back to normal" }, owner);
  clearSmsSafetyCache();
});

describe("SMS kill switch", () => {
  it("the owner blocks a number range: no sign-in code goes there, other numbers are unaffected, and it is audited", async () => {
    const saved = await ok<SmsSafetyState>(
      "admin.smsSafety.save",
      { paused: { signIn: false, stepUp: false, optional: false }, blockedPrefixes: [RANGE, RANGE], reason: "Pumping from this range" },
      owner,
    );
    expect(saved.blockedPrefixes).toEqual([RANGE]);
    expect(saved.capPaise).toBeGreaterThan(0);
    clearSmsSafetyCache();
    const blocked = await sendOtp(`${RANGE}12345`);
    expect(blocked.status).toBe(503);
    expect(((await blocked.json()) as { message: string }).message).toBe(SIGN_IN_PAUSED_MESSAGE);
    expect((await sendOtp(newPhone())).status).toBe(200);
    expect(await allowSms(`${RANGE}55555`, "other")).toBe(false);
    expect(await allowSms(`${RANGE}55555`, "delivery_code")).toBe(true);

    const [row] = await q<{ action: string; reason: string; after: { blockedPrefixes: string[] } }>(
      `select action, reason, after from audit_logs where action = 'settings.sms_safety' order by seq desc limit 1`,
    );
    expect(row).toMatchObject({ action: "settings.sms_safety", reason: "Pumping from this range", after: { blockedPrefixes: [RANGE] } });
    expect((await ok<SmsSafetyState>("admin.smsSafety.get", {}, owner)).blockedPrefixes).toEqual([RANGE]);
  });

  it("refuses a whole number or a non-Indian range, and people without the notifications permission", async () => {
    const base = { paused: { signIn: false, stepUp: false, optional: false }, reason: "Check" };
    expectError(await rpc("admin.smsSafety.save", { ...base, blockedPrefixes: ["+919876543210"] }, owner), "BAD_REQUEST");
    expectError(await rpc("admin.smsSafety.save", { ...base, blockedPrefixes: ["+1555"] }, owner), "BAD_REQUEST");
    const c = await newCustomer();
    expectError(await rpc("admin.smsSafety.get", {}, c.token), "FORBIDDEN");
  });

  it("pausing sign-in codes sends people to email or Google; paused optional SMS are held; codes still go", async () => {
    useSmsSafetyForTests({ paused: { signIn: true, stepUp: false, optional: true }, blockedPrefixes: [] });
    try {
      const r = await sendOtp(newPhone());
      expect(r.status).toBe(503);
      expect(((await r.json()) as { code: string }).code).toBe("SMS_PAUSED");
      expect(await allowSms(newPhone(), "other")).toBe(false);
      expect(await allowSms(newPhone(), "otp")).toBe(true);
    } finally {
      useSmsSafetyForTests(null);
    }
  });

  it("pausing security codes by SMS sends them by email where the account has one, and says so otherwise", async () => {
    const c = await newCustomer();
    useSmsSafetyForTests({ paused: { signIn: false, stepUp: true, optional: false }, blockedPrefixes: [] });
    try {
      const noEmail = await rpc("account.stepUpStart", { purpose: "payout" }, c.token);
      expect(noEmail.status).toBe(503);
      expect(noEmail.message).toContain("paused");
      await q(`update users set email = $2, email_verified = true where id = $1`, [c.userId, `kill.${c.phone.slice(-6)}@example.com`]);
      const sent = await ok<{ channel: string }>("account.stepUpStart", { purpose: "payout" }, c.token);
      expect(sent.channel).toBe("email");
    } finally {
      useSmsSafetyForTests(null);
    }
  });
});
