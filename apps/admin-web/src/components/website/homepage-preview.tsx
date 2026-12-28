"use client";

/**
 * The saved homepage draft on the real customer site, in a phone frame (390 px) and a desktop frame (1280 px),
 * through a short-lived signed link (admin.homepagePreviewLink). Opens as a large dialog.
 */
import { ta } from "@toumun/i18n/admin";
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowClockwise, ArrowSquareOut, X } from "@phosphor-icons/react";
import { Button, buttonClass, Spinner } from "@toumun/ui-web";
import { clientApi, errorMessage } from "@/lib/client-api";
import { time } from "@/lib/format";
import { DESKTOP_W, DevicePreview, PHONE_W } from "./device-preview";

export function HomepagePreview({ siteUrl, onClose }: { siteUrl: string; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [link, setLink] = useState<{ token: string; expiresAt: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [n, setN] = useState(0);

  const load = useCallback(async () => {
    try {
      const next = await clientApi.admin.homepagePreviewLink({});
      setLink(next);
      setError(null);
      setN((x) => x + 1);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, []);

  useEffect(() => {
    ref.current?.showModal();
    let live = true;
    clientApi.admin.homepagePreviewLink({}).then(
      (next) => live && setLink(next),
      (e: unknown) => live && setError(errorMessage(e)),
    );
    return () => {
      live = false;
    };
  }, []);

  const url = link ? `${siteUrl}/preview/home?token=${encodeURIComponent(link.token)}` : null;

  return (
    <dialog
      ref={ref}
      aria-labelledby="hp-preview-title"
      onClose={onClose}
      className="m-auto h-[calc(100dvh-2rem)] max-h-none w-[calc(100vw-2rem)] max-w-[110rem] overflow-hidden rounded-md border border-line bg-canvas p-0 text-ink shadow-e3 backdrop:bg-ink/60"
    >
      <div className="flex h-full flex-col">
        <header className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-line bg-surface px-4 py-3 md:px-5">
          <div className="min-w-0 flex-1">
            <h2 id="hp-preview-title" className="text-h3 font-semibold">
              {ta("admin.homepage.previewTitle")}
            </h2>
            <p className="text-caption text-ink-3">
              {link
                ? ta("admin.homepage.previewExpires", { time: time(link.expiresAt) })
                : ta("admin.homepage.previewIntro")}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {url ? (
              <>
                <Button variant="ghost" onClick={() => void load()}>
                  <ArrowClockwise size={18} aria-hidden />
                  {ta("admin.homepage.previewReload")}
                </Button>
                <a
                  href={url}
                  target="_blank"
                  rel="noreferrer"
                  className={buttonClass({ variant: "secondary" })}
                >
                  <ArrowSquareOut size={18} aria-hidden />
                  {ta("admin.homepage.previewNewTab")}
                  <span className="sr-only">{ta("admin.common.opensInNewTab")}</span>
                </a>
              </>
            ) : null}
            <button
              type="button"
              onClick={() => ref.current?.close()}
              aria-label={ta("admin.website.close")}
              className="inline-flex size-11 items-center justify-center rounded-sm text-ink-2 hover:bg-sunken hover:text-ink"
            >
              <X size={20} aria-hidden />
            </button>
          </div>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 md:p-6">
          {error ? (
            <div
              role="alert"
              className="max-w-md mx-auto rounded-md border border-line bg-surface p-5 text-center"
            >
              <p className="text-body font-semibold">{ta("admin.homepage.previewFailed")}</p>
              <p className="mt-1 text-body-sm text-ink-2">{error}</p>
              <Button
                variant="secondary"
                className="mt-4"
                onClick={() => {
                  setError(null);
                  void load();
                }}
              >
                {ta("admin.common.tryAgain")}
              </Button>
            </div>
          ) : !url ? (
            <p
              role="status"
              className="flex items-center justify-center gap-2 py-16 text-body-sm text-ink-2"
            >
              <Spinner /> {ta("admin.homepage.previewLoading")}
            </p>
          ) : (
            <DevicePreview
              height={{ phone: 844, desktop: 800 }}
              phone={
                <iframe
                  key={`p${n}`}
                  src={url}
                  title={ta("admin.homepage.previewPhoneFrame")}
                  width={PHONE_W}
                  height={844}
                  className="block border-0 bg-white"
                  referrerPolicy="no-referrer"
                />
              }
              desktop={
                <iframe
                  key={`d${n}`}
                  src={url}
                  title={ta("admin.homepage.previewDesktopFrame")}
                  width={DESKTOP_W}
                  height={800}
                  className="block border-0 bg-white"
                  referrerPolicy="no-referrer"
                />
              }
            />
          )}
        </div>
      </div>
    </dialog>
  );
}
