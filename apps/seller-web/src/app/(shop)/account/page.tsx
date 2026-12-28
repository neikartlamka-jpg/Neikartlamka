import type { Metadata } from "next";
import Link from "next/link";
import { Badge } from "@toumun/ui-web";
import { formatDate } from "@toumun/utils/date";
import { PageHeader } from "@/components/hub";
import {
  NotificationChoices,
  PayoutChange,
  PrivacySection,
  SignedInDevices,
  SignInSecurity,
} from "@/components/account-security";
import { PasskeySettings } from "@/components/passkey";
import { SignOutButton } from "@/components/sign-out";
import { getMe, getOnboarding, getShopHome, requireShop } from "@/lib/session";
import { ts } from "@toumun/i18n/seller";

export const metadata: Metadata = { title: ts("seller.account.title") };

const BUSINESS_TYPE: Record<string, string> = {
  individual: ts("seller.account.businessType.individual"),
  proprietorship: ts("seller.account.businessType.proprietorship"),
  partnership: ts("seller.account.businessType.partnership"),
  llp: ts("seller.account.businessType.llp"),
  company: ts("seller.account.businessType.company"),
};
const DOC_LABEL: Record<string, string> = {
  pan: ts("seller.account.doc.pan"),
  gst_certificate: ts("seller.account.doc.gstCertificate"),
  shop_photo: ts("seller.account.doc.shopPhoto"),
  address_proof: ts("seller.account.doc.addressProof"),
  owner_photo: ts("seller.account.doc.ownerPhoto"),
  fssai: ts("seller.account.doc.fssai"),
};
const DOC_TONE = { approved: "success", pending: "warning", rejected: "danger" } as const;

function Row({ label, value }: { label: string; value: string | null | undefined }) {
  return (
    <div className="flex flex-col gap-0.5 px-4 py-3 sm:flex-row sm:items-baseline sm:gap-4">
      <dt className="text-body-sm text-ink-3 sm:w-44 sm:shrink-0">{label}</dt>
      <dd className="min-w-0 text-body [overflow-wrap:anywhere] break-words text-ink">
        {value || ts("seller.account.notGiven")}
      </dd>
    </div>
  );
}

export default async function AccountPage({ searchParams }: PageProps<"/account">) {
  await requireShop();
  const [me, st, home, sp] = await Promise.all([
    getMe(),
    getOnboarding(),
    getShopHome().catch(() => null),
    searchParams,
  ]);
  // Every shop member manages their own sign-in and privacy; business and bank details need "payouts".
  const money = home?.me.permissions.includes("payouts") ?? false;
  const b = money ? st?.business : null;
  const p = money ? st?.payout : null;
  const canChangePayout = st?.status === "active" && home?.me.role === "owner";

  return (
    <div className="max-w-3xl">
      <PageHeader
        title={ts("seller.account.title")}
        description={
          <>
            {ts("seller.account.intro")}{" "}
            <Link href="/help" className="font-medium text-navy hover:underline">
              {ts("seller.account.introHelpLink")}
            </Link>
            {ts("seller.account.introAfter")}
          </>
        }
      />

      <section aria-labelledby="you">
        <h2 id="you" className="text-h2 font-semibold text-ink">
          {ts("seller.account.you")}
        </h2>
        <dl className="mt-3 divide-y divide-line rounded-sm border border-line bg-surface">
          <Row label={ts("seller.account.name")} value={me?.name} />
          {/* Mobile number and email are shown (and changed) once, under "Sign-in and security". */}
          <Row
            label={ts("seller.account.sellingSince")}
            value={me ? formatDate(me.createdAt) : null}
          />
        </dl>
      </section>

      <section aria-labelledby="security" className="mt-8">
        <h2 id="security" className="text-h2 font-semibold text-ink">
          {ts("seller.account.securityHeading")}
        </h2>
        <p className="mt-1 text-body-sm text-ink-2">{ts("seller.account.securityIntro")}</p>
        <div className="mt-3">
          <SignInSecurity linkFailed={sp.link === "failed"} />
        </div>
      </section>

      <PasskeySettings />

      <section aria-labelledby="devices" className="mt-8">
        <h2 id="devices" className="text-h2 font-semibold text-ink">
          {ts("seller.account.devicesHeading")}
        </h2>
        <div className="mt-3">
          <SignedInDevices />
        </div>
      </section>

      <section aria-labelledby="notify" className="mt-8">
        <h2 id="notify" className="text-h2 font-semibold text-ink">
          {ts("seller.account.notificationsHeading")}
        </h2>
        <NotificationChoices />
      </section>

      {b ? (
        <section aria-labelledby="biz" className="mt-8">
          <h2 id="biz" className="text-h2 font-semibold text-ink">
            {ts("seller.account.businessHeading")}
          </h2>
          <dl className="mt-3 divide-y divide-line rounded-sm border border-line bg-surface">
            <Row label={ts("seller.account.legalName")} value={b.legalName} />
            <Row label={ts("seller.account.nameOnSite")} value={b.displayName} />
            <Row
              label={ts("seller.account.businessTypeLabel")}
              value={BUSINESS_TYPE[b.businessType] ?? b.businessType}
            />
            <Row
              label={ts("seller.account.pan")}
              value={b.panLast4 ? `•••••${b.panLast4}` : null}
            />
            <Row
              label={ts("seller.account.gstin")}
              value={
                b.gstin ??
                (b.gstEnrolmentNo
                  ? ts("seller.account.gstEnrolment", { number: b.gstEnrolmentNo })
                  : ts("seller.account.gstNotRegistered"))
              }
            />
          </dl>
        </section>
      ) : null}

      {p ? (
        <section aria-labelledby="pay" className="mt-8">
          <h2 id="pay" className="text-h2 font-semibold text-ink">
            {ts("seller.account.payHeading")}
          </h2>
          <dl className="mt-3 divide-y divide-line rounded-sm border border-line bg-surface">
            <Row label={ts("seller.account.accountHolder")} value={p.holderName} />
            {p.method === "bank" ? (
              <>
                <Row
                  label={ts("seller.account.bankAccount")}
                  value={p.accountLast4 ? `•••• ${p.accountLast4}` : null}
                />
                <Row label={ts("seller.account.ifsc")} value={p.ifsc} />
              </>
            ) : (
              <Row label={ts("seller.account.upiId")} value={p.upiId} />
            )}
          </dl>
          {canChangePayout ? <PayoutChange /> : null}
        </section>
      ) : null}

      {st && st.docs.length > 0 ? (
        <section aria-labelledby="docs" className="mt-8">
          <h2 id="docs" className="text-h2 font-semibold text-ink">
            {ts("seller.account.documentsHeading")}
          </h2>
          <ul className="mt-3 divide-y divide-line rounded-sm border border-line bg-surface">
            {st.docs.map((d) => (
              <li key={d.docType} className="flex items-center justify-between gap-3 px-4 py-3">
                <span className="text-body text-ink">{DOC_LABEL[d.docType] ?? d.docType}</span>
                <Badge tone={DOC_TONE[d.status]}>
                  {d.status === "approved"
                    ? ts("seller.account.docStatus.approved")
                    : d.status === "pending"
                      ? ts("seller.account.docStatus.pending")
                      : ts("seller.account.docStatus.rejected")}
                </Badge>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-caption text-ink-3">{ts("seller.account.docsNote")}</p>
        </section>
      ) : null}

      <section aria-labelledby="privacy" className="mt-8">
        <h2 id="privacy" className="text-h2 font-semibold text-ink">
          {ts("seller.account.privacyHeading")}
        </h2>
        <div className="mt-3">
          <PrivacySection />
        </div>
      </section>

      <div className="mt-10">
        <SignOutButton />
      </div>
    </div>
  );
}
