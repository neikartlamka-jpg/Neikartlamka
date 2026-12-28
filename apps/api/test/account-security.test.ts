import { afterEach, describe, expect, it } from "vitest";
import { devOtpOutbox } from "@toumun/auth/server";
import type { MyConsent, SignedInDevice, SignInMethods } from "@toumun/contracts";
import { app } from "../src/app";
import { payoutProblem, upcomingPayouts } from "../src/modules/admin/money-service";
import { db } from "../src/db";
import { resetOtpLimits, takeOtpSend, useTurnstileVerifierForTests, waitMessage } from "../src/lib/otp-guard";
import { allowSms, istDay, useSmsBudgetStoreForTests } from "../src/lib/sms-budget";
import { memoryShortStore } from "../src/lib/valkey";
import { deviceLabel } from "../src/modules/account/security";
import { expectError, newCustomer, newPhone, ok, q, rpc, signIn } from "./helpers";

const ORIGIN = "http://localhost:3000";
let ipSeq = 0;
const nextIp = () => `10.77.${Math.floor(++ipSeq / 250)}.${(ipSeq % 250) + 1}`;

function post(path: string, body: unknown, headers: Record<string, string> = {}) {
  const h: Record<string, string> = {
    "content-type": "application/json",
    origin: ORIGIN,
    "x-forwarded-for": nextIp(),
    ...headers,
  };
  if (!h.origin) delete h.origin;
  return app.request(`/api/auth${path}`, {
    method: "POST",
    headers: h,
    body: JSON.stringify(body),
  });
}

async function sendCode(phone: string, headers: Record<string, string> = {}) {
  const r = await post("/phone-number/send-otp", { phoneNumber: phone }, headers);
  expect(r.status, await r.clone().text()).toBe(200);
  return devOtpOutbox.get(phone)!.code;
}

afterEach(() => useTurnstileVerifierForTests(null));

describe("consent before a phone sign-up", () => {
  it("asks for consent with a correct code, creates nothing, then records it", async () => {
    const phone = newPhone();
    const code = await sendCode(phone);
    const asked = await post("/phone-number/verify", { phoneNumber: phone, code });
    expect(asked.status).toBe(200);
    expect(await asked.json()).toMatchObject({ status: false, consentRequired: true });
    expect(await q(`select 1 from users where phone_number = $1`, [phone])).toHaveLength(0);

    const done = await post("/phone-number/verify", {
      phoneNumber: phone,
      code,
      acceptTerms: true,
      marketing: true,
    });
    expect(done.status).toBe(200);
    const body = (await done.json()) as { token: string; user: { id: string } };
    expect(body.token).toBeTruthy();
    const rows = await q<{ purpose: string; channel: string; ip_address: string | null }>(
      `select purpose, channel, ip_address from consents where user_id = $1 order by purpose`,
      [body.user.id],
    );
    expect(rows.map((r) => r.purpose)).toEqual(["marketing", "terms_privacy"]);
    expect(rows[1]!.channel).toBe("web");
    expect(rows[1]!.ip_address).toBeTruthy();
    expect(
      (await ok<{ consentRequired: boolean }>("account.me", {}, body.token)).consentRequired,
    ).toBe(false);
  });

  it("a wrong code is just a wrong code (doesn't reveal that the number is new)", async () => {
    const phone = newPhone();
    const code = await sendCode(phone);
    const wrong = code === "000000" ? "111111" : "000000";
    const r = await post("/phone-number/verify", { phoneNumber: phone, code: wrong });
    expect(r.status).toBe(400);
    expect(JSON.stringify(await r.json())).not.toContain("consentRequired");
  });

  it("an existing account signs in without the consent step", async () => {
    const c = await newCustomer();
    const code = await sendCode(c.phone);
    const r = await post("/phone-number/verify", { phoneNumber: c.phone, code });
    expect(r.status).toBe(200);
    expect(((await r.json()) as { token?: string }).token).toBeTruthy();
  });
});

describe("OTP send limits and Turnstile", () => {
  it("allows one code per number every 30 seconds, from any address", async () => {
    await resetOtpLimits();
    const phone = newPhone();
    expect((await post("/phone-number/send-otp", { phoneNumber: phone })).status).toBe(200);
    const again = await post("/phone-number/send-otp", { phoneNumber: phone });
    expect(again.status).toBe(429);
    expect(Number(again.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(Number(again.headers.get("retry-after"))).toBeLessThanOrEqual(30);
    expect(((await again.json()) as { message: string }).message).toMatch(/^Please wait \d+ seconds?/);
  });

  it("per number: 1 every 30 s, 3 every 10 minutes, 5 a day (phase3plan.md section 3)", async () => {
    await resetOtpLimits();
    const phone = newPhone();
    // 06:00 IST on a fixed day, at the start of a 10-minute slot, so the windows are predictable.
    const t0 = Date.parse("2027-03-01T06:00:00+05:30");
    const at = (s: number) => takeOtpSend({ phone, ip: null }, t0 + s * 1000);
    expect(await at(0)).toBe(0);
    expect(await at(10)).toBeGreaterThan(0); // inside 30 s
    expect(await at(31)).toBe(0);
    expect(await at(62)).toBe(0); // third in this 10-minute slot
    expect(await at(93)).toBeGreaterThan(0); // fourth in 10 minutes
    expect(await at(600)).toBe(0); // next slot: fourth today
    expect(await at(631)).toBe(0); // fifth today
    const wait = await at(1200);
    expect(wait).toBeGreaterThan(3 * 60 * 60); // sixth today: tomorrow
    expect(waitMessage(wait)).toMatch(/tomorrow/);
  });

  it("limits one app install (x-device-id) across numbers", async () => {
    await resetOtpLimits();
    const device = "install-abcdef123456";
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++)
      statuses.push(
        (
          await post(
            "/phone-number/send-otp",
            { phoneNumber: newPhone() },
            { "x-device-id": device, origin: "" },
          )
        ).status,
      );
    expect(statuses).toEqual([200, 200, 200, 200, 200, 429]);
  });

  it("needs a Turnstile token from the websites once it's switched on; the apps send their install id instead", async () => {
    useTurnstileVerifierForTests(async (token) => token === "good-turnstile-token");
    expect((await post("/phone-number/send-otp", { phoneNumber: newPhone() })).status).toBe(400);
    expect(
      (
        await post("/phone-number/send-otp", {
          phoneNumber: newPhone(),
          turnstileToken: "bad-turnstile-token",
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await post("/phone-number/send-otp", {
          phoneNumber: newPhone(),
          turnstileToken: "good-turnstile-token",
        })
      ).status,
    ).toBe(200);
    // An app (no website Origin) passes with its install id; a script with neither is refused.
    expect(
      (
        await post(
          "/phone-number/send-otp",
          { phoneNumber: newPhone() },
          { origin: "", "x-device-id": "install-0123456789ab" },
        )
      ).status,
    ).toBe(200);
    expect(
      (await post("/phone-number/send-otp", { phoneNumber: newPhone() }, { origin: "" })).status,
    ).toBe(400);
    // Email sign-up on the website too.
    const signup = await post("/sign-up/email", {
      name: "Test",
      email: `t${Date.now()}@neikart.test`,
      password: "long-password-1",
      acceptTerms: true,
    });
    expect(signup.status).toBe(400);
  });
});

describe("SMS budget", () => {
  it("holds back optional SMS once the daily cap is spent, never codes, and alerts once", async () => {
    const store = memoryShortStore();
    const alerts: string[] = [];
    useSmsBudgetStoreForTests(store, async (subject) => {
      alerts.push(subject);
    });
    const now = Date.now();
    await store.set(`spend:${istDay(now)}`, String(500 * 100), 60_000);
    expect(await allowSms("+919876543210", "other", now)).toBe(false);
    expect(await allowSms("+919876543210", "otp", now)).toBe(true);
    expect(await allowSms("+919876543211", "delivery_code", now)).toBe(true);
    expect(alerts.filter((a) => a.includes("budget"))).toHaveLength(1);
  });

  it("alerts on a spike to one number prefix", async () => {
    const store = memoryShortStore();
    const alerts: string[] = [];
    useSmsBudgetStoreForTests(store, async (subject, text) => {
      alerts.push(`${subject} ${text}`);
    });
    for (let i = 0; i < 32; i++) await allowSms(`+9198765${String(i).padStart(5, "0")}`, "otp");
    const spike = alerts.filter((a) => a.includes("unusual"));
    expect(spike).toHaveLength(1);
    expect(spike[0]).toContain("+9198765");
    expect(spike[0]).not.toMatch(/\+9198765\d{5}/);
  });
});

describe("step-up codes", () => {
  it("guards email changes", async () => {
    const c = await newCustomer();
    const stamp = Date.now();
    await ok("account.updateSettings", { email: `first${stamp}@neikart.test` }, c.token);
    expectError(
      await rpc("account.updateSettings", { email: `second${stamp}@neikart.test` }, c.token),
      "FORBIDDEN",
    );
    const sent = await ok<{ channel: string; to: string; devCode: string }>(
      "account.stepUpStart",
      { purpose: "email" },
      c.token,
    );
    expect(sent.channel).toBe("sms");
    expect(sent.to).toContain(c.phone.slice(-5));
    expect(sent.to).not.toContain(c.phone.slice(3, 8));
    const wrong = sent.devCode === "000000" ? "111111" : "000000";
    expectError(
      await rpc(
        "account.updateSettings",
        { email: `second${stamp}@neikart.test`, stepUpCode: wrong },
        c.token,
      ),
      "FORBIDDEN",
    );
    await ok(
      "account.updateSettings",
      { email: `second${stamp}@neikart.test`, stepUpCode: sent.devCode },
      c.token,
    );
    // Used once.
    expectError(
      await rpc(
        "account.updateSettings",
        { email: `third${stamp}@neikart.test`, stepUpCode: sent.devCode },
        c.token,
      ),
      "FORBIDDEN",
    );
  });

  it("changes the phone number with a step-up code and a code to the new number", async () => {
    const c = await newCustomer();
    const target = newPhone();
    const step = await ok<{ devCode: string }>(
      "account.stepUpStart",
      { purpose: "phone" },
      c.token,
    );
    const sent = await ok<{ devCode: string }>(
      "account.phoneChangeStart",
      { newPhone: target, stepUpCode: step.devCode },
      c.token,
    );
    expect(sent.devCode).toMatch(/^\d{6}$/);
    const m = await ok<SignInMethods>(
      "account.phoneChangeConfirm",
      { newPhone: target, code: sent.devCode, stepUpCode: step.devCode },
      c.token,
    );
    expect(m.phone).toBe(target);
    expect(await q(`select 1 from users where phone_number = $1`, [c.phone])).toHaveLength(0);
  });

  it("a live shop's owner needs a step-up code to change the payout account", async () => {
    const owner = await signIn("+919800000108");
    const input = { method: "upi", holderName: "Test Owner", upiId: "testowner@okbank" };
    expectError(await rpc("onboarding.savePayout", input, owner), "FORBIDDEN");
    const step = await ok<{ devCode: string }>("account.stepUpStart", { purpose: "payout" }, owner);
    await ok("onboarding.savePayout", { ...input, stepUpCode: step.devCode }, owner);

    // Payouts pause for 48 hours and the owner hears about it on every channel (phase3plan.md section 3).
    const [acct] = await q<{ hours: number; seller_id: string }>(
      `select round(extract(epoch from cooldown_until - now()) / 3600)::int as hours, pa.seller_id from seller_payout_accounts pa
       join sellers se on se.id = pa.seller_id join users u on u.id = se.owner_user_id
       where u.phone_number = '+919800000108' and pa.is_primary order by pa.created_at desc limit 1`,
    );
    expect(acct!.hours).toBe(48);
    const told = await q<{ channel: string }>(
      `select n.channel from notifications n join sellers se on se.owner_user_id = n.user_id
       where se.id = $1 and n.title = 'Your payout account was changed' and n.created_at > now() - interval '1 minute'`,
      [acct!.seller_id],
    );
    expect(told.map((t) => t.channel)).toEqual(expect.arrayContaining(["inapp", "sms"]));
    expect(
      await q(`select 1 from audit_logs where action = 'seller.payout_account.change' and entity_id = $1`, [acct!.seller_id]),
    ).toHaveLength(1);
    expect(
      payoutProblem({
        pinned_account_id: "a",
        account_id: "a",
        account_verified: true,
        seller_status: "active",
        seller_held: false,
        account_cooling: true,
      }),
    ).toMatch(/48 hours/);
    // Even once the new account is verified, the next payout run leaves this shop out until the pause ends.
    const mark = (on: boolean) =>
      q(
        `update seller_payout_accounts set verified_at = ${on ? "now()" : "null"} where seller_id = $1 and is_primary and cooldown_until is not null`,
        [acct!.seller_id],
      );
    await mark(true);
    try {
      const upcoming = await upcomingPayouts(db, { sellerId: acct!.seller_id });
      const row = upcoming.rows.find((r) => r.state.sellerId === acct!.seller_id);
      expect(row?.blockers).toContain("account_cooldown");
      const later = await upcomingPayouts(db, { sellerId: acct!.seller_id, cutoff: new Date(Date.now() + 49 * 3600_000) });
      expect(later.rows.find((r) => r.state.sellerId === acct!.seller_id)?.blockers).not.toContain("account_cooldown");
    } finally {
      await mark(false);
    }
  });
});

describe("sessions and devices", () => {
  it("website sessions last 30 days, app sessions 60", async () => {
    const webPhone = newPhone();
    const webCode = await sendCode(webPhone);
    const wr = await post("/phone-number/verify", {
      phoneNumber: webPhone,
      code: webCode,
      acceptTerms: true,
    });
    const webToken = ((await wr.json()) as { token: string }).token;
    const days = async (token: string) =>
      Math.round(
        Number(
          (
            await q<{ days: number }>(
              `select extract(epoch from expires_at - now()) / 86400 as days from sessions where token = $1`,
              [token],
            )
          )[0]!.days,
        ),
      );
    expect(await days(webToken)).toBe(30);
    // An app session that's due for its refresh slides to 60 days again.
    const app60 = await newCustomer();
    await q(`update sessions set expires_at = now() + interval '20 days' where token = $1`, [
      app60.token,
    ]);
    await ok("account.me", {}, app60.token);
    expect(await days(app60.token)).toBe(60);

    const phone = newPhone();
    const code = await sendCode(phone, { origin: "", "x-toumun-client": "app" });
    const r = await post(
      "/phone-number/verify",
      { phoneNumber: phone, code, acceptTerms: true },
      { origin: "", "x-toumun-client": "app" },
    );
    const { token } = (await r.json()) as { token: string };
    expect(await days(token)).toBe(60);
    const [consent] = await q<{ channel: string }>(
      `select c.channel from consents c join users u on u.id = c.user_id where u.phone_number = $1`,
      [phone],
    );
    expect(consent!.channel).toBe("app");
  });

  it("lists signed-in devices and signs out the others", async () => {
    const c = await newCustomer();
    const code = await sendCode(c.phone, { "user-agent": "okhttp/4.12.0", origin: "" });
    const second = await post(
      "/phone-number/verify",
      { phoneNumber: c.phone, code },
      { "user-agent": "okhttp/4.12.0", origin: "" },
    );
    const other = ((await second.json()) as { token: string }).token;
    const list = await ok<SignedInDevice[]>("account.devices", {}, c.token);
    expect(list).toHaveLength(2);
    expect(list[0]!.current).toBe(true);
    expect(list.find((d) => !d.current)!.label).toBe("NEIKart app on Android");
    expectError(await rpc("account.signOutDevice", { id: list[0]!.id }, c.token), "BAD_REQUEST");
    expect(
      (await ok<{ signedOut: number }>("account.signOutOtherDevices", {}, c.token)).signedOut,
    ).toBe(1);
    expect(await ok("account.me", {}, other)).toBeNull();
    expect(await ok("account.me", {}, c.token)).not.toBeNull();
  });

  it("labels devices in plain words", () => {
    expect(
      deviceLabel(
        "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36",
      ).label,
    ).toBe("Chrome on Android");
    expect(deviceLabel("NEIKart/1 CFNetwork/1568 Darwin/24.0.0").label).toBe(
      "NEIKart app on iPhone",
    );
    expect(deviceLabel(null).label).toBe("Unknown device");
  });

  it("ends an admin session after 15 idle minutes", async () => {
    const admin = await signIn("+919800000300");
    await ok("admin.overview", {}, admin);
    await q(`update sessions set updated_at = now() - interval '16 minutes' where token = $1`, [
      admin,
    ]);
    expectError(await rpc("admin.overview", {}, admin), "UNAUTHORIZED");
    expect(await q(`select 1 from sessions where token = $1`, [admin])).toHaveLength(0);
  });
});

describe("privacy", () => {
  it("lists consents, withdraws marketing but not the terms, and exports the data", async () => {
    const c = await newCustomer();
    await ok("account.setMarketing", { optIn: true }, c.token);
    const list = await ok<MyConsent[]>("account.consents", {}, c.token);
    const terms = list.find((x) => x.purpose === "terms_privacy")!;
    const marketing = list.find((x) => x.purpose === "marketing")!;
    expect(terms.canWithdraw).toBe(false);
    expect(marketing.canWithdraw).toBe(true);
    expectError(await rpc("account.withdrawConsent", { id: terms.id }, c.token), "BAD_REQUEST");
    const after = await ok<MyConsent[]>("account.withdrawConsent", { id: marketing.id }, c.token);
    expect(after.find((x) => x.id === marketing.id)!.withdrawnAt).not.toBeNull();

    const other = await newCustomer();
    expectError(
      await rpc("account.withdrawConsent", { id: marketing.id }, other.token),
      "NOT_FOUND",
    );

    const out = await ok<{ fileName: string; json: string }>("account.exportData", {}, c.token);
    expect(out.fileName).toMatch(/^neikart-my-data-\d{4}-\d{2}-\d{2}\.json$/);
    const data = JSON.parse(out.json) as {
      profile: { phone_number: string };
      addresses: unknown[];
      signedInDevices: Record<string, unknown>[];
    };
    expect(data.profile.phone_number).toBe(c.phone);
    expect(data.addresses).toHaveLength(1);
    expect(data.signedInDevices[0]).not.toHaveProperty("token");
  });

  it("shows sign-in methods", async () => {
    const c = await newCustomer();
    const m = await ok<SignInMethods>("account.signInMethods", {}, c.token);
    expect(m).toMatchObject({
      phone: c.phone,
      hasPassword: false,
      canSetPassword: false,
      google: { linked: false, available: false },
    });
    expectError(
      await rpc("account.changePassword", { newPassword: "a-long-password" }, c.token),
      "BAD_REQUEST",
    );
  });
});
