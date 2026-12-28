import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import Link from "next/link";
import { Motorcycle } from "@phosphor-icons/react/ssr";
import { buttonClass } from "@toumun/ui-web";
import { Chip, Empty, Monogram, PageHeader, rowClass, Table } from "@/components/ui";
import { ago, money, phone } from "@/lib/format";
import { userApi } from "@/lib/session";

export const metadata: Metadata = { title: ta("admin.nav.riders") };

export default async function RidersPage() {
  const riders = await (await userApi()).admin.riders({});
  const onDuty = riders.filter((r) => r.onDuty).length;
  const cash = riders.reduce((a, r) => a + r.cashInHandPaise, 0);
  const today = riders.reduce((a, r) => a + r.deliveredToday, 0);
  return (
    <>
      <PageHeader
        title={ta("admin.nav.riders")}
        description={ta("admin.riders.description")}
        crumbs={[{ label: ta("admin.route.delivery.title"), href: "/delivery" }]}
        actions={
          <Link href="/delivery#riders" className={buttonClass({ variant: "secondary" })}>
            {ta("admin.delivery.riders.manage")}
          </Link>
        }
      />
      <div className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-3">
        {[
          [
            ta("admin.riders.onDutyNow"),
            ta("admin.riders.ofTotal", { n: onDuty, total: riders.length }),
          ],
          [ta("admin.riders.deliveredToday"), String(today)],
          [ta("admin.riders.cashWithRiders"), money(cash)],
        ].map(([l, v]) => (
          // Phones: the cash amount gets the full width so long sums fit.
          <div
            key={l}
            className="rounded-md border border-line bg-surface px-4 py-3 last:max-sm:col-span-2"
          >
            <p className="text-caption text-ink-3">{l}</p>
            <p className="num mt-0.5 text-h2 font-semibold">{v}</p>
          </div>
        ))}
      </div>
      <div className="rounded-md border border-line bg-surface">
        {riders.length === 0 ? (
          <Empty
            icon={<Motorcycle size={40} aria-hidden />}
            title={ta("admin.riders.empty")}
            body={ta("admin.riders.emptyBody")}
          />
        ) : (
          <Table
            caption={ta("admin.nav.riders")}
            head={
              <>
                <th scope="col">{ta("admin.riders.assign.rider")}</th>
                <th scope="col">{ta("admin.orders.col.status")}</th>
                <th scope="col" className="text-right">
                  {ta("admin.riders.col.activeJobs")}
                </th>
                <th scope="col" className="text-right">
                  {ta("admin.riders.deliveredToday")}
                </th>
                <th scope="col" className="text-right max-md:hidden">
                  {ta("admin.riders.col.allTime")}
                </th>
                <th scope="col" className="text-right">
                  {ta("admin.riders.col.cashInHand")}
                </th>
              </>
            }
          >
            {riders.map((r) => (
              <tr key={r.id} className={rowClass}>
                <td>
                  <div className="flex items-center gap-3">
                    <Monogram name={r.name} />
                    <div>
                      <p className="font-medium">{r.name}</p>
                      <p className="num text-caption text-ink-3">{phone(r.phone)}</p>
                    </div>
                  </div>
                </td>
                <td>
                  <Chip tone={r.onDuty ? "success" : "neutral"}>
                    {r.onDuty ? ta("admin.riders.onDuty") : ta("admin.riders.offDuty")}
                  </Chip>
                  {r.lastSeenAt ? (
                    <p className="mt-0.5 text-caption text-ink-3">
                      {ta("admin.riders.changed", { ago: ago(r.lastSeenAt) })}
                    </p>
                  ) : null}
                </td>
                <td className="num text-right">{r.activeJobs}</td>
                <td className="num text-right">{r.deliveredToday}</td>
                <td className="num text-right max-md:hidden">{r.deliveredTotal}</td>
                <td
                  className={`num text-right ${r.cashInHandPaise ? "font-medium" : "text-ink-3"}`}
                >
                  {money(r.cashInHandPaise)}
                </td>
              </tr>
            ))}
          </Table>
        )}
      </div>
    </>
  );
}
