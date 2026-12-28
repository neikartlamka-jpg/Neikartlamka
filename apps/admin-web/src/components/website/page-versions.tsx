"use client";

/**
 * Every published version of a policy page, newest first (kept for legal reference), with who published it,
 * when, the change note and whether everyone was asked to accept again. "Read" opens that version's text,
 * read-only.
 */
import { ta } from "@toumun/i18n/admin";
import { useId, useRef, useState } from "react";
import { X } from "@phosphor-icons/react";
import type { AdminPageDetail } from "@toumun/contracts";
import { Button, Spinner } from "@toumun/ui-web";
import { Chip } from "@/components/ui";
import { clientApi, errorMessage } from "@/lib/client-api";
import { useBackdropClose } from "@/lib/dialog";
import { dateTime } from "@/lib/format";
import { Markdown } from "./markdown";

type Version = AdminPageDetail["versionList"][number];
type Loaded = Version & { bodyMd: string };

export function PageVersions({ page }: { page: AdminPageDetail }) {
  const list = [...page.versionList].sort((a, b) => b.version - a.version);
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useBackdropClose(ref);
  const [open, setOpen] = useState<Version | null>(null);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);

  const req = useRef(0);

  async function show(v: Version) {
    const n = ++req.current;
    setOpen(v);
    setLoaded(null);
    setError(null);
    ref.current?.showModal();
    try {
      const r = await clientApi.admin.pageVersion({ id: page.id, version: v.version });
      if (n === req.current) setLoaded(r);
    } catch (e) {
      if (n === req.current) setError(errorMessage(e));
    }
  }

  if (!list.length)
    return <p className="text-body-sm text-ink-3">{ta("admin.pages.versions.none")}</p>;

  return (
    <>
      <ol className="flex flex-col divide-y divide-line">
        {list.map((v) => {
          const current = page.publishedAt !== null && v.version === page.version;
          return (
            <li key={v.version} className="flex flex-col gap-1 py-3 first:pt-0 last:pb-0">
              <div className="flex flex-wrap items-center gap-2">
                <p className="num text-body-sm font-semibold text-ink">
                  {ta("admin.pages.versionLong", { version: v.version })}
                </p>
                {current ? <Chip tone="success">{ta("admin.pages.versions.current")}</Chip> : null}
                {v.requiresReaccept ? (
                  <Chip tone="navy">{ta("admin.pages.versions.reaccept")}</Chip>
                ) : null}
              </div>
              <p className="text-caption text-ink-3">
                {ta("admin.pages.versions.by", {
                  name: v.publishedBy ?? ta("admin.website.someone"),
                  when: dateTime(v.publishedAt),
                })}
              </p>
              {v.changeNote ? (
                <p className="text-body-sm break-words text-ink-2">“{v.changeNote}”</p>
              ) : null}
              <div>
                <button
                  type="button"
                  onClick={() => void show(v)}
                  className="-ml-2 inline-flex h-11 items-center rounded-sm px-2 text-body-sm font-medium text-navy hover:bg-navy-subtle"
                >
                  {ta("admin.pages.versions.read")}
                  <span className="sr-only">
                    {" "}
                    {ta("admin.pages.versionLong", { version: v.version })}
                  </span>
                </button>
              </div>
            </li>
          );
        })}
      </ol>

      <dialog
        ref={ref}
        aria-labelledby={`${id}-t`}
        onClose={() => {
          req.current++;
          setOpen(null);
        }}
        className="max-w-3xl m-auto h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] rounded-md border border-line bg-surface p-0 text-ink shadow-e2 max-sm:h-[calc(100dvh-1rem)] max-sm:w-full max-sm:max-w-none"
      >
        <div className="flex h-full flex-col">
          <header className="flex shrink-0 items-start gap-3 border-b border-line px-5 py-3">
            <div className="min-w-0 flex-1">
              <h2 id={`${id}-t`} className="text-h3 font-semibold break-words">
                {open
                  ? ta("admin.pages.versions.viewerTitle", {
                      title: loaded?.title ?? page.title,
                      version: open.version,
                    })
                  : ""}
              </h2>
              {open ? (
                <p className="mt-0.5 text-caption text-ink-3">
                  {ta("admin.pages.versions.by", {
                    name: open.publishedBy ?? ta("admin.website.someone"),
                    when: dateTime(open.publishedAt),
                  })}
                  {" · "}
                  {ta("admin.pages.versions.readOnly")}
                </p>
              ) : null}
            </div>
            <button
              type="button"
              onClick={() => ref.current?.close()}
              aria-label={ta("admin.website.close")}
              className="-mr-2 inline-flex size-11 shrink-0 items-center justify-center rounded-sm text-ink-2 hover:bg-sunken hover:text-ink"
            >
              <X size={20} aria-hidden />
            </button>
          </header>
          <div
            role="region"
            aria-label={ta("admin.pages.versions.text")}
            // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
            tabIndex={0}
            className="min-h-0 flex-1 overflow-y-auto px-5 py-4"
          >
            {error ? (
              <div className="flex flex-col items-start gap-3">
                <p role="alert" className="text-body-sm text-danger">
                  {error}
                </p>
                <Button variant="secondary" size="sm" onClick={() => open && void show(open)}>
                  {ta("admin.common.tryAgain")}
                </Button>
              </div>
            ) : loaded ? (
              <Markdown source={loaded.bodyMd} />
            ) : (
              <p role="status" className="flex items-center gap-2 text-body-sm text-ink-3">
                <Spinner /> {ta("admin.common.loadingEllipsis")}
              </p>
            )}
          </div>
        </div>
      </dialog>
    </>
  );
}
