import { ta, type AdminKey } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import {
  ArrowSquareOut,
  CheckCircle,
  Database,
  Gear,
  Warning,
  WarningCircle,
} from "@phosphor-icons/react/ssr";
import { cn } from "@toumun/ui-web";
import type {
  SystemFailure,
  SystemHealth,
  SystemProblem,
  SystemProviderId,
} from "@toumun/contracts";
import { HelpLink } from "@/components/help-link";
import { KpiRow, KpiTile } from "@/components/kpi";
import { FailureActions, SystemRefresh } from "@/components/system-actions";
import { Chip, Empty, Facts, PageHeader, Panel } from "@/components/ui";
import { ago, dateTime, time } from "@/lib/format";
import { routeTitle } from "@/lib/routes";
import { userApi } from "@/lib/session";
import { requirePermission } from "@/lib/staff";

export const metadata: Metadata = { title: routeTitle("system") };

/** Where each problem is explained on the page. */
const PROBLEM_ANCHOR: Record<SystemProblem, string> = {
  database_slow: "#api",
  worker_down: "#jobs",
  worker_unknown: "#jobs",
  queue_backlog: "#jobs",
  failed_jobs: "#failures",
  failed_exports: "#failures",
  failed_messages: "#failures",
  webhook_signature: "#webhooks",
  webhook_stuck: "#webhooks",
  backup_old: "#backup",
  backup_unknown: "#backup",
};

const JOB_NAMES: Record<string, AdminKey> = {
  "orders.expire-unpaid": "admin.system.jobs.name.orders.expire-unpaid",
  "orders.cancel-unaccepted": "admin.system.jobs.name.orders.cancel-unaccepted",
  "refunds.send": "admin.system.jobs.name.refunds.send",
  "delivery.report-late": "admin.system.jobs.name.delivery.report-late",
  "delivery.express-alerts": "admin.system.jobs.name.delivery.express-alerts",
  "notifications.send": "admin.system.jobs.name.notifications.send",
  "alerts.stock-and-price": "admin.system.jobs.name.alerts.stock-and-price",
  "alerts.low-stock": "admin.system.jobs.name.alerts.low-stock",
  "exports.build": "admin.system.jobs.name.exports.build",
  "approvals.expire": "admin.system.jobs.name.approvals.expire",
};
/** "Just now" → "just now" inside a sentence ("Last seen just now"). */
const agoIn = (iso: string) => {
  const a = ago(iso);
  return a.charAt(0).toLowerCase() + a.slice(1);
};

const jobName = (name: string) => (JOB_NAMES[name] ? ta(JOB_NAMES[name]) : name);

const runs = (cron: string | null) =>
  cron === "* * * * *"
    ? ta("admin.system.jobs.everyMinute")
    : cron
      ? cron
      : ta("admin.system.jobs.onDemand");

function uptime(s: number) {
  const m = Math.floor(s / 60);
  if (m < 60) return ta("admin.system.uptime.minutes", { count: m });
  const h = Math.floor(m / 60);
  if (h < 24) return ta("admin.system.uptime.hours", { hours: h, minutes: m % 60 });
  return ta("admin.system.uptime.days", { days: Math.floor(h / 24), hours: h % 24 });
}

function bytes(n: number | null) {
  if (n == null) return "—";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let v = n;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toLocaleString("en-IN", { maximumFractionDigits: v < 10 ? 1 : 0 })} ${units[i]}`;
}

const SOURCE_TONE = { job: "navy", export: "info", notification: "warning" } as const;

function failureWhat(f: SystemFailure) {
  return f.source === "job" ? jobName(f.ref) : f.source === "export" ? f.title : f.ref;
}

export default async function SystemPage() {
  await requirePermission("system.view");
  const api = await userApi();
  const [h, failures] = await Promise.all([
    api.admin.system.health({}),
    api.admin.system.failures({ limit: 50 }),
  ]);
  const failedTotal = h.failures.jobs + h.failures.exports + h.failures.notifications;
  const links = (
    [
      ["sentry", h.links.sentry, "admin.system.links.sentry"],
      ["grafana", h.links.grafana, "admin.system.links.grafana"],
      ["betterStack", h.links.betterStack, "admin.system.links.betterStack"],
    ] as const
  ).filter(([, url]) => url);

  return (
    <>
      <PageHeader
        title={routeTitle("system")}
        description={ta("admin.system.description")}
        meta={<HelpLink article="system-health" topic={ta("admin.system.help")} />}
        actions={
          <>
            <span className="text-caption text-ink-3">
              {ta("admin.system.checkedAt", { time: time(h.checkedAt) })}
            </span>
            <SystemRefresh />
          </>
        }
      />
      <p id="system-auto-refresh" className="sr-only">
        {ta("admin.system.autoRefresh")}
      </p>

      <Summary h={h} />

      <KpiRow className="mb-5">
        <KpiTile
          label={ta("admin.system.kpi.database")}
          icon={<Database size={14} aria-hidden />}
          value={ta("admin.system.kpi.databaseValue", { ms: h.api.dbLatencyMs })}
          hint={ta("admin.system.kpi.databaseHint")}
          tone={h.problems.includes("database_slow") ? "warning" : "neutral"}
          href="#api"
        />
        <KpiTile
          label={ta("admin.system.kpi.worker")}
          icon={<Gear size={14} aria-hidden />}
          value={
            !h.worker.installed
              ? ta("admin.system.kpi.workerNever")
              : h.worker.running
                ? ta("admin.system.kpi.workerRunning")
                : ta("admin.system.kpi.workerStopped")
          }
          hint={
            h.worker.lastSeenAt
              ? ta("admin.system.kpi.workerSeen", { when: agoIn(h.worker.lastSeenAt) })
              : undefined
          }
          tone={h.worker.running ? "success" : "danger"}
          href="#jobs"
        />
        <KpiTile
          label={ta("admin.system.kpi.failed")}
          icon={<WarningCircle size={14} aria-hidden />}
          value={failedTotal.toLocaleString("en-IN")}
          hint={ta("admin.system.kpi.failedHint")}
          tone={failedTotal ? "warning" : "neutral"}
          href="#failures"
        />
        <KpiTile
          label={ta("admin.system.kpi.backup")}
          value={h.backup.lastAt ? ago(h.backup.lastAt) : ta("admin.system.kpi.backupNone")}
          hint={h.backup.lastAt ? dateTime(h.backup.lastAt) : ta("admin.system.kpi.backupNoneHint")}
          tone={h.backup.lastAt && !h.problems.includes("backup_old") ? "neutral" : "warning"}
          href="#backup"
        />
      </KpiRow>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-5">
          <Jobs h={h} />
          <Failures items={failures.items} />
        </div>
        <div className="flex min-w-0 flex-col gap-5">
          <Providers h={h} />
          <Webhooks h={h} />
          <Backup h={h} />
          <Panel id="api" title={ta("admin.system.api.title")}>
            <Facts
              items={[
                {
                  label: ta("admin.system.api.dbLatency"),
                  value: ta("admin.system.kpi.databaseValue", { ms: h.api.dbLatencyMs }),
                },
                { label: ta("admin.system.api.uptime"), value: uptime(h.api.uptimeSeconds) },
                { label: ta("admin.system.api.environment"), value: h.api.environment },
                {
                  label: ta("admin.system.api.release"),
                  value: h.api.release ?? ta("admin.system.api.releaseNone"),
                },
                { label: ta("admin.system.api.node"), value: h.api.nodeVersion },
                { label: ta("admin.system.api.dbSize"), value: bytes(h.api.dbBytes) },
              ]}
            />
          </Panel>
          <Panel id="links" title={ta("admin.system.links.title")}>
            {links.length ? (
              <ul className="flex flex-col gap-1">
                {links.map(([id, url, label]) => (
                  <li key={id}>
                    <a
                      href={url!}
                      target="_blank"
                      rel="noreferrer"
                      className="-mx-2 inline-flex min-h-11 items-center gap-2 rounded-sm px-2 text-body-sm font-medium text-navy hover:bg-sunken hover:underline"
                    >
                      {ta(label)}
                      <ArrowSquareOut size={16} aria-hidden />
                      <span className="sr-only">{ta("admin.common.opensInNewTab")}</span>
                    </a>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-body-sm text-ink-2">{ta("admin.system.links.none")}</p>
            )}
          </Panel>
        </div>
      </div>
    </>
  );
}

function Summary({ h }: { h: SystemHealth }) {
  const ok = h.status === "ok";
  return (
    <section
      aria-labelledby="system-summary"
      className={cn(
        "mb-5 rounded-md border bg-surface px-4 py-3.5",
        ok ? "border-success/40" : "border-warning/50",
      )}
    >
      <h2
        id="system-summary"
        className={cn(
          "flex items-center gap-2 text-body font-semibold",
          ok ? "text-success" : "text-warning",
        )}
      >
        {ok ? (
          <CheckCircle size={20} weight="fill" aria-hidden />
        ) : (
          <Warning size={20} weight="fill" aria-hidden />
        )}
        {ok
          ? ta("admin.system.summary.ok")
          : ta("admin.system.summary.attention", { count: h.problems.length })}
      </h2>
      {ok ? (
        <p className="mt-1 text-body-sm text-ink-2">{ta("admin.system.summary.okBody")}</p>
      ) : (
        <ul className="mt-2 flex flex-col gap-1.5">
          {h.problems.map((p) => (
            <li key={p} className="flex flex-wrap items-baseline gap-x-2 text-body-sm text-ink">
              <span className="min-w-0 flex-1 basis-64">{ta(`admin.system.problem.${p}`)}</span>
              <a
                href={PROBLEM_ANCHOR[p]}
                className="text-caption font-medium text-navy underline-offset-2 hover:underline"
              >
                {ta("admin.system.problem.see")}
              </a>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Jobs({ h }: { h: SystemHealth }) {
  const q = h.worker.queues;
  return (
    <Panel id="jobs" title={ta("admin.system.jobs.title")} bodyClassName="p-0">
      <p className="border-b border-line px-4 py-3 text-body-sm text-ink-2">
        {ta("admin.system.jobs.intro")}
      </p>
      {q.length === 0 ? (
        <Empty title={ta("admin.system.jobs.empty")} body={ta("admin.system.jobs.emptyBody")} />
      ) : (
        <>
          {/* Phones: one card per job. */}
          <ul className="divide-y divide-line md:hidden">
            {q.map((j) => (
              <li key={j.name} className="px-4 py-3">
                <p className="flex items-start justify-between gap-3">
                  <span className="min-w-0">
                    <span className="block text-body-sm font-medium break-words">
                      {jobName(j.name)}
                    </span>
                    <span className="block text-caption text-ink-3">{runs(j.cron)}</span>
                  </span>
                  {j.failed ? (
                    <Chip tone="danger">
                      {ta("admin.system.jobs.col.failed")}: {j.failed}
                    </Chip>
                  ) : null}
                </p>
                <dl className="mt-2 grid grid-cols-3 gap-2 text-caption">
                  <div>
                    <dt className="text-ink-3">{ta("admin.system.jobs.col.waiting")}</dt>
                    <dd className="num text-ink">{j.waiting}</dd>
                  </div>
                  <div>
                    <dt className="text-ink-3">{ta("admin.system.jobs.col.running")}</dt>
                    <dd className="num text-ink">{j.active}</dd>
                  </div>
                  <div>
                    <dt className="text-ink-3">{ta("admin.system.jobs.col.last")}</dt>
                    <dd className="text-ink">
                      {j.lastCompletedAt ? ago(j.lastCompletedAt) : ta("admin.system.jobs.never")}
                    </dd>
                  </div>
                </dl>
              </li>
            ))}
          </ul>
          <div className="overflow-x-auto max-md:hidden">
            <table className="w-full text-body-sm">
              <caption className="sr-only">{ta("admin.system.jobs.title")}</caption>
              <thead className="bg-head text-left text-caption text-ink-3">
                <tr className="border-b border-line">
                  <th scope="col" className="px-4 py-2.5 font-medium">
                    {ta("admin.system.jobs.col.job")}
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-right font-medium">
                    {ta("admin.system.jobs.col.waiting")}
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-right font-medium">
                    {ta("admin.system.jobs.col.running")}
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-right font-medium">
                    {ta("admin.system.jobs.col.failed")}
                  </th>
                  <th scope="col" className="px-4 py-2.5 text-right font-medium">
                    {ta("admin.system.jobs.col.last")}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {q.map((j) => (
                  <tr key={j.name}>
                    <th scope="row" className="font-normal px-4 py-2.5 text-left">
                      <span className="block font-medium text-ink">{jobName(j.name)}</span>
                      <span className="block text-caption text-ink-3">
                        {runs(j.cron)} · <span className="font-mono">{j.name}</span>
                      </span>
                    </th>
                    <td className="num px-3 py-2.5 text-right">{j.waiting}</td>
                    <td className="num px-3 py-2.5 text-right">{j.active}</td>
                    <td
                      className={cn(
                        "num px-3 py-2.5 text-right",
                        j.failed ? "font-semibold text-danger" : "",
                      )}
                    >
                      {j.failed}
                    </td>
                    <td className="px-4 py-2.5 text-right whitespace-nowrap text-ink-2">
                      {j.lastCompletedAt ? ago(j.lastCompletedAt) : ta("admin.system.jobs.never")}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Panel>
  );
}

function Failures({ items }: { items: SystemFailure[] }) {
  return (
    <Panel id="failures" title={ta("admin.system.failures.title")} bodyClassName="p-0">
      <p className="border-b border-line px-4 py-3 text-body-sm text-ink-2">
        {ta("admin.system.failures.intro")}
      </p>
      {items.length === 0 ? (
        <Empty
          icon={<CheckCircle size={40} aria-hidden />}
          title={ta("admin.system.failures.empty")}
          body={ta("admin.system.failures.emptyBody")}
        />
      ) : (
        <>
          <ul className="divide-y divide-line">
            {items.map((f) => (
              <li
                key={`${f.source}:${f.id}`}
                className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center"
              >
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2">
                    <Chip tone={SOURCE_TONE[f.source]}>
                      {ta(`admin.system.failures.source.${f.source}`)}
                    </Chip>
                    <span className="min-w-0 text-body-sm font-medium break-words">
                      {failureWhat(f)}
                    </span>
                  </p>
                  <p className="mt-1 text-caption break-words text-ink-2">
                    {f.error ?? ta("admin.system.failures.noError")}
                  </p>
                  <p className="mt-0.5 text-caption text-ink-3">
                    {dateTime(f.failedAt)}
                    {f.attempts != null
                      ? ` · ${ta("admin.system.failures.attempts", { count: f.attempts })}`
                      : ""}
                  </p>
                </div>
                <FailureActions source={f.source} id={f.id} what={failureWhat(f)} />
              </li>
            ))}
          </ul>
          {items.length >= 50 ? (
            <p className="border-t border-line px-4 py-2.5 text-caption text-ink-3">
              {ta("admin.system.failures.more", { count: items.length })}
            </p>
          ) : null}
        </>
      )}
    </Panel>
  );
}

const PROVIDER_KEYS: Record<SystemProviderId, [AdminKey, AdminKey]> = {
  payments: ["admin.system.provider.payments", "admin.system.provider.payments.fallback"],
  payouts: ["admin.system.provider.payouts", "admin.system.provider.payouts.fallback"],
  sms: ["admin.system.provider.sms", "admin.system.provider.sms.fallback"],
  email: ["admin.system.provider.email", "admin.system.provider.email.fallback"],
  whatsapp: ["admin.system.provider.whatsapp", "admin.system.provider.whatsapp.fallback"],
  push: ["admin.system.provider.push", "admin.system.provider.push.fallback"],
  storage: ["admin.system.provider.storage", "admin.system.provider.storage.fallback"],
  errors: ["admin.system.provider.errors", "admin.system.provider.errors.fallback"],
  heartbeat: ["admin.system.provider.heartbeat", "admin.system.provider.heartbeat.fallback"],
};

function Providers({ h }: { h: SystemHealth }) {
  return (
    <Panel id="providers" title={ta("admin.system.providers.title")} bodyClassName="p-0">
      <p className="border-b border-line px-4 py-3 text-body-sm text-ink-2">
        {ta("admin.system.providers.intro")}
      </p>
      <ul className="divide-y divide-line">
        {h.providers.map((p) => {
          const [name, fallback] = PROVIDER_KEYS[p.id];
          return (
            <li key={p.id} className="px-4 py-3">
              <p className="flex items-start justify-between gap-3">
                <span className="min-w-0 text-body-sm font-medium break-words">{ta(name)}</span>
                <Chip tone={p.configured ? "success" : "neutral"}>
                  {p.configured
                    ? ta("admin.system.providers.live")
                    : ta("admin.system.providers.fallback")}
                </Chip>
              </p>
              {!p.configured ? (
                <p className="mt-0.5 text-caption text-ink-3">{ta(fallback)}</p>
              ) : null}
              {p.sent24h != null ? (
                <p className="mt-0.5 text-caption text-ink-2">
                  {ta("admin.system.providers.usage", {
                    sent: p.sent24h,
                    failed: p.failed24h ?? 0,
                  })}
                </p>
              ) : null}
              {p.lastSuccessAt || p.lastFailureAt ? (
                <p className="mt-0.5 flex flex-wrap gap-x-3 text-caption text-ink-3">
                  {p.lastSuccessAt ? (
                    <span>
                      {ta("admin.system.providers.lastOk", { when: agoIn(p.lastSuccessAt) })}
                    </span>
                  ) : null}
                  {p.lastFailureAt ? (
                    <span className="text-danger">
                      {ta("admin.system.providers.lastFail", { when: agoIn(p.lastFailureAt) })}
                    </span>
                  ) : null}
                </p>
              ) : null}
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}

function Webhooks({ h }: { h: SystemHealth }) {
  const w = h.webhooks;
  const never = ta("admin.system.webhooks.never");
  return (
    <Panel id="webhooks" title={ta("admin.system.webhooks.title")}>
      <p className="mb-4 text-body-sm text-ink-2">{ta("admin.system.webhooks.intro")}</p>
      <Facts
        items={[
          {
            label: ta("admin.system.webhooks.received"),
            value: <span className="num">{w.received24h}</span>,
          },
          {
            label: ta("admin.system.webhooks.refused"),
            value: (
              <span className={cn("num", w.badSignature24h ? "font-semibold text-danger" : "")}>
                {w.badSignature24h}
              </span>
            ),
          },
          {
            label: ta("admin.system.webhooks.stuck"),
            value: (
              <span className={cn("num", w.stuck ? "font-semibold text-warning" : "")}>
                {w.stuck}
              </span>
            ),
          },
          {
            label: ta("admin.system.webhooks.last"),
            value: w.lastReceivedAt ? ago(w.lastReceivedAt) : never,
          },
          ...(w.lastBadSignatureAt
            ? [{ label: ta("admin.system.webhooks.lastRefused"), value: ago(w.lastBadSignatureAt) }]
            : []),
        ]}
      />
      {w.byProvider.length ? (
        <ul className="mt-4 flex flex-col gap-1 border-t border-line pt-3 text-caption text-ink-3">
          {w.byProvider.map((p) => (
            <li key={p.provider}>
              {ta("admin.system.webhooks.byProvider", {
                provider: p.provider,
                count: p.received24h,
                when: p.lastAt ? agoIn(p.lastAt) : never,
              })}
            </li>
          ))}
        </ul>
      ) : null}
    </Panel>
  );
}

function Backup({ h }: { h: SystemHealth }) {
  const b = h.backup;
  return (
    <Panel id="backup" title={ta("admin.system.backup.title")}>
      {b.lastAt ? (
        <>
          <p className="text-body-sm font-medium text-ink">
            {ta("admin.system.backup.last", { when: dateTime(b.lastAt) })}
          </p>
          {b.location ? (
            <p className="mt-0.5 text-caption break-words text-ink-3">
              {ta("admin.system.backup.where", { location: b.location })}
            </p>
          ) : null}
          {b.source === "env" ? (
            <p className="mt-0.5 text-caption text-ink-3">{ta("admin.system.backup.fromEnv")}</p>
          ) : null}
        </>
      ) : (
        <>
          <p className="text-body-sm text-ink">{ta("admin.system.backup.none")}</p>
          <p className="mt-1.5 text-caption text-ink-3">{ta("admin.system.backup.how")}</p>
        </>
      )}
      {h.links.backup ? (
        <a
          href={h.links.backup}
          target="_blank"
          rel="noreferrer"
          className="-mx-2 mt-2 inline-flex min-h-11 items-center gap-2 rounded-sm px-2 text-body-sm font-medium text-navy hover:bg-sunken hover:underline"
        >
          {ta("admin.system.backup.open")}
          <ArrowSquareOut size={16} aria-hidden />
          <span className="sr-only">{ta("admin.common.opensInNewTab")}</span>
        </a>
      ) : null}
    </Panel>
  );
}
