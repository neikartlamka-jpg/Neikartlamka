"use client";

import { ta } from "@toumun/i18n/admin";
import { useId, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { ArrowSquareOut, PencilSimple, Plus } from "@phosphor-icons/react";
import type { AdminCourierRow } from "@toumun/contracts";
import { Button, cn, Field, inputClass } from "@toumun/ui-web";
import { clientApi, errorMessage } from "@/lib/client-api";
import { SwitchButton } from "../notifications-ui";
import { toast } from "../toast";
import { Chip } from "../ui";

function CourierForm({ courier, onDone }: { courier: AdminCourierRow | null; onDone: () => void }) {
  const router = useRouter();
  const id = useId();
  const [active, setActive] = useState(courier?.isActive ?? true);
  const [pattern, setPattern] = useState(courier?.trackingUrlPattern ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sample = pattern.trim() ? pattern.trim().replace("{awb}", "EE123456789IN") : "";

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const p = pattern.trim();
    if (p && !/^https:\/\/\S+$/.test(p))
      return setError(ta("admin.delivery.couriers.patternError"));
    setBusy(true);
    setError(null);
    try {
      await clientApi.admin.delivery.saveCourier({
        ...(courier ? { id: courier.id } : {}),
        name: String(f.get("name") ?? "").trim(),
        code: String(f.get("code") ?? "")
          .trim()
          .toLowerCase(),
        trackingUrlPattern: p || null,
        isActive: active,
        sort: Math.max(0, Math.min(999, Number(f.get("sort") ?? 0) || 0)),
      });
      toast(courier ? ta("admin.delivery.couriers.saved") : ta("admin.delivery.couriers.added"));
      onDone();
      router.refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={save} className="flex flex-col gap-3 bg-navy-subtle/30 px-4 py-4">
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,12rem)_6rem]">
        <Field id={`${id}-n`} label={ta("admin.delivery.couriers.name")}>
          <input
            id={`${id}-n`}
            name="name"
            required
            minLength={2}
            maxLength={60}
            defaultValue={courier?.name ?? ""}
            className={inputClass}
          />
        </Field>
        <Field
          id={`${id}-c`}
          label={ta("admin.delivery.couriers.code")}
          hint={ta("admin.delivery.couriers.codeHint")}
        >
          <input
            id={`${id}-c`}
            name="code"
            required
            pattern="[a-z0-9_\-]{2,30}"
            defaultValue={courier?.code ?? ""}
            aria-describedby={`${id}-c-hint`}
            className={cn(inputClass, "font-mono")}
          />
        </Field>
        <Field id={`${id}-o`} label={ta("admin.delivery.couriers.sort")}>
          <input
            id={`${id}-o`}
            name="sort"
            inputMode="numeric"
            defaultValue={String(courier?.sort ?? 0)}
            className={cn(inputClass, "num")}
          />
        </Field>
      </div>
      <Field
        id={`${id}-p`}
        label={ta("admin.delivery.couriers.pattern")}
        hint={ta("admin.delivery.couriers.patternHint")}
      >
        <input
          id={`${id}-p`}
          value={pattern}
          onChange={(e) => setPattern(e.target.value)}
          inputMode="url"
          placeholder="https://www.example.com/track?awb={awb}"
          aria-describedby={`${id}-p-hint`}
          className={cn(inputClass, "font-mono text-body-sm")}
        />
      </Field>
      {sample ? (
        <p className="min-w-0 text-caption break-all text-ink-3">
          {ta("admin.delivery.couriers.example")}{" "}
          <span className="font-mono text-ink-2">{sample}</span>
          {!pattern.includes("{awb}") ? ` · ${ta("admin.delivery.couriers.noAwb")}` : ""}
        </p>
      ) : null}
      <div className="flex items-center gap-3">
        <SwitchButton id={`${id}-a`} checked={active} onChange={setActive} />
        <label htmlFor={`${id}-a`} className="text-body-sm">
          {ta("admin.delivery.couriers.activeLabel")}
        </label>
      </div>
      {error ? (
        <p role="alert" className="rounded-sm bg-danger-subtle px-3 py-2 text-body-sm text-danger">
          {error}
        </p>
      ) : null}
      <div className="flex gap-2">
        <Button type="submit" size="sm" loading={busy}>
          {courier ? ta("admin.delivery.couriers.save") : ta("admin.delivery.couriers.add")}
        </Button>
        <Button size="sm" variant="ghost" onClick={onDone}>
          {ta("admin.common.cancel")}
        </Button>
      </div>
    </form>
  );
}

/** Couriers for orders outside the town, with the link pattern that turns a tracking number into a tracking page. */
export function Couriers({ couriers }: { couriers: AdminCourierRow[] }) {
  const [editing, setEditing] = useState<string | "new" | null>(null);
  return (
    <div>
      <ul className="divide-y divide-line">
        {couriers.map((c) =>
          editing === c.id ? (
            <li key={c.id}>
              <CourierForm courier={c} onDone={() => setEditing(null)} />
            </li>
          ) : (
            <li key={c.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5">
              <div className="min-w-0 flex-1 basis-40">
                <p className="truncate text-body-sm font-medium">{c.name}</p>
                <p className="truncate text-caption text-ink-3">
                  <span className="font-mono">{c.code}</span>
                  {" · "}
                  {ta("admin.delivery.couriers.shipments", { count: c.shipments })}
                </p>
              </div>
              {c.trackingUrlPattern ? (
                <a
                  href={c.trackingUrlPattern.replace("{awb}", "")}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex h-9 items-center gap-1 text-caption text-navy hover:underline"
                >
                  {ta("admin.delivery.couriers.trackingSite")}{" "}
                  <ArrowSquareOut size={12} aria-hidden />
                  <span className="sr-only">{ta("admin.common.opensInNewTab")}</span>
                </a>
              ) : (
                <span className="text-caption text-ink-3">
                  {ta("admin.delivery.couriers.noPattern")}
                </span>
              )}
              <Chip tone={c.isActive ? "success" : "neutral"}>
                {c.isActive ? ta("admin.delivery.inUse") : ta("admin.delivery.off")}
              </Chip>
              <button
                type="button"
                onClick={() => setEditing(c.id)}
                className="inline-flex h-9 items-center gap-1.5 rounded-sm px-3 text-body-sm text-navy hover:bg-navy-subtle"
                aria-label={ta("admin.delivery.couriers.editFor", { name: c.name })}
              >
                <PencilSimple size={16} aria-hidden /> {ta("admin.delivery.change")}
              </button>
            </li>
          ),
        )}
      </ul>
      <div className="border-t border-line">
        {editing === "new" ? (
          <CourierForm courier={null} onDone={() => setEditing(null)} />
        ) : (
          <div className="px-4 py-3">
            <Button size="sm" variant="secondary" onClick={() => setEditing("new")}>
              <Plus size={16} aria-hidden /> {ta("admin.delivery.couriers.add")}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
