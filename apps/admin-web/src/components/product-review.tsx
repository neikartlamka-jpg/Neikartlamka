"use client";

/**
 * The product approval queue (phase2plan.md 4.3) as a split view: the waiting list on the left, the review pane
 * on the right. On phones and tablets the list fills the screen and tapping an item opens its pane (Back returns).
 * The open item is in the URL (`?id=`), so a link opens straight to it.
 *
 * Reviewing: BEFORE / AFTER for changes, the full listing for new ones, prohibited-word flags, and the
 * second-hand checklist (Approve stays off until every applicable check is ticked). After a decision the next
 * item opens by itself. Many at once: tick rows → Approve / Reject selected runs in the background with a
 * progress bar; second-hand and flagged items are skipped by design (they need one-by-one review).
 * Keys: J/K or ↓/↑ move, A approves, R rejects (never while typing).
 */
import { ta } from "@toumun/i18n/admin";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ArrowLeft,
  ArrowSquareOut,
  CheckCircle,
  CheckSquare,
  Clock,
  Info,
  Keyboard,
  Storefront,
  WarningCircle,
  X,
  XCircle,
} from "@phosphor-icons/react";
import type { BulkJob, ProductReview, ReviewQueueRow, SecondHandCheck } from "@toumun/contracts";
import { Button, cn } from "@toumun/ui-web";
import { clientApi, errorMessage } from "@/lib/client-api";
import { ago, money } from "@/lib/format";
import { rich } from "@/lib/rich";
import { MediaFrame } from "./media-frame";
import { CompareView } from "./product-compare";
import { RejectDialog } from "./product-reject-dialog";
import { FlagChip, FlagsBox, ListingView, SecondHandChip } from "./product-view";
import { toast } from "./toast";
import { Empty, FilterTabs, Pagination, SearchForm, withParams } from "./ui";

export type QueueKind = "all" | "new" | "change" | "second_hand" | "flagged";
interface QueueList {
  items: ReviewQueueRow[];
  total: number;
  page: number;
  pageSize: number;
  counts: Record<QueueKind, number>;
}

const KIND_LABEL: Record<QueueKind, string> = {
  all: ta("admin.prod.queue.kind.all"),
  new: ta("admin.prod.queue.kind.new"),
  change: ta("admin.prod.queue.kind.change"),
  second_hand: ta("admin.prod.queue.kind.secondHand"),
  flagged: ta("admin.prod.queue.kind.flagged"),
};
const KINDS: QueueKind[] = ["all", "new", "change", "second_hand", "flagged"];

/** The API's names for changed parts → words. */
const PART: Record<string, string> = {
  title: ta("admin.prod.part.title"),
  description: ta("admin.prod.part.description"),
  photos: ta("admin.prod.part.photos"),
  images: ta("admin.prod.part.photos"),
  imageKeys: ta("admin.prod.part.photos"),
  category: ta("admin.prod.part.category"),
  categoryId: ta("admin.prod.part.category"),
  brand: ta("admin.prod.part.brand"),
  specs: ta("admin.prod.part.specs"),
  legal: ta("admin.prod.part.legal"),
  countryOfOrigin: ta("admin.prod.part.origin"),
  origin: ta("admin.prod.part.origin"),
  condition: ta("admin.prod.part.condition"),
  secondHand: ta("admin.prod.part.condition"),
};
const partsText = (changed: string[]) =>
  [...new Set(changed.map((c) => PART[c] ?? c.replace(/_/g, " ")))].join(", ");

const CHECK_LABEL: Record<SecondHandCheck, string> = {
  actual_photos: ta("admin.prod.check.actualPhotos"),
  condition_stated: ta("admin.prod.check.conditionStated"),
  not_prohibited: ta("admin.prod.check.notProhibited"),
  ownership: ta("admin.prod.check.ownership"),
  imei: ta("admin.prod.check.imei"),
};
const CHECK_STATE: Record<
  ProductReview["secondHandChecks"][number]["state"],
  { label: string; cls: string }
> = {
  pass: {
    label: ta("admin.prod.check.state.pass"),
    cls: "bg-success-subtle text-success ring-success/20",
  },
  fail: {
    label: ta("admin.prod.check.state.fail"),
    cls: "bg-danger-subtle text-danger ring-danger/20",
  },
  warn: {
    label: ta("admin.prod.check.state.warn"),
    cls: "bg-warning-subtle text-warning ring-warning/20",
  },
  manual: { label: ta("admin.prod.check.state.manual"), cls: "bg-sunken text-ink-2 ring-line" },
  na: { label: ta("admin.prod.check.state.na"), cls: "bg-sunken text-ink-3 ring-line" },
};

const WIDE = "(min-width: 80rem)";
const typing = (t: EventTarget | null) => {
  const el = t as HTMLElement | null;
  if (!el) return false;
  if (el.isContentEditable) return true;
  if (el.tagName === "TEXTAREA" || el.tagName === "SELECT") return true;
  if (el.tagName === "INPUT")
    return !["checkbox", "radio", "button", "submit"].includes((el as HTMLInputElement).type);
  return false;
};

export function ApprovalQueue({
  list,
  kind,
  q,
  page,
  initialReview,
}: {
  list: QueueList;
  kind: QueueKind;
  q?: string;
  page: number;
  initialReview: ProductReview | null;
}) {
  const router = useRouter();
  const sp = useSearchParams();
  const selectedId = sp.get("id");
  const listRef = useRef<HTMLDivElement>(null);
  const paneHeading = useRef<HTMLHeadingElement>(null);
  const pushed = useRef(false);
  const focusPane = useRef(false);

  const [decided, setDecided] = useState<ReadonlySet<string>>(new Set());
  const items = useMemo(() => list.items.filter((i) => !decided.has(i.id)), [list.items, decided]);
  const [reviews, setReviews] = useState<Record<string, ProductReview>>(() =>
    initialReview ? { [initialReview.id]: initialReview } : {},
  );
  const [loadErrors, setLoadErrors] = useState<Record<string, string>>({});
  const inflight = useRef(new Set<string>());
  const [ticks, setTicks] = useState<Record<string, ReadonlySet<SecondHandCheck>>>({});
  const [busy, setBusy] = useState<"approve" | "reject" | null>(null);
  const [rejecting, setRejecting] = useState<null | { ids: string[]; title?: string }>(null);
  const [rejectError, setRejectError] = useState<string | null>(null);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [job, setJob] = useState<(BulkJob & { ids: string[]; error?: string }) | null>(null);
  const [announce, setAnnounce] = useState("");

  /* Selection in the URL --------------------------------------------------------------------------------- */

  const select = useCallback((id: string | null, mode: "push" | "replace" = "replace") => {
    const p = new URLSearchParams(window.location.search);
    if (id) p.set("id", id);
    else p.delete("id");
    const s = p.toString();
    const url = `${window.location.pathname}${s ? `?${s}` : ""}`;
    if (mode === "push") {
      window.history.pushState(null, "", url);
      pushed.current = true;
    } else window.history.replaceState(null, "", url);
  }, []);

  const load = useCallback((id: string, force = false) => {
    if (inflight.current.has(id)) return;
    inflight.current.add(id);
    if (force) setLoadErrors(({ [id]: _drop, ...rest }) => rest);
    clientApi.admin.catalog
      .review({ id })
      .then((r) => setReviews((all) => ({ ...all, [id]: r })))
      .catch((e: unknown) => setLoadErrors((all) => ({ ...all, [id]: errorMessage(e) })))
      .finally(() => inflight.current.delete(id));
  }, []);

  const review = selectedId ? reviews[selectedId] : undefined;
  const loadError = selectedId ? loadErrors[selectedId] : undefined;
  const index = items.findIndex((i) => i.id === selectedId);

  // Load the open item; then fetch the next one in the background so moving on is instant.
  useEffect(() => {
    if (selectedId && !review && !loadError) load(selectedId);
  }, [selectedId, review, loadError, load]);
  useEffect(() => {
    if (!review) return;
    const next = items[index + 1];
    if (next && !reviews[next.id]) load(next.id);
  }, [review, items, index, reviews, load]);

  // Wide screens: open the first item when none is open.
  useEffect(() => {
    if (selectedId || !items.length) return;
    if (window.matchMedia(WIDE).matches) select(items[0]!.id);
  }, [selectedId, items, select]);

  useEffect(() => {
    if (review)
      setAnnounce(
        ta("admin.prod.queue.showing", { title: (review.pending ?? review.current).title }),
      );
  }, [review]);

  // Phones: the pane replaced the list, so move focus to its heading once it is there.
  useEffect(() => {
    if (!selectedId) pushed.current = false;
    if (focusPane.current && review) {
      focusPane.current = false;
      paneHeading.current?.focus();
    }
  }, [selectedId, review]);

  const open = (id: string) => {
    const wide = window.matchMedia(WIDE).matches;
    select(id, wide || selectedId ? "replace" : "push");
    if (!wide) {
      window.scrollTo({ top: 0 });
      focusPane.current = true;
    }
  };

  const backToList = () => {
    if (pushed.current) {
      pushed.current = false;
      window.history.back();
    } else select(null);
  };

  const move = useCallback(
    (delta: 1 | -1) => {
      if (!items.length) return;
      const next = index < 0 ? 0 : Math.min(items.length - 1, Math.max(0, index + delta));
      const id = items[next]!.id;
      if (id === selectedId) return;
      select(id);
      document.getElementById(`qrow-${id}`)?.scrollIntoView({ block: "nearest" });
    },
    [items, index, selectedId, select],
  );

  /* Deciding ----------------------------------------------------------------------------------------------- */

  const applicable = useMemo(
    () => (review?.isSecondHand ? review.secondHandChecks.filter((c) => c.state !== "na") : []),
    [review],
  );
  const ticked = (review && ticks[review.id]) || new Set<SecondHandCheck>();
  const allTicked = applicable.every((c) => ticked.has(c.key));
  const waiting = Boolean(review && review.kind !== "none");
  // A failed automatic check (e.g. a prohibited word) can't be ticked away: the API refuses the approval.
  const failed = applicable.some((c) => c.state === "fail");
  const canApprove = waiting && allTicked && !failed && !busy;

  const afterDecision = useCallback(
    (id: string) => {
      const rest = items.filter((x) => x.id !== id);
      const at = items.findIndex((x) => x.id === id);
      const next = rest[Math.min(Math.max(at, 0), rest.length - 1)] ?? null;
      setDecided((d) => new Set(d).add(id));
      setPicked((p) => {
        if (!p.has(id)) return p;
        const n = new Set(p);
        n.delete(id);
        return n;
      });
      setReviews(({ [id]: _drop, ...rest2 }) => rest2);
      select(next?.id ?? null);
      if (!next) pushed.current = false;
      router.refresh();
    },
    [items, router, select],
  );

  const approve = useCallback(async () => {
    if (!review || !canApprove) return;
    setBusy("approve");
    try {
      await clientApi.admin.catalog.decide({
        id: review.id,
        decision: "approve",
        checklist: Object.fromEntries(applicable.map((c) => [c.key, true])),
      });
      toast(
        review.kind === "change"
          ? ta("admin.prod.queue.approvedChange", {
              title: (review.pending ?? review.current).title,
            })
          : ta("admin.prod.queue.approvedNew", { title: (review.pending ?? review.current).title }),
      );
      afterDecision(review.id);
    } catch (e) {
      toast(errorMessage(e), "error");
    } finally {
      setBusy(null);
    }
  }, [review, canApprove, applicable, afterDecision]);

  const startReject = useCallback(() => {
    if (!review || !waiting || busy) return;
    setRejectError(null);
    setRejecting({ ids: [review.id], title: (review.pending ?? review.current).title });
  }, [review, waiting, busy]);

  async function reject(reason: string) {
    if (!rejecting) return;
    setRejectError(null);
    if (rejecting.ids.length > 1) {
      setRejecting(null);
      await runBulk("reject", rejecting.ids, reason);
      return;
    }
    const id = rejecting.ids[0]!;
    setBusy("reject");
    try {
      await clientApi.admin.catalog.decide({ id, decision: "reject", reason, checklist: {} });
      setRejecting(null);
      toast(ta("admin.prod.queue.rejected", { title: rejecting.title ?? "" }));
      afterDecision(id);
    } catch (e) {
      setRejectError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  /* Bulk ----------------------------------------------------------------------------------------------- */

  async function runBulk(decision: "approve" | "reject", ids: string[], reason?: string) {
    try {
      const j = await clientApi.admin.catalog.bulkDecide({ ids, decision, reason });
      setJob({ ...j, ids });
    } catch (e) {
      toast(errorMessage(e), "error");
    }
  }

  // Poll the background job about every 700 ms until it is done.
  useEffect(() => {
    if (!job || job.state === "done" || job.error) return;
    const t = window.setTimeout(async () => {
      try {
        const j = await clientApi.admin.catalog.bulkStatus({ jobId: job.jobId });
        setJob({ ...j, ids: job.ids });
        if (j.state === "done") {
          const skipped = new Set(j.skipped.map((s) => s.id));
          const doneIds = job.ids.filter((id) => !skipped.has(id));
          setDecided((d) => new Set([...d, ...doneIds]));
          setPicked((p) => new Set([...p].filter((id) => !doneIds.includes(id))));
          if (selectedId && doneIds.includes(selectedId)) select(null);
          router.refresh();
        }
      } catch (e) {
        setJob((cur) => (cur ? { ...cur, error: errorMessage(e) } : cur));
      }
    }, 700);
    return () => window.clearTimeout(t);
  }, [job, selectedId, select, router]);

  /* Keyboard ------------------------------------------------------------------------------------------- */

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return;
      if (typing(e.target)) return;
      if (document.querySelector("dialog[open]")) return;
      const k = e.key;
      // Arrows only from the list or the page itself, so they still scroll the pane's content.
      const t = e.target as HTMLElement | null;
      const arrowsOk = !t || t === document.body || Boolean(listRef.current?.contains(t));
      if (k === "j" || k === "J" || (k === "ArrowDown" && arrowsOk)) {
        e.preventDefault();
        move(1);
      } else if (k === "k" || k === "K" || (k === "ArrowUp" && arrowsOk)) {
        e.preventDefault();
        move(-1);
      } else if ((k === "a" || k === "A") && review) {
        e.preventDefault();
        if (canApprove) void approve();
        else if (waiting && failed) toast(ta("admin.prod.queue.checkFailed"), "error");
        else if (waiting && !allTicked) toast(ta("admin.prod.queue.tickFirst"), "error");
      } else if ((k === "r" || k === "R") && review) {
        e.preventDefault();
        startReject();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [move, review, canApprove, approve, waiting, failed, allTicked, startReject]);

  /* Render ------------------------------------------------------------------------------------------------ */

  const base = {
    kind: kind === "all" ? undefined : kind,
    q,
    page: page > 1 ? String(page) : undefined,
  };
  const hrefFor = (id: string) => withParams("/products/approvals", base, { id });
  const allOnPage = items.length > 0 && items.every((i) => picked.has(i.id));
  const pickedIds = [...picked];
  const paneOpen = Boolean(selectedId);

  return (
    <div className="grid min-w-0 gap-5 xl:grid-cols-[minmax(20rem,25rem)_minmax(0,1fr)] xl:items-start">
      <p className="sr-only" aria-live="polite">
        {announce}
      </p>

      {/* List ----------------------------------------------------------------------------------------- */}
      <div
        ref={listRef}
        className={cn(
          "flex min-w-0 flex-col rounded-md border border-line bg-surface xl:sticky xl:top-20 xl:max-h-[calc(100dvh-6.5rem)]",
          paneOpen && "max-xl:hidden",
        )}
      >
        <div className="px-4 pt-1">
          <FilterTabs
            label={ta("admin.prod.queue.tabsLabel")}
            tabs={KINDS.map((k) => ({
              href: withParams("/products/approvals", { q }, { kind: k === "all" ? undefined : k }),
              label: KIND_LABEL[k],
              count: list.counts[k],
              current: kind === k,
              urgent: k === "flagged" || k === "second_hand",
            }))}
          />
        </div>
        <div className="flex flex-col gap-2 border-b border-line px-4 py-3">
          <SearchForm
            action="/products/approvals"
            q={q}
            placeholder={ta("admin.prod.queue.search")}
            keep={{ kind: base.kind }}
          />
        </div>

        {job ? <JobPanel job={job} onClose={() => setJob(null)} onOpen={(id) => open(id)} /> : null}

        {items.length ? (
          <div className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-2 border-b border-line px-3 py-2">
            <label className="inline-flex min-h-11 cursor-pointer items-center gap-2.5 px-1 text-body-sm text-ink-2">
              <input
                type="checkbox"
                className="size-[1.125rem] cursor-pointer rounded-xs accent-navy"
                checked={allOnPage}
                onChange={() => setPicked(allOnPage ? new Set() : new Set(items.map((i) => i.id)))}
              />
              {picked.size
                ? ta("admin.prod.queue.selected", { count: picked.size })
                : ta("admin.prod.queue.selectAll")}
            </label>
            {picked.size ? (
              <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
                <Button
                  size="sm"
                  variant="secondary"
                  className="max-sm:h-11"
                  disabled={job?.state === "running"}
                  onClick={() => void runBulk("approve", pickedIds)}
                >
                  <CheckCircle size={16} aria-hidden />
                  {ta("admin.prod.queue.approveSelected")}
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  className="max-sm:h-11"
                  disabled={job?.state === "running"}
                  onClick={() => {
                    setRejectError(null);
                    setRejecting({ ids: pickedIds });
                  }}
                >
                  <XCircle size={16} aria-hidden />
                  {ta("admin.prod.queue.rejectSelected")}
                </Button>
                <button
                  type="button"
                  onClick={() => setPicked(new Set())}
                  className="inline-flex size-11 items-center justify-center rounded-sm text-ink-3 hover:bg-sunken hover:text-ink"
                  aria-label={ta("admin.prod.queue.clearSelection")}
                >
                  <X size={16} aria-hidden />
                </button>
              </div>
            ) : null}
            {picked.size ? (
              <p className="w-full px-1 text-caption text-ink-3">
                {ta("admin.prod.queue.bulkHint")}
              </p>
            ) : null}
          </div>
        ) : null}

        {items.length === 0 ? (
          <Empty
            icon={<CheckSquare size={40} aria-hidden />}
            title={
              q || kind !== "all"
                ? ta("admin.prod.queue.emptyFiltered")
                : ta("admin.prod.queue.emptyTitle")
            }
            body={
              q || kind !== "all"
                ? ta("admin.prod.queue.emptyFilteredBody")
                : ta("admin.prod.queue.emptyBody")
            }
          />
        ) : (
          <ul
            aria-label={ta("admin.prod.queue.listLabel")}
            className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
          >
            {items.map((it) => (
              <QueueItem
                key={it.id}
                it={it}
                href={hrefFor(it.id)}
                selected={it.id === selectedId}
                picked={picked.has(it.id)}
                onPick={() =>
                  setPicked((p) => {
                    const n = new Set(p);
                    if (n.has(it.id)) n.delete(it.id);
                    else n.add(it.id);
                    return n;
                  })
                }
                onOpen={() => open(it.id)}
              />
            ))}
          </ul>
        )}
        {list.total > list.pageSize ? (
          <Pagination
            page={list.page}
            pageSize={list.pageSize}
            total={list.total}
            hrefFor={(n) =>
              withParams(
                "/products/approvals",
                { kind: base.kind, q },
                { page: n > 1 ? n : undefined },
              )
            }
          />
        ) : null}
      </div>

      {/* Pane ----------------------------------------------------------------------------------------- */}
      <section
        aria-label={ta("admin.prod.queue.paneLabel")}
        className={cn("min-w-0", !paneOpen && "max-xl:hidden")}
      >
        {!selectedId ? (
          <div className="rounded-md border border-dashed border-line bg-surface">
            <Empty
              icon={<CheckSquare size={40} aria-hidden />}
              title={items.length ? ta("admin.prod.queue.pickOne") : ta("admin.prod.queue.allDone")}
              body={
                items.length
                  ? ta("admin.prod.queue.pickOneBody")
                  : ta("admin.prod.queue.allDoneBody")
              }
            />
          </div>
        ) : (
          <div className="flex min-w-0 flex-col rounded-md border border-line bg-surface">
            <div className="flex min-h-12 items-center gap-2 border-b border-line px-2 xl:hidden">
              <button
                type="button"
                onClick={backToList}
                className="inline-flex h-11 items-center gap-2 rounded-sm px-2.5 text-body-sm font-medium text-ink-2 hover:bg-sunken hover:text-ink"
              >
                <ArrowLeft size={18} aria-hidden />
                {ta("admin.prod.queue.backToList")}
              </button>
              {index >= 0 ? (
                <span className="num ml-auto pr-2 text-caption text-ink-3">
                  {ta("admin.prod.queue.position", { n: index + 1, total: items.length })}
                </span>
              ) : null}
            </div>
            {review ? (
              <Pane
                r={review}
                headingRef={paneHeading}
                ticked={ticked}
                onTick={(key) =>
                  setTicks((all) => {
                    const cur = new Set(all[review.id] ?? []);
                    if (cur.has(key)) cur.delete(key);
                    else cur.add(key);
                    return { ...all, [review.id]: cur };
                  })
                }
                actions={
                  waiting ? (
                    <div className="backdrop-blur sticky bottom-0 z-10 flex flex-wrap items-center gap-2 rounded-b-md border-t border-line bg-surface/95 px-4 py-3 supports-[backdrop-filter]:bg-surface/85">
                      <ShortcutHint />
                      {failed ? (
                        <p className="flex min-w-0 flex-1 items-center gap-1.5 text-caption font-medium text-danger">
                          <WarningCircle size={14} aria-hidden className="shrink-0" />
                          {ta("admin.prod.queue.checkFailed")}
                        </p>
                      ) : !allTicked ? (
                        <p className="flex min-w-0 flex-1 items-center gap-1.5 text-caption text-warning">
                          <Info size={14} aria-hidden className="shrink-0" />
                          {ta("admin.prod.queue.tickAll", {
                            left: applicable.length - ticked.size,
                          })}
                        </p>
                      ) : (
                        <span className="hidden flex-1 xl:block" />
                      )}
                      <div className="flex w-full gap-2 sm:ml-auto sm:w-auto">
                        <Button
                          variant="secondary"
                          className="flex-1 sm:flex-none"
                          onClick={startReject}
                          disabled={Boolean(busy)}
                          aria-keyshortcuts="R"
                        >
                          <XCircle size={16} aria-hidden />
                          {ta("admin.prod.queue.reject")}
                        </Button>
                        <Button
                          className="flex-1 sm:flex-none"
                          onClick={() => void approve()}
                          disabled={!canApprove}
                          loading={busy === "approve"}
                          aria-keyshortcuts="A"
                        >
                          <CheckCircle size={16} aria-hidden />
                          {review.kind === "change"
                            ? ta("admin.prod.queue.approveChange")
                            : ta("admin.prod.queue.approve")}
                        </Button>
                      </div>
                    </div>
                  ) : null
                }
              />
            ) : loadError ? (
              <div className="p-4">
                <p
                  role="alert"
                  className="flex items-start gap-2 rounded-sm bg-danger-subtle px-3 py-2.5 text-body-sm text-danger"
                >
                  <WarningCircle size={18} aria-hidden className="mt-px shrink-0" />
                  {loadError}
                </p>
                <Button
                  variant="secondary"
                  className="mt-3"
                  onClick={() => selectedId && load(selectedId, true)}
                >
                  {ta("admin.prod.common.tryAgain")}
                </Button>
              </div>
            ) : (
              <PaneSkeleton />
            )}
          </div>
        )}
      </section>

      <RejectDialog
        open={Boolean(rejecting)}
        count={rejecting?.ids.length ?? 1}
        title={rejecting?.title}
        busy={busy === "reject"}
        error={rejectError}
        onClose={() => setRejecting(null)}
        onSubmit={(reason) => void reject(reason)}
      />
    </div>
  );
}

/* List item ------------------------------------------------------------------------------------------------ */

function QueueItem({
  it,
  href,
  selected,
  picked,
  onPick,
  onOpen,
}: {
  it: ReviewQueueRow;
  href: string;
  selected: boolean;
  picked: boolean;
  onPick: () => void;
  onOpen: () => void;
}) {
  return (
    <li
      id={`qrow-${it.id}`}
      className={cn(
        "relative flex gap-1 border-b border-line/70 py-2 pr-3 pl-1 last:border-b-0",
        selected ? "bg-navy-subtle/60" : picked ? "bg-sunken/60" : "hover:bg-row-hover",
      )}
    >
      {selected ? (
        <span aria-hidden="true" className="absolute inset-y-0 left-0 w-0.5 bg-navy" />
      ) : null}
      <label className="inline-flex size-11 shrink-0 cursor-pointer items-center justify-center">
        <input
          type="checkbox"
          className="size-[1.125rem] cursor-pointer rounded-xs accent-navy"
          checked={picked}
          onChange={onPick}
          aria-label={ta("admin.prod.queue.selectOne", { title: it.title })}
        />
      </label>
      <Link
        href={href}
        scroll={false}
        aria-current={selected ? "true" : undefined}
        onClick={(e) => {
          if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
          e.preventDefault();
          onOpen();
        }}
        className="flex min-w-0 flex-1 gap-3 rounded-sm py-1"
      >
        <MediaFrame
          src={it.imageKey}
          alt=""
          ratio="1/1"
          sizes="112px"
          className="w-14 shrink-0 self-start"
        />
        <span className="min-w-0 flex-1">
          <span
            className={cn(
              "line-clamp-2 text-body-sm break-words text-ink",
              selected ? "font-semibold" : "font-medium",
            )}
          >
            {it.title}
          </span>
          <span className="mt-0.5 flex min-w-0 items-center gap-1 text-caption text-ink-3">
            <span className="truncate">{it.storeName}</span>
            <span aria-hidden="true">·</span>
            <span className="shrink-0 whitespace-nowrap" suppressHydrationWarning>
              {ago(it.submittedAt)}
            </span>
          </span>
          <span className="mt-1.5 flex min-w-0 flex-wrap gap-1">
            <KindChip kind={it.kind} />
            {it.isSecondHand ? <SecondHandChip /> : null}
            {it.flags.map((f) => (
              <FlagChip key={f} keyword={f} />
            ))}
          </span>
          {it.kind === "change" && it.changed.length ? (
            <span className="mt-1 line-clamp-2 text-caption break-words text-ink-2">
              {ta("admin.prod.queue.changedParts", { parts: partsText(it.changed) })}
            </span>
          ) : it.pricePaise !== null ? (
            <span className="num mt-1 block text-caption text-ink-2">{money(it.pricePaise)}</span>
          ) : null}
        </span>
      </Link>
    </li>
  );
}

function KindChip({ kind }: { kind: "new" | "change" | "none" }) {
  if (kind === "none") return null;
  return (
    <span
      className={cn(
        "inline-flex h-6 shrink-0 items-center rounded-full px-2.5 text-caption font-medium whitespace-nowrap ring-1 ring-inset",
        kind === "new"
          ? "bg-info-subtle text-info ring-info/15"
          : "bg-warning-subtle text-warning ring-warning/15",
      )}
    >
      {kind === "new" ? ta("admin.prod.queue.chipNew") : ta("admin.prod.queue.chipChange")}
    </span>
  );
}

function ShortcutHint() {
  const kbd = (k: string) => (
    <kbd className="font-mono inline-flex h-5 min-w-5 items-center justify-center rounded-xs border border-line bg-sunken px-1 text-micro text-ink-2">
      {k}
    </kbd>
  );
  return (
    <p className="hidden items-center gap-1.5 text-caption text-ink-3 min-[90rem]:flex">
      <Keyboard size={16} aria-hidden />
      {rich(ta("admin.prod.queue.shortcuts"), {
        j: kbd("J"),
        k: kbd("K"),
        a: kbd("A"),
        r: kbd("R"),
      })}
    </p>
  );
}

/* Review pane ---------------------------------------------------------------------------------------------- */

function Pane({
  r,
  headingRef,
  ticked,
  onTick,
  actions,
}: {
  r: ProductReview;
  headingRef: React.RefObject<HTMLHeadingElement | null>;
  ticked: ReadonlySet<SecondHandCheck>;
  onTick: (key: SecondHandCheck) => void;
  actions: ReactNode;
}) {
  const id = useId();
  const v = r.pending ?? r.current;
  const applicable = r.secondHandChecks.filter((c) => c.state !== "na");
  return (
    <>
      <header className="flex flex-col gap-2 border-b border-line px-4 py-4">
        <div className="flex flex-wrap items-center gap-1.5">
          <KindChip kind={r.kind} />
          {r.isSecondHand ? <SecondHandChip /> : null}
          {r.kind !== "none" ? (
            <span
              className="inline-flex items-center gap-1 text-caption text-ink-3"
              suppressHydrationWarning
            >
              <Clock size={14} aria-hidden />
              {ta("admin.prod.queue.sent", { ago: ago(r.submittedAt) })}
            </span>
          ) : null}
        </div>
        <h2
          ref={headingRef}
          tabIndex={-1}
          id={`${id}-t`}
          className="text-h2 font-semibold break-words text-ink outline-none"
        >
          {v.title}
        </h2>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-body-sm">
          <Link
            href={`/sellers/${r.store.sellerId}`}
            className="inline-flex min-h-11 items-center gap-1.5 font-medium text-navy hover:underline sm:min-h-0"
          >
            <Storefront size={16} aria-hidden />
            {r.store.name}
          </Link>
          {r.store.sellerStatus !== "active" ? (
            <span className="text-caption font-medium text-warning">
              {ta("admin.prod.queue.shopNotLive")}
            </span>
          ) : null}
          <Link
            href={`/products/${r.id}`}
            className="inline-flex min-h-11 items-center gap-1.5 text-ink-2 hover:text-ink hover:underline sm:min-h-0"
          >
            <ArrowSquareOut size={16} aria-hidden />
            {ta("admin.prod.queue.openProduct")}
          </Link>
        </div>
        {r.rejectReason ? (
          <p className="rounded-sm bg-sunken px-3 py-2 text-caption text-ink-2">
            <span className="font-semibold">{ta("admin.prod.queue.lastRejected")} </span>
            {r.rejectReason}
          </p>
        ) : null}
      </header>

      <div className="flex min-w-0 flex-col gap-5 px-4 py-4">
        {r.kind === "none" ? (
          <p className="flex items-start gap-2 rounded-sm bg-info-subtle px-3 py-2.5 text-body-sm text-info">
            <Info size={18} aria-hidden className="mt-px shrink-0" />
            {ta("admin.prod.queue.nothingWaits")}
          </p>
        ) : null}

        <FlagsBox flags={r.flags} />

        {r.isSecondHand && applicable.length ? (
          <fieldset className="min-w-0 rounded-md border border-navy/20 bg-navy-subtle/30 p-4">
            <legend className="sr-only">{ta("admin.prod.check.title")}</legend>
            <p aria-hidden="true" className="text-body-sm font-semibold text-ink">
              {ta("admin.prod.check.title")}
            </p>
            <p className="mt-0.5 text-caption text-ink-2">{ta("admin.prod.check.body")}</p>
            <ul className="mt-3 flex flex-col gap-1">
              {r.secondHandChecks.map((c) => {
                const st = CHECK_STATE[c.state];
                const na = c.state === "na";
                return (
                  <li key={c.key} className="min-w-0">
                    <label
                      aria-label={CHECK_LABEL[c.key]}
                      className={cn(
                        "flex min-h-11 items-start gap-3 rounded-sm px-2 py-2",
                        na ? "cursor-default opacity-70" : "cursor-pointer hover:bg-surface/70",
                      )}
                    >
                      <input
                        type="checkbox"
                        className="mt-0.5 size-[1.125rem] shrink-0 cursor-pointer rounded-xs accent-navy disabled:cursor-default"
                        checked={na || ticked.has(c.key)}
                        disabled={na}
                        onChange={() => onTick(c.key)}
                        aria-describedby={`${id}-${c.key}`}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-2">
                          <span className="text-body-sm font-medium text-ink">
                            {CHECK_LABEL[c.key]}
                          </span>
                          <span
                            className={cn(
                              "inline-flex h-5 items-center rounded-full px-2 text-micro font-semibold ring-1 ring-inset",
                              st.cls,
                            )}
                          >
                            {st.label}
                          </span>
                        </span>
                        <span
                          id={`${id}-${c.key}`}
                          className="mt-0.5 block text-caption break-words text-ink-2"
                        >
                          {c.detail}
                        </span>
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
          </fieldset>
        ) : null}

        {r.kind === "change" && r.pending ? (
          <div className="min-w-0">
            <h3 className="mb-3 text-body font-semibold text-ink">
              {ta("admin.prod.queue.whatChanged")}
            </h3>
            <CompareView before={r.current} after={r.pending} />
          </div>
        ) : (
          <div className="min-w-0">
            <h3 className="mb-3 text-body font-semibold text-ink">
              {r.kind === "new"
                ? ta("admin.prod.queue.asCustomers")
                : ta("admin.prod.queue.listing")}
            </h3>
            <ListingView v={r.current} />
          </div>
        )}

        {r.variants.length ? (
          <div className="min-w-0">
            <h3 className="mb-2 text-body font-semibold text-ink">
              {ta("admin.prod.field.variants")}
            </h3>
            <ul className="divide-y divide-line/70 rounded-sm border border-line">
              {r.variants.map((x) => (
                <li
                  key={x.id}
                  className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-0.5 px-3 py-2 text-body-sm"
                >
                  <span className="min-w-0 flex-1 break-words text-ink">
                    {x.label || ta("admin.prod.view.oneSize")}
                    {x.sku ? (
                      <span className="font-mono ml-2 text-caption text-ink-3">{x.sku}</span>
                    ) : null}
                  </span>
                  <span className="num font-medium">{money(x.pricePaise)}</span>
                  {x.mrpPaise > x.pricePaise ? (
                    <span className="num text-caption text-ink-3 line-through">
                      {money(x.mrpPaise)}
                    </span>
                  ) : null}
                  <span
                    className={cn(
                      "num text-caption",
                      x.onHand === 0 ? "text-danger" : "text-ink-2",
                    )}
                  >
                    {ta("admin.prod.view.inStock", { count: x.onHand })}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
      {actions}
    </>
  );
}

function PaneSkeleton() {
  const bar = "skeleton rounded-xs";
  return (
    <div
      role="status"
      aria-label={ta("admin.prod.common.loading")}
      className="skeleton-delay flex flex-col gap-4 p-4"
    >
      <div className={`${bar} h-5 w-32`} />
      <div className={`${bar} h-7 w-3/4`} />
      <div className={`${bar} h-4 w-48`} />
      <div className="grid grid-cols-3 gap-2">
        <div className={`${bar} aspect-square`} />
        <div className={`${bar} aspect-square`} />
        <div className={`${bar} aspect-square`} />
      </div>
      <div className={`${bar} h-24 w-full`} />
      <span className="sr-only">{ta("admin.prod.common.loading")}</span>
    </div>
  );
}

/* Bulk job progress ---------------------------------------------------------------------------------------- */

function JobPanel({
  job,
  onClose,
  onOpen,
}: {
  job: BulkJob & { error?: string };
  onClose: () => void;
  onOpen: (id: string) => void;
}) {
  const pct = job.total ? Math.round((job.done / job.total) * 100) : 100;
  const running = job.state === "running" && !job.error;
  const decided = Math.max(0, job.done - job.skipped.length);
  return (
    <div className="bg-head border-b border-line px-4 py-3">
      <div className="flex items-start gap-2">
        <p
          role="status"
          aria-live="polite"
          className="min-w-0 flex-1 text-body-sm font-medium text-ink"
        >
          {job.error
            ? job.error
            : running
              ? ta(
                  job.decision === "approve"
                    ? "admin.prod.bulk.approving"
                    : "admin.prod.bulk.rejecting",
                  {
                    done: job.done,
                    total: job.total,
                  },
                )
              : ta(
                  job.decision === "approve"
                    ? "admin.prod.bulk.approvedDone"
                    : "admin.prod.bulk.rejectedDone",
                  {
                    count: decided,
                  },
                )}
        </p>
        {!running ? (
          <button
            type="button"
            onClick={onClose}
            className="-my-2 -mr-2 inline-flex size-11 shrink-0 items-center justify-center rounded-sm text-ink-3 hover:bg-sunken hover:text-ink"
            aria-label={ta("admin.prod.bulk.close")}
          >
            <X size={16} aria-hidden />
          </button>
        ) : null}
      </div>
      <div
        role="progressbar"
        aria-label={ta("admin.prod.bulk.progress")}
        aria-valuemin={0}
        aria-valuemax={job.total}
        aria-valuenow={job.done}
        className="mt-2 h-2 overflow-hidden rounded-full bg-sunken"
      >
        <div
          className={cn(
            "h-full rounded-full transition-[width] duration-300",
            job.error ? "bg-danger" : "bg-navy",
          )}
          style={{ width: `${pct}%` }}
        />
      </div>
      {job.skipped.length ? (
        <div className="mt-3">
          <p className="text-caption font-medium text-ink-2">
            {ta("admin.prod.bulk.skipped", { count: job.skipped.length })}
          </p>
          <ul className="mt-1 flex max-h-40 flex-col gap-1 overflow-y-auto">
            {job.skipped.map((s) => (
              <li key={s.id} className="min-w-0 text-caption">
                <button
                  type="button"
                  onClick={() => onOpen(s.id)}
                  className="min-h-8 text-left font-medium break-words text-navy hover:underline"
                >
                  {s.title}
                </button>
                <span className="text-ink-3"> · {s.message}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
