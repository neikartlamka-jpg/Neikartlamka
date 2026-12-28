"use client";

/**
 * Create or edit a help article: who it's for, title, web address (made from the title until edited), category
 * (pick an existing one or type a new one), the text in Markdown with a live preview, and whether it's
 * published. New articles save with the button at the bottom; edits use the save bar.
 */
import { ta } from "@toumun/i18n/admin";
import { useId, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { AdminHelpArticle, HelpAudience, HelpArticleInput } from "@toumun/contracts";
import { Button, buttonClass, cn, inputClass } from "@toumun/ui-web";
import { FieldHint } from "@/components/field-hint";
import { SaveBar } from "@/components/save-bar";
import { toast } from "@/components/toast";
import { Panel } from "@/components/ui";
import { clientApi, errorMessage } from "@/lib/client-api";
import { MarkdownEditor } from "./markdown-editor";
import { Switch } from "./switch";

/** "How do I return an item?" → "how-do-i-return-an-item" (the contract's slug rule). */
export function slugify(s: string) {
  return s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/, "");
}

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

type Errors = Partial<Record<"title" | "slug" | "category" | "body" | "form", string>>;

function validate(v: HelpArticleInput): Errors {
  const e: Errors = {};
  if (v.title.trim().length < 5) e.title = ta("admin.helpArticles.titleError");
  if (v.slug.length < 2 || !SLUG.test(v.slug)) e.slug = ta("admin.helpArticles.slugError");
  if (v.category.trim().length < 2) e.category = ta("admin.helpArticles.categoryError");
  if (v.bodyMd.trim().length < 20) e.body = ta("admin.helpArticles.bodyError");
  return e;
}

export function HelpForm({
  article,
  audience: startAudience,
  categories,
}: {
  article?: AdminHelpArticle;
  audience: HelpAudience;
  categories: string[];
}) {
  const router = useRouter();
  const uid = useId();
  const saved: HelpArticleInput = {
    audience: article?.audience ?? startAudience,
    slug: article?.slug ?? "",
    title: article?.title ?? "",
    category: article?.category ?? "",
    bodyMd: article?.bodyMd ?? "",
    isPublished: article?.isPublished ?? false,
  };
  const [v, setV] = useState<HelpArticleInput>(saved);
  const [base, setBase] = useState(saved);
  // New articles: the address follows the title until staff type their own.
  const [slugTouched, setSlugTouched] = useState(Boolean(article));
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState(false);
  const dirty = JSON.stringify(v) !== JSON.stringify(base);
  const set = <K extends keyof HelpArticleInput>(k: K, value: HelpArticleInput[K]) =>
    setV((x) => ({ ...x, [k]: value }));

  async function save() {
    const input: HelpArticleInput = {
      ...v,
      title: v.title.trim(),
      category: v.category.trim(),
      slug: v.slug.trim(),
    };
    const e = validate(input);
    setErrors(e);
    if (Object.keys(e).length) {
      toast(ta("admin.website.fixErrors"), "error");
      const first = (["title", "slug", "category", "body"] as const).find((k) => e[k]);
      if (first) document.getElementById(`help-${first}`)?.focus();
      return;
    }
    setBusy(true);
    try {
      const a = await clientApi.admin.helpArticleSave({ id: article?.id, article: input });
      if (!article) {
        toast(ta("admin.helpArticles.created", { title: a.title }));
        router.push(`/website/help/${a.id}`);
        return;
      }
      const next: HelpArticleInput = {
        audience: a.audience,
        slug: a.slug,
        title: a.title,
        category: a.category,
        bodyMd: a.bodyMd,
        isPublished: a.isPublished,
      };
      setV(next);
      setBase(next);
      toast(ta("admin.helpArticles.saved", { title: a.title }));
      router.refresh();
    } catch (err) {
      setErrors({ form: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  }

  const err = (k: keyof Errors) =>
    errors[k] ? (
      <FieldHint id={`help-${k}-error`} tone="error">
        {errors[k]}
      </FieldHint>
    ) : null;
  const describe = (k: keyof Errors, hint: boolean) =>
    errors[k] ? `help-${k}-error` : hint ? `help-${k}-hint` : undefined;

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
      className="flex flex-col gap-4 pb-24"
    >
      <Panel title={ta("admin.helpArticles.aboutTitle")} id="help-about">
        <div className="grid gap-5 md:grid-cols-2">
          <fieldset className="min-w-0 md:col-span-2">
            <legend className="text-body-sm font-medium text-ink">
              {ta("admin.helpArticles.audienceLabel")}
            </legend>
            <div className="mt-1.5 flex flex-wrap gap-2">
              {(["customer", "seller"] as const).map((a) => (
                <label
                  key={a}
                  className={cn(
                    "inline-flex h-11 cursor-pointer items-center gap-2.5 rounded-sm border px-3.5 text-body-sm has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-navy",
                    v.audience === a
                      ? "border-navy bg-navy-subtle font-medium text-navy"
                      : "border-control text-ink hover:border-ink",
                  )}
                >
                  <input
                    type="radio"
                    name={`${uid}-audience`}
                    value={a}
                    checked={v.audience === a}
                    onChange={() => set("audience", a)}
                    className="size-4 accent-navy"
                  />
                  {ta(`admin.helpArticles.audience.${a}`)}
                </label>
              ))}
            </div>
            <FieldHint>{ta("admin.helpArticles.audienceHint")}</FieldHint>
          </fieldset>

          <div className="min-w-0 md:col-span-2">
            <label htmlFor="help-title" className="text-body-sm font-medium text-ink">
              {ta("admin.helpArticles.titleLabel")}
            </label>
            <input
              id="help-title"
              value={v.title}
              maxLength={120}
              onChange={(e) => {
                const title = e.target.value;
                setV((x) => ({ ...x, title, slug: slugTouched ? x.slug : slugify(title) }));
              }}
              aria-invalid={errors.title ? true : undefined}
              aria-describedby={describe("title", true)}
              className={`${inputClass} mt-1.5`}
            />
            {err("title") ?? (
              <FieldHint id="help-title-hint">{ta("admin.helpArticles.titleHint")}</FieldHint>
            )}
          </div>

          <div className="min-w-0">
            <label htmlFor="help-slug" className="text-body-sm font-medium text-ink">
              {ta("admin.helpArticles.slugLabel")}
            </label>
            <input
              id="help-slug"
              value={v.slug}
              maxLength={60}
              autoCapitalize="none"
              spellCheck={false}
              onChange={(e) => {
                setSlugTouched(true);
                set("slug", e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "-"));
              }}
              aria-invalid={errors.slug ? true : undefined}
              aria-describedby={describe("slug", true)}
              className={`${inputClass} font-mono mt-1.5`}
            />
            {err("slug") ?? (
              <FieldHint id="help-slug-hint">
                {article
                  ? ta("admin.helpArticles.slugHintEdit")
                  : ta("admin.helpArticles.slugHint")}
              </FieldHint>
            )}
          </div>

          <div className="min-w-0">
            <label htmlFor="help-category" className="text-body-sm font-medium text-ink">
              {ta("admin.helpArticles.categoryLabel")}
            </label>
            <input
              id="help-category"
              value={v.category}
              maxLength={40}
              list="help-categories"
              autoComplete="off"
              onChange={(e) => set("category", e.target.value)}
              aria-invalid={errors.category ? true : undefined}
              aria-describedby={describe("category", true)}
              className={`${inputClass} mt-1.5`}
            />
            <datalist id="help-categories">
              {categories.map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
            {err("category") ?? (
              <FieldHint id="help-category-hint">{ta("admin.helpArticles.categoryHint")}</FieldHint>
            )}
          </div>

          <div className="md:col-span-2">
            <Switch
              id="help-published"
              checked={v.isPublished}
              onChange={(on) => set("isPublished", on)}
              label={ta("admin.helpArticles.publishedLabel")}
              hint={ta("admin.helpArticles.publishedHint")}
            />
          </div>
        </div>
      </Panel>

      <Panel title={ta("admin.helpArticles.textTitle")} id="help-text">
        <MarkdownEditor
          id="help-body"
          label={ta("admin.helpArticles.bodyLabel")}
          hint={ta("admin.website.md.hint")}
          value={v.bodyMd}
          onChange={(b) => set("bodyMd", b)}
          maxLength={20_000}
          minLength={20}
          rows={16}
          error={errors.body}
        />
      </Panel>

      {errors.form ? (
        <p role="alert" className="rounded-sm bg-danger-subtle px-3 py-2 text-body-sm text-danger">
          {errors.form}
        </p>
      ) : null}

      {article ? (
        <SaveBar
          dirty={dirty}
          saving={busy}
          saveLabel={ta("admin.helpArticles.save")}
          onSave={() => void save()}
          onDiscard={() => {
            setV(base);
            setErrors({});
          }}
        />
      ) : (
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Link
            href={`/website/help${v.audience === "seller" ? "?audience=seller" : ""}`}
            className={buttonClass({ variant: "ghost" })}
          >
            {ta("admin.common.cancel")}
          </Link>
          <Button type="submit" loading={busy}>
            {v.isPublished
              ? ta("admin.helpArticles.createPublish")
              : ta("admin.helpArticles.createDraft")}
          </Button>
        </div>
      )}
    </form>
  );
}
