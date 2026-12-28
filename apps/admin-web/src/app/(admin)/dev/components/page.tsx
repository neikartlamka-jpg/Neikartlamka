import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { DataTable, tableParams, tableSort, type Row } from "@/components/data-table";
import { DetailSection } from "@/components/detail-layout";
import { FieldHint } from "@/components/field-hint";
import { HelpLink } from "@/components/help-link";
import { KpiRow, KpiTile } from "@/components/kpi";
import { MediaFrame } from "@/components/media-frame";
import { StatusTimeline } from "@/components/status-timeline";
import { Chip, Facts, PageHeader, PaymentChip } from "@/components/ui";
import { withBase } from "@/lib/base-path";
import { money } from "@/lib/format";
import { userApi } from "@/lib/session";
import { getStaff } from "@/lib/staff";
import { ConfirmDemo, DemoBulkActions, SaveBarDemo, UndoDemo } from "./demos";
import { RevealDemo } from "./reveal-demo";

/**
 * Living catalogue of the admin's shared components (like the storefront's /design). Development only:
 * production answers 404, and it isn't in the menu. Module pages copy from here.
 */
export const metadata: Metadata = { title: ta("admin.gallery.title") };

const SHOPS = [
  "Lamka Fresh Mart",
  "Zomi Handloom",
  "Tuibuong Bakery",
  "Hill Spice Co.",
  "New Lamka Pharmacy",
];
const ORDERS = Array.from({ length: 14 }, (_, i) => ({
  id: `demo-${i + 1}`,
  no: `NK-24${String(1200 + i * 7)}`,
  customer: ["Lalboi Guite", "Mary Vaiphei", "Thangkhanlal", "Niang Hatzaw", "David Tonsing"][
    i % 5
  ]!,
  shop: SHOPS[i % SHOPS.length]!,
  totalPaise: 18000 + ((i * 7919) % 260000),
  pay: (["paid", "cod_pending", "paid", "refunded"] as const)[i % 4]!,
  status: (["New", "Packed", "On the way", "Delivered"] as const)[i % 4]!,
  late: i % 6 === 2,
}));

function Block({ title, file, children }: { title: string; file: string; children: ReactNode }) {
  return (
    <section className="mb-8 min-w-0">
      <h2 className="text-h3 font-semibold">{title}</h2>
      <p className="font-mono mb-3 text-caption text-ink-3">{file}</p>
      {children}
    </section>
  );
}

export default async function ComponentGallery({ searchParams }: PageProps<"/dev/components">) {
  if (process.env.NODE_ENV === "production") notFound();
  const staff = await getStaff();
  const params = tableParams(await searchParams);
  const { sort, dir } = tableSort(params, ["total"]);
  const q = params.q?.toLowerCase();
  let list = ORDERS.filter(
    (o) =>
      (!q || `${o.no} ${o.customer} ${o.shop}`.toLowerCase().includes(q)) &&
      (!params.pay || o.pay === params.pay) &&
      (!params.late || o.late),
  );
  if (sort === "total")
    list = [...list].sort((a, b) => (a.totalPaise - b.totalPaise) * (dir === "asc" ? 1 : -1));
  const page = Math.max(1, Number(params.page) || 1);
  const pageRows = list.slice((page - 1) * 6, page * 6);

  // A real product photo, if there is one, to show MediaFrame with the media loader.
  let imageKey: string | null = null;
  try {
    const r = await (await userApi()).admin.products({ queue: "all", page: 1, pageSize: 10 });
    imageKey = r.items.find((p) => p.imageKey)?.imageKey ?? null;
  } catch {
    /* no products: the frames show their placeholder */
  }

  const rows: Row[] = pageRows.map((o) => ({
    id: o.id,
    href: "/dev/components",
    label: o.no,
    tone: o.late ? "warning" : undefined,
    cells: {
      no: <span className="font-medium text-ink">{o.no}</span>,
      customer: o.customer,
      shop: o.shop,
      total: money(o.totalPaise),
      pay: <PaymentChip status={o.pay} />,
      status: <Chip tone={o.status === "Delivered" ? "success" : "info"}>{o.status}</Chip>,
    },
  }));

  return (
    <>
      <PageHeader
        title={ta("admin.gallery.title")}
        description={ta("admin.gallery.desc")}
        meta={<HelpLink topic="the component gallery" />}
      />

      <Block title="DataTable" file="components/data-table.tsx">
        <DataTable
          id="demo-orders"
          caption="Demo orders"
          path="/dev/components"
          params={params}
          search={{ placeholder: "Order number, customer or shop" }}
          filters={[
            {
              type: "select",
              key: "pay",
              label: "Payment",
              options: [
                { value: "paid", label: "Paid" },
                { value: "cod_pending", label: "Cash due" },
                { value: "refunded", label: "Refunded" },
              ],
            },
            { type: "date-range", key: "date", label: "Date", fromKey: "from", toKey: "to" },
            { type: "toggle", key: "late", label: "Running late" },
          ]}
          columns={[
            { key: "no", header: "Order", primary: true },
            { key: "customer", header: "Customer" },
            { key: "shop", header: "Shop", hidden: true },
            { key: "total", header: "Total", numeric: true, sortable: true },
            { key: "pay", header: "Payment" },
            { key: "status", header: "Status" },
          ]}
          rows={rows}
          bulkActions={<DemoBulkActions />}
          pagination={{ page, pageSize: 6, total: list.length }}
          exportKind="orders"
          empty={{ title: "No orders yet", body: "Orders appear here the moment a customer pays." }}
        />
      </Block>

      <Block title="KpiRow / KpiTile" file="components/kpi.tsx">
        <KpiRow>
          <KpiTile
            label="Sales today"
            value="₹48,250"
            delta={{ now: 48250, before: 41000 }}
            period="last Friday"
            href="/dev/components"
          />
          <KpiTile
            label="Orders today"
            value="132"
            delta={{ now: 132, before: 140 }}
            period="last Friday"
          />
          <KpiTile
            label="Refunds this week"
            value="₹3,100"
            delta={{ now: 3100, before: 4200 }}
            period="last week"
            invert
          />
          <KpiTile
            label="Owed to sellers"
            value="₹1.24L"
            hint="Paid out on Monday"
            tone="warning"
          />
        </KpiRow>
      </Block>

      <Block title="StatusTimeline" file="components/status-timeline.tsx">
        <DetailSection>
          <div className="p-4">
            <StatusTimeline
              steps={[
                { label: "Placed", state: "done", at: "2026-12-24T04:32:00Z" },
                { label: "Accepted by shop", state: "done", at: "2026-12-24T04:35:00Z" },
                { label: "Packed", state: "current", note: "Shop is packing" },
                { label: "Out for delivery", state: "upcoming" },
                { label: "Delivered", state: "upcoming" },
              ]}
            />
          </div>
        </DetailSection>
      </Block>

      <Block title="MediaFrame" file="components/media-frame.tsx">
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          <div>
            <MediaFrame src={imageKey} alt="Product photo" ratio="1/1" />
            <p className="mt-1 text-caption text-ink-3">1/1 cover</p>
          </div>
          <div>
            <MediaFrame src={imageKey} alt="Product photo" ratio="4/3" fit="contain" zoomable />
            <p className="mt-1 text-caption text-ink-3">4/3 contain, zoom</p>
          </div>
          <div>
            <MediaFrame
              src={withBase("/apple-icon.png")}
              unoptimized
              alt="NEIKart icon"
              ratio="3/4"
              fit="contain"
              zoomable
            />
            <p className="mt-1 text-caption text-ink-3">KYC style (URL), zoom</p>
          </div>
          <div>
            <MediaFrame src={null} alt="" ratio="1/1" />
            <p className="mt-1 text-caption text-ink-3">No picture</p>
          </div>
          <div className="col-span-2 sm:col-span-4">
            <MediaFrame src={imageKey} alt="Banner" ratio="16/5" sizes="100vw" />
            <p className="mt-1 text-caption text-ink-3">Banner 16/5</p>
          </div>
        </div>
      </Block>

      <Block
        title="ConfirmDialog + UndoToast"
        file="components/confirm-dialog.tsx · components/undo-toast.tsx"
      >
        <div className="flex flex-col gap-3">
          <ConfirmDemo />
          <UndoDemo />
        </div>
      </Block>

      <Block title="SaveBar + FieldHint" file="components/save-bar.tsx · components/field-hint.tsx">
        <DetailSection>
          <SaveBarDemo />
          <FieldHint tone="error" className="mt-4">
            Example error: enter a number from 0 to 200.
          </FieldHint>
        </DetailSection>
      </Block>

      <Block
        title="Reveal, Facts, HelpLink"
        file="components/reveal.tsx · components/help-link.tsx"
      >
        <DetailSection
          title="Customer"
          action={<HelpLink article="pii" topic="personal data" label />}
        >
          <Facts
            items={[
              { label: "Name", value: "Mary Vaiphei" },
              { label: "Phone", value: <RevealDemo /> },
              { label: "Signed in as", value: staff.name },
              { label: "Your permissions", value: String(staff.permissions.length) },
            ]}
          />
        </DetailSection>
      </Block>

      <Block
        title="DetailLayout, Notes, History"
        file="components/detail-layout.tsx · components/notes.tsx"
      >
        <p className="text-body-sm text-ink-2">
          Whole-page layout: see the usage at the top of detail-layout.tsx (summary, actions on the
          right and a bottom sheet on phones, sections, side column, internal notes, history).
        </p>
      </Block>
    </>
  );
}
