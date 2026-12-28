"use client";

import { ta } from "@toumun/i18n/admin";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { DownloadSimple, FileCsv, FilePdf, FileXls } from "@phosphor-icons/react";
import type { ExportRow } from "@toumun/contracts";
import { Button, buttonClass, cn } from "@toumun/ui-web";
import { core, itemsOf, type ExportFormat } from "@/lib/admin-core";
import { withBase } from "@/lib/base-path";
import { clientApi, errorMessage } from "@/lib/client-api";
import { Popover } from "./popover";
import { useCan } from "./staff";
import { toast } from "./toast";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The API gives a short-lived API path; the panel's /exports/file route fetches it with the staff member's cookies. */
async function open(id: string) {
  const { url } = await core(clientApi).exports.download({ id });
  window.location.assign(withBase(`/exports/file?u=${encodeURIComponent(url)}`));
}

const FORMATS: { f: ExportFormat; icon: typeof FileXls; label: Parameters<typeof ta>[0] }[] = [
  { f: "xlsx", icon: FileXls, label: "admin.reports.format.xlsx" },
  { f: "csv", icon: FileCsv, label: "admin.reports.format.csv" },
  { f: "pdf", icon: FilePdf, label: "admin.reports.format.pdf" },
];

/**
 * "Download" on a report: Excel, CSV or PDF of the report for the period on screen (export kind `report_<id>`).
 * Small files download straight away; a big one keeps being made in the background and shows up under
 * "Your downloads" with a notice when it's ready.
 */
export function ReportDownload({ report, from, to }: { report: string; from: string; to: string }) {
  const allowed = useCan("exports.create");
  const router = useRouter();
  const [busy, setBusy] = useState<ExportFormat | null>(null);
  if (!allowed)
    return <p className="max-w-60 text-caption text-ink-3">{ta("admin.reports.noDownload")}</p>;

  const run = async (format: ExportFormat) => {
    setBusy(format);
    try {
      const job = await core(clientApi).exports.create({
        kind: `report_${report}`,
        format,
        params: { from, to },
      });
      toast(
        ta("admin.reports.making", { format: format === "xlsx" ? "Excel" : format.toUpperCase() }),
      );
      router.refresh();
      for (let i = 0; i < 16; i++) {
        await sleep(i < 4 ? 800 : 1500);
        const mine = itemsOf(await core(clientApi).exports.list({})).find((x) => x.id === job.id);
        if (mine?.status === "ready") {
          toast(ta("admin.reports.ready"));
          router.refresh();
          return await open(job.id);
        }
        if (mine && (mine.status === "failed" || mine.status === "expired"))
          throw new Error(mine.error ?? ta("admin.errors.generic"));
      }
      toast(ta("admin.reports.stillMaking"));
      router.refresh();
    } catch (e) {
      toast(errorMessage(e), "error");
    } finally {
      setBusy(null);
    }
  };

  return (
    <Popover
      label={ta("admin.reports.downloadLabel")}
      labelOnButton={false}
      triggerClassName={cn(
        buttonClass({ variant: "primary" }),
        "h-11 border-navy hover:border-navy-pressed hover:text-white aria-expanded:border-navy aria-expanded:text-white",
      )}
      trigger={
        <>
          <DownloadSimple
            size={18}
            aria-hidden
            className={busy ? "motion-safe:animate-bounce" : undefined}
          />
          {ta("admin.reports.download")}
        </>
      }
      panelClassName="w-72"
    >
      {(close) => (
        <div>
          <p className="px-2.5 pt-1.5 pb-2 text-caption text-ink-3">
            {ta("admin.reports.downloadHint")}
          </p>
          {FORMATS.map(({ f, icon: Icon, label }) => (
            <button
              key={f}
              type="button"
              disabled={busy !== null}
              onClick={() => {
                close();
                void run(f);
              }}
              className="flex min-h-11 w-full items-center gap-2.5 rounded-sm px-2.5 text-left text-body-sm text-ink hover:bg-sunken disabled:cursor-not-allowed disabled:text-ink-3 disabled:hover:bg-transparent"
            >
              <Icon size={20} aria-hidden className="shrink-0 text-ink-3" />
              {ta(label)}
            </button>
          ))}
          <p className="mt-1 border-t border-line px-2.5 pt-2 pb-1 text-caption text-ink-3">
            {ta("admin.table.exportLogged")}
          </p>
        </div>
      )}
    </Popover>
  );
}

/** Downloads the finished file of a row in "Your downloads". */
export function DownloadAgain({ id, title }: { id: string; title: string }) {
  const [busy, setBusy] = useState(false);
  return (
    <Button
      variant="secondary"
      size="sm"
      loading={busy}
      onClick={async () => {
        setBusy(true);
        try {
          await open(id);
        } catch (e) {
          toast(errorMessage(e), "error");
        } finally {
          setBusy(false);
        }
      }}
    >
      {ta("admin.reports.downloadAgain")}
      <span className="sr-only">: {title}</span>
    </Button>
  );
}

/** While a file is being made, refreshes the list every few seconds (stops by itself after two minutes). */
export function RefreshWhileMaking({ items }: { items: Pick<ExportRow, "status">[] }) {
  const router = useRouter();
  const making = items.some((x) => x.status === "queued" || x.status === "running");
  useEffect(() => {
    if (!making) return;
    let n = 0;
    const t = setInterval(() => {
      if (++n > 40) clearInterval(t);
      router.refresh();
    }, 3000);
    return () => clearInterval(t);
  }, [making, router]);
  return null;
}
