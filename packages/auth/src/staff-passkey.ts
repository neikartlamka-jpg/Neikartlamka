import { createHash } from "node:crypto";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type AuthenticatorTransportFuture,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
  type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import { isoBase64URL } from "@simplewebauthn/server/helpers";
import type { BetterAuthPlugin, StandardSchemaV1 } from "better-auth";
import { APIError, createAuthEndpoint } from "better-auth/api";
import { expireCookie, setSessionCookie } from "better-auth/cookies";
import type { Database as Db } from "@toumun/db";
import { staffPasskeys } from "@toumun/db/schema";
import { and, eq } from "drizzle-orm";

/**
 * Staff passkeys: a second step after the password for the admin panel (phase2plan.md week 9, exit criterion "Admin
 * login requires a passkey or authenticator app"). A passkey never replaces the password for staff, and Better
 * Auth's own passkey sign-in stays refused for staff accounts (server.ts session hook).
 *
 *  - Credentials live in `staff_passkeys`, apart from the shop's `passkeys`, under the admin panel's own relying party
 *    (the admin site's host), so they never show up or work on the shop site.
 *  - User verification (fingerprint, face or device PIN) is required both when adding and when signing in.
 *  - The sign-in endpoints below are Better Auth plugin endpoints so the session and cookies are made exactly like a
 *    successful authenticator code (same `two_factor` cookie, same single-use consume, same session cookie). They sit
 *    under /two-factor/*, which the API keeps closed to the public (apps/api/src/app.ts); the admin panel reaches
 *    them through /admin/auth/mfa/passkey/* (apps/api/src/modules/admin/staff-passkeys.ts), which adds the staff
 *    check, the lockout, the verified-session mark and the audit entry. Even if they were reachable they only work
 *    with a valid signed `two_factor` cookie, i.e. after the password step.
 */

export interface StaffPasskeyRp {
  /** WebAuthn relying party id: the admin site's host. */
  rpID: string;
  /** Where assertions may come from: the admin site's origin. */
  origins: string[];
}

/** Error codes the API maps to messages (and to "start again" for the cookie ones). */
export const STAFF_PASSKEY_ERRORS = {
  INVALID_TWO_FACTOR_COOKIE: "INVALID_TWO_FACTOR_COOKIE",
  NO_PASSKEY: "STAFF_PASSKEY_NONE",
  CHALLENGE: "STAFF_PASSKEY_CHALLENGE",
  INVALID: "STAFF_PASSKEY_INVALID",
} as const;

const TWO_FACTOR_COOKIE = "two_factor";
/** A sign-in challenge must be answered within 2 minutes (and before the 10-minute second step runs out). */
const SIGN_IN_CHALLENGE_MS = 2 * 60_000;
const MAX_FIELD = 16_384;

const transportsOf = (s: string | null) =>
  (s ? s.split(",").filter(Boolean) : undefined) as AuthenticatorTransportFuture[] | undefined;

const fail = (status: "BAD_REQUEST" | "UNAUTHORIZED", code: string, message: string) =>
  new APIError(status, { code, message });

const b64url = (v: unknown, max = MAX_FIELD): v is string =>
  typeof v === "string" && v.length > 0 && v.length <= max && /^[A-Za-z0-9_-]+={0,2}$/.test(v);

/** Shape check for a sign-in answer from the browser; anything odd is refused before it reaches the verifier. */
export function parseAssertion(raw: unknown): AuthenticationResponseJSON | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const resp = r.response as Record<string, unknown> | undefined;
  if (!b64url(r.id, 1024) || !b64url(r.rawId, 1024) || r.type !== "public-key" || !resp || typeof resp !== "object")
    return null;
  if (!b64url(resp.clientDataJSON) || !b64url(resp.authenticatorData) || !b64url(resp.signature, 1024)) return null;
  if (resp.userHandle !== undefined && resp.userHandle !== null && !b64url(resp.userHandle, 1024)) return null;
  return {
    id: r.id,
    rawId: r.rawId,
    type: "public-key",
    response: {
      clientDataJSON: resp.clientDataJSON,
      authenticatorData: resp.authenticatorData,
      signature: resp.signature,
      ...(typeof resp.userHandle === "string" ? { userHandle: resp.userHandle } : {}),
    },
    clientExtensionResults: {},
  };
}

/** Shape check for an add-a-passkey answer from the browser. */
export function parseAttestation(raw: unknown): RegistrationResponseJSON | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const resp = r.response as Record<string, unknown> | undefined;
  if (!b64url(r.id, 1024) || !b64url(r.rawId, 1024) || r.type !== "public-key" || !resp || typeof resp !== "object")
    return null;
  if (!b64url(resp.clientDataJSON) || !b64url(resp.attestationObject, 65_536)) return null;
  const transports = Array.isArray(resp.transports)
    ? resp.transports.filter((t): t is AuthenticatorTransportFuture => typeof t === "string" && /^[a-z-]{1,20}$/.test(t)).slice(0, 8)
    : undefined;
  return {
    id: r.id,
    rawId: r.rawId,
    type: "public-key",
    response: {
      clientDataJSON: resp.clientDataJSON,
      attestationObject: resp.attestationObject,
      ...(transports ? { transports } : {}),
    },
    clientExtensionResults: {},
  };
}

// Adding a passkey (signed-in staff; the API checks the session, the password and a current code first) ----------

/** Options for navigator.credentials.create(): admin relying party, user verification required, no duplicates. */
export async function staffPasskeyRegistrationOptions(
  rp: StaffPasskeyRp,
  user: { id: string; email: string },
  existing: { credentialId: string; transports: string | null }[],
): Promise<PublicKeyCredentialCreationOptionsJSON> {
  return generateRegistrationOptions({
    rpName: "NEIKart admin",
    rpID: rp.rpID,
    userID: new TextEncoder().encode(user.id),
    userName: user.email,
    userDisplayName: `${user.email} (NEIKart admin)`,
    attestationType: "none",
    excludeCredentials: existing.map((e) => ({ id: e.credentialId, transports: transportsOf(e.transports) })),
    // A second step after the password: the browser is always told which passkey to use, so it needn't be stored
    // as a discoverable sign-in.
    authenticatorSelection: { residentKey: "discouraged", userVerification: "required" },
    timeout: 120_000,
  });
}

/** Checks the browser's answer against the challenge; returns the row to store, or null when it doesn't check out. */
export async function verifyStaffPasskeyRegistration(
  rp: StaffPasskeyRp,
  response: RegistrationResponseJSON,
  expectedChallenge: string,
) {
  const v = await verifyRegistrationResponse({
    response,
    expectedChallenge,
    expectedOrigin: rp.origins,
    expectedRPID: rp.rpID,
    requireUserVerification: true,
  }).catch(() => null);
  if (!v?.verified || !v.registrationInfo?.userVerified) return null;
  const info = v.registrationInfo;
  return {
    credentialId: info.credential.id,
    publicKey: isoBase64URL.fromBuffer(info.credential.publicKey),
    counter: info.credential.counter,
    transports: (info.credential.transports ?? response.response.transports ?? []).join(",") || null,
    deviceType: info.credentialDeviceType,
    backedUp: info.credentialBackedUp,
    aaguid: info.aaguid,
  };
}

// The second step at sign-in ----------------------------------------------------------------------------------------

/** Body `{ response }`: passed through as-is and checked by parseAssertion (no zod in this package). */
const assertionBody: StandardSchemaV1<{ response?: unknown }> = {
  "~standard": {
    version: 1,
    vendor: "toumun",
    validate: (value) =>
      value && typeof value === "object"
        ? { value: { response: (value as { response?: unknown }).response } }
        : { issues: [{ message: "Expected a JSON object." }] },
  },
};

/** The challenge row for one pending sign-in (the two_factor cookie's identifier, hashed so it isn't stored twice). */
const challengeId = (pendingKey: string) =>
  `staff-passkey-signin:${createHash("sha256").update(pendingKey).digest("base64url")}`;

export function staffPasskeySecondStep(cfg: { db: Db; rp: StaffPasskeyRp }) {
  /** The pending second step: Better Auth's signed two_factor cookie, set only after a correct password. */
  async function pending(ctx: {
    context: {
      secret: string;
      createAuthCookie: (n: string) => { name: string; attributes: Record<string, unknown> };
      internalAdapter: {
        findVerificationValue: (id: string) => Promise<{ value: string; expiresAt: Date } | null>;
      };
    };
    getSignedCookie: (name: string, secret: string) => Promise<string | null | false>;
  }) {
    const cookie = ctx.context.createAuthCookie(TWO_FACTOR_COOKIE);
    const key = await ctx.getSignedCookie(cookie.name, ctx.context.secret);
    const restart = fail("UNAUTHORIZED", STAFF_PASSKEY_ERRORS.INVALID_TWO_FACTOR_COOKIE, "Please sign in again.");
    if (!key) throw restart;
    const row = await ctx.context.internalAdapter.findVerificationValue(key);
    if (!row || new Date(row.expiresAt).getTime() <= Date.now()) throw restart;
    return { key, userId: row.value, expiresAt: new Date(row.expiresAt), cookie };
  }

  return {
    id: "staff-passkey",
    endpoints: {
      /** Options for navigator.credentials.get(): only this person's staff passkeys, a fresh single-use challenge. */
      staffPasskeySignInOptions: createAuthEndpoint(
        "/two-factor/staff-passkey/options",
        { method: "POST" },
        async (ctx) => {
          const p = await pending(ctx);
          const rows = await cfg.db
            .select({ credentialId: staffPasskeys.credentialId, transports: staffPasskeys.transports })
            .from(staffPasskeys)
            .where(eq(staffPasskeys.userId, p.userId));
          if (!rows.length)
            throw fail("BAD_REQUEST", STAFF_PASSKEY_ERRORS.NO_PASSKEY, "There's no passkey on this account.");
          const options: PublicKeyCredentialRequestOptionsJSON = await generateAuthenticationOptions({
            rpID: cfg.rp.rpID,
            allowCredentials: rows.map((r) => ({ id: r.credentialId, transports: transportsOf(r.transports) })),
            userVerification: "required",
            timeout: 60_000,
          });
          const identifier = challengeId(p.key);
          // One live challenge per pending sign-in: asking again replaces it.
          await ctx.context.internalAdapter.deleteVerificationByIdentifier(identifier);
          await ctx.context.internalAdapter.createVerificationValue({
            identifier,
            value: JSON.stringify({ challenge: options.challenge, userId: p.userId }),
            expiresAt: new Date(Math.min(Date.now() + SIGN_IN_CHALLENGE_MS, p.expiresAt.getTime())),
          });
          return ctx.json(options);
        },
      ),
      /** Checks the passkey's answer and finishes the sign-in like a correct authenticator code. */
      staffPasskeySignInVerify: createAuthEndpoint(
        "/two-factor/staff-passkey/verify",
        { method: "POST", body: assertionBody },
        async (ctx) => {
          const p = await pending(ctx);
          const invalid = fail("UNAUTHORIZED", STAFF_PASSKEY_ERRORS.INVALID, "That passkey didn't work.");
          const response = parseAssertion(ctx.body.response);
          // The challenge is used up by this try, whatever happens next (no second go at the same challenge).
          const ch = await ctx.context.internalAdapter.consumeVerificationValue(challengeId(p.key));
          if (!ch)
            throw fail("BAD_REQUEST", STAFF_PASSKEY_ERRORS.CHALLENGE, "This passkey request timed out. Try again.");
          let expected: { challenge?: unknown; userId?: unknown } = {};
          try {
            expected = JSON.parse(ch.value) as typeof expected;
          } catch {
            throw invalid;
          }
          if (!response || expected.userId !== p.userId || typeof expected.challenge !== "string") throw invalid;
          const [cred] = await cfg.db
            .select()
            .from(staffPasskeys)
            .where(and(eq(staffPasskeys.credentialId, response.id), eq(staffPasskeys.userId, p.userId)))
            .limit(1);
          if (!cred) throw invalid;
          const v = await verifyAuthenticationResponse({
            response,
            expectedChallenge: expected.challenge,
            expectedOrigin: cfg.rp.origins,
            expectedRPID: cfg.rp.rpID,
            credential: {
              id: cred.credentialId,
              publicKey: isoBase64URL.toBuffer(cred.publicKey),
              counter: cred.counter,
              transports: transportsOf(cred.transports),
            },
            requireUserVerification: true,
          }).catch(() => null);
          if (!v?.verified || !v.authenticationInfo.userVerified) throw invalid;
          await cfg.db
            .update(staffPasskeys)
            .set({ counter: v.authenticationInfo.newCounter, lastUsedAt: new Date() })
            .where(eq(staffPasskeys.id, cred.id));

          // Finish exactly like Better Auth's twoFactor verify: consume the pending step once, then make the session.
          const consumed = await ctx.context.internalAdapter.consumeVerificationValue(p.key);
          if (!consumed || consumed.value !== p.userId) {
            expireCookie(ctx, p.cookie);
            throw fail("UNAUTHORIZED", STAFF_PASSKEY_ERRORS.INVALID_TWO_FACTOR_COOKIE, "Please sign in again.");
          }
          const user = await ctx.context.internalAdapter.findUserById(p.userId);
          if (!user) throw invalid;
          const dontRememberMe = await ctx.getSignedCookie(
            ctx.context.authCookies.dontRememberToken.name,
            ctx.context.secret,
          );
          const session = await ctx.context.internalAdapter.createSession(p.userId, !!dontRememberMe);
          if (!session) throw new APIError("INTERNAL_SERVER_ERROR", { message: "Couldn't start the session." });
          await setSessionCookie(ctx, { session, user });
          expireCookie(ctx, p.cookie);
          return ctx.json({ token: session.token, user: { id: user.id }, credentialId: cred.id });
        },
      ),
    },
  } satisfies BetterAuthPlugin;
}
