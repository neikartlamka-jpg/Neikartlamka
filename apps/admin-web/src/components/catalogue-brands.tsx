"use client";

/**
 * Brand actions (phase2plan.md 4.3): add a brand, rename it and set its logo, and merge spellings of the same
 * brand (its products move to the one that stays). Logos always sit in a square, letterboxed frame.
 */
import { ta } from "@toumun/i18n/admin";
import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { GitMerge, MagnifyingGlass, PencilSimple, Plus } from "@phosphor-icons/react";
import type { AdminBrandRow } from "@toumun/contracts";
import { Button, cn, inputClass } from "@toumun/ui-web";
import { clientApi, errorMessage } from "@/lib/client-api";
import { rich } from "@/lib/rich";
import { FieldHint } from "./field-hint";
import { MediaFrame } from "./media-frame";
import { toast } from "./toast";
import { FormDialog, hintClass, ImagePicker, labelClass } from "./catalogue-ui";

/* Add ---------------------------------------------------------------------------------------------------------- */

export function AddBrandButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>
        <Plus size={16} aria-hidden />
        {ta("admin.cat.brand.add")}
      </Button>
      {open ? <BrandDialog brand={null} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

/** Add a brand, or rename one and change its logo. */
function BrandDialog({ brand, onClose }: { brand: AdminBrandRow | null; onClose: () => void }) {
  const router = useRouter();
  const [name, setName] = useState(brand?.name ?? "");
  const [logo, setLogo] = useState<string | null>(brand?.logoKey ?? null);
  const [nameErr, setNameErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const n = name.trim();
    if (n.length < 1 || n.length > 60) {
      setNameErr(ta("admin.cat.brand.err.name"));
      document.getElementById("brand-name")?.focus();
      return;
    }
    setNameErr(null);
    setBusy(true);
    setError(null);
    try {
      if (!brand) {
        await clientApi.admin.catalog.createBrand({ name: n, logoKey: logo });
        toast(ta("admin.cat.brand.added", { name: n }));
      } else {
        if (n !== brand.name) await clientApi.catalogAdmin.renameBrand({ id: brand.id, name: n });
        if (logo !== brand.logoKey)
          await clientApi.admin.catalog.setBrandLogo({ id: brand.id, logoKey: logo });
        toast(ta("admin.cat.brand.saved", { name: n }));
      }
      onClose();
      router.refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <FormDialog
      open
      onClose={onClose}
      title={
        brand
          ? ta("admin.cat.brand.editTitle", { name: brand.name })
          : ta("admin.cat.brand.newTitle")
      }
      description={brand ? ta("admin.cat.brand.editHint") : ta("admin.cat.brand.newHint")}
      onSubmit={save}
      error={error}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {ta("admin.common.cancel")}
          </Button>
          <Button type="submit" loading={busy}>
            {brand ? ta("admin.cat.brand.save") : ta("admin.cat.brand.create")}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-5">
        <div>
          <label htmlFor="brand-name" className={labelClass}>
            {ta("admin.cat.brand.name")}
          </label>
          <input
            id="brand-name"
            value={name}
            maxLength={60}
            autoComplete="off"
            onChange={(e) => setName(e.target.value)}
            aria-invalid={nameErr ? true : undefined}
            aria-describedby={nameErr ? "brand-name-err brand-name-hint" : "brand-name-hint"}
            className={cn(inputClass, "mt-1.5")}
          />
          {nameErr ? (
            <FieldHint id="brand-name-err" tone="error">
              {nameErr}
            </FieldHint>
          ) : null}
          <p id="brand-name-hint" className={hintClass}>
            {brand?.productCount
              ? ta("admin.cat.brand.renameHint", { count: brand.productCount })
              : ta("admin.cat.brand.nameHint")}
          </p>
        </div>
        <ImagePicker
          value={logo}
          onChange={setLogo}
          label={ta("admin.cat.brand.logo")}
          hint={ta("admin.cat.brand.logoHint")}
          alt={ta("admin.cat.brand.logoOf", { name: name.trim() || ta("admin.cat.brand.name") })}
        />
      </div>
    </FormDialog>
  );
}

/* Row actions -------------------------------------------------------------------------------------------------- */

export function BrandActions({ brand }: { brand: AdminBrandRow }) {
  const [mode, setMode] = useState<"edit" | "merge" | null>(null);
  return (
    <div className="flex flex-wrap justify-end gap-1">
      <Button
        variant="ghost"
        size="sm"
        className="h-11 sm:h-9"
        onClick={() => setMode("edit")}
        aria-label={`${ta("admin.cat.brand.edit")}: ${brand.name}`}
      >
        <PencilSimple size={16} aria-hidden />
        {ta("admin.cat.brand.edit")}
      </Button>
      <Button
        variant="ghost"
        size="sm"
        className="h-11 sm:h-9"
        onClick={() => setMode("merge")}
        aria-label={`${ta("admin.cat.brand.merge")}: ${brand.name}`}
      >
        <GitMerge size={16} aria-hidden />
        {ta("admin.cat.brand.merge")}
      </Button>
      {mode === "edit" ? <BrandDialog brand={brand} onClose={() => setMode(null)} /> : null}
      {mode === "merge" ? <MergeDialog brand={brand} onClose={() => setMode(null)} /> : null}
    </div>
  );
}

type Pick = { id: string; name: string; productCount: number };

function MergeDialog({ brand, onClose }: { brand: AdminBrandRow; onClose: () => void }) {
  const router = useRouter();
  const [other, setOther] = useState<Pick | null>(brand.lookalikes[0] ?? null);
  const [keep, setKeep] = useState<"other" | "this">("other");
  const [q, setQ] = useState("");
  const [found, setFound] = useState<Pick[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function search() {
    const text = q.trim();
    if (text.length < 1) return;
    setSearching(true);
    setError(null);
    try {
      const r = await clientApi.admin.catalog.brands({
        q: text,
        duplicatesOnly: false,
        page: 1,
        pageSize: 10,
      });
      setFound(r.items.filter((b) => b.id !== brand.id));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSearching(false);
    }
  }

  const self: Pick = { id: brand.id, name: brand.name, productCount: brand.productCount };
  const from = other ? (keep === "other" ? self : other) : null;
  const into = other ? (keep === "other" ? other : self) : null;
  const choices = [
    ...brand.lookalikes,
    ...(found ?? []).filter((f) => !brand.lookalikes.some((l) => l.id === f.id)),
  ];

  async function merge(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!from || !into) {
      setError(ta("admin.cat.brand.mergePick"));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const r = await clientApi.catalogAdmin.mergeBrands({ fromId: from.id, intoId: into.id });
      toast(ta("admin.cat.brand.merged", { count: r.moved, name: into.name }));
      onClose();
      router.refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <FormDialog
      open
      onClose={onClose}
      title={ta("admin.cat.brand.mergeTitle", { name: brand.name })}
      description={ta("admin.cat.brand.mergeHint")}
      onSubmit={merge}
      error={error}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {ta("admin.common.cancel")}
          </Button>
          <Button type="submit" variant="danger" loading={busy} disabled={!other}>
            {into
              ? ta("admin.cat.brand.mergeInto", { name: into.name })
              : ta("admin.cat.brand.merge")}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-5">
        <fieldset className="min-w-0">
          <legend className={labelClass}>{ta("admin.cat.brand.mergeWith")}</legend>
          {choices.length ? (
            <ul className="mt-2 flex flex-col gap-1.5">
              {choices.map((c) => (
                <li key={c.id}>
                  <label
                    className={cn(
                      "flex min-h-11 cursor-pointer items-center gap-3 rounded-sm border px-3 py-2",
                      other?.id === c.id
                        ? "border-navy bg-navy-subtle/50"
                        : "border-line hover:border-control",
                    )}
                  >
                    <input
                      type="radio"
                      name="merge-other"
                      checked={other?.id === c.id}
                      onChange={() => setOther(c)}
                      className="size-[1.125rem] shrink-0 accent-navy"
                    />
                    <span className="min-w-0 flex-1 truncate text-body-sm font-medium text-ink">
                      {c.name}
                    </span>
                    <span className="num shrink-0 text-caption text-ink-3">
                      {ta("admin.cat.brand.products", { count: c.productCount })}
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-1.5 text-body-sm text-ink-2">{ta("admin.cat.brand.noLookalikes")}</p>
          )}
        </fieldset>

        <div>
          <label htmlFor="merge-q" className={labelClass}>
            {ta("admin.cat.brand.findOther")}
          </label>
          <div className="mt-1.5 flex gap-2">
            <input
              id="merge-q"
              type="search"
              value={q}
              maxLength={80}
              autoComplete="off"
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void search();
                }
              }}
              className={cn(inputClass, "min-w-0 flex-1")}
            />
            <Button
              variant="secondary"
              onClick={() => void search()}
              loading={searching}
              disabled={!q.trim()}
            >
              {searching ? null : <MagnifyingGlass size={16} aria-hidden />}
              {ta("admin.cat.brand.search")}
            </Button>
          </div>
          <p aria-live="polite" className={found ? hintClass : "sr-only"}>
            {found ? ta("admin.cat.brand.found", { count: found.length }) : ""}
          </p>
        </div>

        {other ? (
          <fieldset className="min-w-0">
            <legend className={labelClass}>{ta("admin.cat.brand.keepWhich")}</legend>
            <div className="mt-2 grid gap-1.5 sm:grid-cols-2">
              {(
                [
                  ["other", other],
                  ["this", self],
                ] as const
              ).map(([k, b]) => (
                <label
                  key={k}
                  className={cn(
                    "flex min-h-11 cursor-pointer items-center gap-3 rounded-sm border px-3 py-2",
                    keep === k
                      ? "border-navy bg-navy-subtle/50"
                      : "border-line hover:border-control",
                  )}
                >
                  <input
                    type="radio"
                    name="merge-keep"
                    checked={keep === k}
                    onChange={() => setKeep(k)}
                    className="size-[1.125rem] shrink-0 accent-navy"
                  />
                  <span className="min-w-0 truncate text-body-sm font-medium text-ink">
                    {b.name}
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
        ) : null}

        {from && into ? (
          <p
            className="rounded-sm border border-warning/30 bg-warning-subtle px-3 py-2.5 text-body-sm text-ink"
            aria-live="polite"
          >
            {rich(ta("admin.cat.brand.mergeSummary", { count: from.productCount }), {
              from: <strong className="font-semibold">{from.name}</strong>,
              into: <strong className="font-semibold">{into.name}</strong>,
            })}
          </p>
        ) : null}
      </div>
    </FormDialog>
  );
}

/** A brand logo in a fixed square, letterboxed so any shape fits. */
export function BrandLogo({
  brand,
  className,
}: {
  brand: Pick & { logoKey: string | null };
  className?: string;
}) {
  return (
    <MediaFrame
      src={brand.logoKey}
      alt={ta("admin.cat.brand.logoOf", { name: brand.name })}
      ratio="1/1"
      fit="contain"
      sizes="96px"
      className={cn("w-11 shrink-0 bg-surface", className)}
    />
  );
}
