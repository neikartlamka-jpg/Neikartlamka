/**
 * Read-only pieces of a product listing, shared by the product page and the approval queue (server and client
 * safe: no hooks here). Every photo sits in a MediaFrame, so a seller's huge or odd-shaped picture can never push
 * the layout or overflow the screen.
 *
 *   <ProductGallery keys={v.imageKeys} title={v.title} />
 *   <ListingView v={review.current} />          // the whole listing, as a customer would read it
 */
import { ta } from "@toumun/i18n/admin";
import type { ReactNode } from "react";
import { Recycle, Warning } from "@phosphor-icons/react/ssr";
import type { ProductFlag, ProductVersionFull } from "@toumun/contracts";
import { CONDITION_LABEL, LEGAL_FIELDS, SPEC_SUGGESTIONS } from "@toumun/contracts/constants";
import { cn } from "@toumun/ui-web";
import { money } from "@/lib/format";
import { MediaFrame } from "./media-frame";

/** "shelfLife" → "Shelf life"; a seller's own label stays as typed. */
export const specLabel = (key: string) =>
  SPEC_SUGGESTIONS.find((s) => s.key.toLowerCase() === key.toLowerCase())?.label ?? key;

/** Where a prohibited word was found, in words. */
export const flagField = (f: ProductFlag["field"]) =>
  ({
    title: ta("admin.prod.flag.inTitle"),
    description: ta("admin.prod.flag.inDescription"),
    brand: ta("admin.prod.flag.inBrand"),
    specs: ta("admin.prod.flag.inSpecs"),
  })[f];

/** Photos: the cover large, the rest in a grid. Each one opens full-screen. */
export function ProductGallery({
  keys,
  title,
  className,
  sizes = "(max-width: 768px) 50vw, 320px",
}: {
  keys: string[];
  title: string;
  className?: string;
  sizes?: string;
}) {
  if (!keys.length)
    return <p className="text-body-sm text-ink-3">{ta("admin.prod.view.noPhotos")}</p>;
  return (
    <ul className={cn("grid grid-cols-3 gap-2 sm:grid-cols-4", className)}>
      {keys.map((k, i) => (
        <li key={`${k}-${i}`} className={cn("min-w-0", i === 0 && "col-span-2 row-span-2")}>
          <MediaFrame
            src={k}
            alt={ta("admin.prod.view.photoN", { n: i + 1, title })}
            ratio="1/1"
            zoomable
            sizes={i === 0 ? "(max-width: 768px) 66vw, 480px" : sizes}
            preload={i === 0}
          />
        </li>
      ))}
    </ul>
  );
}

/** A small label above a block of a listing. */
export function FieldLabel({ children, extra }: { children: ReactNode; extra?: ReactNode }) {
  return (
    <p className="flex flex-wrap items-center gap-2 text-caption font-medium text-ink-3">
      {children}
      {extra}
    </p>
  );
}

export function SpecsList({ specs }: { specs: { key: string; value: string }[] }) {
  if (!specs.length)
    return <p className="text-body-sm text-ink-3">{ta("admin.prod.view.noSpecs")}</p>;
  return (
    <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-body-sm sm:grid-cols-[minmax(8rem,max-content)_minmax(0,1fr)]">
      {specs.map((s) => (
        <div key={s.key} className="contents">
          <dt className="text-ink-2 max-sm:mt-1 max-sm:text-caption max-sm:text-ink-3">
            {specLabel(s.key)}
          </dt>
          <dd className="min-w-0 break-words text-ink">{s.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function LegalList({ legal, country }: { legal: Record<string, string>; country: string }) {
  const rows = LEGAL_FIELDS.filter((f) => legal[f.key]?.trim());
  return (
    <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-body-sm sm:grid-cols-[minmax(8rem,max-content)_minmax(0,1fr)]">
      {rows.map((f) => (
        <div key={f.key} className="contents">
          <dt className="text-ink-2 max-sm:mt-1 max-sm:text-caption max-sm:text-ink-3">
            {f.label}
          </dt>
          <dd className="min-w-0 break-words text-ink">{legal[f.key]}</dd>
        </div>
      ))}
      <dt className="text-ink-2 max-sm:mt-1 max-sm:text-caption max-sm:text-ink-3">
        {ta("admin.prod.view.origin")}
      </dt>
      <dd className="min-w-0 break-words text-ink">{country || "—"}</dd>
    </dl>
  );
}

type SecondHand = NonNullable<ProductVersionFull["secondHand"]>;

/** Second-hand facts. The IMEI is always masked (only the last 4 digits). */
export function SecondHandFacts({ sh }: { sh: SecondHand }) {
  const items: { label: string; value: string }[] = [
    { label: ta("admin.prod.sh.condition"), value: CONDITION_LABEL[sh.condition] },
    { label: ta("admin.prod.sh.note"), value: sh.conditionNote || ta("admin.prod.view.notGiven") },
    {
      label: ta("admin.prod.sh.priceWhenNew"),
      value: sh.priceWhenNewPaise ? money(sh.priceWhenNewPaise) : ta("admin.prod.view.notGiven"),
    },
    {
      label: ta("admin.prod.sh.billBox"),
      value: sh.hasBillAndBox ? ta("admin.prod.view.yes") : ta("admin.prod.view.no"),
    },
    { label: ta("admin.prod.sh.usedAge"), value: sh.usedAge || ta("admin.prod.view.notGiven") },
    { label: ta("admin.prod.sh.warranty"), value: sh.warrantyLeft || ta("admin.prod.view.none") },
    ...(sh.imeiMasked ? [{ label: ta("admin.prod.sh.imei"), value: sh.imeiMasked }] : []),
    {
      label: ta("admin.prod.sh.ownership"),
      value: sh.ownershipDeclared ? ta("admin.prod.view.yes") : ta("admin.prod.view.no"),
    },
  ];
  return (
    <dl className="grid grid-cols-1 gap-x-6 gap-y-3 text-body-sm sm:grid-cols-2">
      {items.map((f) => (
        <div key={f.label} className="min-w-0">
          <dt className="text-caption text-ink-3">{f.label}</dt>
          <dd className="mt-0.5 break-words whitespace-pre-line text-ink">{f.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Masks an IMEI to its last 4 digits (the API usually does this already). */
export const maskImei = (imei: string) =>
  imei ? (/[•*]/.test(imei) ? imei : `•••• •••• ••• ${imei.slice(-4)}`) : "";

/** Prohibited-word matches in a warning box: the word, why it is not allowed, and where it was found. */
export function FlagsBox({ flags, className }: { flags: ProductFlag[]; className?: string }) {
  if (!flags.length) return null;
  return (
    <section
      aria-label={ta("admin.prod.flag.title")}
      className={cn("rounded-md border border-danger/25 bg-danger-subtle px-4 py-3", className)}
    >
      <p className="flex items-center gap-2 text-body-sm font-semibold text-danger">
        <Warning size={18} weight="fill" aria-hidden className="shrink-0" />
        {ta("admin.prod.flag.title")}
      </p>
      <p className="mt-0.5 text-caption text-ink-2">{ta("admin.prod.flag.body")}</p>
      <ul className="mt-2 flex flex-col gap-1.5">
        {flags.map((f, i) => (
          <li key={`${f.keyword}-${f.field}-${i}`} className="min-w-0 text-body-sm text-ink">
            <span className="font-mono rounded-xs bg-surface px-1.5 py-0.5 font-semibold break-all text-danger ring-1 ring-danger/20">
              {f.keyword}
            </span>{" "}
            <span className="text-ink-2">
              {flagField(f.field)}
              {" · "}
              {f.scope === "second_hand"
                ? ta("admin.prod.flag.scopeUsed")
                : ta("admin.prod.flag.scopeAll")}
              {f.reason ? ` · ${f.reason}` : ""}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** A flag keyword as a chip that can shrink (long words never push the row wider than the screen). */
export function FlagChip({ keyword }: { keyword: string }) {
  return (
    <span className="inline-flex h-6 max-w-full min-w-0 items-center gap-1.5 rounded-full bg-danger-subtle px-2.5 text-caption font-medium text-danger ring-1 ring-danger/15 ring-inset">
      <Warning size={12} weight="fill" aria-hidden className="shrink-0" />
      <span className="truncate">{ta("admin.prod.flag.chip", { keyword })}</span>
    </span>
  );
}

export function SecondHandChip() {
  return (
    <span className="inline-flex h-6 shrink-0 items-center gap-1.5 rounded-full bg-navy-subtle px-2.5 text-caption font-medium whitespace-nowrap text-navy ring-1 ring-navy/15 ring-inset">
      <Recycle size={12} aria-hidden />
      {ta("admin.prod.secondHand")}
    </span>
  );
}

/** The whole listing as a customer would read it: photos, then the words. */
export function ListingView({ v }: { v: ProductVersionFull }) {
  return (
    <div className="@container flex min-w-0 flex-col gap-5">
      <div className="@2xl:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] grid min-w-0 gap-5">
        <ProductGallery keys={v.imageKeys} title={v.title} />
        <div className="flex min-w-0 flex-col gap-4">
          <div className="min-w-0">
            <p className="text-caption text-ink-3">
              {v.categoryName}
              {v.brand ? ` · ${v.brand}` : ""}
            </p>
            <p className="mt-0.5 text-h3 font-semibold break-words text-ink">{v.title}</p>
          </div>
          <div className="min-w-0">
            <FieldLabel>{ta("admin.prod.field.description")}</FieldLabel>
            <p className="max-w-prose mt-1 text-body-sm break-words whitespace-pre-line text-ink-2">
              {v.description || ta("admin.prod.view.noDescription")}
            </p>
          </div>
        </div>
      </div>
      {v.secondHand ? (
        <div className="rounded-md border border-navy/15 bg-navy-subtle/40 p-4">
          <p className="mb-3 flex items-center gap-1.5 text-body-sm font-semibold text-navy">
            <Recycle size={16} aria-hidden /> {ta("admin.prod.field.secondHand")}
          </p>
          <SecondHandFacts sh={v.secondHand} />
        </div>
      ) : null}
      <div className="@2xl:grid-cols-2 grid min-w-0 gap-5">
        <div className="min-w-0">
          <FieldLabel>{ta("admin.prod.field.specs")}</FieldLabel>
          <div className="mt-1.5">
            <SpecsList specs={v.specs} />
          </div>
        </div>
        <div className="min-w-0">
          <FieldLabel>{ta("admin.prod.field.legal")}</FieldLabel>
          <div className="mt-1.5">
            <LegalList legal={v.legal} country={v.countryOfOrigin} />
          </div>
        </div>
      </div>
    </div>
  );
}
