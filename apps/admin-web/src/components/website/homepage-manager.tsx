"use client";

/**
 * The homepage manager: one ordered list of the home page's blocks. Staff move blocks (drag, or Move up /
 * Move down from the keyboard), switch them on or off and fill them; every change goes into a DRAFT. Preview
 * shows the draft on the real site in phone and desktop frames; Publish puts it live. Nothing changes on the
 * site before publishing.
 */
import { ta } from "@toumun/i18n/admin";
import { useMemo, useState } from "react";
import Link from "next/link";
import { CaretDown, Eye, Info, Lock, PushPin, EyeSlash } from "@phosphor-icons/react";
import {
  HOME_AUTO_KINDS,
  type AdminHomepage,
  type AdminHomeSection,
  type HomeBlockKind,
  type HomeSectionDraft,
  type MarketingLookups,
  type PickedProduct,
} from "@toumun/contracts";
import { Button, cn, inputClass } from "@toumun/ui-web";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { FieldHint } from "@/components/field-hint";
import { SaveBar } from "@/components/save-bar";
import { toast } from "@/components/toast";
import { Chip, Panel } from "@/components/ui";
import { clientApi, errorMessage } from "@/lib/client-api";
import { dateTime } from "@/lib/format";
import { WebsiteHistory } from "./history";
import { HomepagePreview } from "./homepage-preview";
import { ProductPicker } from "./product-picker";
import {
  DragHandle,
  moveItem,
  movedText,
  ReorderButtons,
  useAnnouncer,
  useDragReorder,
  useRefocus,
} from "./reorder";
import { ShopPicker, type PickedShop } from "./shop-picker";
import { Switch } from "./switch";
import { agoInline } from "./when";

type Store = MarketingLookups["stores"][number];
const AUTO = new Set<HomeBlockKind>(HOME_AUTO_KINDS);
const LIMITED = new Set<HomeBlockKind>([
  ...HOME_AUTO_KINDS,
  "featured_products",
  "trusted_sellers",
  "collection",
]);

/** Plain-English block names (the site shows its own translated headings). */
export function blockName(s: Pick<AdminHomeSection, "kind" | "title" | "collection">) {
  if (s.kind === "collection") return s.collection?.title ?? s.title;
  return ta(`admin.homepage.kind.${s.kind}`);
}
const blockDesc = (kind: HomeBlockKind) => ta(`admin.homepage.kindDesc.${kind}`);

const toDraft = (s: AdminHomeSection): HomeSectionDraft => ({
  key: s.key,
  enabled: s.enabled,
  pinnedProductIds: s.pinned.map((p) => p.id),
  hiddenProductIds: s.hidden.map((p) => p.id),
  sellerIds: s.sellers.map((x) => x.id),
  limit: Math.min(24, Math.max(4, s.limit)),
});
const sig = (list: AdminHomeSection[]) => JSON.stringify(list.map(toDraft));

const LIMITS = [4, 6, 8, 10, 12, 16, 20, 24];

export function HomepageManager({
  initial,
  stores,
  siteUrl,
}: {
  initial: AdminHomepage;
  stores: Store[] | null;
  siteUrl: string;
}) {
  const [data, setData] = useState(initial);
  const baseline = data.draft ?? data.published;
  const [sections, setSections] = useState<AdminHomeSection[]>(baseline);
  const [open, setOpen] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [savedKey, setSavedKey] = useState(0);
  const { announce, Live } = useAnnouncer();
  const refocus = useRefocus();

  const dirty = sig(sections) !== sig(baseline);
  const hasDraft = data.draft !== null;
  const publishedBy = useMemo(
    () => data.history.find((h) => /publish/.test(h.action))?.actorName ?? null,
    [data.history],
  );
  const live = useMemo(() => {
    const m = new Map<string, { prev?: string; next?: string; sig: string }>();
    data.published.forEach((s, i, all) =>
      m.set(s.key, {
        prev: all[i - 1]?.key,
        next: all[i + 1]?.key,
        sig: JSON.stringify(toDraft(s)),
      }),
    );
    return m;
  }, [data.published]);

  function take(next: AdminHomepage) {
    setData(next);
    setSections(next.draft ?? next.published);
    setSavedKey((k) => k + 1);
    setError(null);
  }

  function update(key: string, change: (s: AdminHomeSection) => AdminHomeSection) {
    setSections((all) => all.map((s) => (s.key === key ? change(s) : s)));
  }

  const move = (from: number, to: number, via?: "up" | "down") => {
    const s = sections[from];
    if (!s) return;
    setSections(moveItem(sections, from, to));
    announce(movedText(blockName(s), to, sections.length));
    if (via) refocus(s.key, via);
  };
  const {
    bindList,
    start: dragStart,
    dragIndex,
    overIndex,
  } = useDragReorder((from, to) => move(from, to));

  async function saveDraft(): Promise<boolean> {
    setSaving(true);
    setError(null);
    try {
      take(await clientApi.admin.homepageSaveDraft({ sections: sections.map(toDraft) }));
      toast(ta("admin.homepage.draftSaved"));
      return true;
    } catch (e) {
      setError(errorMessage(e));
      return false;
    } finally {
      setSaving(false);
    }
  }

  const statusLine = data.publishedAt
    ? publishedBy
      ? ta("admin.homepage.publishedBy", { when: dateTime(data.publishedAt), name: publishedBy })
      : ta("admin.homepage.publishedAt", { when: dateTime(data.publishedAt) })
    : ta("admin.homepage.neverPublished");

  return (
    <div className="grid min-w-0 gap-5 xl:grid-cols-[minmax(0,1fr)_20rem] xl:items-start 2xl:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="flex min-w-0 flex-col gap-4">
        {/* Where things stand + the actions. One primary button: Publish. */}
        <section
          aria-label={ta("admin.homepage.statusLabel")}
          className="flex flex-col gap-3 rounded-md border border-line bg-surface p-4 lg:flex-row lg:items-center lg:justify-between"
        >
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              {hasDraft || dirty ? (
                <Chip tone="warning">{ta("admin.homepage.chipDraft")}</Chip>
              ) : (
                <Chip tone="success">{ta("admin.homepage.chipLive")}</Chip>
              )}
              <p className="text-body-sm text-ink">{statusLine}</p>
            </div>
            <p className="mt-1 text-caption text-ink-3">
              {dirty
                ? ta("admin.homepage.unsavedLine")
                : hasDraft && data.draftUpdatedAt
                  ? ta("admin.homepage.draftLine", {
                      when: agoInline(data.draftUpdatedAt),
                      name: data.draftUpdatedBy ?? ta("admin.website.someone"),
                    })
                  : ta("admin.homepage.noDraftLine")}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              onClick={async () => {
                if (dirty && !(await saveDraft())) return;
                setPreviewOpen(true);
              }}
              disabled={saving}
            >
              <Eye size={18} aria-hidden />
              {ta("admin.website.preview")}
            </Button>
            {!hasDraft && !dirty ? (
              <Button disabled aria-describedby="hp-nothing">
                {ta("admin.homepage.publish")}
              </Button>
            ) : (
              <ConfirmDialog
                trigger={{ label: ta("admin.homepage.publish"), variant: "primary" }}
                title={ta("admin.homepage.publishTitle")}
                body={
                  dirty ? ta("admin.homepage.publishBodyUnsaved") : ta("admin.homepage.publishBody")
                }
                confirmLabel={ta("admin.homepage.publish")}
                reason="optional"
                reasonLabel={ta("admin.homepage.publishNote")}
                reasonHint={ta("admin.homepage.publishNoteHint")}
                done={ta("admin.homepage.published")}
                refresh={false}
                onConfirm={async (note) => {
                  if (dirty)
                    take(
                      await clientApi.admin.homepageSaveDraft({ sections: sections.map(toDraft) }),
                    );
                  take(await clientApi.admin.homepagePublish({ note: note?.slice(0, 300) }));
                }}
              />
            )}
          </div>
        </section>
        {!hasDraft && !dirty ? (
          <p id="hp-nothing" className="-mt-1 flex items-start gap-1.5 text-caption text-ink-3">
            <Info size={14} aria-hidden className="mt-px shrink-0" />
            {ta("admin.homepage.publishNothing")}
          </p>
        ) : null}

        {error ? (
          <p
            role="alert"
            className="rounded-sm bg-danger-subtle px-3 py-2 text-body-sm text-danger"
          >
            {error}
          </p>
        ) : null}

        <Panel
          title={ta("admin.homepage.blocksTitle")}
          id="hp-blocks"
          bodyClassName="p-0"
          action={
            <span className="num text-caption text-ink-3">
              {ta("admin.homepage.blocksCount", {
                on: sections.filter((s) => s.enabled).length,
                count: sections.length,
              })}
            </span>
          }
        >
          <p className="border-b border-line px-4 py-2.5 text-caption text-ink-3">
            {ta("admin.homepage.blocksHint")}
          </p>
          <ol ref={bindList} className="flex flex-col">
            {sections.map((s, i) => {
              const name = blockName(s);
              const isOpen = open === s.key;
              const was = live.get(s.key);
              const changed = !was || was.sig !== JSON.stringify(toDraft(s));
              // Moved: both neighbours differ from the live page (the blocks it was pushed past don't count).
              const moved =
                !!was && was.prev !== sections[i - 1]?.key && was.next !== sections[i + 1]?.key;
              const panelId = `hp-panel-${s.key}`;
              return (
                <li
                  key={s.key}
                  data-reorder-key={s.key}
                  data-testid={`block-${s.key}`}
                  className={cn(
                    "border-b border-line last:border-b-0",
                    // Switched-off blocks sit on a quieter background (no fading: text keeps its contrast).
                    s.enabled ? "bg-surface" : "bg-sunken/60",
                    dragIndex === i && "bg-navy-subtle/60",
                    overIndex === i &&
                      dragIndex !== i &&
                      "shadow-[inset_0_2px_0_var(--color-navy)]",
                  )}
                >
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 py-2 pr-2 pl-1.5 md:pr-3">
                    <DragHandle name={name} onPointerDown={(e) => dragStart(e, i)} />
                    <span
                      className="num w-6 shrink-0 text-center text-caption font-semibold text-ink-3"
                      aria-hidden="true"
                    >
                      {i + 1}
                    </span>
                    <div className="min-w-[11rem] flex-1 py-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <h3 className="text-body-sm font-semibold text-ink">
                          <span className="sr-only">
                            {ta("admin.website.picker.position", { position: i + 1 })}:{" "}
                          </span>
                          {name}
                        </h3>
                        {!s.enabled ? <Chip>{ta("admin.homepage.chipHidden")}</Chip> : null}
                        {moved ? <Chip tone="info">{ta("admin.homepage.chipMoved")}</Chip> : null}
                        {changed ? (
                          <Chip tone="info">{ta("admin.homepage.chipChanged")}</Chip>
                        ) : null}
                      </div>
                      <p className="mt-0.5 text-caption text-ink-3">{summary(s)}</p>
                    </div>
                    <span className="ml-auto flex shrink-0 items-center gap-0.5">
                      <Switch
                        checked={s.enabled}
                        onChange={(on) => {
                          update(s.key, (x) => ({ ...x, enabled: on }));
                          announce(
                            on
                              ? ta("admin.homepage.turnedOn", { name })
                              : ta("admin.homepage.turnedOff", { name }),
                          );
                        }}
                        aria-label={ta("admin.homepage.showBlock", { name })}
                        showState
                        className="mr-1"
                      />
                      <ReorderButtons index={i} count={sections.length} name={name} onMove={move} />
                      <button
                        type="button"
                        aria-expanded={isOpen}
                        aria-controls={panelId}
                        onClick={() => setOpen(isOpen ? null : s.key)}
                        className="inline-flex h-11 items-center gap-1 rounded-sm px-2.5 text-body-sm font-medium text-navy hover:bg-navy-subtle"
                      >
                        {ta("admin.homepage.settings")}
                        <span className="sr-only">: {name}</span>
                        <CaretDown
                          size={14}
                          weight="bold"
                          aria-hidden
                          className={cn(
                            "transition-transform motion-reduce:transition-none",
                            isOpen && "rotate-180",
                          )}
                        />
                      </button>
                    </span>
                  </div>
                  {isOpen ? (
                    <div
                      id={panelId}
                      className="border-t border-line bg-sunken/40 px-4 py-4 md:px-5"
                    >
                      <BlockSettings
                        section={s}
                        stores={stores}
                        onChange={(change) => update(s.key, change)}
                      />
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ol>
        </Panel>
        <Live />
      </div>

      <aside className="flex min-w-0 flex-col gap-4" aria-label={ta("admin.homepage.asideLabel")}>
        <Panel title={ta("admin.homepage.aboutTitle")}>
          <ul className="flex flex-col gap-2.5 text-body-sm text-ink-2">
            <li className="flex gap-2">
              <Lock size={16} aria-hidden className="mt-0.5 shrink-0 text-ink-3" />
              {ta("admin.homepage.aboutHero")}
            </li>
            <li className="flex gap-2">
              <Info size={16} aria-hidden className="mt-0.5 shrink-0 text-ink-3" />
              {ta("admin.homepage.aboutDraft")}
            </li>
            <li className="flex gap-2">
              <Info size={16} aria-hidden className="mt-0.5 shrink-0 text-ink-3" />
              {ta("admin.homepage.aboutDefault")}
            </li>
          </ul>
          <div className="mt-4 flex flex-col gap-2 border-t border-line pt-4">
            {hasDraft ? (
              <ConfirmDialog
                trigger={{
                  label: ta("admin.homepage.discardDraft"),
                  variant: "secondary",
                  className: "w-full",
                }}
                title={ta("admin.homepage.discardTitle")}
                body={ta("admin.homepage.discardBody")}
                confirmLabel={ta("admin.homepage.discardDraft")}
                destructive
                done={ta("admin.homepage.discarded")}
                refresh={false}
                onConfirm={async () => take(await clientApi.admin.homepageDiscardDraft({}))}
              />
            ) : null}
            <ConfirmDialog
              trigger={{
                label: ta("admin.homepage.reset"),
                variant: "secondary",
                className: "w-full",
              }}
              title={ta("admin.homepage.resetTitle")}
              body={ta("admin.homepage.resetBody")}
              confirmLabel={ta("admin.homepage.reset")}
              done={ta("admin.homepage.resetDone")}
              refresh={false}
              onConfirm={async () => take(await clientApi.admin.homepageResetDraft({}))}
            />
            <FieldHint className="mt-0">{ta("admin.homepage.resetHint")}</FieldHint>
          </div>
        </Panel>
        <Panel title={ta("admin.website.history")}>
          <WebsiteHistory items={data.history.slice(0, 12)} />
        </Panel>
      </aside>

      <SaveBar
        dirty={dirty}
        saving={saving}
        savedKey={savedKey}
        message={ta("admin.homepage.unsavedBar")}
        saveLabel={ta("admin.homepage.saveDraft")}
        onSave={() => void saveDraft()}
        onDiscard={() => {
          setSections(baseline);
          announce(ta("admin.homepage.editsUndone"));
        }}
      />
      {previewOpen ? (
        <HomepagePreview siteUrl={siteUrl} onClose={() => setPreviewOpen(false)} />
      ) : null}
    </div>
  );
}

function summary(s: AdminHomeSection): string {
  const parts: string[] = [];
  if (s.kind === "featured_products")
    parts.push(
      s.pinned.length
        ? ta("admin.homepage.sumPicked", { count: s.pinned.length })
        : ta("admin.homepage.sumNonePicked"),
    );
  else if (s.kind === "trusted_sellers")
    parts.push(
      s.sellers.length
        ? ta("admin.homepage.sumShops", { count: s.sellers.length })
        : ta("admin.homepage.sumNoShops"),
    );
  else parts.push(blockDesc(s.kind));
  if (AUTO.has(s.kind)) {
    if (s.pinned.length) parts.push(ta("admin.homepage.sumPinned", { count: s.pinned.length }));
    if (s.hidden.length) parts.push(ta("admin.homepage.sumHidden", { count: s.hidden.length }));
  }
  if (LIMITED.has(s.kind)) parts.push(ta("admin.homepage.sumLimit", { count: s.limit }));
  return parts.join(" · ");
}

function BlockSettings({
  section: s,
  stores,
  onChange,
}: {
  section: AdminHomeSection;
  stores: Store[] | null;
  onChange: (change: (s: AdminHomeSection) => AdminHomeSection) => void;
}) {
  const id = `hp-${s.key}`;
  const limit = LIMITED.has(s.kind) ? (
    <div className="max-w-56">
      <label htmlFor={`${id}-limit`} className="text-body-sm font-medium text-ink">
        {ta("admin.homepage.limit")}
      </label>
      <select
        id={`${id}-limit`}
        value={s.limit}
        onChange={(e) => onChange((x) => ({ ...x, limit: Number(e.target.value) }))}
        aria-describedby={`${id}-limit-hint`}
        className={cn(inputClass, "mt-1.5")}
      >
        {[...new Set([...LIMITS, s.limit])]
          .filter((n) => n >= 4 && n <= 24)
          .sort((a, b) => a - b)
          .map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
      </select>
      <FieldHint id={`${id}-limit-hint`}>{ta("admin.homepage.limitHint")}</FieldHint>
    </div>
  ) : null;

  const setPinned = (pinned: PickedProduct[]) => onChange((x) => ({ ...x, pinned }));
  const setHidden = (hidden: PickedProduct[]) => onChange((x) => ({ ...x, hidden }));

  if (s.kind === "featured_products")
    return (
      <div className="flex flex-col gap-5">
        <ProductPicker
          id={`${id}-pick`}
          label={ta("admin.homepage.featuredLabel")}
          hint={ta("admin.homepage.featuredHint")}
          value={s.pinned}
          onChange={setPinned}
          max={24}
        />
        {limit}
      </div>
    );

  if (AUTO.has(s.kind))
    return (
      <div className="flex flex-col gap-5">
        <p className="text-body-sm text-ink-2">
          {ta("admin.homepage.autoIntro", { name: blockName(s) })}
        </p>
        <div className="grid min-w-0 gap-5 2xl:grid-cols-2">
          <div className="min-w-0">
            <p className="tracking-wide mb-2 flex items-center gap-1.5 text-caption font-semibold text-ink-3 uppercase">
              <PushPin size={14} aria-hidden /> {ta("admin.homepage.pinnedHeading")}
            </p>
            <ProductPicker
              id={`${id}-pin`}
              label={ta("admin.homepage.pinnedLabel")}
              hint={ta("admin.homepage.pinnedHint")}
              value={s.pinned}
              onChange={setPinned}
              max={24}
              emptyText={ta("admin.homepage.pinnedNone")}
            />
          </div>
          <div className="min-w-0">
            <p className="tracking-wide mb-2 flex items-center gap-1.5 text-caption font-semibold text-ink-3 uppercase">
              <EyeSlash size={14} aria-hidden /> {ta("admin.homepage.hiddenHeading")}
            </p>
            <ProductPicker
              id={`${id}-hide`}
              label={ta("admin.homepage.hiddenLabel")}
              hint={ta("admin.homepage.hiddenHint")}
              value={s.hidden}
              onChange={setHidden}
              max={100}
              ordered={false}
              emptyText={ta("admin.homepage.hiddenNone")}
            />
          </div>
        </div>
        {limit}
      </div>
    );

  if (s.kind === "trusted_sellers")
    return (
      <div className="flex flex-col gap-5">
        <ShopPicker
          id={`${id}-shops`}
          stores={stores}
          value={s.sellers as PickedShop[]}
          onChange={(sellers) => onChange((x) => ({ ...x, sellers }))}
          max={12}
        />
        {limit}
      </div>
    );

  if (s.kind === "collection")
    return (
      <div className="flex flex-col gap-4">
        <p className="text-body-sm text-ink-2">{ta("admin.homepage.collectionIntro")}</p>
        {s.collection ? (
          <Link
            href={`/website/collections/${s.collection.id}`}
            className="w-fit text-body-sm font-medium text-navy underline underline-offset-2 hover:no-underline"
          >
            {ta("admin.homepage.editCollection", { name: s.collection.title })}
          </Link>
        ) : null}
        {limit}
      </div>
    );

  return (
    <p className="flex items-start gap-2 text-body-sm text-ink-2">
      <Info size={16} aria-hidden className="mt-0.5 shrink-0 text-ink-3" />
      {s.kind === "hero"
        ? ta("admin.homepage.heroIntro")
        : ta("admin.homepage.nothingToSet", { name: blockName(s) })}
    </p>
  );
}
