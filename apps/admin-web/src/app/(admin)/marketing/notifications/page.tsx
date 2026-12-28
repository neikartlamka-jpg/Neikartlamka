import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import { CheckCircle, ClockCountdown, Megaphone, WarningCircle } from "@phosphor-icons/react/ssr";
import {
  BROADCAST_STATUS_LIST,
  NOTIFY_LOG_STATUSES,
  NOTIFY_TEMPLATE_CHANNELS,
  type BroadcastRow,
  type NotifyLogRow,
} from "@toumun/contracts";
import type { Tone } from "@toumun/ui-web";
import { DataTable, tableParams, type Row } from "@/components/data-table";
import { HelpLink } from "@/components/help-link";
import { KpiRow, KpiTile } from "@/components/kpi";
import { CancelBroadcast, BroadcastComposer } from "@/components/notifications-broadcasts";
import { MessageTemplates } from "@/components/notifications-messages";
import {
  ExtraEmailsForm,
  SaleAlertsPanel,
  WhatsAppSwitch,
} from "@/components/notifications-sale-alerts";
import { channelName } from "@/components/notifications-copy";
import { PushAlerts } from "@/components/push-alerts";
import { SmsSafetyPanel } from "@/components/sms-safety";
import { Chip, Empty, FilterTabs, PageHeader, Panel, rowClass, Table } from "@/components/ui";
import { dateTime } from "@/lib/format";
import { routeHeader } from "@/lib/routes";
import { userApi } from "@/lib/session";

export const metadata: Metadata = { title: ta("admin.route.notifications.title") };

const TABS = ["alerts", "messages", "broadcasts", "log"] as const;
type Tab = (typeof TABS)[number];
const PATH = "/marketing/notifications";

const BROADCAST_TONE: Record<BroadcastRow["status"], Tone> = {
  draft: "neutral",
  scheduled: "info",
  sending: "navy",
  sent: "success",
  cancelled: "neutral",
  failed: "danger",
};
const LOG_TONE: Record<NotifyLogRow["status"], Tone> = {
  queued: "info",
  sent: "success",
  failed: "danger",
  skipped: "neutral",
};

async function AlertsTab() {
  const api = (await userApi()).admin;
  const [state, push, sms] = await Promise.all([api.saleAlerts.get({}), api.webPushKey({}), api.smsSafety.get({})]);
  return (
    <div className="flex flex-col gap-5">
      <SaleAlertsPanel state={state} />
      <div className="grid gap-5 lg:grid-cols-2">
        <Panel id="extra-emails" title={ta("admin.saleAlerts.extraTitle")}>
          <p className="mb-4 text-body-sm text-ink-2">{ta("admin.saleAlerts.extraIntro")}</p>
          <ExtraEmailsForm emails={state.extraEmails} serverEmails={state.serverEmails} />
        </Panel>
        <div className="flex flex-col gap-5">
          <Panel id="browser" title={ta("admin.saleAlerts.browserTitle")}>
            {push.publicKey ? (
              <PushAlerts publicKey={push.publicKey} />
            ) : (
              <p className="text-body-sm text-ink-2">{ta("admin.saleAlerts.browserNotReady")}</p>
            )}
          </Panel>
          <Panel id="whatsapp" title={ta("admin.saleAlerts.whatsappTitle")}>
            <WhatsAppSwitch enabled={state.whatsapp.enabled} connected={state.whatsapp.connected} />
          </Panel>
        </div>
      </div>
      <Panel id="sms-safety" title={ta("admin.smsSafety.title")}>
        <p className="mb-4 text-body-sm text-ink-2">{ta("admin.smsSafety.intro")}</p>
        <SmsSafetyPanel state={sms} />
      </Panel>
    </div>
  );
}

async function MessagesTab({ event }: { event?: string }) {
  const t = await (await userApi()).admin.notifications.templates({});
  return <MessageTemplates events={t.events} rows={t.rows} initialCode={event} />;
}

async function BroadcastsTab({ status }: { status?: string }) {
  const s = BROADCAST_STATUS_LIST.find((x) => x === status);
  const r = await (await userApi()).admin.notifications.broadcasts({ status: s });
  const scheduled = r.items.filter(
    (b) => b.status === "scheduled" || b.status === "sending",
  ).length;
  const reached = r.items.reduce((n, b) => n + b.recipientCount, 0);
  return (
    <div className="flex flex-col gap-5">
      <KpiRow>
        <KpiTile
          label={ta("admin.notifications.broadcast.kpi.today")}
          value={`${r.limits.usedToday} / ${r.limits.perDay}`}
          hint={ta("admin.notifications.broadcast.kpi.todayHint")}
          icon={<Megaphone size={14} aria-hidden />}
        />
        <KpiTile
          label={ta("admin.notifications.broadcast.kpi.scheduled")}
          value={scheduled.toLocaleString("en-IN")}
          icon={<ClockCountdown size={14} aria-hidden />}
        />
        <KpiTile
          label={ta("admin.notifications.broadcast.kpi.reached")}
          value={reached.toLocaleString("en-IN")}
          hint={ta("admin.notifications.broadcast.kpi.reachedHint")}
          icon={<CheckCircle size={14} aria-hidden />}
        />
      </KpiRow>
      <div>
        <BroadcastComposer
          localities={r.localities}
          limits={r.limits}
          startOpen={r.items.length === 0}
        />
      </div>
      <Panel
        title={ta("admin.notifications.broadcast.listTitle")}
        id="broadcast-list"
        bodyClassName="p-0"
      >
        {r.items.length === 0 ? (
          <Empty
            title={ta("admin.notifications.broadcast.emptyTitle")}
            body={ta("admin.notifications.broadcast.emptyBody")}
          />
        ) : (
          <Table
            caption={ta("admin.notifications.broadcast.listTitle")}
            head={
              <>
                <th scope="col">{ta("admin.notifications.broadcast.col.message")}</th>
                <th scope="col" className="max-lg:hidden">
                  {ta("admin.notifications.broadcast.col.who")}
                </th>
                <th scope="col">{ta("admin.notifications.broadcast.col.status")}</th>
                <th scope="col" className="text-right">
                  {ta("admin.notifications.broadcast.col.reached")}
                </th>
                <th scope="col">
                  <span className="sr-only">{ta("admin.notifications.broadcast.col.actions")}</span>
                </th>
              </>
            }
          >
            {r.items.map((b) => (
              <tr key={b.id} className={rowClass}>
                <td className="max-w-80 min-w-48">
                  <p className="font-medium break-words text-ink">{b.title}</p>
                  <p className="line-clamp-2 text-caption break-words text-ink-3">{b.body}</p>
                  <p className="mt-0.5 text-caption text-ink-3">
                    {b.channels.map(channelName).join(" + ")}
                    {b.createdBy
                      ? ` · ${ta("admin.notifications.broadcast.by", { name: b.createdBy })}`
                      : ""}
                  </p>
                </td>
                <td className="max-w-64 text-caption text-ink-2 max-lg:hidden">{b.segmentLabel}</td>
                <td>
                  <Chip tone={BROADCAST_TONE[b.status]}>
                    {ta(`admin.notifications.broadcast.status.${b.status}`)}
                  </Chip>
                  <p className="mt-1 text-caption whitespace-nowrap text-ink-3">
                    {b.finishedAt
                      ? dateTime(b.finishedAt)
                      : b.scheduledAt
                        ? ta("admin.notifications.broadcast.at", { time: dateTime(b.scheduledAt) })
                        : dateTime(b.createdAt)}
                  </p>
                </td>
                <td className="text-right">
                  <span className="num font-medium">
                    {b.recipientCount.toLocaleString("en-IN")}
                  </span>
                  {b.failedCount ? (
                    <p className="num text-caption text-danger">
                      {ta("admin.notifications.broadcast.failed", { count: b.failedCount })}
                    </p>
                  ) : null}
                </td>
                <td className="text-right">
                  {b.status === "scheduled" || b.status === "sending" ? (
                    <CancelBroadcast id={b.id} title={b.title} />
                  ) : null}
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Panel>
    </div>
  );
}

async function LogTab({ params }: { params: Record<string, string | undefined> }) {
  const channel = NOTIFY_TEMPLATE_CHANNELS.find((c) => c === params.channel);
  const status = NOTIFY_LOG_STATUSES.find((s) => s === params.status);
  const api = (await userApi()).admin.notifications;
  const [r, t] = await Promise.all([
    api.log({
      channel,
      status,
      code: params.event?.slice(0, 60) || undefined,
      cursor: params.cursor?.slice(0, 80),
      limit: 50,
    }),
    api.templates({}),
  ]);
  const rows: Row[] = r.items.map((x) => ({
    id: x.id,
    label: `${x.label} ${channelName(x.channel)}`,
    tone: x.status === "failed" ? "danger" : undefined,
    cells: {
      time: <span className="num whitespace-nowrap">{dateTime(x.createdAt)}</span>,
      event: <span className="font-medium text-ink">{x.label}</span>,
      channel: channelName(x.channel),
      to: <span className="text-ink-2">{x.recipient}</span>,
      status: (
        <span className="flex flex-col items-start gap-0.5">
          <Chip tone={LOG_TONE[x.status]}>{ta(`admin.notifications.log.status.${x.status}`)}</Chip>
          {x.deliveryStatus && x.deliveryStatus !== x.status ? (
            <span className="text-caption text-ink-3">
              {ta("admin.notifications.log.receipt", { status: x.deliveryStatus })}
            </span>
          ) : null}
        </span>
      ),
      provider: x.providerMessageId ? (
        <span
          className="font-mono block max-w-48 truncate text-caption text-ink-2"
          title={x.providerMessageId}
        >
          {x.providerMessageId}
        </span>
      ) : (
        <span className="text-ink-3">—</span>
      ),
    },
  }));
  const events = [
    ...t.events.map((e) => ({ value: e.code, label: e.label })),
    { value: "broadcast", label: ta("admin.notifications.log.broadcast") },
    { value: "admin.test", label: ta("admin.notifications.log.test") },
    { value: "admin.sale_digest", label: ta("admin.notifications.log.digest") },
  ];
  return (
    <div className="flex flex-col gap-5">
      <KpiRow>
        <KpiTile
          label={ta("admin.notifications.log.kpi.sent")}
          value={r.summary.sent.toLocaleString("en-IN")}
          hint={ta("admin.notifications.log.kpi.window")}
        />
        <KpiTile
          label={ta("admin.notifications.log.kpi.failed")}
          value={r.summary.failed.toLocaleString("en-IN")}
          tone={r.summary.failed ? "danger" : "neutral"}
          hint={ta("admin.notifications.log.kpi.window")}
          icon={r.summary.failed ? <WarningCircle size={14} aria-hidden /> : undefined}
        />
        <KpiTile
          label={ta("admin.notifications.log.kpi.queued")}
          value={r.summary.queued.toLocaleString("en-IN")}
          hint={ta("admin.notifications.log.kpi.queuedHint")}
        />
        <KpiTile
          label={ta("admin.notifications.log.kpi.skipped")}
          value={r.summary.skipped.toLocaleString("en-IN")}
          hint={ta("admin.notifications.log.kpi.skippedHint")}
        />
      </KpiRow>
      <div className="rounded-md border border-line bg-surface">
        <DataTable
          id="notification-log"
          caption={ta("admin.notifications.log.caption")}
          path={PATH}
          params={params}
          views={false}
          filters={[
            {
              type: "select",
              key: "channel",
              label: ta("admin.notifications.log.filter.channel"),
              options: NOTIFY_TEMPLATE_CHANNELS.map((c) => ({ value: c, label: channelName(c) })),
            },
            {
              type: "select",
              key: "status",
              label: ta("admin.notifications.log.filter.status"),
              options: NOTIFY_LOG_STATUSES.map((s) => ({
                value: s,
                label: ta(`admin.notifications.log.status.${s}`),
              })),
            },
            {
              type: "select",
              key: "event",
              label: ta("admin.notifications.log.filter.event"),
              options: events,
            },
          ]}
          columns={[
            { key: "time", header: ta("admin.notifications.log.col.time"), width: "11rem" },
            { key: "event", header: ta("admin.notifications.log.col.event"), primary: true },
            { key: "channel", header: ta("admin.notifications.log.col.channel") },
            { key: "to", header: ta("admin.notifications.log.col.to") },
            { key: "status", header: ta("admin.notifications.log.col.status") },
            { key: "provider", header: ta("admin.notifications.log.col.provider"), hidden: false },
          ]}
          rows={rows}
          pagination={{ next: r.nextCursor }}
          empty={{
            title: ta("admin.notifications.log.emptyTitle"),
            body: ta("admin.notifications.log.emptyBody"),
          }}
        />
      </div>
      <p className="text-caption text-ink-3">{ta("admin.notifications.log.privacy")}</p>
    </div>
  );
}

export default async function NotificationsPage({
  searchParams,
}: PageProps<"/marketing/notifications">) {
  const params = tableParams(await searchParams);
  const tab: Tab = TABS.find((t) => t === params.tab) ?? "alerts";
  const href = (t: Tab) => (t === "alerts" ? PATH : `${PATH}?tab=${t}`);
  return (
    <>
      <PageHeader
        {...routeHeader("notifications")}
        meta={<HelpLink article="notifications" topic={ta("admin.route.notifications.title")} />}
      />
      <div className="mb-5">
        <FilterTabs
          label={ta("admin.notifications.tabsLabel")}
          tabs={TABS.map((t) => ({
            href: href(t),
            label: ta(`admin.notifications.tab.${t}`),
            current: t === tab,
          }))}
        />
      </div>
      {tab === "alerts" ? (
        <AlertsTab />
      ) : tab === "messages" ? (
        <MessagesTab event={params.event} />
      ) : tab === "broadcasts" ? (
        <BroadcastsTab status={params.status} />
      ) : (
        <LogTab params={{ ...params, tab: "log" }} />
      )}
    </>
  );
}
