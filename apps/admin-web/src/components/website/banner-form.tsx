"use client";

/**
 * Create or edit a home banner: photo (checked in the browser before uploading: at least 1200 × 400 px, about
 * 3 : 1, at most 3 MB; the API checks again), required alt text, words and link, schedule in India time,
 * who sees it, the Sponsored label, and a live preview that copies the customer site's slide on a phone and a
 * computer.
 */
import { ta } from "@toumun/i18n/admin";
import { useEffect, useRef, useState, type DragEvent, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ArrowsClockwise, Trash, UploadSimple, WarningCircle } from "@phosphor-icons/react";
import { BANNER_IMAGE, type AdminBannerRow, type BannerInput } from "@toumun/contracts";
import { Button, buttonClass, cn, Spinner } from "@toumun/ui-web";
import { FieldHint } from "@/components/field-hint";
import { SaveBar } from "@/components/save-bar";
import { toast } from "@/components/toast";
import { Panel } from "@/components/ui";
import { API_URL, clientApi, errorMessage } from "@/lib/client-api";
import { BannerSlide, type SlideData } from "./banner-slide";
import { ChipInput } from "./chip-input";
import { DevicePreview } from "./device-preview";
import { isHref, TextField } from "./form-bits";
import { fromIstInput, istNowInput, toIstInput } from "./ist";
import { Switch } from "./switch";

const MEDIA = process.env.NEXT_PUBLIC_MEDIA_URL ?? "http://localhost:4000/media";
const TYPES = ["image/jpeg", "image/png", "image/webp"];
const mb = (bytes: number) => (bytes / 1024 / 1024).toFixed(1);

interface State {
  title: string;
  subtitle: string;
  href: string;
  imageKey: string | null;
  alt: string;
  isSponsored: boolean;
  from: string;
  to: string;
  target: "all" | "some";
  pincodes: string[];
  localities: string[];
}
type Errors = Partial<Record<keyof State | "image" | "form", string>>;

const fromRow = (b?: AdminBannerRow): State => ({
  title: b?.title ?? "",
  subtitle: b?.subtitle ?? "",
  href: b?.href ?? "",
  imageKey: b?.imageKey ?? null,
  alt: b?.alt ?? "",
  isSponsored: b?.isSponsored ?? false,
  from: b ? toIstInput(b.activeFrom) : istNowInput(),
  to: b?.activeTo ? toIstInput(b.activeTo) : "",
  target: b && (b.pincodes.length || b.localities.length) ? "some" : "all",
  pincodes: b?.pincodes ?? [],
  localities: b?.localities ?? [],
});

/** Reads a photo's size in the browser. */
function measure(file: File): Promise<{ w: number; h: number }> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      resolve({ w: img.naturalWidth, h: img.naturalHeight });
      URL.revokeObjectURL(url);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error(ta("admin.banners.photoUnreadable")));
    };
    img.src = url;
  });
}

async function checkPhoto(file: File): Promise<string | null> {
  if (!TYPES.includes(file.type)) return ta("admin.banners.photoType");
  if (file.size > BANNER_IMAGE.maxBytes)
    return ta("admin.banners.photoTooBig", { size: mb(file.size), max: mb(BANNER_IMAGE.maxBytes) });
  const { w, h } = await measure(file);
  if (w < BANNER_IMAGE.minWidth || h < BANNER_IMAGE.minHeight)
    return ta("admin.banners.photoTooSmall", {
      w,
      h,
      minW: BANNER_IMAGE.minWidth,
      minH: BANNER_IMAGE.minHeight,
    });
  const ratio = w / h;
  if (Math.abs(ratio - BANNER_IMAGE.ratio) > 0.3)
    return ta("admin.banners.photoShape", { w, h, ratio: ratio.toFixed(1) });
  return null;
}

async function upload(file: File): Promise<string> {
  const body = new FormData();
  body.set("file", file);
  let res: Response;
  try {
    res = await fetch(`${API_URL}/upload/image?kind=banner`, {
      method: "POST",
      credentials: "include",
      body,
    });
  } catch {
    throw new Error(ta("admin.errors.offline"));
  }
  const json = (await res.json().catch(() => ({}))) as { key?: string; message?: string };
  if (!res.ok || !json.key) throw new Error(json.message ?? ta("admin.banners.uploadFailed"));
  return json.key;
}

export function BannerForm({ banner }: { banner?: AdminBannerRow }) {
  const router = useRouter();
  const [saved, setSaved] = useState<State>(() => fromRow(banner));
  const [s, setS] = useState<State>(saved);
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [local, setLocal] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const editing = Boolean(banner);
  const dirty = JSON.stringify(s) !== JSON.stringify(saved);
  const lockedSponsored = banner?.hasLiveAd ?? false;

  useEffect(() => () => void (local && URL.revokeObjectURL(local)), [local]);

  const set = <K extends keyof State>(k: K, v: State[K]) => {
    setS((x) => ({ ...x, [k]: v }));
    if (errors[k]) setErrors((e) => ({ ...e, [k]: undefined }));
  };

  async function pick(file: File | undefined) {
    if (!file) return;
    setErrors((e) => ({ ...e, image: undefined }));
    let problem: string | null;
    try {
      problem = await checkPhoto(file);
    } catch (e) {
      problem = errorMessage(e);
    }
    if (problem) {
      setErrors((e) => ({ ...e, image: problem }));
      return;
    }
    setUploading(true);
    try {
      const key = await upload(file);
      setLocal(URL.createObjectURL(file));
      set("imageKey", key);
      toast(ta("admin.banners.photoUploaded"));
    } catch (e) {
      setErrors((x) => ({ ...x, image: errorMessage(e, ta("admin.banners.uploadFailed")) }));
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  function validate(): { ok: true; input: BannerInput } | { ok: false } {
    const e: Errors = {};
    const title = s.title.trim();
    const alt = s.alt.trim();
    const href = s.href.trim();
    if (title.length < 3 || title.length > 70) e.title = ta("admin.banners.titleError");
    if (s.subtitle.trim().length > 140) e.subtitle = ta("admin.banners.subtitleError");
    if (!isHref(href)) e.href = ta("admin.banners.linkError");
    if (alt.length < 5 || alt.length > 160) e.alt = ta("admin.banners.altError");
    const from = fromIstInput(s.from);
    const to = s.to ? fromIstInput(s.to) : null;
    if (!from) e.from = ta("admin.banners.fromError");
    if (s.to && !to) e.to = ta("admin.banners.toInvalid");
    if (from && to && new Date(to) <= new Date(from)) e.to = ta("admin.banners.toError");
    if (s.target === "some" && !s.pincodes.length && !s.localities.length)
      e.pincodes = ta("admin.banners.targetError");
    setErrors(e);
    if (Object.values(e).some(Boolean)) {
      // Take keyboard and screen-reader users to the first problem.
      requestAnimationFrame(() =>
        document.querySelector<HTMLElement>("#banner-form [aria-invalid='true']")?.focus(),
      );
      return { ok: false };
    }
    return {
      ok: true,
      input: {
        title,
        subtitle: s.subtitle.trim() || null,
        href,
        imageKey: s.imageKey,
        alt,
        isSponsored: s.isSponsored || lockedSponsored,
        pincodes: s.target === "some" ? s.pincodes : [],
        localities: s.target === "some" ? s.localities : [],
        activeFrom: from!,
        activeTo: to,
      },
    };
  }

  async function submit(e?: FormEvent) {
    e?.preventDefault();
    const v = validate();
    if (!v.ok) return;
    setBusy(true);
    try {
      const row = await clientApi.admin.bannerSave({ id: banner?.id, banner: v.input });
      if (editing) {
        const next = fromRow(row);
        setSaved(next);
        setS(next);
        toast(ta("admin.banners.saved"));
        router.refresh();
      } else {
        setSaved(s);
        toast(ta("admin.banners.created"));
        router.push(`/website/banners?state=${row.state}`);
      }
    } catch (err) {
      setErrors({ form: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  }

  const src = local ?? (s.imageKey ? `${MEDIA}/${s.imageKey}/1600.webp` : null);
  const slide: SlideData = {
    title: s.title,
    subtitle: s.subtitle || null,
    src,
    alt: s.alt,
    sponsored: s.isSponsored || lockedSponsored,
  };
  const onDrop = (ev: DragEvent<HTMLElement>) => {
    ev.preventDefault();
    setOver(false);
    void pick(ev.dataTransfer.files[0]);
  };

  return (
    <form id="banner-form" noValidate onSubmit={submit}>
      <div className="grid min-w-0 gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,26rem)] xl:items-start 2xl:grid-cols-[minmax(0,1fr)_minmax(0,34rem)]">
        <div className="flex min-w-0 flex-col gap-5">
          <Panel title={ta("admin.banners.photoSection")} id="bf-photo">
            <div className="flex flex-col gap-4">
              {src ? (
                <div className="flex flex-col gap-3">
                  <span
                    className="relative block w-full overflow-hidden rounded-sm border border-line bg-sunken"
                    style={{ aspectRatio: "3 / 1" }}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={src}
                      alt={s.alt}
                      className="absolute inset-0 size-full object-cover"
                    />
                    {uploading ? (
                      <span className="absolute inset-0 flex items-center justify-center bg-surface/70">
                        <Spinner />
                      </span>
                    ) : null}
                  </span>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      variant="secondary"
                      onClick={() => fileRef.current?.click()}
                      loading={uploading}
                    >
                      <ArrowsClockwise size={18} aria-hidden />
                      {ta("admin.banners.replacePhoto")}
                    </Button>
                    <Button
                      variant="ghost"
                      onClick={() => {
                        set("imageKey", null);
                        setLocal(null);
                      }}
                    >
                      <Trash size={18} aria-hidden />
                      {ta("admin.banners.removePhoto")}
                    </Button>
                  </div>
                </div>
              ) : (
                // A drop target for photos; the file input is the keyboard and screen-reader path.
                // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
                <label
                  htmlFor="bf-file"
                  onDragOver={(ev) => {
                    ev.preventDefault();
                    setOver(true);
                  }}
                  onDragLeave={() => setOver(false)}
                  onDrop={onDrop}
                  className={cn(
                    "flex cursor-pointer flex-col items-center justify-center gap-2 rounded-md border-2 border-dashed px-4 py-8 text-center transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-navy",
                    over
                      ? "border-navy bg-navy-subtle"
                      : "border-control bg-sunken/40 hover:border-ink",
                    errors.image && "border-danger",
                  )}
                  style={{ aspectRatio: "3 / 1", minHeight: "10rem" }}
                >
                  {uploading ? (
                    <Spinner className="size-6 text-navy" />
                  ) : (
                    <UploadSimple size={28} aria-hidden className="text-navy" />
                  )}
                  <span className="text-body-sm font-medium text-ink">
                    {uploading ? ta("admin.banners.uploading") : ta("admin.banners.dropHere")}
                  </span>
                  <span className="text-caption text-ink-3">{ta("admin.banners.photoRules")}</span>
                </label>
              )}
              <input
                ref={fileRef}
                id="bf-file"
                aria-label={src ? ta("admin.banners.replacePhoto") : ta("admin.banners.dropHere")}
                type="file"
                accept={TYPES.join(",")}
                className="sr-only"
                aria-describedby={`bf-file-hint${errors.image ? " bf-file-err" : ""}`}
                onChange={(ev) => void pick(ev.target.files?.[0])}
              />
              <div>
                <FieldHint id="bf-file-hint" className="mt-0">
                  {ta("admin.banners.photoHint", {
                    minW: BANNER_IMAGE.minWidth,
                    minH: BANNER_IMAGE.minHeight,
                    max: mb(BANNER_IMAGE.maxBytes),
                  })}
                </FieldHint>
                {errors.image ? (
                  <FieldHint id="bf-file-err" tone="error">
                    {errors.image}
                  </FieldHint>
                ) : null}
              </div>
              <TextField
                id="bf-alt"
                label={ta("admin.banners.alt")}
                value={s.alt}
                onChange={(v) => set("alt", v)}
                max={160}
                hint={ta("admin.banners.altHint")}
                error={errors.alt}
              />
            </div>
          </Panel>

          <Panel title={ta("admin.banners.wordsSection")} id="bf-words">
            <div className="flex flex-col gap-4">
              <TextField
                id="bf-title"
                label={ta("admin.banners.title")}
                value={s.title}
                onChange={(v) => set("title", v)}
                max={70}
                hint={ta("admin.banners.titleHint")}
                error={errors.title}
              />
              <TextField
                id="bf-subtitle"
                label={ta("admin.banners.subtitle")}
                value={s.subtitle}
                onChange={(v) => set("subtitle", v)}
                max={140}
                optional
                multiline
                rows={2}
                hint={ta("admin.banners.subtitleHint")}
                error={errors.subtitle}
              />
              <TextField
                id="bf-href"
                label={ta("admin.banners.link")}
                value={s.href}
                onChange={(v) => set("href", v)}
                max={300}
                inputMode="url"
                placeholder="/c/local"
                spellCheck={false}
                hint={ta("admin.banners.linkHint")}
                error={errors.href}
              />
            </div>
          </Panel>

          <Panel title={ta("admin.banners.whenSection")} id="bf-when">
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-1 2xl:grid-cols-2">
              <TextField
                id="bf-from"
                type="datetime-local"
                label={ta("admin.banners.from")}
                value={s.from}
                onChange={(v) => set("from", v)}
                hint={ta("admin.website.ist")}
                error={errors.from}
              />
              <TextField
                id="bf-to"
                type="datetime-local"
                label={ta("admin.banners.to")}
                value={s.to}
                onChange={(v) => set("to", v)}
                optional
                hint={ta("admin.banners.toHint")}
                error={errors.to}
              />
            </div>
          </Panel>

          <Panel title={ta("admin.banners.whoSection")} id="bf-who">
            <fieldset className="flex flex-col gap-4">
              <legend className="sr-only">{ta("admin.banners.whoSection")}</legend>
              <div className="flex flex-col gap-1 sm:flex-row sm:gap-6">
                {(["all", "some"] as const).map((t) => (
                  <label
                    key={t}
                    className="flex min-h-11 cursor-pointer items-center gap-2.5 text-body-sm text-ink"
                  >
                    <input
                      type="radio"
                      name="bf-target"
                      value={t}
                      checked={s.target === t}
                      onChange={() => set("target", t)}
                      className="size-5 accent-navy"
                    />
                    {t === "all" ? ta("admin.banners.targetAll") : ta("admin.banners.targetSome")}
                  </label>
                ))}
              </div>
              {s.target === "some" ? (
                <div className="grid min-w-0 gap-4 md:grid-cols-2 xl:grid-cols-1 2xl:grid-cols-2">
                  <ChipInput
                    id="bf-pins"
                    label={ta("admin.banners.pincodes")}
                    hint={ta("admin.banners.pincodesHint")}
                    values={s.pincodes}
                    onChange={(v) => set("pincodes", v)}
                    max={50}
                    inputMode="numeric"
                    placeholder="795128"
                    normalize={(v) => v.replace(/\s+/g, "")}
                    validate={(v) =>
                      /^[1-9]\d{5}$/.test(v) ? null : ta("admin.banners.pincodeError", { value: v })
                    }
                    error={errors.pincodes}
                  />
                  <ChipInput
                    id="bf-locs"
                    label={ta("admin.banners.localities")}
                    hint={ta("admin.banners.localitiesHint")}
                    values={s.localities}
                    onChange={(v) => set("localities", v)}
                    max={50}
                    placeholder="New Lamka"
                    validate={(v) =>
                      v.length >= 2 && v.length <= 80 ? null : ta("admin.banners.localityError")
                    }
                  />
                </div>
              ) : (
                <FieldHint className="mt-0">{ta("admin.banners.targetAllHint")}</FieldHint>
              )}
            </fieldset>
          </Panel>

          <Panel title={ta("admin.banners.sponsoredSection")} id="bf-sponsored">
            <Switch
              id="bf-sp"
              checked={s.isSponsored || lockedSponsored}
              disabled={lockedSponsored}
              onChange={(v) => set("isSponsored", v)}
              label={ta("admin.banners.sponsored")}
              hint={
                lockedSponsored
                  ? ta("admin.banners.sponsoredLocked")
                  : ta("admin.banners.sponsoredHint")
              }
            />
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

          {!editing ? (
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Link href="/website/banners" className={buttonClass({ variant: "ghost" })}>
                {ta("admin.common.cancel")}
              </Link>
              <Button type="submit" loading={busy} disabled={uploading}>
                {ta("admin.banners.create")}
              </Button>
            </div>
          ) : null}
        </div>

        <div className="min-w-0 xl:sticky xl:top-20">
          <Panel title={ta("admin.banners.previewSection")} id="bf-preview">
            <p className="mb-3 text-caption text-ink-3">{ta("admin.banners.previewHint")}</p>
            <DevicePreview
              layout="column"
              phone={<BannerSlide device="phone" banner={slide} />}
              desktop={<BannerSlide device="desktop" banner={slide} />}
            />
          </Panel>
        </div>
      </div>
      {editing ? (
        <SaveBar
          dirty={dirty}
          saving={busy}
          message={ta("admin.banners.unsaved")}
          saveLabel={ta("admin.banners.save")}
          onSave={() => void submit()}
          onDiscard={() => {
            setS(saved);
            setErrors({});
            setLocal(null);
          }}
        />
      ) : null}
    </form>
  );
}
