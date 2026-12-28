"use client";

import { ta } from "@toumun/i18n/admin";
import { useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { PencilSimple, Plus } from "@phosphor-icons/react";
import type {
  CommissionCategoryOption,
  CommissionRuleRow,
  CommissionRuleScope,
  CommissionSellerOption,
} from "@toumun/contracts";
import { commissionFor } from "@toumun/domain";
import { Button, buttonClass, cn, inputClass } from "@toumun/ui-web";
import { clientApi, errorMessage } from "@/lib/client-api";
import { useBackdropClose } from "@/lib/dialog";
import { money } from "@/lib/format";
import { toast } from "../toast";
import {
  bpsText,
  categoryLabel,
  paiseInput,
  percentToBps,
  rupeesToPaise,
  SCOPE_ORDER,
  toLocalInput,
} from "./shared";

const NEEDS_CATEGORY: CommissionRuleScope[] = ["category", "seller_category"];
const NEEDS_SHOP: CommissionRuleScope[] = ["seller", "seller_category"];

/**
 * Add a commission rule, or change one (a replacement: same kind, shop and category; the old rule ends when the new
 * one starts). Sends `admin.commission.propose`: nothing changes until a second admin approves it.
 */
export function CommissionRuleForm({
  categories,
  sellers,
  rule,
  presetSeller,
  label,
}: {
  categories: CommissionCategoryOption[];
  sellers: CommissionSellerOption[];
  /** Given = change this rule. */
  rule?: CommissionRuleRow;
  presetSeller?: string;
  label?: string;
}) {
  const router = useRouter();
  const ref = useRef<HTMLDialogElement>(null);
  useBackdropClose(ref);
  const id = useId();
  const change = Boolean(rule);
  const [scope, setScope] = useState<CommissionRuleScope>(
    rule?.scope ?? (presetSeller ? "seller" : "category"),
  );
  const [category, setCategory] = useState(rule?.categoryPath ?? "");
  const [seller, setSeller] = useState(rule?.sellerId ?? presetSeller ?? "");
  const [percent, setPercent] = useState(rule ? String(rule.percentBps / 100) : "");
  const [fixed, setFixed] = useState(rule ? paiseInput(rule.fixedPaise || null) : "");
  const [min, setMin] = useState(rule ? paiseInput(rule.minPaise) : "");
  const [max, setMax] = useState(rule ? paiseInput(rule.maxPaise) : "");
  const [startOn, setStartOn] = useState(false);
  const [start, setStart] = useState("");
  const [endOn, setEndOn] = useState(Boolean(rule?.validTo) || rule?.scope === "promotion");
  const [end, setEnd] = useState(rule?.validTo ? toLocalInput(rule.validTo) : "");
  const [note, setNote] = useState(rule?.note ?? "");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const bps = percentToBps(percent);
  const fixedP = fixed.trim() ? rupeesToPaise(fixed) : 0;
  const minP = min.trim() ? rupeesToPaise(min) : null;
  const maxP = max.trim() ? rupeesToPaise(max) : null;
  const needsEnd = scope === "promotion";
  const preview =
    bps !== null && fixedP !== null
      ? commissionFor(
          {
            id: "preview",
            scope,
            percentBps: bps,
            fixedPaise: fixedP,
            minPaise: minP,
            maxPaise: maxP,
            priority: 0,
            validFrom: new Date(0),
          },
          100_000,
        )
      : null;

  function open() {
    setErrors({});
    setError(null);
    ref.current?.showModal();
  }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const reason = String(new FormData(e.currentTarget).get("reason") ?? "").trim();
    const errs: Record<string, string> = {};
    if (bps === null) errs.percent = ta("admin.commission.invalidPercent");
    if (fixedP === null) errs.fixed = ta("admin.commission.invalidAmount");
    if (min.trim() && minP === null) errs.min = ta("admin.commission.invalidAmount");
    if (max.trim() && maxP === null) errs.max = ta("admin.commission.invalidAmount");
    if (NEEDS_CATEGORY.includes(scope) && !category)
      errs.category = ta("admin.commission.needCategory");
    if (NEEDS_SHOP.includes(scope) && !seller) errs.seller = ta("admin.commission.needShop");
    if ((endOn || needsEnd) && !end) errs.end = ta("admin.commission.promotionNeedsEnd");
    if (reason.length < 3) errs.reason = ta("admin.commission.reasonShort");
    setErrors(errs);
    if (Object.keys(errs).length) {
      const first = Object.keys(errs)[0];
      ref.current?.querySelector<HTMLElement>(`[data-field="${first}"]`)?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const shopOk =
        scope === "seller" || scope === "seller_category" || (scope === "promotion" && seller);
      const catOk =
        scope === "category" || scope === "seller_category" || (scope === "promotion" && category);
      await clientApi.admin.commission.propose({
        rule: {
          scope,
          categoryPath: catOk ? category : null,
          sellerId: shopOk ? seller : null,
          percentBps: bps!,
          fixedPaise: fixedP!,
          minPaise: minP,
          maxPaise: maxP,
          priority: rule?.priority ?? 0,
          validFrom: startOn && start ? new Date(start).toISOString() : null,
          validTo: (endOn || needsEnd) && end ? new Date(end).toISOString() : null,
          note: note.trim() || null,
        },
        replacesId: rule?.id,
        reason,
      });
      ref.current?.close();
      toast(ta("admin.commission.sent"));
      router.refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const field = (key: string, labelText: string, input: ReactNode, hint?: string) => (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={`${id}-${key}`} className="text-body-sm font-medium text-ink">
        {labelText}
      </label>
      {input}
      {errors[key] ? (
        <p id={`${id}-${key}-e`} className="text-caption font-medium text-danger">
          {errors[key]}
        </p>
      ) : hint ? (
        <p id={`${id}-${key}-h`} className="text-caption text-ink-3">
          {hint}
        </p>
      ) : null}
    </div>
  );
  const describe = (key: string, hint?: boolean) =>
    errors[key] ? `${id}-${key}-e` : hint ? `${id}-${key}-h` : undefined;

  return (
    <>
      {change ? (
        <button
          type="button"
          onClick={open}
          aria-label={label}
          className={buttonClass({ variant: "secondary", className: "gap-1.5" })}
        >
          <PencilSimple size={16} aria-hidden />
          {ta("admin.commission.change")}
        </button>
      ) : (
        <Button onClick={open}>
          <Plus size={18} weight="bold" aria-hidden />
          {ta("admin.commission.add")}
        </Button>
      )}
      <dialog
        ref={ref}
        aria-labelledby={`${id}-t`}
        data-sheet="bottom"
        className="max-w-2xl m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] overflow-hidden rounded-md border border-line bg-surface p-0 text-ink shadow-e2 max-sm:mb-0 max-sm:max-h-[92dvh] max-sm:w-full max-sm:max-w-none max-sm:rounded-b-none"
      >
        <form onSubmit={submit} noValidate className="flex max-h-[inherit] flex-col">
          <div className="min-h-0 overflow-y-auto overscroll-contain px-5 pt-5 pb-2">
            <h2 id={`${id}-t`} className="text-h3 font-semibold">
              {change ? ta("admin.commission.formChange") : ta("admin.commission.formAdd")}
            </h2>
            <p className="mt-1 text-body-sm text-ink-2">{ta("admin.commission.formLead")}</p>

            <fieldset className="mt-5" disabled={change}>
              <legend className="text-body-sm font-medium text-ink">
                {ta("admin.commission.kind")}
              </legend>
              {change ? (
                <p className="mt-1 text-caption text-ink-3">{ta("admin.commission.lockedHint")}</p>
              ) : null}
              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                {[...SCOPE_ORDER].reverse().map((s) => (
                  <label
                    key={s}
                    className={cn(
                      "grid min-h-11 cursor-pointer grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 rounded-sm border px-3 py-2.5 transition-colors",
                      scope === s
                        ? "border-navy bg-navy-subtle"
                        : "border-line hover:border-control",
                      change && "cursor-default opacity-80",
                    )}
                  >
                    <input
                      type="radio"
                      name="scope"
                      value={s}
                      checked={scope === s}
                      onChange={() => setScope(s)}
                      className="row-span-2 mt-1 size-4 shrink-0 accent-[var(--color-navy)]"
                    />
                    <span className="text-body-sm font-medium text-ink">
                      {ta(`admin.commission.scope.${s}`)}
                    </span>
                    <span className="col-start-2 text-caption text-ink-2">
                      {ta(`admin.commission.scopeHint.${s}`)}
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>

            <div className="mt-5 grid gap-4 sm:grid-cols-2">
              {scope !== "platform" && scope !== "seller"
                ? field(
                    "category",
                    ta("admin.commission.category"),
                    <select
                      id={`${id}-category`}
                      data-field="category"
                      value={category}
                      disabled={change}
                      onChange={(e) => setCategory(e.target.value)}
                      aria-invalid={errors.category ? true : undefined}
                      aria-describedby={describe("category", true)}
                      className={cn(inputClass, "pr-8")}
                    >
                      <option value="">
                        {scope === "promotion"
                          ? ta("admin.commission.anyCategory")
                          : ta("admin.commission.pickCategory")}
                      </option>
                      {categories.map((c) => (
                        <option key={c.path} value={c.path}>
                          {categoryLabel(c)}
                        </option>
                      ))}
                    </select>,
                    ta("admin.commission.categoryHint"),
                  )
                : null}
              {scope !== "platform" && scope !== "category"
                ? field(
                    "seller",
                    ta("admin.commission.shop"),
                    <select
                      id={`${id}-seller`}
                      data-field="seller"
                      value={seller}
                      disabled={change}
                      onChange={(e) => setSeller(e.target.value)}
                      aria-invalid={errors.seller ? true : undefined}
                      aria-describedby={describe("seller")}
                      className={cn(inputClass, "pr-8")}
                    >
                      <option value="">
                        {scope === "promotion"
                          ? ta("admin.commission.anyShop")
                          : ta("admin.commission.pickShop")}
                      </option>
                      {sellers.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                          {s.ownStore ? ` (${ta("admin.commission.ownStoreTag")})` : ""}
                        </option>
                      ))}
                    </select>,
                  )
                : null}
            </div>

            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              {field(
                "percent",
                ta("admin.commission.percent"),
                <div className="relative">
                  <input
                    id={`${id}-percent`}
                    data-field="percent"
                    inputMode="decimal"
                    value={percent}
                    onChange={(e) => setPercent(e.target.value)}
                    aria-invalid={errors.percent ? true : undefined}
                    aria-describedby={describe("percent", true)}
                    className={cn(inputClass, "num pr-9")}
                  />
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-ink-3"
                  >
                    %
                  </span>
                </div>,
                ta("admin.commission.percentHint"),
              )}
              {field(
                "fixed",
                ta("admin.commission.fixed"),
                <input
                  id={`${id}-fixed`}
                  data-field="fixed"
                  inputMode="decimal"
                  value={fixed}
                  placeholder="0"
                  onChange={(e) => setFixed(e.target.value)}
                  aria-invalid={errors.fixed ? true : undefined}
                  aria-describedby={describe("fixed", true)}
                  className={cn(inputClass, "num")}
                />,
                ta("admin.commission.fixedHint"),
              )}
              {field(
                "min",
                ta("admin.commission.min"),
                <input
                  id={`${id}-min`}
                  data-field="min"
                  inputMode="decimal"
                  value={min}
                  onChange={(e) => setMin(e.target.value)}
                  aria-invalid={errors.min ? true : undefined}
                  aria-describedby={describe("min", true)}
                  className={cn(inputClass, "num")}
                />,
                ta("admin.commission.limitHint"),
              )}
              {field(
                "max",
                ta("admin.commission.max"),
                <input
                  id={`${id}-max`}
                  data-field="max"
                  inputMode="decimal"
                  value={max}
                  onChange={(e) => setMax(e.target.value)}
                  aria-invalid={errors.max ? true : undefined}
                  aria-describedby={describe("max")}
                  className={cn(inputClass, "num")}
                />,
              )}
            </div>
            {preview !== null ? (
              <p
                className="mt-3 rounded-sm bg-sunken px-3 py-2 text-body-sm text-ink-2"
                aria-live="polite"
              >
                {ta("admin.commission.preview", { commission: money(preview) })}
                {bps !== null ? <span className="text-ink-3"> · {bpsText(bps)}</span> : null}
              </p>
            ) : null}

            <div className="mt-5 grid gap-4 sm:grid-cols-2">
              <fieldset className="min-w-0">
                <legend className="text-body-sm font-medium text-ink">
                  {ta("admin.commission.starts")}
                </legend>
                <div className="mt-1.5 flex flex-col gap-1">
                  {[false, true].map((on) => (
                    <label
                      key={String(on)}
                      className="flex min-h-11 cursor-pointer items-center gap-3 text-body-sm"
                    >
                      <input
                        type="radio"
                        name="startOn"
                        checked={startOn === on}
                        onChange={() => setStartOn(on)}
                        className="size-4 accent-[var(--color-navy)]"
                      />
                      {on ? ta("admin.commission.startsOn") : ta("admin.commission.startsApproval")}
                    </label>
                  ))}
                </div>
                {startOn ? (
                  <input
                    type="datetime-local"
                    aria-label={ta("admin.commission.startAt")}
                    value={start}
                    min={toLocalInput(new Date().toISOString())}
                    onChange={(e) => setStart(e.target.value)}
                    className={cn(inputClass, "mt-1")}
                  />
                ) : null}
              </fieldset>
              <fieldset className="min-w-0">
                <legend className="text-body-sm font-medium text-ink">
                  {ta("admin.commission.ends")}
                </legend>
                <div className="mt-1.5 flex flex-col gap-1">
                  {[false, true].map((on) => (
                    <label
                      key={String(on)}
                      className="flex min-h-11 cursor-pointer items-center gap-3 text-body-sm"
                    >
                      <input
                        type="radio"
                        name="endOn"
                        checked={(endOn || needsEnd) === on}
                        disabled={needsEnd && !on}
                        onChange={() => setEndOn(on)}
                        className="size-4 accent-[var(--color-navy)]"
                      />
                      {on ? ta("admin.commission.endsOn") : ta("admin.commission.endsNever")}
                    </label>
                  ))}
                </div>
                {endOn || needsEnd ? (
                  <input
                    type="datetime-local"
                    data-field="end"
                    aria-label={ta("admin.commission.endAt")}
                    value={end}
                    onChange={(e) => setEnd(e.target.value)}
                    aria-invalid={errors.end ? true : undefined}
                    aria-describedby={describe("end")}
                    className={cn(inputClass, "mt-1")}
                  />
                ) : null}
                {errors.end ? (
                  <p id={`${id}-end-e`} className="mt-1.5 text-caption font-medium text-danger">
                    {errors.end}
                  </p>
                ) : needsEnd ? (
                  <p className="mt-1.5 text-caption text-ink-3">
                    {ta("admin.commission.promotionNeedsEnd")}
                  </p>
                ) : null}
              </fieldset>
            </div>

            <div className="mt-5 grid gap-4">
              {field(
                "note",
                ta("admin.commission.note"),
                <input
                  id={`${id}-note`}
                  value={note}
                  maxLength={200}
                  onChange={(e) => setNote(e.target.value)}
                  aria-describedby={`${id}-note-h`}
                  className={inputClass}
                />,
                ta("admin.commission.noteHint"),
              )}
              {field(
                "reason",
                ta("admin.commission.reason"),
                <textarea
                  id={`${id}-reason`}
                  name="reason"
                  data-field="reason"
                  rows={2}
                  maxLength={500}
                  aria-invalid={errors.reason ? true : undefined}
                  aria-describedby={describe("reason", true)}
                  className="w-full rounded-sm border border-control bg-surface px-3 py-2 text-body hover:border-ink"
                />,
                ta("admin.commission.reasonHint"),
              )}
            </div>
            {error ? (
              <p
                role="alert"
                className="mt-4 rounded-sm bg-danger-subtle px-3 py-2.5 text-body-sm text-danger"
              >
                {error}
              </p>
            ) : null}
          </div>
          <div className="bg-head flex shrink-0 flex-col-reverse gap-2 border-t border-line px-5 py-3 sm:flex-row sm:justify-end">
            <Button variant="ghost" onClick={() => ref.current?.close()}>
              {ta("admin.commission.cancel")}
            </Button>
            <Button type="submit" loading={busy}>
              {ta("admin.commission.submit")}
            </Button>
          </div>
        </form>
      </dialog>
    </>
  );
}
