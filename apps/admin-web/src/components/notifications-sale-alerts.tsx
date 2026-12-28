"use client";

import { ta } from "@toumun/i18n/admin";
import { useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { PaperPlaneTilt, UserPlus, X } from "@phosphor-icons/react";
import type { SaleAlertRecipient, SaleAlertsState } from "@toumun/contracts";
import { Button, cn, inputClass } from "@toumun/ui-web";
import { clientApi, errorMessage } from "@/lib/client-api";
import { ConfirmDialog } from "./confirm-dialog";
import { Readiness, Switch, SwitchButton } from "./notifications-ui";
import { toast } from "./toast";
import { undoToast } from "./undo-toast";

type Prefs = Pick<SaleAlertRecipient, "push" | "email" | "sms" | "whatsapp">;

const EMAIL_MODES = [
  ["each", "admin.saleAlerts.email.each"],
  ["hourly", "admin.saleAlerts.email.hourly"],
  ["off", "admin.saleAlerts.email.off"],
] as const;

/** One person on the list: their channels save as soon as they change (with a toast), remove offers Undo. */
function PersonRow({
  person,
  state,
  onlyOne,
}: {
  person: SaleAlertRecipient;
  state: SaleAlertsState;
  onlyOne: boolean;
}) {
  const router = useRouter();
  const [p, setP] = useState<Prefs>(person);
  const [busy, setBusy] = useState(false);
  const id = `sa-${person.userId}`;

  async function save(next: Prefs) {
    const prev = p;
    setP(next);
    setBusy(true);
    try {
      await clientApi.admin.saleAlerts.save({ userId: person.userId, ...next });
      toast(ta("admin.saleAlerts.saved", { name: person.name }));
      router.refresh();
    } catch (e) {
      setP(prev);
      toast(errorMessage(e), "error");
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    try {
      await clientApi.admin.saleAlerts.remove({ userId: person.userId });
      router.refresh();
      undoToast(ta("admin.saleAlerts.removed", { name: person.name }), async () => {
        await clientApi.admin.saleAlerts.save({ userId: person.userId, ...p });
        router.refresh();
      });
    } catch (e) {
      toast(errorMessage(e), "error");
    } finally {
      setBusy(false);
    }
  }

  const pushMeta = state.pushReady
    ? person.pushBrowsers
      ? ta("admin.saleAlerts.pushBrowsers", { count: person.pushBrowsers })
      : ta("admin.saleAlerts.pushNoBrowser")
    : null;
  const waMeta = !state.whatsapp.enabled
    ? ta("admin.saleAlerts.whatsappOff")
    : person.phoneMasked
      ? null
      : ta("admin.saleAlerts.noPhone");

  return (
    <li className={ROW} aria-busy={busy || undefined}>
      <div className="min-w-0">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-body-sm font-semibold text-ink">
          <span className="min-w-0 truncate">{person.name}</span>
          {person.isOwner ? (
            <span className="rounded-full bg-navy-subtle px-2 py-0.5 text-micro font-semibold text-navy">
              {ta("admin.saleAlerts.owner")}
            </span>
          ) : null}
        </p>
        <p className="truncate text-caption text-ink-3">{person.roleLabel}</p>
        <p className="text-caption text-ink-3">{ta("admin.saleAlerts.alwaysBell")}</p>
      </div>
      <Cell label={ta("admin.saleAlerts.col.push")} htmlFor={`${id}-push`} meta={pushMeta}>
        <SwitchButton
          id={`${id}-push`}
          checked={p.push}
          disabled={busy}
          onChange={(on) => save({ ...p, push: on })}
        />
      </Cell>
      <Cell
        label={ta("admin.saleAlerts.col.email")}
        htmlFor={`${id}-email`}
        meta={person.emailMasked ?? ta("admin.saleAlerts.noEmail")}
      >
        <select
          id={`${id}-email`}
          value={person.emailMasked ? p.email : "off"}
          disabled={busy || !person.emailMasked}
          onChange={(e) => save({ ...p, email: e.target.value as Prefs["email"] })}
          className={cn(inputClass, "h-11 w-44 max-w-full py-0 text-body-sm lg:w-full")}
        >
          {EMAIL_MODES.map(([v, k]) => (
            <option key={v} value={v}>
              {ta(k)}
            </option>
          ))}
        </select>
      </Cell>
      <Cell
        label={ta("admin.saleAlerts.col.sms")}
        htmlFor={`${id}-sms`}
        meta={person.phoneMasked ?? ta("admin.saleAlerts.noPhone")}
      >
        <SwitchButton
          id={`${id}-sms`}
          checked={p.sms && Boolean(person.phoneMasked)}
          disabled={busy || !person.phoneMasked}
          onChange={(on) => save({ ...p, sms: on })}
        />
      </Cell>
      <Cell label={ta("admin.saleAlerts.col.whatsapp")} htmlFor={`${id}-wa`} meta={waMeta}>
        <SwitchButton
          id={`${id}-wa`}
          checked={p.whatsapp && state.whatsapp.enabled && Boolean(person.phoneMasked)}
          disabled={busy || !person.phoneMasked || !state.whatsapp.enabled}
          onChange={(on) => save({ ...p, whatsapp: on })}
        />
      </Cell>
      <div className="max-lg:border-t max-lg:border-line max-lg:pt-2 lg:justify-self-end">
        <Button
          variant="ghost"
          size="sm"
          className="h-11 px-3 text-ink-2 hover:text-danger"
          disabled={busy || onlyOne}
          title={onlyOne ? ta("admin.saleAlerts.lastOne") : undefined}
          onClick={remove}
        >
          <X size={16} aria-hidden />
          {ta("admin.saleAlerts.remove")}
          <span className="sr-only"> {person.name}</span>
        </Button>
      </div>
    </li>
  );
}

const ROW =
  "grid gap-x-6 gap-y-2 px-4 py-4 lg:grid-cols-[minmax(12rem,1.4fr)_minmax(6.5rem,0.7fr)_minmax(10rem,1fr)_minmax(6.5rem,0.7fr)_minmax(6.5rem,0.7fr)_6.5rem] lg:items-center lg:gap-y-0";

/** A channel cell: label and detail beside the control on phones; under the column header on wide screens. */
function Cell({
  label,
  htmlFor,
  meta,
  children,
}: {
  label: string;
  htmlFor: string;
  meta?: string | null;
  children: ReactNode;
}) {
  return (
    <div className="flex min-w-0 items-center justify-between gap-4 lg:flex-col lg:items-start lg:justify-center lg:gap-0.5">
      <div className="min-w-0 lg:contents">
        <label htmlFor={htmlFor} className="block text-body-sm font-medium text-ink lg:sr-only">
          {label}
        </label>
        {meta ? (
          <span className="block truncate text-caption text-ink-3 lg:order-last lg:max-w-full">
            {meta}
          </span>
        ) : null}
      </div>
      {children}
    </div>
  );
}

function AddPerson({ state }: { state: SaleAlertsState }) {
  const router = useRouter();
  const [userId, setUserId] = useState("");
  const [busy, setBusy] = useState(false);
  if (!state.candidates.length)
    return <p className="text-body-sm text-ink-3">{ta("admin.saleAlerts.everyoneAdded")}</p>;
  return (
    <form
      className="flex flex-col gap-2 sm:flex-row sm:items-end"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!userId) return;
        setBusy(true);
        try {
          const r = await clientApi.admin.saleAlerts.save({
            userId,
            push: true,
            email: "each",
            sms: true,
            whatsapp: false,
          });
          toast(ta("admin.saleAlerts.added", { name: r.name }));
          setUserId("");
          router.refresh();
        } catch (err) {
          toast(errorMessage(err), "error");
        } finally {
          setBusy(false);
        }
      }}
    >
      <div className="sm:max-w-sm flex min-w-0 flex-1 flex-col gap-1.5">
        <label htmlFor="sa-add" className="text-body-sm font-medium text-ink">
          {ta("admin.saleAlerts.addLabel")}
        </label>
        <select
          id="sa-add"
          value={userId}
          onChange={(e) => setUserId(e.target.value)}
          className={cn(inputClass, "py-0")}
          aria-describedby="sa-add-hint"
        >
          <option value="">{ta("admin.saleAlerts.choosePerson")}</option>
          {state.candidates.map((c) => (
            <option key={c.userId} value={c.userId}>
              {c.name} ({c.roleLabel})
            </option>
          ))}
        </select>
        <span id="sa-add-hint" className="text-caption text-ink-3">
          {ta("admin.saleAlerts.addHint")}
        </span>
      </div>
      <Button
        type="submit"
        variant="secondary"
        disabled={!userId}
        loading={busy}
        className="sm:mb-6"
      >
        <UserPlus size={18} aria-hidden />
        {ta("admin.saleAlerts.add")}
      </Button>
    </form>
  );
}

export function SaleAlertsPanel({ state }: { state: SaleAlertsState }) {
  const [testing, setTesting] = useState(false);
  const channelWords = (cs: string[]) =>
    cs
      .map((c) =>
        ta(`admin.notifications.channel.${c as "inapp" | "push" | "email" | "sms" | "whatsapp"}`),
      )
      .join(", ");
  return (
    <section aria-labelledby="sa-title" className="rounded-md border border-line bg-surface">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3">
        <div className="min-w-0">
          <h2 id="sa-title" className="text-body font-semibold text-ink">
            {ta("admin.saleAlerts.title")}
          </h2>
          <p className="text-body-sm text-ink-2">{ta("admin.saleAlerts.intro")}</p>
        </div>
        <Button
          variant="secondary"
          loading={testing}
          onClick={async () => {
            setTesting(true);
            try {
              const r = await clientApi.admin.saleAlerts.test({});
              toast(ta("admin.saleAlerts.testSent", { channels: channelWords(r.channels) }));
            } catch (e) {
              toast(errorMessage(e), "error");
            } finally {
              setTesting(false);
            }
          }}
        >
          <PaperPlaneTilt size={18} aria-hidden />
          {ta("admin.saleAlerts.test")}
        </Button>
      </header>
      <div className="flex flex-wrap gap-x-5 gap-y-1.5 border-b border-line bg-sunken/40 px-4 py-2.5">
        <span className="text-caption font-medium text-ink-2">
          {ta("admin.saleAlerts.senders")}
        </span>
        <Readiness ok={state.emailReady}>
          {state.emailReady
            ? ta("admin.saleAlerts.ready.email")
            : ta("admin.saleAlerts.notReady.email")}
        </Readiness>
        <Readiness ok={state.smsReady}>
          {state.smsReady ? ta("admin.saleAlerts.ready.sms") : ta("admin.saleAlerts.notReady.sms")}
        </Readiness>
        <Readiness ok={state.pushReady}>
          {state.pushReady
            ? ta("admin.saleAlerts.ready.push")
            : ta("admin.saleAlerts.notReady.push")}
        </Readiness>
        <Readiness ok={state.whatsapp.enabled}>
          {state.whatsapp.enabled
            ? ta("admin.saleAlerts.ready.whatsapp")
            : ta("admin.saleAlerts.notReady.whatsapp")}
        </Readiness>
      </div>
      {state.recipients.length ? (
        <>
          <div
            className={cn(
              ROW,
              "hidden border-b border-line py-2 text-caption font-medium text-ink-3 lg:grid",
            )}
            aria-hidden
          >
            <span>{ta("admin.saleAlerts.col.person")}</span>
            <span>{ta("admin.saleAlerts.col.push")}</span>
            <span>{ta("admin.saleAlerts.col.email")}</span>
            <span>{ta("admin.saleAlerts.col.sms")}</span>
            <span>{ta("admin.saleAlerts.col.whatsapp")}</span>
            <span />
          </div>
          <ul className="divide-y divide-line">
            {state.recipients.map((r) => (
              <PersonRow
                key={`${r.userId}-${r.updatedAt}`}
                person={r}
                state={state}
                onlyOne={state.recipients.length <= 1}
              />
            ))}
          </ul>
        </>
      ) : (
        <p className="px-4 py-6 text-body-sm text-ink-2">{ta("admin.saleAlerts.emptyList")}</p>
      )}
      <div className="border-t border-line px-4 py-4">
        <AddPerson state={state} />
      </div>
    </section>
  );
}

/** The platform-wide WhatsApp switch: off until the WhatsApp Business account is approved and connected. */
export function WhatsAppSwitch({ enabled, connected }: { enabled: boolean; connected: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <Switch
        id="wa-platform"
        checked={enabled}
        disabled={!connected && !enabled}
        onChange={() => setOpen(true)}
        label={ta("admin.saleAlerts.whatsappSwitch")}
        hint={
          connected
            ? ta("admin.saleAlerts.whatsappConnected")
            : ta("admin.saleAlerts.whatsappNotConnected")
        }
      />
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title={
          enabled ? ta("admin.saleAlerts.whatsappOffTitle") : ta("admin.saleAlerts.whatsappOnTitle")
        }
        body={
          enabled ? ta("admin.saleAlerts.whatsappOffBody") : ta("admin.saleAlerts.whatsappOnBody")
        }
        confirmLabel={
          enabled ? ta("admin.saleAlerts.whatsappTurnOff") : ta("admin.saleAlerts.whatsappTurnOn")
        }
        reason="required"
        done={
          enabled
            ? ta("admin.saleAlerts.whatsappTurnedOff")
            : ta("admin.saleAlerts.whatsappTurnedOn")
        }
        onConfirm={(reason) =>
          clientApi.admin.saleAlerts.setWhatsApp({ enabled: !enabled, reason: reason ?? "" })
        }
      />
    </div>
  );
}

/** Extra addresses (not staff accounts) that get every sale and operations email (admin_alert_recipients). */
export function ExtraEmailsForm({
  emails,
  serverEmails,
}: {
  emails: string[];
  serverEmails: string[];
}) {
  const router = useRouter();
  const initial = emails.join("\n");
  const [text, setText] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const list = text
    .split(/[\s,;]+/)
    .map((e) => e.trim())
    .filter(Boolean);
  const bad = list.filter((e) => !/^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(e));
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={async (e) => {
        e.preventDefault();
        if (bad.length)
          return setError(ta("admin.saleAlerts.extraInvalid", { emails: bad.join(", ") }));
        if (list.length > 20) return setError(ta("admin.saleAlerts.extraTooMany"));
        setSaving(true);
        setError(null);
        try {
          await clientApi.admin.updateAlertRecipients({ emails: list });
          toast(ta("admin.saleAlerts.extraSaved"));
          router.refresh();
        } catch (err) {
          setError(errorMessage(err));
        } finally {
          setSaving(false);
        }
      }}
    >
      <div className="flex flex-col gap-1.5">
        <label htmlFor="extra-emails-input" className="text-body-sm font-medium text-ink">
          {ta("admin.saleAlerts.extraLabel")}
        </label>
        <textarea
          id="extra-emails-input"
          rows={3}
          value={text}
          onChange={(e) => setText(e.target.value)}
          aria-describedby="extra-emails-hint"
          aria-invalid={bad.length ? true : undefined}
          className={cn(inputClass, "h-auto py-2")}
          autoComplete="off"
          spellCheck={false}
          placeholder="sales@yourshop.in"
        />
        <span id="extra-emails-hint" className="text-caption text-ink-3">
          {serverEmails.length && !list.length
            ? ta("admin.saleAlerts.extraHintServer", { emails: serverEmails.join(", ") })
            : ta("admin.saleAlerts.extraHint")}
        </span>
      </div>
      {error ? (
        <p className="text-body-sm text-danger" role="alert">
          {error}
        </p>
      ) : null}
      <div>
        <Button type="submit" variant="secondary" loading={saving} disabled={text === initial}>
          {ta("admin.saleAlerts.extraSave")}
        </Button>
      </div>
    </form>
  );
}
