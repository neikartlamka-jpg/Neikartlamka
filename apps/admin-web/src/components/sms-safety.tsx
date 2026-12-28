"use client";

import { ta } from "@toumun/i18n/admin";
import { useState } from "react";
import { WarningOctagon } from "@phosphor-icons/react";
import type { SmsSafetyState } from "@toumun/contracts";
import { Button, cn, inputClass } from "@toumun/ui-web";
import { clientApi } from "@/lib/client-api";
import { dateTime, money } from "@/lib/format";
import { ConfirmDialog } from "./confirm-dialog";
import { Switch } from "./notifications-ui";

type Paused = SmsSafetyState["paused"];
const KEYS = ["signIn", "stepUp", "optional"] as const satisfies readonly (keyof Paused)[];
const PREFIX = /^\+91[6-9]\d{0,7}$/;

/**
 * The SMS kill switch (runbook infra/runbooks/sms-pumping.md): pause sign-in codes, security codes or optional
 * SMS, and block number ranges under attack. Saving asks for a reason (audited).
 */
export function SmsSafetyPanel({ state }: { state: SmsSafetyState }) {
  const [paused, setPaused] = useState<Paused>(state.paused);
  const [text, setText] = useState(state.blockedPrefixes.join("\n"));
  const [open, setOpen] = useState(false);
  const prefixes = [...new Set(text.split(/[\s,;]+/).map((p) => p.trim()).filter(Boolean))];
  const bad = prefixes.filter((p) => !PREFIX.test(p));
  const changed =
    KEYS.some((k) => paused[k] !== state.paused[k]) ||
    prefixes.join(",") !== state.blockedPrefixes.join(",");
  const anyOn = KEYS.some((k) => state.paused[k]) || state.blockedPrefixes.length > 0;
  const overCap = state.todaySpendPaise >= state.capPaise;

  return (
    <div className="flex flex-col gap-4">
      {anyOn ? (
        <p
          role="status"
          className="flex items-start gap-2 rounded-md border border-warning/40 bg-warning-subtle px-3 py-2 text-body-sm text-ink"
        >
          <WarningOctagon size={18} className="mt-0.5 shrink-0 text-warning" aria-hidden />
          {ta("admin.smsSafety.activeNow")}
        </p>
      ) : null}
      <p className="text-body-sm text-ink-2">
        {ta("admin.smsSafety.spend", { spent: money(state.todaySpendPaise), cap: money(state.capPaise) })}
        {overCap ? <span className="ml-1 font-medium text-danger">{ta("admin.smsSafety.overCap")}</span> : null}
      </p>
      <div className="flex flex-col gap-4">
        {KEYS.map((k) => (
          <Switch
            key={k}
            id={`sms-pause-${k}`}
            checked={paused[k]}
            onChange={(on) => setPaused((p) => ({ ...p, [k]: on }))}
            label={ta(`admin.smsSafety.pause.${k}`)}
            hint={ta(`admin.smsSafety.pause.${k}Hint`)}
          />
        ))}
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="sms-blocked" className="text-body-sm font-medium text-ink">
          {ta("admin.smsSafety.prefixes")}
        </label>
        <textarea
          id="sms-blocked"
          rows={3}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="+9170000"
          aria-describedby="sms-blocked-hint"
          aria-invalid={bad.length > 0 || undefined}
          className={cn(inputClass, "min-h-20 font-mono tabular-nums")}
        />
        <p id="sms-blocked-hint" className={cn("text-caption", bad.length ? "text-danger" : "text-ink-3")}>
          {bad.length ? ta("admin.smsSafety.prefixBad", { list: bad.join(", ") }) : ta("admin.smsSafety.prefixHint")}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" disabled={!changed || bad.length > 0} onClick={() => setOpen(true)}>
          {ta("admin.smsSafety.save")}
        </Button>
        {state.updatedAt ? (
          <span className="text-caption text-ink-3">{ta("admin.smsSafety.updated", { at: dateTime(state.updatedAt) })}</span>
        ) : null}
      </div>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title={ta("admin.smsSafety.confirmTitle")}
        body={ta("admin.smsSafety.confirmBody")}
        confirmLabel={ta("admin.smsSafety.save")}
        reason="required"
        done={ta("admin.smsSafety.saved")}
        onConfirm={(reason) =>
          clientApi.admin.smsSafety.save({ paused, blockedPrefixes: prefixes, reason: reason ?? "" })
        }
      />
    </div>
  );
}
