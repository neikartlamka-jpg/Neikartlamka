import type { Metadata } from "next";
import Link from "@/components/link";
import { buttonClass } from "@toumun/ui-web";
import { AccountShell } from "@/components/account/account-shell";
import { TicketList } from "@/components/account/ticket-list";
import { requireMe, userApi } from "@/lib/session";
import { getT } from "@/lib/prefs";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return { title: t("account.support"), robots: { index: false } };
}

export default async function SupportPage() {
  await requireMe("/account/support");
  const t = await getT();
  const tickets = await (await userApi()).support.tickets({});
  return (
    <AccountShell
      active="support"
      title={t("account.support")}
      intro={t("web.account.support.intro")}
      action={
        <Link href="/help#report" className={buttonClass({ variant: "secondary", size: "sm" })}>
          {t("footer.reportProblem")}
        </Link>
      }
    >
      <TicketList initial={tickets} />
    </AccountShell>
  );
}
