"use client";

/**
 * Editing a policy page: changes are saved as a draft (the site keeps showing the published version), then
 * published as the next version with a change note. Every published version stays in the list on the right.
 */
import { ta } from "@toumun/i18n/admin";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Info, Warning } from "@phosphor-icons/react";
import type { AdminPageDetail } from "@toumun/contracts";
import { Button, inputClass } from "@toumun/ui-web";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { FieldHint } from "@/components/field-hint";
import { SaveBar } from "@/components/save-bar";
import { toast } from "@/components/toast";
import { Panel } from "@/components/ui";
import { clientApi, errorMessage } from "@/lib/client-api";
import { agoInline } from "./when";
import { WebsiteHistory } from "./history";
import { MarkdownEditor } from "./markdown-editor";
import { PagePublishDialog } from "./page-publish";
import { PageVersions } from "./page-versions";

const MAX_BODY = 100_000;

export function PageEditor({ page: initial }: { page: AdminPageDetail }) {
  const router = useRouter();
  const [page, setPage] = useState(initial);
  const savedTitle = page.draftTitle ?? page.title;
  const savedBody = page.draftBodyMd ?? page.bodyMd;
  const [title, setTitle] = useState(savedTitle);
  const [body, setBody] = useState(savedBody);
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<{ title?: string; body?: string; form?: string }>({});
  const [publishing, setPublishing] = useState(false);
  const dirty = title !== savedTitle || body !== savedBody;
  const canPublish = (page.hasDraft || dirty) && page.mayPublish;

  // The server sent a newer copy (after a save or publish elsewhere): take it when nothing is being edited.
  const [seen, setSeen] = useState(initial);
  if (initial !== seen) {
    setSeen(initial);
    setPage(initial);
    if (!dirty) {
      setTitle(initial.draftTitle ?? initial.title);
      setBody(initial.draftBodyMd ?? initial.bodyMd);
    }
  }

  function check() {
    const e: typeof errors = {};
    if (title.trim().length < 2) e.title = ta("admin.pages.titleError");
    if (body.trim().length < 20) e.body = ta("admin.pages.bodyError");
    setErrors(e);
    return !e.title && !e.body;
  }

  async function saveDraft(): Promise<AdminPageDetail | null> {
    if (!check()) return null;
    setSaving(true);
    try {
      const p = await clientApi.admin.pageSaveDraft({
        id: page.id,
        title: title.trim(),
        bodyMd: body,
      });
      setPage(p);
      setTitle(p.draftTitle ?? p.title);
      setBody(p.draftBodyMd ?? p.bodyMd);
      toast(ta("admin.pages.draftSaved"));
      router.refresh();
      return p;
    } catch (err) {
      setErrors({ form: errorMessage(err) });
      return null;
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex flex-col gap-5 pb-24 2xl:grid 2xl:grid-cols-[minmax(0,1fr)_22rem] 2xl:items-start">
      <div className="flex min-w-0 flex-col gap-4">
        {!page.inForce ? (
          <p
            role="note"
            className="flex items-start gap-2.5 rounded-md border border-warning/30 bg-warning-subtle px-4 py-3 text-body-sm text-ink"
          >
            <Warning size={18} weight="fill" aria-hidden className="mt-0.5 shrink-0 text-warning" />
            <span>
              {page.slug === "terms"
                ? ta("admin.pages.termsNotInForce")
                : ta("admin.pages.notInForceNote")}
            </span>
          </p>
        ) : null}

        <Panel bodyClassName="flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
          <div className="flex min-w-0 flex-1 items-start gap-2.5">
            <Info size={18} aria-hidden className="mt-0.5 shrink-0 text-ink-3" />
            <p className="text-body-sm text-ink-2">
              {page.hasDraft
                ? ta("admin.pages.draftLine", {
                    when: page.draftUpdatedAt ? agoInline(page.draftUpdatedAt) : "",
                    name: page.draftUpdatedBy ?? ta("admin.website.someone"),
                    version: page.version,
                  })
                : ta("admin.pages.noDraftLine", { version: page.version })}
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap gap-2">
            {page.hasDraft ? (
              <ConfirmDialog
                trigger={{ label: ta("admin.pages.discardDraft"), variant: "ghost" }}
                title={ta("admin.pages.discardTitle")}
                body={ta("admin.pages.discardBody", { version: page.version })}
                confirmLabel={ta("admin.pages.discardDraft")}
                destructive
                done={ta("admin.pages.draftDiscarded")}
                onConfirm={async () => {
                  const p = await clientApi.admin.pageDiscardDraft({ id: page.id });
                  setPage(p);
                  setTitle(p.title);
                  setBody(p.bodyMd);
                  setErrors({});
                }}
              />
            ) : null}
            <Button
              loading={saving && !publishing}
              disabled={!canPublish}
              aria-describedby={canPublish ? undefined : "page-publish-hint"}
              onClick={async () => {
                // Unsaved edits are saved as the draft first, so what's published is what's on screen.
                if (dirty && !(await saveDraft())) return;
                setPublishing(true);
              }}
            >
              {ta("admin.pages.publishButton")}
            </Button>
          </div>
        </Panel>
        {!canPublish ? (
          <FieldHint id="page-publish-hint" className="-mt-2">
            {/* Terms, Privacy, seller and rider terms: publishing is the owner's (the API refuses others). */}
            {page.mayPublish ? ta("admin.pages.publishHint") : ta("admin.pages.publishOwnerOnly")}
          </FieldHint>
        ) : null}

        <Panel title={ta("admin.pages.editTitle")} id="page-edit">
          <div className="flex flex-col gap-5">
            <div>
              <label htmlFor="page-title" className="text-body-sm font-medium text-ink">
                {ta("admin.pages.titleLabel")}
              </label>
              <input
                id="page-title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                maxLength={120}
                aria-invalid={errors.title ? true : undefined}
                aria-describedby={errors.title ? "page-title-error" : "page-title-hint"}
                className={`${inputClass} mt-1.5`}
              />
              {errors.title ? (
                <FieldHint id="page-title-error" tone="error">
                  {errors.title}
                </FieldHint>
              ) : (
                <FieldHint id="page-title-hint">{ta("admin.pages.titleHint")}</FieldHint>
              )}
            </div>
            <MarkdownEditor
              id="page-body"
              label={ta("admin.pages.bodyLabel")}
              hint={ta("admin.website.md.hint")}
              value={body}
              onChange={setBody}
              maxLength={MAX_BODY}
              minLength={20}
              error={errors.body}
            />
            {errors.form ? (
              <p
                role="alert"
                className="rounded-sm bg-danger-subtle px-3 py-2 text-body-sm text-danger"
              >
                {errors.form}
              </p>
            ) : null}
          </div>
        </Panel>
      </div>

      <div className="flex min-w-0 flex-col gap-4">
        <Panel title={ta("admin.pages.versions.title")} id="page-versions">
          <PageVersions page={page} />
        </Panel>
        <Panel title={ta("admin.website.history")} id="page-history">
          <WebsiteHistory items={page.history} />
        </Panel>
      </div>

      <SaveBar
        dirty={dirty}
        saving={saving}
        message={ta("admin.pages.unsavedBar")}
        saveLabel={ta("admin.pages.saveDraft")}
        onSave={() => void saveDraft()}
        onDiscard={() => {
          setTitle(savedTitle);
          setBody(savedBody);
          setErrors({});
        }}
      />

      <PagePublishDialog
        page={page}
        open={publishing}
        onClose={() => setPublishing(false)}
        onPublished={(p) => {
          setPage(p);
          setTitle(p.draftTitle ?? p.title);
          setBody(p.draftBodyMd ?? p.bodyMd);
          toast(ta("admin.pages.published", { version: p.version }));
          router.refresh();
        }}
      />
    </div>
  );
}
