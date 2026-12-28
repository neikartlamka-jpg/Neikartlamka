import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import { SecurityCodes } from "@/components/security-codes";
import { SecurityPasskeys } from "@/components/security-passkeys";
import { Chip, Facts, PageHeader, Panel } from "@/components/ui";
import { dateTime } from "@/lib/format";
import { userApi } from "@/lib/session";

export const metadata: Metadata = { title: ta("admin.security.metaTitle") };

/**
 * The signed-in staff member's own security (user menu → Security): sign-in details, passkeys and backup codes. Every staff
 * member, for themselves only; the API checks the session (verified, within the admin time limits) on each call.
 */
export default async function SecurityPage() {
  const api = await userApi();
  const s = await api.admin.security.status({});
  return (
    <div className="max-w-4xl">
      <PageHeader title={ta("admin.security.title")} description={ta("admin.security.lead")} />
      <div className="flex flex-col gap-5">
        <Panel id="sec-signin" title={ta("admin.security.signIn")}>
          <Facts
            cols={2}
            items={[
              { label: ta("admin.security.email"), value: s.email ?? "—" },
              {
                label: ta("admin.security.app"),
                value: s.mfaEnabled ? (
                  <Chip tone="success">{ta("admin.security.appOn")}</Chip>
                ) : (
                  <Chip tone="warning">{ta("admin.security.appOff")}</Chip>
                ),
              },
              {
                label: ta("admin.security.passkeysTitle"),
                value: ta("admin.security.passkeysFact", { count: s.passkeys.length }),
              },
              {
                label: ta("admin.security.sessionStarted"),
                value: s.sessionStartedAt ? (
                  <span className="num">{dateTime(s.sessionStartedAt)}</span>
                ) : (
                  "—"
                ),
              },
            ]}
          />
        </Panel>
        <Panel id="sec-passkeys" title={ta("admin.security.passkeysTitle")}>
          <SecurityPasskeys passkeys={s.passkeys} mfaEnabled={s.mfaEnabled} />
        </Panel>
        <Panel id="sec-codes" title={ta("admin.security.codesTitle")}>
          <SecurityCodes
            email={s.email ?? ""}
            left={s.backupCodesLeft}
            issuedAt={s.backupCodesIssuedAt}
          />
        </Panel>
      </div>
    </div>
  );
}
