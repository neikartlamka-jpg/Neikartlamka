import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CheckCircle, XCircle } from "@phosphor-icons/react/ssr";
import type { AdminDataRequestDetail } from "@toumun/contracts";
import {
  CompleteButton,
  CorrectionForm,
  EraseButton,
  ExportPanel,
  RejectButton,
  ReopenButton,
  StartButton,
} from "@/components/data-request-actions";
import { DrStatusChip, DueChip } from "@/components/data-request-view";
import { DetailLayout, DetailSection } from "@/components/detail-layout";
import { HelpLink } from "@/components/help-link";
import { StatusTimeline } from "@/components/status-timeline";
import { Chip, Facts } from "@/components/ui";
import { date, dateTime } from "@/lib/format";
import { userApi } from "@/lib/session";
import { requirePermission } from "@/lib/staff";

export const metadata: Metadata = { title: ta("admin.dr.detail.metaTitle") };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SOURCES = ["app", "email", "phone", "grievance", "staff"] as const;

/** What erasing removes and what the law makes us keep (privacy notice: order and tax records 8 years). */
const REMOVED = [
  "name",
  "phone",
  "email",
  "addresses",
  "signIn",
  "devices",
  "lists",
  "notifications",
  "reviewsName",
] as const;
const KEPT = ["orders", "invoices", "ledger", "grievances", "audit"] as const;

export default async function DataRequestPage({
  params,
}: PageProps<"/customers/data-requests/[id]">) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  await requirePermission("customers.manage");
  const d: AdminDataRequestDetail | null = await (
    await userApi()
  ).admin.dataRequests
    .get({ id })
    .catch(() => null);
  if (!d) notFound();
  const open = d.status === "open" || d.status === "in_progress";
  const name = d.customer?.name ?? ta("admin.dr.noAccount");
  const kindLabel = ta(`admin.dr.kind.${d.kind}`);
  const source = SOURCES.find((s) => s === d.source) ?? "staff";

  const primary = !open ? undefined : d.status === "open" ? (
    <StartButton id={d.id} />
  ) : d.kind === "deletion" && d.customer && !d.customer.erased ? (
    <EraseButton id={d.id} name={name} word={d.customer.confirmWord} />
  ) : d.kind === "export" && d.exportStatus === "ready" ? (
    <CompleteButton id={d.id} primary />
  ) : undefined;

  return (
    <DetailLayout
      crumbs={[
        { label: ta("admin.route.customers.title"), href: "/customers" },
        { label: ta("admin.route.dataRequests.title"), href: "/customers/data-requests" },
      ]}
      title={ta("admin.dr.detail.title", { kind: kindLabel, name })}
      meta={
        <>
          <DrStatusChip status={d.status} />
          {open ? <DueChip dueAt={d.dueAt} /> : null}
        </>
      }
      help={<HelpLink article="privacy-requests" topic={ta("admin.route.dataRequests.title")} />}
      description={ta("admin.dr.detail.description", {
        received: dateTime(d.createdAt),
        due: date(d.dueAt),
      })}
      primaryAction={primary}
      actions={open ? <RejectButton id={d.id} /> : <ReopenButton id={d.id} />}
      summary={
        <div className="rounded-md border border-line bg-surface p-4">
          <StatusTimeline
            label={ta("admin.dr.detail.progress")}
            steps={[
              { label: ta("admin.dr.step.received"), state: "done", at: d.createdAt },
              {
                label: ta("admin.dr.step.working"),
                state: d.status === "open" ? "current" : "done",
                note: d.handledBy ? ta("admin.dr.step.by", { name: d.handledBy }) : undefined,
              },
              {
                label:
                  d.status === "rejected" ? ta("admin.dr.step.rejected") : ta("admin.dr.step.done"),
                state: open ? (d.status === "in_progress" ? "current" : "upcoming") : "done",
                at: d.completedAt ?? undefined,
                note: open ? ta("admin.dr.step.dueBy", { date: date(d.dueAt) }) : undefined,
              },
            ]}
          />
        </div>
      }
      aside={
        <DetailSection title={ta("admin.dr.detail.about")} id="about">
          <Facts
            cols={1}
            items={[
              {
                label: ta("admin.orders.col.customer"),
                value: d.customer ? (
                  <Link
                    href={`/customers/${d.customer.id}`}
                    className="font-medium text-navy hover:underline"
                  >
                    {name}
                  </Link>
                ) : (
                  name
                ),
                hint: d.customer?.phoneMasked ?? undefined,
              },
              { label: ta("admin.cust.dr.kind"), value: kindLabel },
              { label: ta("admin.cust.dr.source"), value: ta(`admin.dr.source.${source}`) },
              {
                label: ta("admin.dr.col.due"),
                value: dateTime(d.dueAt),
                hint: ta("admin.dr.dueHint"),
              },
              { label: ta("admin.dr.col.handler"), value: d.handledBy ?? ta("admin.dr.nobodyYet") },
              ...(d.resolution ? [{ label: ta("admin.dr.resolution"), value: d.resolution }] : []),
            ]}
          />
        </DetailSection>
      }
      history={d.history}
    >
      <DetailSection title={ta("admin.dr.detail.asked")} id="asked">
        <p className="text-body whitespace-pre-line text-ink">{d.details ?? "—"}</p>
      </DetailSection>

      {d.kind === "export" ? (
        <DetailSection title={ta("admin.dr.export.title")} id="export">
          <ExportPanel
            id={d.id}
            exportId={d.exportId}
            exportStatus={d.exportStatus}
            open={d.status === "in_progress"}
          />
          {d.status === "open" ? (
            <p className="mt-3 text-caption text-ink-3">{ta("admin.dr.startFirst")}</p>
          ) : null}
        </DetailSection>
      ) : null}

      {d.kind === "correction" ? (
        <DetailSection title={ta("admin.dr.correct.title")} id="correct">
          {d.status === "in_progress" && d.customer ? (
            <CorrectionForm id={d.id} name={name} />
          ) : d.status === "open" ? (
            <p className="text-body-sm text-ink-2">{ta("admin.dr.startFirst")}</p>
          ) : (
            <p className="text-body-sm text-ink-2">{d.resolution ?? "—"}</p>
          )}
        </DetailSection>
      ) : null}

      {d.kind === "deletion" ? (
        <DetailSection title={ta("admin.dr.erase.section")} id="erase">
          <p className="mb-4 text-body-sm text-ink-2">
            {d.customer?.erased ? ta("admin.dr.erase.alreadyErased") : ta("admin.dr.erase.explain")}
          </p>
          <div className="grid gap-5 sm:grid-cols-2">
            <div>
              <h3 className="mb-2 text-body-sm font-semibold">
                {ta("admin.dr.erase.removedTitle")}
              </h3>
              <ul className="flex flex-col gap-1.5">
                {REMOVED.map((k) => (
                  <li key={k} className="flex items-start gap-2 text-body-sm text-ink-2">
                    <XCircle size={18} aria-hidden className="mt-0.5 shrink-0 text-danger" />
                    {ta(`admin.dr.erase.removed.${k}`)}
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <h3 className="mb-2 text-body-sm font-semibold">{ta("admin.dr.erase.keptTitle")}</h3>
              <ul className="flex flex-col gap-1.5">
                {KEPT.map((k) => (
                  <li key={k} className="flex items-start gap-2 text-body-sm text-ink-2">
                    <CheckCircle size={18} aria-hidden className="mt-0.5 shrink-0 text-success" />
                    {ta(`admin.dr.erase.kept.${k}`)}
                  </li>
                ))}
              </ul>
            </div>
          </div>
          {d.status === "open" ? (
            <p className="mt-4 text-caption text-ink-3">{ta("admin.dr.erase.verifyFirst")}</p>
          ) : null}
          {d.customer?.erased ? (
            <Chip tone="neutral" className="mt-4">
              {ta("admin.cust.erased")}
            </Chip>
          ) : null}
        </DetailSection>
      ) : null}
    </DetailLayout>
  );
}
