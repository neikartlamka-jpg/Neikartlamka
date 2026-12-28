import { describe, expect, it } from "vitest";
import { devEmailOutbox } from "@toumun/auth/server";
import { app } from "../src/app";
import { q } from "./helpers";

const ORIGIN = "http://localhost:3000";
let ipSeq = 0;

function post(path: string, body: unknown, ip = `10.81.0.${++ipSeq}`) {
  return app.request(`/api/auth${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: ORIGIN, "x-forwarded-for": ip },
    body: JSON.stringify(body),
  });
}

/** Follows the emailed link the way a browser would, and returns where it lands. */
async function openLink(url: string) {
  const u = new URL(url);
  return app.request(u.pathname + u.search, { headers: { origin: ORIGIN } });
}

const unique = () => `shopper${Date.now()}${Math.floor(Math.random() * 1e6)}@neikart.test`;

describe("email registration, sign-in and password reset", () => {
  it("needs consent to sign up, records it, and never grants a role", async () => {
    const email = unique();
    const refused = await post("/sign-up/email", { name: "Lalremruati", email, password: "a-long-password-1" });
    expect(refused.status).toBe(400);
    expect(await q(`select 1 from users where email = $1`, [email])).toHaveLength(0);

    const r = await post("/sign-up/email", { name: "Lalremruati", email, password: "a-long-password-1", acceptTerms: true, role: "admin", banned: false, callbackURL: `${ORIGIN}/account` });
    expect(r.status).toBe(200);
    expect(r.headers.getSetCookie().some((c) => c.startsWith("tb.session_token="))).toBe(false);
    const [u] = await q<{ id: string; role: string; email_verified: boolean }>(`select id, role, email_verified from users where email = $1`, [email]);
    expect(u!.role).toBe("customer");
    expect(u!.email_verified).toBe(false);
    const consents = await q<{ notice_version: string; channel: string }>(`select notice_version, channel from consents where user_id = $1 and purpose = 'terms_privacy'`, [u!.id]);
    expect(consents).toHaveLength(1);
    expect(consents[0]!.channel).toBe("web");
    expect(devEmailOutbox.get(email)?.kind).toBe("verify");
  });

  it("refuses sign-in until the email is verified, then signs in with the password", async () => {
    const email = unique();
    const password = "another-long-password";
    expect((await post("/sign-up/email", { name: "Thangboi", email, password, acceptTerms: true })).status).toBe(200);
    const early = await post("/sign-in/email", { email, password });
    expect(early.status).toBe(403);

    const link = devEmailOutbox.get(email)!.url;
    const verified = await openLink(link);
    expect([200, 302]).toContain(verified.status);
    const [u] = await q<{ email_verified: boolean }>(`select email_verified from users where email = $1`, [email]);
    expect(u!.email_verified).toBe(true);

    expect((await post("/sign-in/email", { email, password: "wrong-password-here" })).status).toBe(401);
    const ok = await post("/sign-in/email", { email, password });
    expect(ok.status).toBe(200);
    expect(ok.headers.getSetCookie().some((c) => c.startsWith("tb.session_token="))).toBe(true);
  });

  it("resets a forgotten password through the emailed link", async () => {
    const email = unique();
    expect((await post("/sign-up/email", { name: "Hoineilhing", email, password: "the-first-password", acceptTerms: true })).status).toBe(200);
    await openLink(devEmailOutbox.get(email)!.url);

    const asked = await post("/request-password-reset", { email, redirectTo: `${ORIGIN}/reset-password` });
    expect(asked.status).toBe(200);
    const sent = devEmailOutbox.get(email)!;
    expect(sent.kind).toBe("reset");
    const landing = await openLink(sent.url);
    expect(landing.status).toBe(302);
    const token = new URL(landing.headers.get("location")!).searchParams.get("token");
    expect(token).toBeTruthy();

    expect((await post("/reset-password", { token, newPassword: "the-second-password" })).status).toBe(200);
    expect((await post("/sign-in/email", { email, password: "the-first-password" })).status).toBe(401);
    expect((await post("/sign-in/email", { email, password: "the-second-password" })).status).toBe(200);
    // A reset token works once.
    expect((await post("/reset-password", { token, newPassword: "a-third-password" })).ok).toBe(false);
  });

  it("refuses short, well-known and personal passwords (sign-up and reset), with a plain reason", async () => {
    const email = unique();
    const tries: [string, RegExp][] = [
      ["nine-char", /at least 10/],
      ["password123", /too easy to guess/],
      ["qwertyuiop", /too easy to guess/],
      [`${email.split("@")[0]}!`, /your name, email or phone/],
    ];
    for (const [password, why] of tries) {
      const r = await post("/sign-up/email", { name: "Ngaihte", email, password, acceptTerms: true });
      expect(r.status, password).toBe(400);
      expect(((await r.json()) as { message: string }).message, password).toMatch(why);
    }
    expect(await q(`select 1 from users where email = $1`, [email])).toHaveLength(0);

    expect((await post("/sign-up/email", { name: "Ngaihte", email, password: "hill road tea garden", acceptTerms: true })).status).toBe(200);
    await openLink(devEmailOutbox.get(email)!.url);
    const signedIn = await post("/sign-in/email", { email, password: "hill road tea garden" });
    expect(signedIn.status).toBe(200);
    const [u] = await q<{ id: string }>(`select id from users where email = $1`, [email]);
    expect((await q(`select 1 from sessions where user_id = $1`, [u!.id])).length).toBeGreaterThan(0);

    expect((await post("/request-password-reset", { email, redirectTo: `${ORIGIN}/reset-password` })).status).toBe(200);
    const landing = await openLink(devEmailOutbox.get(email)!.url);
    const token = new URL(landing.headers.get("location")!).searchParams.get("token")!;
    // The link lasts 30 minutes.
    const [v] = await q<{ minutes: number }>(
      `select round(extract(epoch from (expires_at - created_at)) / 60)::int as minutes from verifications where identifier = $1`,
      [`reset-password:${token}`],
    );
    expect(v?.minutes).toBe(30);
    const weak = await post("/reset-password", { token, newPassword: "1234567890" });
    expect(weak.status).toBe(400);
    expect((await post("/reset-password", { token, newPassword: "another long phrase" })).status).toBe(200);
    // Every session was signed out by the reset.
    expect(await q(`select 1 from sessions where user_id = $1`, [u!.id])).toHaveLength(0);
  });

  it("answers a reset request for an unknown address the same way", async () => {
    const r = await post("/request-password-reset", { email: unique(), redirectTo: `${ORIGIN}/reset-password` });
    expect(r.status).toBe(200);
  });

  it("does not register placeholder phone addresses", async () => {
    const r = await post("/sign-up/email", { name: "Someone", email: "919800000001@phone.toumunbazaar.invalid", password: "a-long-password-1", acceptTerms: true });
    expect(r.status).toBe(400);
  });

  it("rate-limits sign-up from one address", async () => {
    const ip = "10.82.0.1";
    const codes: number[] = [];
    for (let i = 0; i < 5; i++) codes.push((await post("/sign-up/email", { name: "Spammer", email: unique(), password: "a-long-password-1", acceptTerms: true }, ip)).status);
    expect(codes).toContain(429);
  });
});
