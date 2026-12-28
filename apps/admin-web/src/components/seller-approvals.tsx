"use client";

/**
 * The seller approval queue (phase2plan.md 4.2) as a split view: applications on the left (oldest first), the
 * review pane on the right with the papers, business facts, bank check, map link and the 5-point checklist.
 * On phones and tablets the list fills the screen and tapping an application opens its pane (Back returns).
 * The open application is in the URL (`?id=`). After a decision the next one opens by itself.
 * Keys: J/K or ↓/↑ move (never while typing or with a dialog open).
 */
import { ta } from "@toumun/i18n/admin";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ArrowLeft,
  ArrowSquareOut,
  CheckCircle,
  ClipboardText,
  Clock,
  FileArrowUp,
  Info,
  Keyboard,
  MapPin,
  NotePencil,
  Storefront,
  WarningCircle,
  XCircle,
} from "@phosphor-icons/react";
import type {
  SellerChangeReason,
  SellerCheck,
  SellerQueueRow,
  SellerReview,
} from "@toumun/contracts";
import { Button, buttonClass, cn } from "@toumun/ui-web";
import { clientApi, errorMessage } from "@/lib/client-api";
import { ago } from "@/lib/format";
import { rich } from "@/lib/rich";
import { KycViewer } from "./kyc-viewer";
import { Reveal } from "./reveal";
import { SellerDecisionDialog, type SellerDecision } from "./seller-decision-dialog";
import {
  BUSINESS_LABEL,
  CHECK_LABEL,
  CheckChip,
  hoursSince,
  StaffMarker,
  VERIFICATION,
  VerificationChip,
  waitingText,
} from "./seller-shared";
import { toast } from "./toast";
import { Empty, Facts, SearchForm, SellerChip, withParams } from "./ui";

export type QueueStatus = "kyc_pending" | "needs_changes" | "draft";
interface QueueList {
  items: SellerQueueRow[];
  counts: Record<QueueStatus, number>;
}

const TABS: { status: QueueStatus; label: string }[] = [
  { status: "kyc_pending", label: ta("admin.sel.q.tab.review") },
  { status: "needs_changes", label: ta("admin.sel.q.tab.changes") },
  { status: "draft", label: ta("admin.sel.q.tab.seller") },
];
const CHECK_COUNT = 5;
const OVERDUE_HOURS = 48;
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

export function SellerApprovals({
  list,
  status,
  q,
  initialReview,
}: {
  list: QueueList;
  status: QueueStatus;
  q?: string;
  initialReview: SellerReview | null;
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
  const [reviews, setReviews] = useState<Record<string, SellerReview>>(() =>
    initialReview ? { [initialReview.id]: initialReview } : {},
  );
  const [loadErrors, setLoadErrors] = useState<Record<string, string>>({});
  const inflight = useRef(new Set<string>());
  const [ticks, setTicks] = useState<Record<string, ReadonlySet<SellerCheck>>>({});
  const [busy, setBusy] = useState<"approve" | SellerDecision | null>(null);
  const [dialog, setDialog] = useState<SellerDecision | null>(null);
  const [dialogError, setDialogError] = useState<string | null>(null);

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

  const load = useCallback((id: string) => {
    if (inflight.current.has(id)) return;
    inflight.current.add(id);
    clientApi.admin.sellerAdmin
      .review({ id })
      .then((r) => setReviews((all) => ({ ...all, [id]: r })))
      .catch((e: unknown) => setLoadErrors((all) => ({ ...all, [id]: errorMessage(e) })))
      .finally(() => inflight.current.delete(id));
  }, []);

  const review = selectedId ? reviews[selectedId] : undefined;
  const announce = review ? ta("admin.sel.q.showing", { shop: review.storeName }) : "";
  const loadError = selectedId ? loadErrors[selectedId] : undefined;
  const index = items.findIndex((i) => i.id === selectedId);

  useEffect(() => {
    if (selectedId && !review && !loadError) load(selectedId);
  }, [selectedId, review, loadError, load]);
  // Fetch the next one in the background so moving on is instant.
  useEffect(() => {
    if (!review) return;
    const next = items[index + 1];
    if (next && !reviews[next.id]) load(next.id);
  }, [review, items, index, reviews, load]);

  // Wide screens: open the first application when none is open.
  useEffect(() => {
    if (selectedId || !items.length) return;
    if (window.matchMedia(WIDE).matches) select(items[0]!.id);
  }, [selectedId, items, select]);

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
      document.getElementById(`srow-${id}`)?.scrollIntoView({ block: "nearest" });
    },
    [items, index, selectedId, select],
  );

  /* Deciding ----------------------------------------------------------------------------------------------- */

  const ticked = (review && ticks[review.id]) || new Set<SellerCheck>();
  const checkKeys = review?.checks.map((c) => c.key) ?? [];
  const left = checkKeys.filter((k) => !ticked.has(k)).length;
  const canDecide = (d: "approve" | SellerDecision) => Boolean(review?.actions.includes(d));
  const approveBlock = !review
    ? null
    : !canDecide("approve")
      ? null
      : review.registeredByMe
        ? ta("admin.sel.q.blockSelfRegistered")
      : !review.termsAccepted
        ? ta("admin.sel.q.blockTerms")
        : left > 0
          ? ta("admin.sel.q.blockTicks", { count: left })
          : null;
  const canApprove = Boolean(review && canDecide("approve") && !approveBlock && !busy);

  const afterDecision = useCallback(
    (id: string) => {
      const rest = items.filter((x) => x.id !== id);
      const at = items.findIndex((x) => x.id === id);
      const next = rest[Math.min(Math.max(at, 0), rest.length - 1)] ?? null;
      setDecided((d) => new Set(d).add(id));
      setReviews(({ [id]: _drop, ...others }) => others);
      select(next?.id ?? null);
      if (!next) pushed.current = false;
      else if (!window.matchMedia(WIDE).matches) focusPane.current = true;
      router.refresh();
    },
    [items, router, select],
  );

  async function approve() {
    if (!review || !canApprove) return;
    setBusy("approve");
    try {
      await clientApi.admin.sellerAdmin.decide({
        id: review.id,
        decision: "approve",
        reasons: [],
        checklist: Object.fromEntries(checkKeys.map((k) => [k, true])),
      });
      toast(ta("admin.sel.q.approved", { shop: review.storeName }));
      afterDecision(review.id);
    } catch (e) {
      toast(errorMessage(e), "error");
    } finally {
      setBusy(null);
    }
  }

  async function decide(reasons: SellerChangeReason[], note: string | undefined) {
    if (!review || !dialog) return;
    const decision = dialog;
    setBusy(decision);
    setDialogError(null);
    try {
      await clientApi.admin.sellerAdmin.decide({
        id: review.id,
        decision,
        reasons,
        note,
        checklist: Object.fromEntries([...ticked].map((k) => [k, true])),
      });
      setDialog(null);
      toast(
        decision === "reject"
          ? ta("admin.sel.q.rejected", { shop: review.storeName })
          : ta("admin.sel.q.sentBack", { shop: review.storeName }),
      );
      afterDecision(review.id);
    } catch (e) {
      setDialogError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  /* Keyboard ------------------------------------------------------------------------------------------- */

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return;
      if (typing(e.target)) return;
      if (document.querySelector("dialog[open]")) return;
      const k = e.key;
      const t = e.target as HTMLElement | null;
      const arrowsOk = !t || t === document.body || Boolean(listRef.current?.contains(t));
      if (k === "j" || k === "J" || (k === "ArrowDown" && arrowsOk)) {
        e.preventDefault();
        move(1);
      } else if (k === "k" || k === "K" || (k === "ArrowUp" && arrowsOk)) {
        e.preventDefault();
        move(-1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [move]);

  /* Render ------------------------------------------------------------------------------------------------ */

  const base = { status: status === "kyc_pending" ? undefined : status, q };
  const hrefFor = (id: string) => withParams("/sellers/approvals", base, { id });
  const paneOpen = Boolean(selectedId);
  const hasActions = review ? review.actions.length > 0 : false;

  return (
    <div className="grid min-w-0 gap-5 xl:grid-cols-[minmax(20rem,24rem)_minmax(0,1fr)] xl:items-start">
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
        <QueueTabs
          tabs={TABS.map((t) => ({
            href: withParams(
              "/sellers/approvals",
              { q },
              { status: t.status === "kyc_pending" ? undefined : t.status },
            ),
            label: t.label,
            count: list.counts[t.status],
            current: status === t.status,
            urgent: t.status === "kyc_pending" && list.counts.kyc_pending > 0,
          }))}
        />
        <div className="border-b border-line px-4 py-3">
          <SearchForm
            action="/sellers/approvals"
            q={q}
            placeholder={ta("admin.sel.q.search")}
            keep={{ status: base.status }}
          />
          <p className="mt-2 text-caption text-ink-3">
            {status === "draft"
              ? ta("admin.sel.q.tabHint.seller")
              : status === "needs_changes"
                ? ta("admin.sel.q.tabHint.changes")
                : ta("admin.sel.q.tabHint.review")}
          </p>
        </div>

        {items.length === 0 ? (
          <Empty
            icon={<ClipboardText size={40} aria-hidden />}
            title={
              q
                ? ta("admin.sel.q.emptySearch", { q })
                : status === "draft"
                  ? ta("admin.sel.q.emptySeller")
                  : status === "needs_changes"
                    ? ta("admin.sel.q.emptyChanges")
                    : ta("admin.sel.q.emptyReview")
            }
            body={
              q
                ? ta("admin.sel.q.emptySearchBody")
                : status === "draft"
                  ? ta("admin.sel.q.emptySellerBody")
                  : status === "needs_changes"
                    ? ta("admin.sel.q.emptyChangesBody")
                    : ta("admin.sel.q.emptyReviewBody")
            }
            action={
              !q && status === "draft" ? (
                <Link href="/sellers/new" className={buttonClass({ variant: "secondary" })}>
                  {ta("admin.route.sellerNew.title")}
                </Link>
              ) : undefined
            }
          />
        ) : (
          <ul
            aria-label={ta("admin.sel.q.listLabel")}
            className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
          >
            {items.map((it) => (
              <QueueItem
                key={it.id}
                it={it}
                href={hrefFor(it.id)}
                selected={it.id === selectedId}
                onOpen={() => open(it.id)}
              />
            ))}
          </ul>
        )}
      </div>

      {/* Pane ----------------------------------------------------------------------------------------- */}
      <section
        aria-label={ta("admin.sel.q.paneLabel")}
        className={cn("min-w-0", !paneOpen && "max-xl:hidden")}
      >
        {!selectedId ? (
          <div className="rounded-md border border-dashed border-line bg-surface">
            <Empty
              icon={<ClipboardText size={40} aria-hidden />}
              title={items.length ? ta("admin.sel.q.pickOne") : ta("admin.sel.q.allDone")}
              body={items.length ? ta("admin.sel.q.pickOneBody") : ta("admin.sel.q.allDoneBody")}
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
                {ta("admin.sel.q.backToList")}
              </button>
              {index >= 0 ? (
                <span className="num ml-auto pr-2 text-caption text-ink-3">
                  {ta("admin.sel.q.position", { n: index + 1, total: items.length })}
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
                  hasActions ? (
                    <div className="backdrop-blur sticky bottom-0 z-10 flex flex-col gap-2 rounded-b-md border-t border-line bg-surface/95 px-4 py-3 supports-[backdrop-filter]:bg-surface/85 sm:flex-row sm:flex-wrap sm:items-center">
                      {approveBlock ? (
                        <p
                          id="approve-why"
                          className="flex min-w-0 items-start gap-1.5 text-caption text-warning sm:basis-full"
                        >
                          <Info size={14} aria-hidden className="mt-px shrink-0" />
                          {approveBlock}
                        </p>
                      ) : null}
                      <ShortcutHint />
                      <div className="grid grid-cols-2 gap-2 sm:ml-auto sm:flex sm:w-auto">
                        {canDecide("reject") ? (
                          <Button
                            variant="ghost"
                            className="text-danger hover:bg-danger-subtle"
                            onClick={() => {
                              setDialogError(null);
                              setDialog("reject");
                            }}
                            disabled={Boolean(busy)}
                          >
                            <XCircle size={16} aria-hidden />
                            {ta("admin.sel.q.reject")}
                          </Button>
                        ) : null}
                        {canDecide("request_changes") ? (
                          <Button
                            variant="secondary"
                            onClick={() => {
                              setDialogError(null);
                              setDialog("request_changes");
                            }}
                            disabled={Boolean(busy)}
                          >
                            <NotePencil size={16} aria-hidden />
                            {ta("admin.sel.q.requestChanges")}
                          </Button>
                        ) : null}
                        {canDecide("approve") ? (
                          <Button
                            className="col-span-2 max-sm:order-first"
                            onClick={() => void approve()}
                            disabled={!canApprove}
                            loading={busy === "approve"}
                            aria-describedby={approveBlock ? "approve-why" : undefined}
                          >
                            <CheckCircle size={16} aria-hidden />
                            {ta("admin.sel.q.approve")}
                          </Button>
                        ) : null}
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
                  onClick={() => {
                    if (!selectedId) return;
                    setLoadErrors(({ [selectedId]: _drop, ...rest }) => rest);
                    load(selectedId);
                  }}
                >
                  {ta("admin.sel.common.tryAgain")}
                </Button>
              </div>
            ) : (
              <PaneSkeleton />
            )}
          </div>
        )}
      </section>

      <SellerDecisionDialog
        open={Boolean(dialog)}
        decision={dialog ?? "request_changes"}
        shop={review?.storeName ?? ""}
        busy={busy === "reject" || busy === "request_changes"}
        error={dialogError}
        onClose={() => setDialog(null)}
        onSubmit={(reasons, note) => void decide(reasons, note)}
      />
    </div>
  );
}

/* Tabs ---------------------------------------------------------------------------------------------------- */

/** Three equal tabs whose labels wrap (the list is narrow; the client's names are long), so none hide off-screen. */
function QueueTabs({
  tabs,
}: {
  tabs: { href: string; label: string; count: number; current: boolean; urgent: boolean }[];
}) {
  return (
    <nav aria-label={ta("admin.sel.q.tabsLabel")} className="px-2 pt-1">
      <ul className="grid grid-cols-3 border-b border-line">
        {tabs.map((t) => (
          <li key={t.href} className="min-w-0">
            <Link
              href={t.href}
              aria-current={t.current ? "page" : undefined}
              className={cn(
                "leading-tight relative flex min-h-14 flex-wrap items-center gap-x-1.5 gap-y-1 rounded-t-sm px-2 py-2 text-body-sm transition-colors",
                t.current
                  ? "font-semibold text-ink after:absolute after:inset-x-2 after:-bottom-px after:h-0.5 after:rounded-full after:bg-navy"
                  : "text-ink-2 hover:bg-sunken/60 hover:text-ink",
              )}
            >
              <span className="min-w-0 break-words">{t.label}</span>
              <span
                className={cn(
                  "num inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-micro font-semibold",
                  t.urgent && t.count > 0
                    ? "bg-navy text-white"
                    : t.current
                      ? "bg-ink text-white"
                      : "bg-sunken text-ink-2",
                )}
              >
                {t.count.toLocaleString("en-IN")}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/* List item ------------------------------------------------------------------------------------------------ */

function QueueItem({
  it,
  href,
  selected,
  onOpen,
}: {
  it: SellerQueueRow;
  href: string;
  selected: boolean;
  onOpen: () => void;
}) {
  const overdue = it.status === "kyc_pending" && hoursSince(it.submittedAt) > OVERDUE_HOURS;
  const allPass = it.checksPassed >= CHECK_COUNT;
  return (
    <li
      id={`srow-${it.id}`}
      className={cn(
        "relative border-b border-line/70 last:border-b-0",
        selected ? "bg-navy-subtle/60" : "hover:bg-row-hover",
      )}
    >
      {selected ? (
        <span aria-hidden="true" className="absolute inset-y-0 left-0 w-0.5 bg-navy" />
      ) : null}
      <Link
        href={href}
        scroll={false}
        aria-current={selected ? "true" : undefined}
        onClick={(e) => {
          if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
          e.preventDefault();
          onOpen();
        }}
        className="flex min-w-0 flex-col gap-1 px-4 py-3"
      >
        <span className="flex min-w-0 items-start justify-between gap-2">
          <span
            className={cn(
              "min-w-0 text-body-sm break-words text-ink",
              selected ? "font-semibold" : "font-medium",
            )}
          >
            {it.storeName}
          </span>
          <span
            className={cn(
              "inline-flex shrink-0 items-center gap-1 text-caption whitespace-nowrap",
              overdue ? "font-semibold text-danger" : "text-ink-3",
            )}
            suppressHydrationWarning
          >
            <Clock size={14} aria-hidden />
            {waitingText(it.submittedAt)}
            {overdue ? <span className="sr-only"> {ta("admin.sel.q.overdue")}</span> : null}
          </span>
        </span>
        <span className="block min-w-0 truncate text-caption text-ink-3">
          {it.locality ? `${it.ownerName} · ${it.locality}` : it.ownerName}
        </span>
        <span className="mt-1 flex min-w-0 flex-wrap items-center gap-1.5">
          <span
            className={cn(
              "inline-flex h-6 items-center gap-1 rounded-full px-2 text-caption font-medium whitespace-nowrap ring-1 ring-inset",
              allPass
                ? "bg-success-subtle text-success ring-success/20"
                : "bg-sunken text-ink-2 ring-line",
            )}
          >
            <CheckCircle size={14} aria-hidden />
            {ta("admin.sel.q.checksPassed", { n: it.checksPassed, total: CHECK_COUNT })}
          </span>
          <span className="text-caption whitespace-nowrap text-ink-3">
            {ta("admin.sel.q.papers", { count: it.documentCount })}
          </span>
          {it.registeredByStaff ? <StaffMarker /> : null}
        </span>
      </Link>
    </li>
  );
}

function ShortcutHint() {
  const kbd = (k: string) => (
    <kbd className="font-mono inline-flex h-5 min-w-5 items-center justify-center rounded-xs border border-line bg-sunken px-1 text-micro text-ink-2">
      {k}
    </kbd>
  );
  return (
    <p className="hidden items-center gap-1.5 text-caption text-ink-3 lg:flex">
      <Keyboard size={16} aria-hidden />
      {rich(ta("admin.sel.q.shortcuts"), { j: kbd("J"), k: kbd("K") })}
    </p>
  );
}

/* Review pane ---------------------------------------------------------------------------------------------- */

function Block({
  title,
  children,
  action,
}: {
  title: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="min-w-0">
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-body font-semibold text-ink">{title}</h3>
        {action}
      </div>
      {children}
    </div>
  );
}

function Pane({
  r,
  headingRef,
  ticked,
  onTick,
  actions,
}: {
  r: SellerReview;
  headingRef: React.RefObject<HTMLHeadingElement | null>;
  ticked: ReadonlySet<SellerCheck>;
  onTick: (key: SellerCheck) => void;
  actions: ReactNode;
}) {
  const id = useId();
  const waitingForSeller = r.status === "draft";
  const canUpload = ["draft", "needs_changes", "kyc_pending"].includes(r.status);
  return (
    <>
      <header className="flex flex-col gap-2 border-b border-line px-4 py-4">
        <div className="flex flex-wrap items-center gap-1.5">
          <SellerChip status={r.status} />
          {r.registeredBy ? <StaffMarker by={r.registeredBy} /> : null}
          <span
            className="inline-flex items-center gap-1 text-caption text-ink-3"
            suppressHydrationWarning
          >
            <Clock size={14} aria-hidden />
            {waitingForSeller
              ? ta("admin.sel.q.created", { ago: ago(r.submittedAt) })
              : ta("admin.sel.q.sent", { ago: ago(r.submittedAt) })}
          </span>
        </div>
        <h2
          ref={headingRef}
          tabIndex={-1}
          className="text-h2 font-semibold break-words text-ink outline-none"
        >
          {r.storeName}
        </h2>
        <p className="text-body-sm text-ink-2">
          {ta("admin.sel.q.legalOwner", { legal: r.legalName, owner: r.ownerName })}
        </p>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-body-sm">
          <Link
            href={`/sellers/${r.id}`}
            className="inline-flex min-h-11 items-center gap-1.5 font-medium text-navy hover:underline sm:min-h-8"
          >
            <Storefront size={16} aria-hidden />
            {ta("admin.sel.q.openSeller")}
          </Link>
          {canUpload ? (
            <Link
              href={`/sellers/new?id=${r.id}`}
              className="inline-flex min-h-11 items-center gap-1.5 text-ink-2 hover:text-ink hover:underline sm:min-h-8"
            >
              <FileArrowUp size={16} aria-hidden />
              {ta("admin.sel.q.addPapers")}
            </Link>
          ) : null}
        </div>
        {r.reviewNote ? (
          <p className="rounded-sm bg-sunken px-3 py-2 text-caption break-words text-ink-2">
            <span className="font-semibold">{ta("admin.sel.q.lastNote")} </span>
            {r.reviewNote}
          </p>
        ) : null}
      </header>

      <div className="flex min-w-0 flex-col gap-6 px-4 py-4">
        {waitingForSeller ? (
          <p className="flex items-start gap-2 rounded-sm bg-info-subtle px-3 py-2.5 text-body-sm text-info">
            <Info size={18} aria-hidden className="mt-px shrink-0" />
            {ta("admin.sel.q.waitingSeller")}
          </p>
        ) : !r.termsAccepted && r.actions.includes("approve") ? (
          <p className="flex items-start gap-2 rounded-sm bg-warning-subtle px-3 py-2.5 text-body-sm text-warning">
            <WarningCircle size={18} aria-hidden className="mt-px shrink-0" />
            {ta("admin.sel.q.termsMissing")}
          </p>
        ) : null}

        <Block title={ta("admin.kyc.papers")}>
          <KycViewer docs={r.documents} compact />
        </Block>

        <Block title={ta("admin.sel.q.business")}>
          <Facts
            items={[
              {
                label: ta("admin.sellers.detail.businessType"),
                value: BUSINESS_LABEL[r.businessType] ?? r.businessType,
              },
              { label: ta("admin.sellers.detail.displayName"), value: r.displayName },
              {
                label: ta("admin.sel.q.pan"),
                value: r.panLast4 ? (
                  <span className="num">•••••{r.panLast4}</span>
                ) : (
                  ta("admin.sellers.detail.notGiven")
                ),
                hint: r.panHolderName
                  ? ta("admin.sellers.detail.panHolder", { name: r.panHolderName })
                  : undefined,
              },
              {
                label: ta("admin.sel.q.gst"),
                value: r.gstin ? (
                  <span className="num">{r.gstin}</span>
                ) : r.gstEnrolmentNo ? (
                  ta("admin.sellers.detail.gstEnrolment", { no: r.gstEnrolmentNo })
                ) : (
                  ta("admin.sellers.detail.gstNone")
                ),
              },
              {
                label: ta("admin.sel.q.ownerPhone"),
                value: r.ownerPhoneMasked ? (
                  <Reveal
                    masked={r.ownerPhoneMasked}
                    entityType="seller"
                    entityId={r.id}
                    field="phone"
                  />
                ) : (
                  ta("admin.sellers.detail.notGiven")
                ),
              },
            ]}
          />
        </Block>

        <Block title={ta("admin.sel.q.payout")}>
          {r.payout ? (
            <div className="flex min-w-0 flex-col gap-3">
              <Facts
                items={[
                  {
                    label:
                      r.payout.method === "bank"
                        ? ta("admin.sellers.detail.bankAccount")
                        : ta("admin.sellers.detail.upiId"),
                    value: <span className="num">{r.payout.masked}</span>,
                    hint: r.payout.ifsc
                      ? ta("admin.sellers.detail.ifsc", { ifsc: r.payout.ifsc })
                      : undefined,
                  },
                  {
                    label: ta("admin.sellers.detail.accountHolder"),
                    value: r.payout.holderName,
                    hint: r.payout.nameAtBank
                      ? ta("admin.sel.q.nameAtBank", { name: r.payout.nameAtBank })
                      : undefined,
                  },
                ]}
              />
              <div className="flex min-w-0 flex-wrap items-start gap-2 rounded-sm border border-line px-3 py-2.5">
                <VerificationChip state={r.payout.verification} />
                <p className="min-w-0 flex-1 basis-56 text-caption text-ink-2">
                  {VERIFICATION[r.payout.verification].help}
                </p>
              </div>
            </div>
          ) : (
            <p className="text-body-sm text-ink-3">{ta("admin.sellers.detail.noPayout")}</p>
          )}
        </Block>

        <Block
          title={ta("admin.sel.q.location")}
          action={
            r.store ? (
              <a
                href={r.store.mapUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex min-h-11 items-center gap-1.5 rounded-sm text-body-sm font-medium text-navy hover:underline sm:min-h-8"
              >
                <MapPin size={16} aria-hidden />
                {ta("admin.sel.q.openMap")}
                <ArrowSquareOut size={12} aria-hidden />
                <span className="sr-only"> {ta("admin.common.opensInNewTab")}</span>
              </a>
            ) : undefined
          }
        >
          {r.store ? (
            <div className="min-w-0">
              <p className="text-body-sm break-words text-ink">{r.store.address}</p>
              <p className="mt-0.5 text-caption text-ink-3">
                {ta("admin.sel.q.area", {
                  locality: r.store.locality,
                  pincode: r.store.pincode,
                  district: r.store.district,
                })}
              </p>
              {!r.store.inServiceArea ? (
                <p className="mt-2 flex items-start gap-1.5 text-caption font-medium text-danger">
                  <WarningCircle size={14} aria-hidden className="mt-px shrink-0" />
                  {ta("admin.sel.q.outOfArea")}
                </p>
              ) : null}
            </div>
          ) : (
            <p className="text-body-sm text-ink-3">{ta("admin.sellers.detail.noShop")}</p>
          )}
        </Block>

        <fieldset className="min-w-0 rounded-md border border-navy/20 bg-navy-subtle/30 p-4">
          <legend className="sr-only">{ta("admin.sel.check.title")}</legend>
          <p aria-hidden="true" className="text-body-sm font-semibold text-ink">
            {ta("admin.sel.check.title")}
          </p>
          <p className="mt-0.5 text-caption text-ink-2">{ta("admin.sel.check.body")}</p>
          <ul className="mt-3 flex flex-col gap-1">
            {r.checks.map((c) => (
              <li key={c.key} className="min-w-0">
                <label
                  aria-label={CHECK_LABEL[c.key]}
                  className="flex min-h-11 cursor-pointer items-start gap-3 rounded-sm px-2 py-2 hover:bg-surface/70"
                >
                  <input
                    type="checkbox"
                    className="mt-0.5 size-[1.125rem] shrink-0 cursor-pointer rounded-xs accent-navy"
                    checked={ticked.has(c.key)}
                    onChange={() => onTick(c.key)}
                    aria-describedby={`${id}-${c.key}`}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="text-body-sm font-medium text-ink">
                        {CHECK_LABEL[c.key]}
                      </span>
                      <CheckChip state={c.state} />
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
            ))}
          </ul>
        </fieldset>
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
      aria-label={ta("admin.sel.common.loading")}
      className="skeleton-delay flex flex-col gap-4 p-4"
    >
      <div className={`${bar} h-5 w-32`} />
      <div className={`${bar} h-7 w-3/4`} />
      <div className={`${bar} h-4 w-48`} />
      <div className="grid grid-cols-3 gap-2">
        <div className={`${bar} aspect-[4/3]`} />
        <div className={`${bar} aspect-[4/3]`} />
        <div className={`${bar} aspect-[4/3]`} />
      </div>
      <div className={`${bar} h-24 w-full`} />
      <span className="sr-only">{ta("admin.sel.common.loading")}</span>
    </div>
  );
}
