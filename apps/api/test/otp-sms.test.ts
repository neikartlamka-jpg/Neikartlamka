import { describe, expect, it } from "vitest";
import { app } from "../src/app";
import { androidPasskeyOrigins } from "../src/env";
import { otpSmsText, otpSmsVariables, parseAppHashes } from "../src/lib/otp-sms";
import { expoMessage } from "../src/lib/push";

const CUSTOMER = "FA+9qCX9VSu";
const SELLER = "kD3n0Pq8Zx1";

describe("OTP SMS text (SMS Retriever + WebOTP)", () => {
  it("keeps the WebOTP line last and puts the app hashes on the line above it", () => {
    const text = otpSmsText("482913", { appHashes: [CUSTOMER, SELLER], webHost: "neikart.in" });
    const lines = text.split("\n");
    expect(lines).toEqual([
      "482913 is your NEIKart sign-in code. It expires in 5 minutes. Don't share it with anyone.",
      `${CUSTOMER} ${SELLER}`,
      "@neikart.in #482913",
    ]);
    // SMS Retriever reads messages of at most 140 bytes.
    expect(Buffer.byteLength(text, "utf8")).toBeLessThanOrEqual(140);
  });

  it("leaves the hash line out when no app hash is set", () => {
    const text = otpSmsText("100200", { appHashes: [], webHost: "neikart.in" });
    expect(text.split("\n")).toEqual([
      "100200 is your NEIKart sign-in code. It expires in 5 minutes. Don't share it with anyone.",
      "@neikart.in #100200",
    ]);
  });

  it("reads ANDROID_SMS_APP_HASH as a comma-separated list and drops anything that isn't a hash", () => {
    expect(parseAppHashes(` ${CUSTOMER}, ${SELLER} ,${CUSTOMER},not-a-hash,`)).toEqual([
      CUSTOMER,
      SELLER,
    ]);
    expect(parseAppHashes(undefined)).toEqual([]);
    expect(parseAppHashes("")).toEqual([]);
  });

  it("sends the hashes as the ##apphash## template variable (empty when not set)", () => {
    expect(otpSmsVariables("123456", { appHashes: [CUSTOMER, SELLER] })).toEqual({
      otp: "123456",
      apphash: `${CUSTOMER} ${SELLER}`,
    });
    // The test environment has no ANDROID_SMS_APP_HASH.
    expect(otpSmsVariables("123456")).toEqual({ otp: "123456", apphash: "" });
  });
});

describe("passkeys in the phone apps", () => {
  it("turns release-key fingerprints into Android WebAuthn origins", () => {
    const fp = Array.from({ length: 32 }, (_, i) => i.toString(16).padStart(2, "0")).join(":");
    const [origin] = androidPasskeyOrigins(fp.toLowerCase(), "junk", fp);
    expect(origin).toBe(
      `android:apk-key-hash:${Buffer.from(fp.replace(/:/g, ""), "hex").toString("base64url")}`,
    );
    expect(androidPasskeyOrigins(fp, fp)).toHaveLength(1);
    expect(androidPasskeyOrigins(undefined, "")).toEqual([]);
  });

  it("reports app passkeys as off until the relying party and app keys are set", async () => {
    const res = await app.request("/auth/options");
    const body = (await res.json()) as {
      passkey?: { rpId: string; ios: boolean; android: boolean };
    };
    expect(body.passkey).toEqual({ rpId: "localhost", ios: false, android: false });
  });
});

describe("new-order push (seller app ringtone)", () => {
  it("rings on the seller app's own channel and sound; other pushes stay on the default", () => {
    const token = "ExponentPushToken[abcdefghijklmnop]";
    expect(
      expoMessage(token, { title: "New order", body: "2 items", channelId: "new_orders" }),
    ).toMatchObject({ channelId: "new_order_ring", sound: "new_order.wav", priority: "high" });
    expect(expoMessage(token, { title: "Order update", body: "Packed" })).toMatchObject({
      channelId: "orders",
      sound: "default",
    });
  });
});
