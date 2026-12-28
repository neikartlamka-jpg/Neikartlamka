import type { Metadata } from "next";
import Link from "next/link";
import {
  CaretRight,
  ChatsCircle,
  Clock,
  Image as ImageIcon,
  PencilSimpleLine,
  Scales,
} from "@phosphor-icons/react/ssr";
import { SELLER_CASE_SHOW, type SellerCaseRow } from "@toumun/contracts";
import { ts } from "@toumun/i18n/seller";
import { cn } from "@toumun/ui-web";
import { HowItWorks } from "@/components/dispute-parts";
import { Chip, Empty, LinkTabs, PageHeader } from "@/components/hub";
import { caseStatus, deadline, KIND_LABEL } from "@/lib/disputes";
import { ago } from "@/lib/format";
import { requireShop, getShopHome, userApi } from "@/lib/session";

export const metadata: Metadata = { title: ts("seller.disputes.title") };

type Show = (typeof SELLER_CASE_SHOW)[number];
const SHOW_LABEL: Record<Show, string> = {
  open: ts("seller.disputes.show.open"),
  done: ts("seller.disputes.show.done"),
  all: ts("seller.disputes.show.all"),
};

export default async function DisputesPage({ searchParams }: PageProps<"/disputes">) {
  await requireShop();
  const home = await getShopHome();
  const canDisputes = home.me.permissions.includes("orders");
  const sp = await searchParams;
  const tab = !canDisputes || sp.tab === "mine" ? "mine" : "disputes";
  const show: Show = SELLER_CASE_SHOW.find((s) => s === sp.show) ?? "open";
  const { items, counts } = await (await userApi()).seller.disputes.list({ tab, show });
  const href = (t: string, s: Show) => {
    const q = new URLSearchParams();
    if (t !== "disputes") q.set("tab", t);
    if (s !== "open") q.set("show", s);
    const qs = q.toString();
    return qs ? `/disputes?${qs}` : "/disputes";
  };

  return (
    <div>
      <PageHeader
        title={ts("seller.disputes.title")}
        description={ts("seller.disputes.description")}
        actions={
          <Link
            href="/help#write"
            className="inline-flex h-10 items-center gap-2 rounded-sm border border-line bg-surface px-4 text-body-sm font-medium text-ink hover:bg-sunken"
          >
            <PencilSimpleLine size={18} aria-hidden /> {ts("seller.disputes.askUs")}
          </Link>
        }
      />

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_20rem] xl:items-start">
        <div className="min-w-0 rounded-sm border border-line bg-surface">
          <LinkTabs
            label={ts("seller.disputes.tabsLabel")}
            current={tab}
            className="mx-0 px-4 md:px-4"
            items={[
              ...(canDisputes
                ? [
                    {
                      key: "disputes",
                      label: ts("seller.disputes.tab.disputes"),
                      href: href("disputes", show),
                      count: counts.needsReply || counts.disputesOpen,
                      urgent: counts.needsReply > 0,
                    },
                  ]
                : []),
              {
                key: "mine",
                label: ts("seller.disputes.tab.mine"),
                href: href("mine", show),
                count: counts.mineOpen,
              },
            ]}
          />
          <nav
            aria-label={ts("seller.disputes.showLabel")}
            className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3"
          >
            {SELLER_CASE_SHOW.map((s) => (
              <Link
                key={s}
                href={href(tab, s)}
                aria-current={s === show ? "page" : undefined}
                className={cn(
                  "inline-flex h-8 items-center rounded-full border px-3 text-body-sm whitespace-nowrap",
                  s === show
                    ? "border-navy bg-navy-subtle font-semibold text-navy"
                    : "border-line text-ink-2 hover:border-ink-3 hover:text-ink",
                )}
              >
                {SHOW_LABEL[s]}
              </Link>
            ))}
          </nav>

          {items.length ? (
            <ul aria-label={ts("seller.disputes.listLabel")} className="divide-y divide-line">
              {items.map((c) => (
                <CaseRow key={c.id} c={c} />
              ))}
            </ul>
          ) : (
            <Empty
              icon={<Scales size={24} aria-hidden />}
              title={
                tab === "mine"
                  ? ts("seller.disputes.emptyMineTitle")
                  : show === "done"
                    ? ts("seller.disputes.emptyDoneTitle")
                    : ts("seller.disputes.emptyOpenTitle")
              }
              body={
                tab === "mine"
                  ? ts("seller.disputes.emptyMineBody")
                  : show === "done"
                    ? ts("seller.disputes.emptyDoneBody")
                    : ts("seller.disputes.emptyOpenBody")
              }
            />
          )}
        </div>

        {canDisputes ? <HowItWorks /> : null}
      </div>
    </div>
  );
}

function CaseRow({ c }: { c: SellerCaseRow }) {
  const [label, tone] = caseStatus(c.kind, c.status);
  const due = deadline(c);
  return (
    <li>
      <Link
        href={`/disputes/${c.id}`}
        className="group flex items-start gap-3 px-4 py-4 hover:bg-canvas focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-navy"
      >
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <Chip tone={tone}>{label}</Chip>
            {c.needsReply ? <Chip tone="navy">{ts("seller.disputes.needsReply")}</Chip> : null}
            {due ? (
              <span
                className={cn(
                  "inline-flex items-center gap-1 text-caption font-medium",
                  due.late ? "text-danger" : due.soon ? "text-warning" : "text-ink-2",
                )}
              >
                <Clock size={14} aria-hidden /> {due.text}
              </span>
            ) : null}
          </div>
          <p className="mt-2 line-clamp-2 text-body font-semibold break-words text-ink group-hover:underline">
            {c.subject}
          </p>
          <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-caption text-ink-3">
            <span className="font-mono">{c.ticketNo}</span>
            <span>{KIND_LABEL[c.kind]}</span>
            {c.order ? (
              <span>{ts("seller.disputes.order", { subOrderNo: c.order.subOrderNo })}</span>
            ) : null}
            <span className="inline-flex items-center gap-1">
              <ChatsCircle size={14} aria-hidden />{" "}
              {ts("seller.disputes.messages", { count: c.messageCount })}
            </span>
            {c.photoCount ? (
              <span className="inline-flex items-center gap-1">
                <ImageIcon size={14} aria-hidden />{" "}
                {ts("seller.disputes.photos", { count: c.photoCount })}
              </span>
            ) : null}
            <span>
              {ts("seller.disputes.lastActivity", { when: ago(c.lastMessageAt ?? c.createdAt) })}
            </span>
          </p>
        </div>
        <CaretRight size={18} aria-hidden className="mt-1 shrink-0 text-ink-3" />
      </Link>
    </li>
  );
}
