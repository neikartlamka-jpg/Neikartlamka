import { createHash, randomUUID } from "node:crypto";
import { devOtpOutbox } from "@toumun/auth/server";
import { describe, expect, it } from "vitest";
import { app } from "../src/app";
import { db } from "../src/db";
import { DEVICE_COOKIE } from "../src/lib/device-id";
import { noteSignIn } from "../src/lib/new-device";
import { newPhone, ORIGIN, q } from "./helpers";

/** New-device sign-in alerts for shop and NEIKart staff (phase3plan.md sections 3 and 13; lib/new-device.ts). */

let ipSeq = 0;
const ip = () => `10.77.${Math.floor(++ipSeq / 250)}.${(ipSeq % 250) + 1}`;

async function phoneSignIn(phone: string, headers: Record<string, string>) {
  const h = { "content-type": "application/json", origin: ORIGIN, "x-forwarded-for": ip(), ...headers };
  const sent = await app.request("/api/auth/phone-number/send-otp", { method: "POST", headers: h, body: JSON.stringify({ phoneNumber: phone }) });
  expect(sent.status, await sent.clone().text()).toBe(200);
  const code = devOtpOutbox.get(phone)!.code;
  const v = await app.request("/api/auth/phone-number/verify", { method: "POST", headers: h, body: JSON.stringify({ phoneNumber: phone, code, acceptTerms: true }) });
  expect(v.status, await v.clone().text()).toBe(200);
  return { sent, verified: v };
}

/** The alert is written after the sign-in answer; give it a moment. */
async function alertsFor(userId: string, expected: number) {
  for (let i = 0; i < 40; i++) {
    const rows = await q<{ channel: string; body: string }>(
      `select channel, body from notifications where user_id = $1 and title = 'New sign-in to your NEIKart account' order by channel`,
      [userId],
    );
    if (rows.filter((r) => r.channel === "inapp").length >= expected) return rows;
    await new Promise((r) => setTimeout(r, 50));
  }
  return q<{ channel: string; body: string }>(
    `select channel, body from notifications where user_id = $1 and title = 'New sign-in to your NEIKart account'`,
    [userId],
  );
}

const settle = () => new Promise((r) => setTimeout(r, 300));

describe("new-device sign-in alerts", () => {
  it("remembers a shop owner's first device silently, then alerts on a new one only", async () => {
    const [owner] = await q<{ id: string; phone: string }>(
      `select u.id, u.phone_number as phone from users u join sellers se on se.owner_user_id = u.id where u.phone_number = '+919800000107'`,
    );
    await q(`delete from known_devices where user_id = $1`, [owner!.id]);
    await q(`delete from notifications where user_id = $1 and title = 'New sign-in to your NEIKart account'`, [owner!.id]);
    const ua = "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/131 Mobile Safari/537.36";

    await phoneSignIn(owner!.phone, { "x-device-id": "install-first-device-01", "user-agent": ua });
    await settle();
    expect(await alertsFor(owner!.id, 0)).toEqual([]);
    expect(await q(`select 1 from known_devices where user_id = $1`, [owner!.id])).toHaveLength(1);

    // Same device again: nothing.
    await phoneSignIn(owner!.phone, { "x-device-id": "install-first-device-01", "user-agent": ua });
    await settle();
    expect(await alertsFor(owner!.id, 0)).toEqual([]);

    // A new device: one alert, with the device type and no address.
    await phoneSignIn(owner!.phone, { "x-device-id": "install-other-device-02", "user-agent": ua });
    const rows = await alertsFor(owner!.id, 1);
    expect(rows.map((r) => r.channel)).toEqual(expect.arrayContaining(["inapp", "sms"]));
    expect(rows[0]!.body).toContain("Chrome on Android");
    expect(rows[0]!.body).not.toMatch(/\d+\.\d+\.\d+\.\d+/);
    expect(await q(`select 1 from known_devices where user_id = $1`, [owner!.id])).toHaveLength(2);
    // Only hashes are kept.
    const stored = await q<{ device_hash: string }>(`select device_hash from known_devices where user_id = $1`, [owner!.id]);
    expect(stored.map((s) => s.device_hash)).toContain(createHash("sha256").update("app:install-other-device-02").digest("hex"));
    expect(JSON.stringify(stored)).not.toContain("install-");
  });

  it("gives a browser its device cookie with a successful sign-in only, and ignores a device header sent by the client", async () => {
    const phone = newPhone();
    const { sent, verified } = await phoneSignIn(phone, { "x-tb-device": "web:forged-device-id-000000000" });
    // Asking for a code signs nobody in, so no cookie yet.
    expect(sent.headers.getSetCookie().some((c) => c.startsWith(`${DEVICE_COOKIE}=`))).toBe(false);
    const cookie = verified.headers.getSetCookie().find((c) => c.startsWith(`${DEVICE_COOKIE}=`));
    expect(cookie).toBeTruthy();
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Lax/);
    // A browser that already has one keeps it.
    const id = cookie!.split(";")[0]!.split("=")[1]!;
    const { verified: again } = await phoneSignIn(newPhone(), { cookie: `${DEVICE_COOKIE}=${id}` });
    expect(again.headers.getSetCookie().some((c) => c.startsWith(`${DEVICE_COOKIE}=`))).toBe(false);
    // A refused sign-in (wrong code) leaves nothing behind.
    const bad = await app.request("/api/auth/phone-number/verify", {
      method: "POST",
      headers: { "content-type": "application/json", origin: ORIGIN, "x-forwarded-for": ip() },
      body: JSON.stringify({ phoneNumber: newPhone(), code: "000000", acceptTerms: true }),
    });
    expect(bad.ok).toBe(false);
    expect(bad.headers.getSetCookie()).toEqual([]);
  });

  it("NEIKart staff are alerted in the panel and by email (no SMS)", async () => {
    const [staff] = await q<{ id: string }>(`select id from users where role in ('admin', 'superadmin', 'support', 'finance', 'catalog') order by created_at limit 1`);
    await q(`delete from known_devices where user_id = $1`, [staff!.id]);
    const ua = "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 Version/18.1 Safari/605.1.15";
    expect(await noteSignIn(db, { userId: staff!.id, device: "web:staff-laptop-aaaaaaaaaaaaaaaa", userAgent: ua })).toBe("first");
    expect(await noteSignIn(db, { userId: staff!.id, device: "web:staff-laptop-aaaaaaaaaaaaaaaa", userAgent: ua })).toBe("known");
    expect(await noteSignIn(db, { userId: staff!.id, device: "web:somebody-else-bbbbbbbbbbbbbb", userAgent: ua })).toBe("alerted");
    const rows = await q<{ channel: string; template_code: string; href: string }>(
      `select channel, template_code, href from notifications where user_id = $1 and title = 'New sign-in to your NEIKart account' and created_at > now() - interval '1 minute'`,
      [staff!.id],
    );
    expect(rows.map((r) => r.channel)).toContain("inapp");
    expect(rows.map((r) => r.channel)).not.toContain("sms");
    expect(rows.every((r) => r.template_code === "admin.security.new_device" && r.href === "/security")).toBe(true);
  });

  it("customers aren't tracked or alerted", async () => {
    const phone = newPhone();
    await phoneSignIn(phone, { "x-device-id": `install-${randomUUID().slice(0, 12)}` });
    await phoneSignIn(phone, { "x-device-id": `install-${randomUUID().slice(0, 12)}` });
    await settle();
    const [u] = await q<{ id: string }>(`select id from users where phone_number = $1`, [phone]);
    expect(await q(`select 1 from known_devices where user_id = $1`, [u!.id])).toHaveLength(0);
    expect(await alertsFor(u!.id, 0)).toEqual([]);
  });
});
