import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { SelvedgeStripe } from "@toumun/ui-web";
import { DutyToggle } from "@/components/duty-toggle";
import { LiveRefresh } from "@/components/live-refresh";
import { RiderJobCard } from "@/components/rider-job";
import { SignOutButton } from "@/components/sign-out";
import { Wordmark } from "@/components/wordmark";
import type { RiderJob } from "@toumun/contracts";
import { ts } from "@toumun/i18n/seller";
import { money } from "@/lib/format";
import { getMe, userApi } from "@/lib/session";

export const metadata: Metadata = { title: ts("seller.rider.deliveries") };

const clock = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});

/** What the rider does at this job's next stop, for the route list (R1). */
function stopText(j: RiderJob): string {
  if (j.nextStop === "pickup") return ts("seller.rider.pickUpAt", { name: j.pickup.name });
  if (j.kind === "delivery") return ts("seller.rider.deliverToName", { name: j.drop.name });
  if (j.kind === "return") return ts("seller.rider.handReturnTo", { name: j.drop.name });
  return ts("seller.rider.takeBackTo", { name: j.drop.name });
}

export default async function RiderPage() {
  const me = await getMe();
  if (!me) redirect("/signin?next=/rider");
  if (!me.roles.some((r) => r === "rider" || r === "admin" || r === "superadmin")) redirect("/");
  const jobs = await (await userApi()).rider.jobs({});
  return (
    <div className="flex min-h-dvh flex-col">
      <LiveRefresh seconds={15} />
      <SelvedgeStripe />
      <header className="sticky top-0 z-30 border-b border-line bg-surface">
        <div className="max-w-2xl mx-auto flex h-16 items-center gap-3 px-4">
          <Wordmark hub={false} />
          <span className="border-l border-line pl-2.5">
            <span className="block text-body-sm leading-5 font-semibold text-ink">
              {ts("seller.rider.deliveries")}
            </span>
            <span className="block text-caption leading-4 text-ink-3">{me.name}</span>
          </span>
          <span className="ml-auto">
            <SignOutButton />
          </span>
        </div>
      </header>
      <main id="main" className="max-w-2xl mx-auto w-full flex-1 px-4 py-6">
        <DutyToggle onDuty={jobs.onDuty} termsAccepted={jobs.termsAccepted} />
        <dl className="mt-3 grid grid-cols-2 gap-3">
          <div className="rounded-md border border-line bg-surface p-4">
            <dt className="text-body-sm text-ink-2">{ts("seller.rider.deliveredToday")}</dt>
            <dd className="mt-1 text-h1 font-semibold text-ink tabular-nums">
              {jobs.deliveredToday}
            </dd>
          </div>
          <div className="rounded-md border border-line bg-surface p-4">
            <dt className="text-body-sm text-ink-2">{ts("seller.rider.cashInHand")}</dt>
            <dd className="mt-1 text-h1 font-semibold text-ink tabular-nums">
              {money(jobs.cashInHandPaise)}
            </dd>
          </div>
        </dl>
        <section aria-labelledby="mine" className="mt-8">
          <h2 id="mine" className="text-h2 font-semibold text-ink">
            {ts("seller.rider.withYou")}
          </h2>
          {jobs.mine.length === 0 ? (
            <p className="mt-3 text-body-sm text-ink-2">
              {ts("seller.rider.nothingWithYou")}
            </p>
          ) : (
            <>
              <p className="mt-1 text-body-sm text-ink-2">
                {ts("seller.rider.routeOrder")}
              </p>
              <ol className="mt-3 flex flex-col gap-3">
                {jobs.mine.map((j, i) => (
                  <li key={`${j.kind}-${j.sellerOrderId}`}>
                    <p className="mb-1.5 flex items-center gap-2 text-caption font-medium text-ink-2">
                      <span className="inline-flex size-5 items-center justify-center rounded-full bg-navy text-micro font-semibold text-white tabular-nums">
                        {i + 1}
                      </span>
                      <span className="sr-only">{ts("seller.rider.stopNumber", { n: i + 1 })}</span>
                      {stopText(j)}
                    </p>
                    <RiderJobCard job={j} mine />
                  </li>
                ))}
              </ol>
            </>
          )}
        </section>
        <section aria-labelledby="cash-today" className="mt-8">
          <div className="flex items-baseline justify-between gap-3">
            <h2 id="cash-today" className="text-h2 font-semibold text-ink">
              {ts("seller.rider.todaysCash")}
            </h2>
            <p className="text-body-sm text-ink-2">
              {ts("seller.rider.collectedToday")}{" "}
              <span className="text-h3 font-semibold text-ink tabular-nums">
                {money(jobs.cashToday.totalPaise)}
              </span>
            </p>
          </div>
          {/* "Cash in hand" above counts every undeposited collection, so say where the difference comes from. */}
          {jobs.cashInHandPaise > jobs.cashToday.totalPaise ? (
            <p className="mt-1 text-body-sm text-ink-2">
              {ts("seller.rider.earlierCash", {
                amount: money(jobs.cashInHandPaise - jobs.cashToday.totalPaise),
              })}
            </p>
          ) : null}
          {jobs.cashToday.items.length === 0 ? (
            <p className="mt-3 rounded-md border border-line bg-surface px-5 py-6 text-center text-body-sm text-ink-2">
              {ts("seller.rider.noCashToday")}
            </p>
          ) : (
            <div className="mt-3 overflow-hidden rounded-md border border-line bg-surface">
              <table className="w-full text-body-sm">
                <caption className="sr-only">
                  {ts("seller.rider.cashCaption")}
                </caption>
                <thead className="bg-canvas text-caption text-ink-2">
                  <tr>
                    <th scope="col" className="px-4 py-2 text-left font-medium">
                      {ts("seller.rider.colOrder")}
                    </th>
                    <th scope="col" className="px-4 py-2 text-left font-medium">
                      {ts("seller.rider.colTime")}
                    </th>
                    <th scope="col" className="px-4 py-2 text-right font-medium">
                      {ts("seller.rider.colAmount")}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {jobs.cashToday.items.map((c) => (
                    <tr key={c.sellerOrderId}>
                      <td className="px-4 py-2.5 font-medium text-ink tabular-nums">
                        {c.subOrderNo}
                      </td>
                      <td className="px-4 py-2.5 text-ink-2 tabular-nums">
                        {clock.format(new Date(c.collectedAt)).toLowerCase()}
                      </td>
                      <td className="px-4 py-2.5 text-right text-ink tabular-nums">
                        {money(c.amountPaise)}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="border-t border-line bg-canvas">
                  <tr>
                    <th
                      scope="row"
                      colSpan={2}
                      className="px-4 py-2.5 text-left font-semibold text-ink"
                    >
                      {ts("seller.rider.totalToHandOver", { count: jobs.cashToday.items.length })}
                    </th>
                    <td className="px-4 py-2.5 text-right font-semibold text-ink tabular-nums">
                      {money(jobs.cashToday.totalPaise)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </section>
        {jobs.availableReturns.length ? (
          <section aria-labelledby="returns" className="mt-8">
            <h2 id="returns" className="text-h2 font-semibold text-ink">
              {ts("seller.rider.returnsToCollect")}
            </h2>
            <ul className="mt-3 flex flex-col gap-3">
              {jobs.availableReturns.map((j) => (
                <li key={`r-${j.sellerOrderId}`}>
                  <RiderJobCard job={j} mine={false} />
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        <section aria-labelledby="available" className="mt-8">
          <h2 id="available" className="text-h2 font-semibold text-ink">
            {ts("seller.rider.openJobs")}
          </h2>
          {jobs.available.length === 0 ? (
            <p className="mt-3 rounded-md border border-line bg-surface px-5 py-10 text-center text-body-sm text-ink-2">
              {ts("seller.rider.noJobsWeb")}
            </p>
          ) : (
            <ul className="mt-3 flex flex-col gap-3">
              {jobs.available.map((j) => (
                <li key={j.sellerOrderId}>
                  <RiderJobCard job={j} mine={false} />
                </li>
              ))}
            </ul>
          )}
        </section>
      </main>
    </div>
  );
}
