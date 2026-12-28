/**
 * BEFORE / AFTER for a change to a live product (approval queue). Every changed part gets its own row with the
 * live version on the left and the seller's change on the right (stacked on narrow panes, via a container
 * query); words added or removed are marked; parts that did not change are folded away at the bottom.
 * Server and client safe.
 */
import { ta } from "@toumun/i18n/admin";
import type { ReactNode } from "react";
import { CaretRight } from "@phosphor-icons/react/ssr";
import type { ProductVersionFull } from "@toumun/contracts";
import { CONDITION_LABEL, LEGAL_FIELDS } from "@toumun/contracts/constants";
import { cn } from "@toumun/ui-web";
import { money } from "@/lib/format";
import { MediaFrame } from "./media-frame";
import { LegalList, SecondHandFacts, SpecsList, specLabel } from "./product-view";

/* Word diff ------------------------------------------------------------------------------------------------ */

type Part = { text: string; op: "same" | "add" | "del" };

const tokens = (s: string): string[] => s.match(/\s+|[^\s]+/g) ?? [];

/** Longest-common-subsequence diff over words (or lines for long texts), merged into runs. */
export function diffText(before: string, after: string): Part[] {
  let a = tokens(before);
  let b = tokens(after);
  // Long descriptions: compare line by line instead, so it stays fast.
  if (a.length * b.length > 400_000) {
    a = before.split(/(?<=\n)/);
    b = after.split(/(?<=\n)/);
  }
  if (a.length * b.length > 4_000_000)
    return [
      { text: before, op: "del" },
      { text: after, op: "add" },
    ];
  const n = a.length;
  const m = b.length;
  const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      dp[i]![j] = a[i] === b[j] ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
  const out: Part[] = [];
  const push = (text: string, op: Part["op"]) => {
    const last = out[out.length - 1];
    if (last && last.op === op) last.text += text;
    else out.push({ text, op });
  };
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      push(a[i]!, "same");
      i++;
      j++;
    } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) push(a[i++]!, "del");
    else push(b[j++]!, "add");
  }
  while (i < n) push(a[i++]!, "del");
  while (j < m) push(b[j++]!, "add");
  return out;
}

/** One side of a text diff: the "before" side shows removed words, the "after" side added ones. */
function DiffSide({
  parts,
  side,
  empty,
}: {
  parts: Part[];
  side: "before" | "after";
  empty: string;
}) {
  const shown = parts.filter(
    (p) => p.op === "same" || p.op === (side === "before" ? "del" : "add"),
  );
  if (!shown.some((p) => p.text.trim())) return <span className="text-ink-3">{empty}</span>;
  return (
    <>
      {shown.map((p, i) =>
        p.op === "same" ? (
          <span key={i}>{p.text}</span>
        ) : p.op === "del" ? (
          <del
            key={i}
            className="rounded-xs bg-danger-subtle [box-decoration-break:clone] text-danger decoration-danger/60"
          >
            <span className="sr-only">{ta("admin.prod.diff.removedSr")} </span>
            {p.text}
          </del>
        ) : (
          <ins
            key={i}
            className="rounded-xs bg-success-subtle [box-decoration-break:clone] text-success no-underline"
          >
            <span className="sr-only">{ta("admin.prod.diff.addedSr")} </span>
            {p.text}
          </ins>
        ),
      )}
    </>
  );
}

/* Layout --------------------------------------------------------------------------------------------------- */

function Side({
  label,
  tone,
  children,
}: {
  label: string;
  tone: "before" | "after";
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        "min-w-0 rounded-sm border p-3",
        tone === "before" ? "border-line bg-sunken/40" : "border-warning/35 bg-warning-subtle/30",
      )}
    >
      <p
        className={cn(
          "tracking-wide mb-1.5 text-micro font-semibold uppercase",
          tone === "before" ? "text-ink-3" : "text-warning",
        )}
      >
        {label}
      </p>
      <div className="min-w-0 text-body-sm break-words text-ink">{children}</div>
    </div>
  );
}

function ChangeRow({
  title,
  before,
  after,
}: {
  title: string;
  before: ReactNode;
  after: ReactNode;
}) {
  return (
    <section className="min-w-0 border-t border-line py-4 first:border-t-0 first:pt-0">
      <h3 className="mb-2 flex items-center gap-2 text-body-sm font-semibold text-ink">
        {title}
        <span className="inline-flex h-5 items-center rounded-full bg-warning-subtle px-2 text-micro font-semibold text-warning ring-1 ring-warning/20 ring-inset">
          {ta("admin.prod.diff.changed")}
        </span>
      </h3>
      <div className="@xl:grid-cols-2 grid min-w-0 gap-2">
        <Side label={ta("admin.prod.diff.before")} tone="before">
          {before}
        </Side>
        <Side label={ta("admin.prod.diff.after")} tone="after">
          {after}
        </Side>
      </div>
    </section>
  );
}

function Photos({
  keys,
  other,
  side,
  title,
}: {
  keys: string[];
  other: string[];
  side: "before" | "after";
  title: string;
}) {
  if (!keys.length) return <span className="text-ink-3">{ta("admin.prod.view.noPhotos")}</span>;
  return (
    <ul className="max-w-md grid grid-cols-3 gap-1.5">
      {keys.map((k, i) => {
        const marked = !other.includes(k);
        return (
          <li key={`${k}-${i}`} className="relative min-w-0">
            <MediaFrame
              src={k}
              alt={ta("admin.prod.view.photoN", { n: i + 1, title })}
              ratio="1/1"
              zoomable
              sizes="160px"
              className={cn(
                marked && side === "after" && "ring-2 ring-success",
                marked && side === "before" && "opacity-70 ring-2 ring-danger",
              )}
            />
            {marked ? (
              <span
                className={cn(
                  "pointer-events-none absolute top-1 left-1 rounded-xs px-1.5 py-0.5 text-micro font-semibold text-white",
                  side === "after" ? "bg-success" : "bg-danger",
                )}
              >
                {side === "after" ? ta("admin.prod.diff.new") : ta("admin.prod.diff.removed")}
              </span>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

type RowState = "same" | "added" | "removed" | "changed";

/** Key/value rows compared in one table: added, removed and changed rows are marked. */
function KeyValueCompare({ rows }: { rows: { label: string; before: string; after: string }[] }) {
  const state = (r: { before: string; after: string }): RowState =>
    r.before === r.after ? "same" : !r.before ? "added" : !r.after ? "removed" : "changed";
  const mark: Record<Exclude<RowState, "same">, { label: string; cls: string }> = {
    added: { label: ta("admin.prod.diff.added"), cls: "bg-success-subtle text-success" },
    removed: { label: ta("admin.prod.diff.removed"), cls: "bg-danger-subtle text-danger" },
    changed: { label: ta("admin.prod.diff.changed"), cls: "bg-warning-subtle text-warning" },
  };
  return (
    <div className="min-w-0 overflow-hidden rounded-sm border border-line">
      <table className="w-full table-fixed border-collapse text-left text-body-sm">
        <caption className="sr-only">{ta("admin.prod.diff.tableCaption")}</caption>
        <thead>
          <tr className="bg-head text-caption text-ink-3 [&>th]:border-b [&>th]:border-line [&>th]:px-2.5 [&>th]:py-2 [&>th]:font-medium">
            <th scope="col" className="w-[30%]">
              {ta("admin.prod.diff.what")}
            </th>
            <th scope="col">{ta("admin.prod.diff.before")}</th>
            <th scope="col">{ta("admin.prod.diff.after")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const s = state(r);
            return (
              <tr
                key={r.label}
                className={cn(
                  "align-top [&>*]:border-b [&>*]:border-line/70 [&>*]:px-2.5 [&>*]:py-2 last:[&>*]:border-b-0",
                  s === "same" && "text-ink-3",
                )}
              >
                <th scope="row" className="font-medium break-words">
                  {r.label}
                  {s !== "same" ? (
                    <span
                      className={cn(
                        "mt-1 block w-fit rounded-xs px-1.5 text-micro font-semibold",
                        mark[s].cls,
                      )}
                    >
                      {mark[s].label}
                    </span>
                  ) : null}
                </th>
                <td
                  className={cn(
                    "break-words",
                    s === "removed" || s === "changed"
                      ? "text-danger line-through decoration-danger/50"
                      : "",
                  )}
                >
                  {r.before || "—"}
                </td>
                <td
                  className={cn(
                    "break-words",
                    s === "added" || s === "changed" ? "font-medium text-success" : "",
                  )}
                >
                  {r.after || "—"}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function specRows(before: ProductVersionFull["specs"], after: ProductVersionFull["specs"]) {
  const keys = [...new Set([...before.map((s) => s.key), ...after.map((s) => s.key)])];
  return keys.map((k) => ({
    label: specLabel(k),
    before: before.find((s) => s.key === k)?.value ?? "",
    after: after.find((s) => s.key === k)?.value ?? "",
  }));
}

function legalRows(before: ProductVersionFull, after: ProductVersionFull) {
  return [
    ...LEGAL_FIELDS.map((f) => ({
      label: f.label,
      before: before.legal[f.key] ?? "",
      after: after.legal[f.key] ?? "",
    })).filter((r) => r.before || r.after),
    {
      label: ta("admin.prod.view.origin"),
      before: before.countryOfOrigin,
      after: after.countryOfOrigin,
    },
  ];
}

function secondHandRows(b: ProductVersionFull["secondHand"], a: ProductVersionFull["secondHand"]) {
  const yn = (v: boolean | undefined) =>
    v === undefined ? "" : v ? ta("admin.prod.view.yes") : ta("admin.prod.view.no");
  return [
    {
      label: ta("admin.prod.sh.condition"),
      before: b ? CONDITION_LABEL[b.condition] : "",
      after: a ? CONDITION_LABEL[a.condition] : "",
    },
    {
      label: ta("admin.prod.sh.note"),
      before: b?.conditionNote ?? "",
      after: a?.conditionNote ?? "",
    },
    {
      label: ta("admin.prod.sh.priceWhenNew"),
      before: b?.priceWhenNewPaise ? money(b.priceWhenNewPaise) : "",
      after: a?.priceWhenNewPaise ? money(a.priceWhenNewPaise) : "",
    },
    {
      label: ta("admin.prod.sh.billBox"),
      before: yn(b?.hasBillAndBox),
      after: yn(a?.hasBillAndBox),
    },
    { label: ta("admin.prod.sh.usedAge"), before: b?.usedAge ?? "", after: a?.usedAge ?? "" },
    {
      label: ta("admin.prod.sh.warranty"),
      before: b?.warrantyLeft ?? "",
      after: a?.warrantyLeft ?? "",
    },
    { label: ta("admin.prod.sh.imei"), before: b?.imeiMasked ?? "", after: a?.imeiMasked ?? "" },
    {
      label: ta("admin.prod.sh.ownership"),
      before: yn(b?.ownershipDeclared),
      after: yn(a?.ownershipDeclared),
    },
  ].filter((r) => r.before || r.after);
}

/** The full before/after for a waiting change. `before` = live now, `after` = the seller's change. */
export function CompareView({
  before,
  after,
}: {
  before: ProductVersionFull;
  after: ProductVersionFull;
}) {
  const parts: { key: string; title: string; changed: boolean; plain: ReactNode }[] = [
    {
      key: "title",
      title: ta("admin.prod.field.title"),
      changed: before.title !== after.title,
      plain: <p className="text-body-sm break-words">{after.title}</p>,
    },
    {
      key: "photos",
      title: ta("admin.prod.field.photos"),
      changed: !same(before.imageKeys, after.imageKeys),
      plain: (
        <Photos keys={after.imageKeys} other={after.imageKeys} side="after" title={after.title} />
      ),
    },
    {
      key: "description",
      title: ta("admin.prod.field.description"),
      changed: before.description !== after.description,
      plain: (
        <p className="max-w-prose text-body-sm break-words whitespace-pre-line text-ink-2">
          {after.description || ta("admin.prod.view.noDescription")}
        </p>
      ),
    },
    {
      key: "category",
      title: ta("admin.prod.field.category"),
      changed: before.categoryId !== after.categoryId,
      plain: <p className="text-body-sm">{after.categoryName}</p>,
    },
    {
      key: "brand",
      title: ta("admin.prod.field.brand"),
      changed: before.brand !== after.brand,
      plain: <p className="text-body-sm">{after.brand || ta("admin.prod.view.noBrand")}</p>,
    },
    {
      key: "specs",
      title: ta("admin.prod.field.specs"),
      changed: !same(before.specs, after.specs),
      plain: <SpecsList specs={after.specs} />,
    },
    {
      key: "legal",
      title: ta("admin.prod.field.legal"),
      changed: !same(before.legal, after.legal) || before.countryOfOrigin !== after.countryOfOrigin,
      plain: <LegalList legal={after.legal} country={after.countryOfOrigin} />,
    },
    {
      key: "secondHand",
      title: ta("admin.prod.field.secondHand"),
      changed: !same(before.secondHand, after.secondHand),
      plain: after.secondHand ? <SecondHandFacts sh={after.secondHand} /> : null,
    },
  ];

  const titleDiff = diffText(before.title, after.title);
  const descDiff = diffText(before.description, after.description);
  const rows: Record<string, ReactNode> = {
    title: (
      <ChangeRow
        title={ta("admin.prod.field.title")}
        before={<DiffSide parts={titleDiff} side="before" empty="—" />}
        after={<DiffSide parts={titleDiff} side="after" empty="—" />}
      />
    ),
    photos: (
      <ChangeRow
        title={ta("admin.prod.field.photos")}
        before={
          <Photos
            keys={before.imageKeys}
            other={after.imageKeys}
            side="before"
            title={before.title}
          />
        }
        after={
          <Photos
            keys={after.imageKeys}
            other={before.imageKeys}
            side="after"
            title={after.title}
          />
        }
      />
    ),
    description: (
      <ChangeRow
        title={ta("admin.prod.field.description")}
        before={
          <p className="whitespace-pre-line">
            <DiffSide parts={descDiff} side="before" empty={ta("admin.prod.view.noDescription")} />
          </p>
        }
        after={
          <p className="whitespace-pre-line">
            <DiffSide parts={descDiff} side="after" empty={ta("admin.prod.view.noDescription")} />
          </p>
        }
      />
    ),
    category: (
      <ChangeRow
        title={ta("admin.prod.field.category")}
        before={before.categoryName}
        after={after.categoryName}
      />
    ),
    brand: (
      <ChangeRow
        title={ta("admin.prod.field.brand")}
        before={before.brand || <span className="text-ink-3">{ta("admin.prod.view.noBrand")}</span>}
        after={after.brand || <span className="text-ink-3">{ta("admin.prod.view.noBrand")}</span>}
      />
    ),
    specs: (
      <section className="min-w-0 border-t border-line py-4 first:border-t-0 first:pt-0">
        <h3 className="mb-2 text-body-sm font-semibold text-ink">{ta("admin.prod.field.specs")}</h3>
        <KeyValueCompare rows={specRows(before.specs, after.specs)} />
      </section>
    ),
    legal: (
      <section className="min-w-0 border-t border-line py-4 first:border-t-0 first:pt-0">
        <h3 className="mb-2 text-body-sm font-semibold text-ink">{ta("admin.prod.field.legal")}</h3>
        <KeyValueCompare rows={legalRows(before, after)} />
      </section>
    ),
    secondHand: (
      <section className="min-w-0 border-t border-line py-4 first:border-t-0 first:pt-0">
        <h3 className="mb-2 text-body-sm font-semibold text-ink">
          {ta("admin.prod.field.secondHand")}
        </h3>
        <KeyValueCompare rows={secondHandRows(before.secondHand, after.secondHand)} />
      </section>
    ),
  };

  const changed = parts.filter((p) => p.changed);
  const unchanged = parts.filter((p) => !p.changed && p.plain);
  return (
    <div className="@container min-w-0">
      {changed.length ? (
        changed.map((p) => <div key={p.key}>{rows[p.key]}</div>)
      ) : (
        <p className="text-body-sm text-ink-3">{ta("admin.prod.diff.nothingChanged")}</p>
      )}
      {unchanged.length ? (
        <details className="group mt-2 rounded-sm border border-line">
          <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 px-3 text-body-sm font-medium text-ink-2 hover:text-ink [&::-webkit-details-marker]:hidden">
            <CaretRight
              size={14}
              aria-hidden
              className="transition-transform group-open:rotate-90"
            />
            {ta("admin.prod.diff.unchanged", { count: unchanged.length })}
            <span className="font-normal truncate text-caption text-ink-3">
              {unchanged.map((p) => p.title).join(", ")}
            </span>
          </summary>
          <div className="flex flex-col gap-4 border-t border-line p-3">
            {unchanged.map((p) => (
              <div key={p.key} className="min-w-0">
                <p className="mb-1 text-caption font-medium text-ink-3">{p.title}</p>
                {p.plain}
              </div>
            ))}
          </div>
        </details>
      ) : null}
    </div>
  );
}
