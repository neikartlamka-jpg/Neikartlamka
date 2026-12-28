"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { ts } from "@toumun/i18n/seller";
import { Button, cn, Field, inputClass } from "@toumun/ui-web";
import { clientApi, errorMessage } from "@/lib/client-api";

const today = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
/** A date picked in India, as the start (00:00) or end (23:59) of that day in IST. */
const istDay = (d: string, end: boolean) => `${d}T${end ? "23:59:59" : "00:00:00"}+05:30`;

export function PromotionForm({ products }: { products: { id: string; title: string }[] }) {
  const router = useRouter();
  const [kind, setKind] = useState<"percent" | "flat">("percent");
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    const title = String(f.get("title") ?? "").trim();
    const amount = Number(f.get("amount"));
    const start = String(f.get("start") ?? "");
    const end = String(f.get("end") ?? "");
    if (title.length < 3)
      return setError(ts("seller.promotions.form.nameTooShort"));
    if (kind === "percent" && !(Number.isInteger(amount) && amount >= 1 && amount <= 90))
      return setError(ts("seller.promotions.form.percentInvalid"));
    if (kind === "flat" && !(amount >= 1)) return setError(ts("seller.promotions.form.rupeesMissing"));
    if (!start || !end || end < start)
      return setError(ts("seller.promotions.form.datesInvalid"));
    if (picked.length === 0) return setError(ts("seller.promotions.form.noProducts"));
    setBusy(true);
    setError(null);
    try {
      await clientApi.promotions.create({
        title,
        kind,
        value: kind === "percent" ? amount * 100 : Math.round(amount * 100),
        productIds: picked,
        startsAt: istDay(start, false),
        endsAt: istDay(end, true),
      });
      form.reset();
      setPicked([]);
      setDone(true);
      router.refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={submit}
      noValidate
      className="flex flex-col gap-5 rounded-sm border border-line bg-surface p-4 md:p-5"
      onChange={() => setDone(false)}
    >
      <h2 className="text-h3 font-semibold text-ink">{ts("seller.promotions.newOffer")}</h2>
      <Field id="title" label={ts("seller.promotions.form.offerName")}>
        <input id="title" name="title" maxLength={80} className={inputClass} />
      </Field>
      <fieldset>
        <legend className="text-body-sm font-medium text-ink">
          {ts("seller.promotions.form.discount")}
        </legend>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {(["percent", "flat"] as const).map((k) => (
            <label
              key={k}
              className={cn(
                "flex h-11 cursor-pointer items-center gap-2 rounded-sm border px-3 text-body-sm",
                kind === k
                  ? "border-navy bg-navy-subtle font-medium text-navy"
                  : "border-control text-ink",
              )}
            >
              <input
                type="radio"
                name="kind"
                checked={kind === k}
                onChange={() => setKind(k)}
                className="size-4 accent-navy"
              />
              {k === "percent"
                ? ts("seller.promotions.form.percentOff")
                : ts("seller.promotions.form.rupeesOff")}
            </label>
          ))}
          <label className="flex items-center gap-2 text-body-sm text-ink-2">
            <span className="sr-only">
              {kind === "percent"
                ? ts("seller.promotions.form.percentOff")
                : ts("seller.promotions.form.rupeesOff")}
            </span>
            {kind === "flat" ? "₹" : null}
            <input
              name="amount"
              inputMode="numeric"
              className={`${inputClass} w-24 tabular-nums`}
            />
            {kind === "percent" ? "%" : null}
          </label>
        </div>
      </fieldset>
      <div className="grid gap-5 sm:grid-cols-2">
        <Field id="start" label={ts("seller.promotions.form.startsOn")}>
          <input
            id="start"
            name="start"
            type="date"
            min={today()}
            defaultValue={today()}
            className={inputClass}
          />
        </Field>
        <Field id="end" label={ts("seller.promotions.form.endsOn")}>
          <input id="end" name="end" type="date" min={today()} className={inputClass} />
        </Field>
      </div>
      <fieldset>
        <legend className="text-body-sm font-medium text-ink">
          {ts("seller.promotions.form.products")}
        </legend>
        {products.length === 0 ? (
          <p className="mt-2 text-body-sm text-ink-2">
            {ts("seller.promotions.form.needLiveProduct")}
          </p>
        ) : (
          <ul className="mt-2 max-h-64 overflow-y-auto rounded-sm border border-line">
            {products.map((p) => (
              <li key={p.id}>
                <label className="flex min-h-11 cursor-pointer items-center gap-3 px-3 text-body-sm text-ink hover:bg-sunken">
                  <input
                    type="checkbox"
                    checked={picked.includes(p.id)}
                    onChange={(e) =>
                      setPicked((x) =>
                        e.target.checked ? [...x, p.id] : x.filter((i) => i !== p.id),
                      )
                    }
                    className="size-4 accent-navy"
                  />
                  {p.title}
                </label>
              </li>
            ))}
          </ul>
        )}
      </fieldset>
      <p className="text-body-sm text-ink-2">
        {ts("seller.promotions.form.note")}
      </p>
      {error ? (
        <p
          role="alert"
          className="rounded-sm bg-danger-subtle px-3 py-2.5 text-body-sm text-danger"
        >
          {error}
        </p>
      ) : null}
      <div className="flex items-center gap-3">
        <Button type="submit" loading={busy}>
          {ts("seller.promotions.sendForApproval")}
        </Button>
        <p aria-live="polite" className="text-body-sm text-success">
          {done ? ts("seller.promotions.form.sent") : null}
        </p>
      </div>
    </form>
  );
}

export function PausePromotion({ id }: { id: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <span className="inline-flex items-center gap-2">
      <Button
        size="sm"
        variant="ghost"
        loading={busy}
        onClick={async () => {
          if (!window.confirm(ts("seller.promotions.endConfirm"))) return;
          setBusy(true);
          setError(null);
          try {
            await clientApi.promotions.pause({ id });
            router.refresh();
          } catch (e) {
            setError(errorMessage(e));
          } finally {
            setBusy(false);
          }
        }}
      >
        {ts("seller.promotions.endOffer")}
      </Button>
      {error ? (
        <span role="alert" className="text-caption text-danger">
          {error}
        </span>
      ) : null}
    </span>
  );
}
