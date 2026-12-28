import { oc } from "@orpc/contract";
import { z } from "zod";
import { Uuid } from "./common";

/**
 * Account security and privacy, shared by the shop website, the seller website and both apps
 * (phase1plan.md: account settings "password, sign-in methods, signed-in devices", privacy "consents,
 * download data, delete account", step-up codes for sensitive actions).
 */

const Empty = z.object({}).strict();
const Ok = z.object({ ok: z.literal(true) });

/** The 6-digit code from `account.stepUpStart`, required by sensitive actions. */
export const StepUpCode = z.string().regex(/^\d{6}$/, "Enter the 6-digit code");
export const STEP_UP_PURPOSES = ["phone", "email", "payout", "password", "delete", "staff"] as const;
export const StepUpPurpose = z.enum(STEP_UP_PURPOSES);
export type StepUpPurpose = z.infer<typeof StepUpPurpose>;

export const StepUpSent = z.object({
  channel: z.enum(["sms", "email"]),
  /** Masked: "+91 ••••• 43210" or "la••••@gmail.com". */
  to: z.string(),
  /** Development only: the code, since no SMS goes out locally. */
  devCode: z.string().nullable(),
});
export type StepUpSent = z.infer<typeof StepUpSent>;

export const SignInMethods = z.object({
  phone: z.string().nullable(),
  email: z.string().nullable(),
  emailVerified: z.boolean(),
  hasPassword: z.boolean(),
  /** A password can be set once the account has a confirmed email (sign-in is by email + password). */
  canSetPassword: z.boolean(),
  google: z.object({ linked: z.boolean(), available: z.boolean() }),
  apple: z.object({ linked: z.boolean(), available: z.boolean() }),
  passkeys: z.number().int(),
});
export type SignInMethods = z.infer<typeof SignInMethods>;

export const SignedInDevice = z.object({
  id: Uuid,
  /** "Chrome on Android", "NEIKart app on iPhone". */
  label: z.string(),
  kind: z.enum(["web", "app"]),
  current: z.boolean(),
  signedInAt: z.string(),
  lastActiveAt: z.string(),
  expiresAt: z.string(),
});
export type SignedInDevice = z.infer<typeof SignedInDevice>;

export const CONSENT_PURPOSES = [
  "terms_privacy",
  "marketing",
  "seller_terms",
  "rider_terms",
] as const;
export const MyConsent = z.object({
  id: Uuid,
  purpose: z.string(),
  /** "Terms of Use and Privacy Notice". */
  label: z.string(),
  noticeVersion: z.string(),
  channel: z.string(),
  givenAt: z.string(),
  withdrawnAt: z.string().nullable(),
  /** Optional consents (marketing) can be withdrawn here; the terms can only be left by closing the account. */
  canWithdraw: z.boolean(),
});
export type MyConsent = z.infer<typeof MyConsent>;

export const accountSecurityContract = {
  /** Sends a step-up code to the phone on the account (or its email). */
  stepUpStart: oc.input(z.object({ purpose: StepUpPurpose }).strict()).output(StepUpSent),
  signInMethods: oc.input(Empty).output(SignInMethods),
  /** Changes the password (current one required) or sets a first one (step-up code required). Signs out other devices when asked. */
  changePassword: oc
    .input(
      z
        .object({
          currentPassword: z.string().min(1).max(128).optional(),
          newPassword: z.string().min(8, "Use at least 8 characters").max(128),
          signOutOthers: z.boolean().default(true),
          stepUpCode: StepUpCode.optional(),
        })
        .strict(),
    )
    .output(Ok),
  /** Removes Google or Apple from the account, as long as another way to sign in remains. */
  unlinkMethod: oc
    .input(z.object({ provider: z.enum(["google", "apple"]) }).strict())
    .output(SignInMethods),
  /** Sends a sign-in code to the new number (after the step-up code for the current one is confirmed). */
  phoneChangeStart: oc
    .input(
      z
        .object({
          newPhone: z.string().regex(/^\+91[6-9]\d{9}$/, "Enter a 10-digit Indian mobile number"),
          stepUpCode: StepUpCode,
        })
        .strict(),
    )
    .output(z.object({ devCode: z.string().nullable() })),
  /** Confirms the new number with the code sent to it. */
  phoneChangeConfirm: oc
    .input(
      z
        .object({
          newPhone: z.string().regex(/^\+91[6-9]\d{9}$/),
          code: StepUpCode,
          stepUpCode: StepUpCode,
        })
        .strict(),
    )
    .output(SignInMethods),
  devices: oc.input(Empty).output(z.array(SignedInDevice)),
  signOutDevice: oc.input(z.object({ id: Uuid }).strict()).output(Ok),
  signOutOtherDevices: oc.input(Empty).output(z.object({ signedOut: z.number().int() })),
  consents: oc.input(Empty).output(z.array(MyConsent)),
  withdrawConsent: oc.input(z.object({ id: Uuid }).strict()).output(z.array(MyConsent)),
  /** "Download my data": everything the account holds, as one JSON document. */
  exportData: oc.input(Empty).output(z.object({ fileName: z.string(), json: z.string() })),
};
