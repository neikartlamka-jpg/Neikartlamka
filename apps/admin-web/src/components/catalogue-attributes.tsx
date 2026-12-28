"use client";

/**
 * Attributes and their options (phase2plan.md 4.3): the product details categories can ask for (size, colour,
 * weight, warranty…). Add or edit one in a dialog (type, unit, whether shoppers pick it as a variant or filter by
 * it, the options of a choice list), or delete it after saying how many categories use it.
 */
import { ta } from "@toumun/i18n/admin";
import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowDown,
  ArrowUp,
  ListBullets,
  MagnifyingGlass,
  PencilSimple,
  Plus,
  Trash,
  X,
} from "@phosphor-icons/react";
import type { AdminAttribute, AttributeInput } from "@toumun/contracts";
import { Button, cn, inputClass } from "@toumun/ui-web";
import { clientApi, errorMessage } from "@/lib/client-api";
import { ConfirmDialog } from "./confirm-dialog";
import { FieldHint } from "./field-hint";
import { toast } from "./toast";
import { Empty } from "./ui";
import {
  attrTypeLabel,
  codeify,
  FormDialog,
  FormSection,
  hintClass,
  IconButton,
  labelClass,
  LiveNote,
  Toggle,
} from "./catalogue-ui";

const TYPES = ["text", "number", "enum", "bool"] as const;
type AttrType = (typeof TYPES)[number];

const typeHint = (t: AttrType) =>
  t === "text"
    ? ta("admin.cat.attr.type.textHint")
    : t === "number"
      ? ta("admin.cat.attr.type.numberHint")
      : t === "enum"
        ? ta("admin.cat.attr.type.enumHint")
        : ta("admin.cat.attr.type.boolHint");

export function AttributeManager({ initial }: { initial: AdminAttribute[] }) {
  const router = useRouter();
  const [editing, setEditing] = useState<AdminAttribute | "new" | null>(null);
  const [removing, setRemoving] = useState<AdminAttribute | null>(null);
  const [q, setQ] = useState("");
  const query = q.trim().toLowerCase();
  const list = query
    ? initial.filter((a) => a.name.toLowerCase().includes(query) || a.code.includes(query))
    : initial;

  return (
    <section
      aria-labelledby="attr-title"
      className="min-w-0 rounded-md border border-line bg-surface"
    >
      <header className="flex flex-col gap-3 border-b border-line px-4 py-3 sm:flex-row sm:items-center">
        <div className="min-w-0 flex-1">
          <h2 id="attr-title" className="text-body font-semibold text-ink">
            {ta("admin.cat.attr.title", { count: initial.length })}
          </h2>
          <p className="text-caption text-ink-3">{ta("admin.cat.attr.hint")}</p>
        </div>
        <Button onClick={() => setEditing("new")}>
          <Plus size={16} aria-hidden />
          {ta("admin.cat.attr.add")}
        </Button>
      </header>

      {initial.length ? (
        <div className="border-b border-line px-4 py-3">
          <div role="search" className="sm:max-w-xs relative w-full">
            <label htmlFor="attr-q" className="sr-only">
              {ta("admin.cat.attr.find")}
            </label>
            <MagnifyingGlass
              size={16}
              aria-hidden
              className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-ink-3"
            />
            <input
              id="attr-q"
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={ta("admin.cat.attr.find")}
              autoComplete="off"
              className={cn(inputClass, "pl-9 text-body-sm")}
            />
          </div>
        </div>
      ) : null}

      {initial.length === 0 ? (
        <Empty
          icon={<ListBullets size={40} aria-hidden />}
          title={ta("admin.cat.attr.empty.title")}
          body={ta("admin.cat.attr.empty.body")}
        />
      ) : list.length === 0 ? (
        <Empty
          title={ta("admin.cat.noMatch", { q: q.trim() })}
          body={ta("admin.cat.attr.noMatchBody")}
        />
      ) : (
        <ul aria-label={ta("admin.cat.attr.listLabel")} className="divide-y divide-line">
          {list.map((a) => (
            <li
              key={a.id}
              className="hover:bg-row-hover grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-4 gap-y-2 px-4 py-3 md:grid-cols-[minmax(0,14rem)_minmax(0,1fr)_7rem_auto] md:items-center"
            >
              <div className="min-w-0">
                <button
                  type="button"
                  onClick={() => setEditing(a)}
                  className="max-w-full rounded-xs text-left text-body-sm font-medium break-words text-ink hover:text-navy hover:underline"
                >
                  {a.name}
                  <span className="sr-only">
                    {", "}
                    {ta("admin.cat.editHint")}
                  </span>
                </button>
                <p className="font-mono truncate text-caption text-ink-3">{a.code}</p>
                <p className="mt-0.5 text-caption text-ink-2">
                  {attrTypeLabel(a.type)}
                  {a.unit ? ` · ${a.unit}` : ""}
                </p>
              </div>
              <div className="col-span-2 row-start-2 flex min-w-0 flex-col gap-1.5 md:col-span-1 md:row-start-auto">
                {a.type === "enum" ? (
                  <ul
                    aria-label={ta("admin.cat.attr.optionsOf", { name: a.name })}
                    className="flex flex-wrap gap-1"
                  >
                    {a.options.slice(0, 6).map((o) => (
                      <li
                        key={o}
                        className="max-w-40 truncate rounded-xs bg-sunken px-1.5 py-0.5 text-caption text-ink-2"
                      >
                        {o}
                      </li>
                    ))}
                    {a.options.length > 6 ? (
                      <li className="px-1 py-0.5 text-caption text-ink-3">
                        {ta("admin.cat.attr.more", { count: a.options.length - 6 })}
                      </li>
                    ) : null}
                  </ul>
                ) : null}
                {a.isVariantAxis || a.isFilterable ? (
                  <p className="text-caption text-ink-2">
                    {[
                      a.isVariantAxis ? ta("admin.cat.attr.variantShort") : null,
                      a.isFilterable ? ta("admin.cat.attr.filterShort") : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                ) : a.type !== "enum" ? (
                  <p className="text-caption text-ink-3">{ta("admin.cat.attr.plain")}</p>
                ) : null}
              </div>
              <p className="col-start-1 row-start-3 text-caption text-ink-2 md:col-start-auto md:row-start-auto md:text-right md:text-body-sm">
                {a.categoryCount ? (
                  ta("admin.cat.attr.usedBy", { count: a.categoryCount })
                ) : (
                  <span className="text-ink-3">{ta("admin.cat.attr.unused")}</span>
                )}
              </p>
              <div className="col-start-2 row-start-1 flex justify-end md:col-start-auto md:row-start-auto">
                <IconButton
                  label={ta("admin.cat.attr.editLabel", { name: a.name })}
                  onClick={() => setEditing(a)}
                >
                  <PencilSimple size={18} aria-hidden />
                </IconButton>
                <IconButton
                  label={ta("admin.cat.attr.deleteLabel", { name: a.name })}
                  onClick={() => setRemoving(a)}
                >
                  <Trash size={18} aria-hidden />
                </IconButton>
              </div>
            </li>
          ))}
        </ul>
      )}

      {editing ? (
        <AttributeEditor
          key={editing === "new" ? "new" : editing.id}
          attr={editing === "new" ? null : editing}
          all={initial}
          onClose={() => setEditing(null)}
          onSaved={(a, isNew) => {
            setEditing(null);
            const text = isNew
              ? ta("admin.cat.attr.added", { name: a.name })
              : ta("admin.cat.attr.saved", { name: a.name });
            toast(text);
            router.refresh();
          }}
        />
      ) : null}

      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(o) => {
          if (!o) setRemoving(null);
        }}
        title={ta("admin.cat.attr.deleteTitle", { name: removing?.name ?? "" })}
        body={
          removing?.categoryCount
            ? ta("admin.cat.attr.deleteUsed", { count: removing.categoryCount })
            : ta("admin.cat.attr.deleteUnused")
        }
        confirmLabel={ta("admin.cat.attr.deleteConfirm")}
        destructive
        irreversible
        done={ta("admin.cat.attr.deleted", { name: removing?.name ?? "" })}
        onConfirm={async () => {
          if (removing) await clientApi.admin.catalog.removeAttribute({ id: removing.id });
        }}
      />
    </section>
  );
}

/* Add / edit --------------------------------------------------------------------------------------------------- */

type Errors = Partial<Record<"code" | "name" | "unit" | "options", string>>;

function AttributeEditor({
  attr,
  all,
  onClose,
  onSaved,
}: {
  attr: AdminAttribute | null;
  all: AdminAttribute[];
  onClose: () => void;
  onSaved: (a: AdminAttribute, isNew: boolean) => void;
}) {
  const [name, setName] = useState(attr?.name ?? "");
  const [code, setCode] = useState(attr?.code ?? "");
  const [codeTouched, setCodeTouched] = useState(Boolean(attr));
  const [type, setType] = useState<AttrType>(attr?.type ?? "text");
  const [unit, setUnit] = useState(attr?.unit ?? "");
  const [variant, setVariant] = useState(attr?.isVariantAxis ?? false);
  const [filterable, setFilterable] = useState(attr?.isFilterable ?? false);
  const [options, setOptions] = useState<string[]>(attr?.options ?? []);
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function check(): Errors {
    const e: Errors = {};
    const n = name.trim();
    if (n.length < 2 || n.length > 40) e.name = ta("admin.cat.attr.err.name");
    const c = code.trim().toLowerCase();
    if (!/^[a-z][a-z0-9_]{1,39}$/.test(c)) e.code = ta("admin.cat.attr.err.code");
    else if (all.some((a) => a.code === c && a.id !== attr?.id))
      e.code = ta("admin.cat.attr.err.codeTaken");
    if (unit.trim().length > 12) e.unit = ta("admin.cat.attr.err.unit");
    if (type === "enum" && options.length < 2) e.options = ta("admin.cat.attr.err.options");
    return e;
  }

  async function save(ev: FormEvent<HTMLFormElement>) {
    ev.preventDefault();
    const e = check();
    setErrors(e);
    const first = (["name", "code", "unit", "options"] as const).find((k) => e[k]);
    if (first) {
      document.getElementById(`attr-${first}`)?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    const input: AttributeInput = {
      ...(attr ? { id: attr.id } : {}),
      code: code.trim().toLowerCase(),
      name: name.trim(),
      type,
      unit: type === "bool" ? null : unit.trim() || null,
      isVariantAxis: variant,
      isFilterable: filterable,
      options: type === "enum" ? options : [],
    };
    try {
      const saved = await clientApi.admin.catalog.saveAttribute(input);
      onSaved(saved, !attr);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const errHint = (k: keyof Errors) =>
    errors[k] ? (
      <FieldHint id={`attr-${k}-err`} tone="error">
        {errors[k]}
      </FieldHint>
    ) : null;

  return (
    <FormDialog
      open
      size="lg"
      onClose={onClose}
      title={
        attr ? ta("admin.cat.attr.editTitle", { name: attr.name }) : ta("admin.cat.attr.newTitle")
      }
      description={ta("admin.cat.attr.editHint")}
      onSubmit={save}
      error={error}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {ta("admin.common.cancel")}
          </Button>
          <Button type="submit" loading={busy}>
            {attr ? ta("admin.cat.attr.save") : ta("admin.cat.attr.create")}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-6">
        <FormSection title={ta("admin.cat.edit.basics")}>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="min-w-0">
              <label htmlFor="attr-name" className={labelClass}>
                {ta("admin.cat.attr.name")}
              </label>
              <input
                id="attr-name"
                value={name}
                maxLength={40}
                autoComplete="off"
                onChange={(e) => {
                  setName(e.target.value);
                  if (!codeTouched) setCode(codeify(e.target.value));
                }}
                aria-invalid={errors.name ? true : undefined}
                aria-describedby={errors.name ? "attr-name-err attr-name-hint" : "attr-name-hint"}
                className={cn(inputClass, "mt-1.5")}
              />
              {errHint("name")}
              <p id="attr-name-hint" className={hintClass}>
                {ta("admin.cat.attr.nameHint")}
              </p>
            </div>
            <div className="min-w-0">
              <label htmlFor="attr-code" className={labelClass}>
                {ta("admin.cat.attr.code")}
              </label>
              <input
                id="attr-code"
                value={code}
                maxLength={40}
                autoComplete="off"
                spellCheck={false}
                readOnly={Boolean(attr)}
                onChange={(e) => {
                  setCodeTouched(true);
                  setCode(e.target.value.toLowerCase());
                }}
                aria-invalid={errors.code ? true : undefined}
                aria-describedby={errors.code ? "attr-code-err attr-code-hint" : "attr-code-hint"}
                className={cn(
                  inputClass,
                  "font-mono mt-1.5 text-body-sm",
                  attr && "bg-sunken text-ink-2",
                )}
              />
              {errHint("code")}
              <p id="attr-code-hint" className={hintClass}>
                {attr ? ta("admin.cat.attr.codeLocked") : ta("admin.cat.attr.codeHint")}
              </p>
            </div>
          </div>
        </FormSection>

        <FormSection title={ta("admin.cat.attr.typeTitle")}>
          <div className="grid gap-2 sm:grid-cols-2">
            {TYPES.map((t) => (
              <label
                key={t}
                className={cn(
                  "grid min-h-11 cursor-pointer grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 rounded-sm border px-3 py-2.5 transition-colors",
                  type === t ? "border-navy bg-navy-subtle/50" : "border-line hover:border-control",
                )}
              >
                <input
                  type="radio"
                  name="attr-type"
                  value={t}
                  checked={type === t}
                  onChange={() => setType(t)}
                  className="row-span-2 mt-0.5 size-[1.125rem] shrink-0 accent-navy"
                />
                <span className="block text-body-sm font-medium text-ink">{attrTypeLabel(t)}</span>
                <span className="block text-caption text-ink-3">{typeHint(t)}</span>
              </label>
            ))}
          </div>
          {type !== "bool" ? (
            <div className="sm:max-w-[50%] sm:pr-1">
              <label htmlFor="attr-unit" className={labelClass}>
                {ta("admin.cat.attr.unit")}{" "}
                <span className="font-normal text-ink-3">{ta("admin.common.optional")}</span>
              </label>
              <input
                id="attr-unit"
                value={unit}
                maxLength={12}
                autoComplete="off"
                onChange={(e) => setUnit(e.target.value)}
                aria-invalid={errors.unit ? true : undefined}
                aria-describedby={errors.unit ? "attr-unit-err attr-unit-hint" : "attr-unit-hint"}
                className={cn(inputClass, "mt-1.5")}
              />
              {errHint("unit")}
              <p id="attr-unit-hint" className={hintClass}>
                {ta("admin.cat.attr.unitHint")}
              </p>
            </div>
          ) : null}
          {type === "enum" ? (
            <OptionsEditor options={options} onChange={setOptions} error={errors.options} />
          ) : null}
        </FormSection>

        <FormSection title={ta("admin.cat.attr.shoppersTitle")}>
          <Toggle
            label={ta("admin.cat.attr.variant")}
            hint={ta("admin.cat.attr.variantHint")}
            checked={variant}
            onChange={setVariant}
          />
          <Toggle
            label={ta("admin.cat.attr.filterable")}
            hint={ta("admin.cat.attr.filterableHint")}
            checked={filterable}
            onChange={setFilterable}
          />
        </FormSection>
      </div>
    </FormDialog>
  );
}

function OptionsEditor({
  options,
  onChange,
  error,
}: {
  options: string[];
  onChange: (o: string[]) => void;
  error?: string;
}) {
  const [text, setText] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [note, setNote] = useState("");

  function add() {
    const v = text.trim().slice(0, 40);
    if (!v) return;
    if (options.some((o) => o.toLowerCase() === v.toLowerCase())) {
      setMsg(ta("admin.cat.attr.optionDup", { name: v }));
      return;
    }
    if (options.length >= 60) {
      setMsg(ta("admin.cat.attr.optionMax"));
      return;
    }
    onChange([...options, v]);
    setText("");
    setMsg(null);
    setNote(ta("admin.cat.attr.optionAdded", { name: v }));
  }
  const swap = (i: number, d: -1 | 1) => {
    const next = [...options];
    [next[i], next[i + d]] = [next[i + d]!, next[i]!];
    onChange(next);
    setNote(ta("admin.cat.req.movedTo", { name: next[i + d]!, position: i + d + 1 }));
  };

  return (
    <div className="min-w-0">
      <p id="attr-options-label" className={labelClass}>
        {ta("admin.cat.attr.options", { count: options.length })}
      </p>
      <p className={hintClass}>{ta("admin.cat.attr.optionsHint")}</p>
      {options.length ? (
        <ol
          aria-labelledby="attr-options-label"
          className="mt-2 divide-y divide-line rounded-sm border border-line"
        >
          {options.map((o, i) => (
            <li key={o} className="flex items-center gap-2 py-0.5 pr-1 pl-3">
              <span className="num w-5 shrink-0 text-caption text-ink-3">{i + 1}</span>
              <span className="min-w-0 flex-1 truncate text-body-sm text-ink">{o}</span>
              <IconButton
                label={ta("admin.cat.req.up", { name: o })}
                disabled={i === 0}
                onClick={() => swap(i, -1)}
              >
                <ArrowUp size={16} aria-hidden />
              </IconButton>
              <IconButton
                label={ta("admin.cat.req.down", { name: o })}
                disabled={i === options.length - 1}
                onClick={() => swap(i, 1)}
              >
                <ArrowDown size={16} aria-hidden />
              </IconButton>
              <IconButton
                label={ta("admin.cat.req.remove", { name: o })}
                onClick={() => {
                  onChange(options.filter((_, n) => n !== i));
                  setNote(ta("admin.cat.req.removed", { name: o }));
                }}
              >
                <X size={16} aria-hidden />
              </IconButton>
            </li>
          ))}
        </ol>
      ) : null}
      <div className="mt-2 flex gap-2">
        <label htmlFor="attr-options" className="sr-only">
          {ta("admin.cat.attr.newOption")}
        </label>
        <input
          id="attr-options"
          value={text}
          maxLength={40}
          autoComplete="off"
          placeholder={ta("admin.cat.attr.newOptionPlaceholder")}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              add();
            }
          }}
          aria-invalid={error ? true : undefined}
          aria-describedby={
            [error ? "attr-options-err" : null, msg ? "attr-options-msg" : null]
              .filter(Boolean)
              .join(" ") || undefined
          }
          className={cn(inputClass, "min-w-0 flex-1")}
        />
        <Button variant="secondary" onClick={add} disabled={!text.trim()}>
          <Plus size={16} aria-hidden />
          {ta("admin.cat.attr.addOption")}
        </Button>
      </div>
      {msg ? (
        <FieldHint id="attr-options-msg" tone="error">
          {msg}
        </FieldHint>
      ) : null}
      {error ? (
        <FieldHint id="attr-options-err" tone="error">
          {error}
        </FieldHint>
      ) : null}
      <LiveNote text={note} />
    </div>
  );
}
