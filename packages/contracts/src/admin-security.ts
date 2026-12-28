import { oc } from "@orpc/contract";
import { z } from "zod";

/**
 * The signed-in staff member's own security (user menu → Security): their authenticator status, passkeys (the second
 * step after the password, in place of the code; docs/adr/018-staff-passkeys.md) and backup codes.
 * Any staff member, for themselves only. Making new backup codes needs the password and a current authenticator
 * code; the old codes stop working at once, the new ones are shown once, and it is audited
 * (`staff.mfa_backup_codes_regenerated`).
 */
/** A passkey on the staff member's account (the second step after the password, like the authenticator app). */
export const AdminPasskey = z.object({
  id: z.string(),
  name: z.string(),
  createdAt: z.string(),
  lastUsedAt: z.string().nullable(),
});
export type AdminPasskey = z.infer<typeof AdminPasskey>;

/** WebAuthn JSON as the browser gives it; its shape is checked on the server (packages/auth staff-passkey.ts). */
const WebAuthnJson = z.record(z.string(), z.unknown());

const ConfirmPassword = z.string().min(1, "Enter your password.").max(200);
const CurrentCode = z
  .string()
  .trim()
  .transform((s) => s.replace(/\s+/g, ""))
  .pipe(z.string().regex(/^\d{6}$/, "Enter the 6-digit code from your app."));

export const AdminSecurityStatus = z.object({
  email: z.string().nullable(),
  mfaEnabled: z.boolean(),
  /** Unused backup codes; null when they can't be read. */
  backupCodesLeft: z.number().int().nullable(),
  /** When the current codes were made (set-up or the last regeneration), if recorded. */
  backupCodesIssuedAt: z.string().nullable(),
  sessionStartedAt: z.string().nullable(),
  /** Passkeys that can be used instead of the authenticator code at sign-in, newest first. */
  passkeys: z.array(AdminPasskey),
});
export type AdminSecurityStatus = z.infer<typeof AdminSecurityStatus>;

export const adminSecurityContract = {
  security: {
    status: oc.input(z.object({}).strict()).output(AdminSecurityStatus),
    regenerateBackupCodes: oc
      .input(
        z
          .object({
            password: z.string().min(1, "Enter your password.").max(200),
            code: z
              .string()
              .trim()
              .transform((s) => s.replace(/\s+/g, ""))
              .pipe(z.string().regex(/^\d{6}$/, "Enter the 6-digit code from your app.")),
          })
          .strict(),
      )
      .output(z.object({ backupCodes: z.array(z.string()), issuedAt: z.string() })),
    /**
     * Adding a passkey, step 1: the password and a current authenticator code (fresh proof it's you), then the
     * options for the browser's passkey prompt. The challenge is tied to this session and lasts 5 minutes.
     */
    passkeyAddStart: oc
      .input(
        z
          .object({
            name: z.string().trim().min(1, "Give the passkey a name.").max(60, "Use 60 characters or fewer."),
            password: ConfirmPassword,
            code: CurrentCode,
          })
          .strict(),
      )
      .output(z.object({ options: WebAuthnJson })),
    /** Adding a passkey, step 2: the browser's answer. Audited (`staff.passkey.add`); the person is emailed. */
    passkeyAddFinish: oc.input(z.object({ response: WebAuthnJson }).strict()).output(z.object({ passkey: AdminPasskey })),
    /** Removes one of the person's own passkeys after the password. Audited (`staff.passkey.remove`). */
    passkeyRemove: oc
      .input(z.object({ id: z.string().uuid(), password: ConfirmPassword }).strict())
      .output(z.object({ ok: z.literal(true) })),
  },
};
