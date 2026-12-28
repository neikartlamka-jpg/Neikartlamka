"use client";

/**
 * Create or edit a collection: a hand-picked, ordered list of live products (up to 60) with a title, a web
 * address (made from the title until edited), a short description, an on/off switch and optional dates.
 */
import { ta } from "@toumun/i18n/admin";
import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { WarningCircle } from "@phosphor-icons/react";
import type { AdminCollectionDetail, CollectionInput, PickedProduct } from "@toumun/contracts";
import { Button, buttonClass } from "@toumun/ui-web";
import { SaveBar } from "@/components/save-bar";
import { toast } from "@/components/toast";
import { Panel } from "@/components/ui";
import { clientApi, errorMessage } from "@/lib/client-api";
import { slugify, TextField } from "./form-bits";
import { fromIstInput, toIstInput } from "./ist";
import { ProductPicker } from "./product-picker";
import { Switch } from "./switch";

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

interface State {
  title: string;
  slug: string;
  description: string;
  products: PickedProduct[];
  isActive: boolean;
  starts: string;
  ends: string;
}
type Errors = Partial<Record<keyof State | "form", string>>;

const fromDetail = (c?: AdminCollectionDetail): State => ({
  title: c?.title ?? "",
  slug: c?.slug ?? "",
  description: c?.description ?? "",
  products: c?.products ?? [],
  isActive: c?.isActive ?? true,
  starts: toIstInput(c?.startsAt),
  ends: toIstInput(c?.endsAt),
});
const sig = (s: State) => JSON.stringify({ ...s, products: s.products.map((p) => p.id) });

export function CollectionForm({ collection }: { collection?: AdminCollectionDetail }) {
  const router = useRouter();
  const [saved, setSaved] = useState(() => fromDetail(collection));
  const [s, setS] = useState(saved);
  const [slugTouched, setSlugTouched] = useState(Boolean(collection));
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState(false);
  const editing = Boolean(collection);
  const dirty = sig(s) !== sig(saved);

  const set = <K extends keyof State>(k: K, v: State[K]) => {
    setS((x) => ({ ...x, [k]: v }));
    if (errors[k]) setErrors((e) => ({ ...e, [k]: undefined }));
  };

  function validate(): CollectionInput | null {
    const e: Errors = {};
    const title = s.title.trim();
    const slug = s.slug.trim();
    if (title.length < 3 || title.length > 60) e.title = ta("admin.collections.titleError");
    if (slug.length < 2 || slug.length > 60 || !SLUG.test(slug))
      e.slug = ta("admin.collections.slugError");
    if (s.description.trim().length > 200) e.description = ta("admin.collections.descriptionError");
    if (!s.products.length) e.products = ta("admin.collections.productsError");
    const startsAt = s.starts ? fromIstInput(s.starts) : null;
    const endsAt = s.ends ? fromIstInput(s.ends) : null;
    if (s.starts && !startsAt) e.starts = ta("admin.collections.dateInvalid");
    if (s.ends && !endsAt) e.ends = ta("admin.collections.dateInvalid");
    if (startsAt && endsAt && new Date(endsAt) <= new Date(startsAt))
      e.ends = ta("admin.collections.endError");
    setErrors(e);
    if (Object.values(e).some(Boolean)) {
      requestAnimationFrame(() =>
        document.querySelector<HTMLElement>("#collection-form [aria-invalid='true']")?.focus(),
      );
      return null;
    }
    return {
      title,
      slug,
      description: s.description.trim() || null,
      productIds: s.products.map((p) => p.id),
      isActive: s.isActive,
      startsAt,
      endsAt,
    };
  }

  async function submit(ev?: FormEvent) {
    ev?.preventDefault();
    const input = validate();
    if (!input) return;
    setBusy(true);
    try {
      const row = await clientApi.admin.collectionSave({ id: collection?.id, collection: input });
      setSaved(s);
      if (editing) {
        toast(ta("admin.collections.saved"));
        router.refresh();
      } else {
        toast(ta("admin.collections.created"));
        router.push(`/website/collections/${row.id}`);
      }
    } catch (err) {
      setErrors({ form: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form id="collection-form" noValidate onSubmit={submit} className="flex min-w-0 flex-col gap-5">
      <Panel title={ta("admin.collections.aboutSection")} id="cf-about">
        <div className="flex flex-col gap-4">
          <TextField
            id="cf-title"
            label={ta("admin.collections.title")}
            value={s.title}
            onChange={(v) => {
              setS((x) => ({ ...x, title: v, slug: slugTouched ? x.slug : slugify(v) }));
              if (errors.title) setErrors((e) => ({ ...e, title: undefined }));
            }}
            max={60}
            hint={ta("admin.collections.titleHint")}
            error={errors.title}
          />
          <TextField
            id="cf-slug"
            label={ta("admin.collections.slug")}
            value={s.slug}
            onChange={(v) => {
              setSlugTouched(true);
              set("slug", v.toLowerCase().replace(/\s+/g, "-"));
            }}
            max={60}
            spellCheck={false}
            hint={ta("admin.collections.slugHint")}
            error={errors.slug}
          />
          <TextField
            id="cf-desc"
            label={ta("admin.collections.description")}
            value={s.description}
            onChange={(v) => set("description", v)}
            max={200}
            optional
            multiline
            rows={2}
            hint={ta("admin.collections.descriptionHint")}
            error={errors.description}
          />
        </div>
      </Panel>

      <Panel title={ta("admin.collections.productsSection")} id="cf-products">
        <ProductPicker
          id="cf-pick"
          label={ta("admin.collections.products")}
          hint={ta("admin.collections.productsHint")}
          value={s.products}
          onChange={(v) => set("products", v)}
          max={60}
          error={errors.products}
        />
      </Panel>

      <Panel title={ta("admin.collections.whenSection")} id="cf-when">
        <div className="flex flex-col gap-4">
          <Switch
            id="cf-active"
            checked={s.isActive}
            onChange={(v) => set("isActive", v)}
            label={ta("admin.collections.active")}
            hint={ta("admin.collections.activeHint")}
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField
              id="cf-starts"
              type="datetime-local"
              label={ta("admin.collections.starts")}
              value={s.starts}
              onChange={(v) => set("starts", v)}
              optional
              hint={ta("admin.collections.startsHint")}
              error={errors.starts}
            />
            <TextField
              id="cf-ends"
              type="datetime-local"
              label={ta("admin.collections.ends")}
              value={s.ends}
              onChange={(v) => set("ends", v)}
              optional
              hint={ta("admin.collections.endsHint")}
              error={errors.ends}
            />
          </div>
        </div>
      </Panel>

      {errors.form ? (
        <p
          role="alert"
          className="flex items-start gap-2 rounded-sm bg-danger-subtle px-3 py-2.5 text-body-sm text-danger"
        >
          <WarningCircle size={18} aria-hidden className="mt-px shrink-0" />
          {errors.form}
        </p>
      ) : null}

      {editing ? (
        <SaveBar
          dirty={dirty}
          saving={busy}
          message={ta("admin.collections.unsaved")}
          saveLabel={ta("admin.collections.save")}
          onSave={() => void submit()}
          onDiscard={() => {
            setS(saved);
            setErrors({});
          }}
        />
      ) : (
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Link href="/website/collections" className={buttonClass({ variant: "ghost" })}>
            {ta("admin.common.cancel")}
          </Link>
          <Button type="submit" loading={busy}>
            {ta("admin.collections.create")}
          </Button>
        </div>
      )}
    </form>
  );
}
