import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { DetailLayout, DetailSection } from "@/components/detail-layout";
import { FieldHint } from "@/components/field-hint";
import { HelpLink } from "@/components/help-link";
import { LineList } from "@/components/inventory/line-list";
import { CancelTransferButton, SendTransferButton } from "@/components/inventory/record-actions";
import { ReceiveTransferButton } from "@/components/inventory/transfer-receive";
import { StatusTimeline } from "@/components/status-timeline";
import { Chip, Facts } from "@/components/ui";
import { dateTime } from "@/lib/format";
import { TRANSFER_TONE, uuidOr } from "@/lib/inventory";
import { userApi } from "@/lib/session";
import { requirePermission } from "@/lib/staff";

export const metadata: Metadata = { title: ta("admin.inventory.transfers.title") };

export default async function TransferPage({ params }: PageProps<"/inventory/transfers/[id]">) {
  const id = uuidOr((await params).id);
  if (!id) notFound();
  await requirePermission("inventory.manage");
  const t = await (await userApi()).admin.inventory.transfer({ id }).catch(() => null);
  if (!t) notFound();
  const done = t.status === "received";
  const open = t.status === "draft" || t.status === "sent";
  const by = (name: string | null) =>
    name ? ta("admin.inventory.common.byName", { name }) : undefined;

  const primary =
    t.status === "draft" ? (
      <SendTransferButton
        id={t.id}
        no={t.transferNo}
        units={t.unitsSent}
        from={t.fromName}
        to={t.toName}
      />
    ) : t.status === "sent" ? (
      <ReceiveTransferButton t={t} />
    ) : undefined;

  return (
    <DetailLayout
      crumbs={[
        { label: ta("admin.route.inventory.title"), href: "/inventory" },
        { label: ta("admin.inventory.transfers.title"), href: "/inventory/transfers" },
      ]}
      title={<span className="num">{t.transferNo}</span>}
      meta={
        <Chip tone={TRANSFER_TONE[t.status]}>
          {ta(`admin.inventory.transfers.status.${t.status}`)}
        </Chip>
      }
      description={ta("admin.inventory.transfers.route", { from: t.fromName, to: t.toName })}
      help={<HelpLink article="stock-transfers" topic={ta("admin.inventory.transfers.title")} />}
      primaryAction={primary}
      actions={
        open ? (
          <CancelTransferButton
            id={t.id}
            no={t.transferNo}
            sent={t.status === "sent"}
            from={t.fromName}
          />
        ) : undefined
      }
      summary={
        <div className="flex flex-col gap-4 rounded-md border border-line bg-surface p-4">
          {t.status !== "cancelled" ? (
            <StatusTimeline
              steps={[
                {
                  label: ta("admin.inventory.transfers.stepCreated"),
                  state: "done",
                  at: t.createdAt,
                  note: by(t.createdBy),
                },
                {
                  label: ta("admin.inventory.transfers.stepSent"),
                  state: t.sentAt ? "done" : "current",
                  at: t.sentAt ?? undefined,
                  note: by(t.sentBy),
                },
                {
                  label: ta("admin.inventory.transfers.stepReceived"),
                  state: done ? "done" : t.sentAt ? "current" : "upcoming",
                  at: t.receivedAt ?? undefined,
                  note: by(t.receivedBy),
                },
              ]}
            />
          ) : null}
          {t.status === "draft" ? (
            <FieldHint>{ta("admin.inventory.transfers.draftNote", { from: t.fromName })}</FieldHint>
          ) : t.status === "sent" ? (
            <FieldHint>{ta("admin.inventory.transfers.sentNote", { to: t.toName })}</FieldHint>
          ) : null}
        </div>
      }
      aside={
        <DetailSection title={ta("admin.inventory.stockIn.details")} id="details">
          <Facts
            cols={1}
            items={[
              { label: ta("admin.inventory.transfers.facts.from"), value: t.fromName },
              { label: ta("admin.inventory.transfers.facts.to"), value: t.toName },
              {
                label: ta("admin.inventory.transfers.facts.createdBy"),
                value: t.createdBy ?? ta("admin.inventory.common.system"),
                hint: dateTime(t.createdAt),
              },
              ...(t.sentAt
                ? [
                    {
                      label: ta("admin.inventory.transfers.facts.sent"),
                      value: dateTime(t.sentAt),
                      hint: t.sentBy ?? undefined,
                    },
                  ]
                : []),
              ...(t.receivedAt
                ? [
                    {
                      label: ta("admin.inventory.transfers.facts.received"),
                      value: dateTime(t.receivedAt),
                      hint: t.receivedBy ?? undefined,
                    },
                  ]
                : []),
              ...(t.note
                ? [{ label: ta("admin.inventory.transfers.facts.note"), value: t.note }]
                : []),
            ]}
          />
        </DetailSection>
      }
    >
      <DetailSection
        title={ta("admin.inventory.transfers.itemsTitle")}
        id="items"
        flush
        action={
          <span className="text-body-sm text-ink-2">
            {ta("admin.inventory.common.units", { count: t.unitsSent })}
          </span>
        }
      >
        <LineList
          caption={ta("admin.inventory.transfers.itemsTitle")}
          heads={
            done
              ? [
                  ta("admin.inventory.transfers.sentQty"),
                  ta("admin.inventory.transfers.receivedQty"),
                  ta("admin.inventory.transfers.col.difference"),
                ]
              : [ta("admin.inventory.transfers.sentQty")]
          }
          lines={t.items.map((i) => {
            const diff = i.qtyReceived === null ? null : i.qtyReceived - i.qtySent;
            return {
              key: i.variantId,
              imageKey: i.imageKey,
              title: i.title,
              sub: `${i.variantLabel} · ${i.sku}`,
              tone:
                diff !== null && diff < 0
                  ? ("danger" as const)
                  : diff
                    ? ("warning" as const)
                    : undefined,
              extra: (
                <>
                  {diff ? (
                    <p
                      className={
                        diff < 0 ? "text-caption text-danger" : "text-caption text-warning"
                      }
                    >
                      {diff < 0
                        ? ta("admin.inventory.transfers.diffShort", {
                            count: -diff,
                            place: t.toName,
                          })
                        : ta("admin.inventory.transfers.diffExtra", {
                            count: diff,
                            place: t.toName,
                          })}
                    </p>
                  ) : null}
                  {i.note ? <p className="text-caption text-ink-2">“{i.note}”</p> : null}
                  {t.status === "draft" ? (
                    <p className="text-caption text-ink-3">
                      {ta("admin.inventory.transfers.fromNow", {
                        count: i.fromOnHand,
                        place: t.fromName,
                      })}
                    </p>
                  ) : null}
                </>
              ),
              figures: done
                ? [
                    { label: ta("admin.inventory.transfers.sentQty"), value: i.qtySent },
                    {
                      label: ta("admin.inventory.transfers.receivedQty"),
                      value: i.qtyReceived ?? "—",
                      strong: true,
                    },
                    {
                      label: ta("admin.inventory.transfers.col.difference"),
                      value: diff ? (diff > 0 ? `+${diff}` : `−${-diff}`) : "0",
                    },
                  ]
                : [
                    {
                      label: ta("admin.inventory.transfers.sentQty"),
                      value: i.qtySent,
                      strong: true,
                    },
                  ],
            };
          })}
        />
      </DetailSection>
    </DetailLayout>
  );
}
