"use client";

import { useState, type FormEvent } from "react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { Camera, Storefront } from "@phosphor-icons/react";
import type { ShopStore } from "@toumun/contracts";
import { Button, Field, inputClass, Spinner } from "@toumun/ui-web";
import { normalizeIndianMobile } from "@toumun/utils/phone";
import { clientApi, errorMessage } from "@/lib/client-api";
import { uploadFile } from "@/lib/upload";
import { ts } from "@toumun/i18n/seller";

export function StoreForm({ store }: { store: ShopStore }) {
  const router = useRouter();
  const [cover, setCover] = useState(store.coverImageKey);
  const [logo, setLogo] = useState(store.logoKey);
  const [uploading, setUploading] = useState(false);
  const [logoUploading, setLogoUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const raw = String(f.get("whatsapp") ?? "").trim();
    const whatsappPhone = raw ? normalizeIndianMobile(raw) : null;
    if (raw && !whatsappPhone)
      return setMsg({ ok: false, text: ts("seller.store.whatsappInvalid") });
    setBusy(true);
    setMsg(null);
    try {
      await clientApi.store.update({
        tagline: String(f.get("tagline") ?? "").trim() || null,
        story: String(f.get("story") ?? "").trim() || null,
        whatsappPhone,
        coverImageKey: cover,
        logoKey: logo,
      });
      setMsg({ ok: true, text: ts("seller.store.saved") });
      router.refresh();
    } catch (err) {
      setMsg({ ok: false, text: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={submit}
      noValidate
      className="flex flex-col gap-6 rounded-sm border border-line bg-surface p-5 md:p-6"
    >
      <div>
        <p className="text-body-sm font-medium text-ink">{ts("seller.store.coverPhoto")}</p>
        <p id="cover-hint" className="mt-1 text-body-sm text-ink-3">
          {ts("seller.store.coverHint")}
        </p>
        <div className="relative mt-3 aspect-[3/1] overflow-hidden rounded-sm border border-line bg-loom">
          {cover ? (
            <Image
              src={cover}
              alt={ts("seller.store.coverAlt")}
              fill
              sizes="(min-width: 768px) 720px, 100vw"
              className="object-cover"
            />
          ) : (
            <span
              className="absolute inset-0 grid place-items-center text-ink-3"
              aria-hidden="true"
            >
              <Storefront size={36} weight="duotone" />
            </span>
          )}
          <label className="absolute right-3 bottom-3 inline-flex h-10 cursor-pointer items-center gap-2 rounded-sm bg-surface px-3 text-body-sm font-medium text-ink shadow-e1 hover:bg-sunken has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-info">
            {uploading ? <Spinner /> : <Camera size={18} aria-hidden />}
            {uploading
              ? ts("seller.store.uploading")
              : cover
                ? ts("seller.store.changePhoto")
                : ts("seller.store.addPhoto")}
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="sr-only"
              aria-describedby="cover-hint"
              disabled={uploading}
              onChange={async (e) => {
                const file = e.currentTarget.files?.[0];
                e.currentTarget.value = "";
                if (!file) return;
                setUploading(true);
                setMsg(null);
                try {
                  setCover((await uploadFile<{ key: string }>("/upload/image", file)).key);
                } catch (err) {
                  setMsg({ ok: false, text: errorMessage(err) });
                } finally {
                  setUploading(false);
                }
              }}
            />
          </label>
        </div>
      </div>
      <div>
        <p className="text-body-sm font-medium text-ink">{ts("seller.store.shopLogo")}</p>
        <p id="logo-hint" className="mt-1 text-body-sm text-ink-3">
          {ts("seller.store.logoHint")}
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-4">
          <div className="relative grid size-20 shrink-0 place-items-center overflow-hidden rounded-md border border-line bg-loom">
            {logo ? (
              <Image
                src={logo}
                alt={ts("seller.store.logoAlt")}
                fill
                sizes="80px"
                className="object-cover"
              />
            ) : (
              <Storefront size={28} aria-hidden className="text-ink-3" />
            )}
          </div>
          <label className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-sm border border-control bg-surface px-3 text-body-sm font-medium text-ink hover:border-ink hover:bg-sunken has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-info">
            {logoUploading ? <Spinner /> : <Camera size={18} aria-hidden />}
            {logoUploading
              ? ts("seller.store.uploading")
              : logo
                ? ts("seller.store.changeLogo")
                : ts("seller.store.addLogo")}
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="sr-only"
              aria-describedby="logo-hint"
              disabled={logoUploading}
              onChange={async (e) => {
                const file = e.currentTarget.files?.[0];
                e.currentTarget.value = "";
                if (!file) return;
                setLogoUploading(true);
                setMsg(null);
                try {
                  setLogo((await uploadFile<{ key: string }>("/upload/image", file)).key);
                } catch (err) {
                  setMsg({ ok: false, text: errorMessage(err) });
                } finally {
                  setLogoUploading(false);
                }
              }}
            />
          </label>
          {logo ? (
            <Button type="button" variant="ghost" size="sm" onClick={() => setLogo(null)}>
              {ts("seller.common.remove")}
            </Button>
          ) : null}
        </div>
      </div>
      <Field id="tagline" label={ts("seller.settings.taglineLabel")}>
        <input
          id="tagline"
          name="tagline"
          maxLength={120}
          defaultValue={store.tagline ?? ""}
          className={inputClass}
        />
      </Field>
      <Field
        id="story"
        label={ts("seller.settings.storyLabel")}
        hint={ts("seller.store.storyHint")}
      >
        <textarea
          id="story"
          name="story"
          rows={5}
          maxLength={1200}
          defaultValue={store.story ?? ""}
          aria-describedby="story-hint"
          className={`${inputClass} h-auto py-2.5`}
        />
      </Field>
      <Field
        id="whatsapp"
        label={ts("seller.store.whatsappLabel")}
        hint={ts("seller.store.whatsappHint")}
      >
        <input
          id="whatsapp"
          name="whatsapp"
          type="tel"
          inputMode="numeric"
          defaultValue={store.whatsappPhone?.replace(/^\+91/, "") ?? ""}
          aria-describedby="whatsapp-hint"
          className={`${inputClass} tabular-nums`}
        />
      </Field>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" size="lg" loading={busy} disabled={uploading || logoUploading}>
          {ts("seller.store.saveMyStore")}
        </Button>
        <p
          aria-live="polite"
          className={msg?.ok ? "text-body-sm text-success" : "text-body-sm text-danger"}
        >
          {msg?.text}
        </p>
      </div>
    </form>
  );
}
