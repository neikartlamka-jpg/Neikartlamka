import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Printer } from "@phosphor-icons/react/ssr";
import { buttonClass } from "@toumun/ui-web";
import { DetailLayout, DetailSection } from "@/components/detail-layout";
import { FieldHint } from "@/components/field-hint";
import { HelpLink } from "@/components/help-link";
import {
  CancelCountButton,
  CountReviewActions,
  CountSheet,
  ReopenCountButton,
} from "@/components/inventory/count-sheet";
import { LineList } from "@/components/inventory/line-list";
import { KpiRow, KpiTile } from "@/components/kpi";
import { Chip, Empty } from "@/components/ui";
import { date, money } from "@/lib/format";
import { COUNT_TONE, signed, uuidOr } from "@/lib/inventory";
import { userApi } from "@/lib/session";
import { requirePermission } from "@/lib/staff";

export const metadata: Metadata = { title: ta("admin.inventory.counts.title") };

export default async function CountPage({ params }: PageProps<"/inventory/counts/[id]">) {
  const id = uuidOr((await params).id);
  if (!id) notFound();
  await requirePermission("inventory.manage");
  const c = await (await userApi()).admin.inventory.count({ id }).catch(() => null);
  if (!c) notFound();

  const diffs = c.lines.filter((l) => l.difference !== null && l.difference !== 0);
  const units = diffs.reduce((s, l) => s + (l.difference ?? 0), 0);
  const value = diffs.reduce((s, l) => s + (l.difference ?? 0) * (l.costPaise ?? 0), 0);
  const open = c.status === "open" || c.status === "review";
  const print = (
    <Link
      href={`/count-sheet/${c.id}`}
      className={buttonClass({ variant: "secondary" })}
      target="_blank"
    >
      <Printer size={16} aria-hidden />
      {ta("admin.inventory.counts.print")}
    </Link>
  );

  return (
    <DetailLayout
      crumbs={[
        { label: ta("admin.route.inventory.title"), href: "/inventory" },
        { label: ta("admin.inventory.counts.title"), href: "/inventory/counts" },
      ]}
      title={<span className="num">{c.countNo}</span>}
      meta={
        <Chip tone={COUNT_TONE[c.status]}>{ta(`admin.inventory.counts.status.${c.status}`)}</Chip>
      }
      description={ta("admin.inventory.counts.sheetMeta", {
        place: c.locationName,
        date: date(c.createdAt),
        name: c.startedBy ?? ta("admin.inventory.common.system"),
      })}
      help={<HelpLink article="stock-count" topic={ta("admin.inventory.counts.title")} />}
      primaryAction={
        c.status === "review" ? (
          <CountReviewActions id={c.id} changes={diffs.length} place={c.locationName} />
        ) : undefined
      }
      actions={
        open ? (
          <>
            {c.status === "review" ? <ReopenCountButton id={c.id} /> : print}
            <CancelCountButton id={c.id} no={c.countNo} />
          </>
        ) : undefined
      }
      summary={
        <div className="flex flex-col gap-4">
          {c.status !== "open" ? (
            <KpiRow>
              <KpiTile
                label={ta("admin.inventory.counts.col.progress")}
                value={ta("admin.inventory.counts.progress", {
                  counted: c.counted,
                  items: c.items,
                })}
              />
              <KpiTile
                label={ta("admin.inventory.counts.col.differences")}
                value={diffs.length}
                tone={diffs.length ? "warning" : "neutral"}
              />
              <KpiTile label={ta("admin.inventory.stockIn.col.units")} value={signed(units)} />
              <KpiTile
                label={ta("admin.inventory.counts.valueImpact")}
                value={value < 0 ? `−${money(-value)}` : money(value)}
              />
            </KpiRow>
          ) : null}
          <FieldHint className="rounded-md border border-line bg-surface p-4">
            {c.status === "open"
              ? ta("admin.inventory.counts.openNote")
              : c.status === "review"
                ? ta("admin.inventory.counts.reviewNote", { place: c.locationName })
                : c.status === "posted"
                  ? ta("admin.inventory.counts.postedNote", {
                      date: c.postedAt ? date(c.postedAt) : "",
                    })
                  : ta("admin.inventory.counts.cancelledNote")}
          </FieldHint>
          {c.note ? <p className="text-body-sm text-ink-2">“{c.note}”</p> : null}
        </div>
      }
    >
      {c.status === "open" ? (
        <CountSheet count={c} />
      ) : (
        <DetailSection
          title={ta("admin.inventory.counts.col.differences")}
          id="differences"
          flush
          action={
            diffs.length ? (
              <span className="text-body-sm text-ink-2">
                {ta("admin.inventory.counts.diffSummary", {
                  lines: diffs.length,
                  units: signed(units),
                  value: value < 0 ? `−${money(-value)}` : money(value),
                })}
              </span>
            ) : undefined
          }
        >
          {diffs.length ? (
            <LineList
              caption={ta("admin.inventory.counts.col.differences")}
              heads={[
                ta("admin.inventory.counts.expected"),
                ta("admin.inventory.counts.counted"),
                ta("admin.inventory.counts.difference"),
                ta("admin.inventory.counts.valueImpact"),
              ]}
              lines={diffs.map((l) => {
                const d = l.difference ?? 0;
                const v = l.costPaise === null ? null : d * l.costPaise;
                return {
                  key: l.variantId,
                  imageKey: l.imageKey,
                  title: l.title,
                  sub: `${l.variantLabel} · ${l.sku}`,
                  tone: d < 0 ? ("danger" as const) : ("warning" as const),
                  extra: l.countedBy ? (
                    <p className="text-caption text-ink-3">
                      {ta("admin.inventory.common.byName", { name: l.countedBy })}
                    </p>
                  ) : undefined,
                  figures: [
                    { label: ta("admin.inventory.counts.expected"), value: l.currentQty },
                    {
                      label: ta("admin.inventory.counts.counted"),
                      value: l.countedQty ?? "—",
                      strong: true,
                    },
                    {
                      label: ta("admin.inventory.counts.difference"),
                      value: signed(d),
                      strong: true,
                    },
                    {
                      label: ta("admin.inventory.counts.valueImpact"),
                      value:
                        v === null
                          ? ta("admin.inventory.common.costUnknown")
                          : v < 0
                            ? `−${money(-v)}`
                            : money(v),
                    },
                  ],
                };
              })}
            />
          ) : (
            <Empty title={ta("admin.inventory.counts.noDifferences")} />
          )}
        </DetailSection>
      )}
    </DetailLayout>
  );
}
