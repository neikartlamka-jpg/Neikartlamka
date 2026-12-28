"use client";

/**
 * Top-bar account menu: who is signed in and their role, their security (backup codes), a link to the store,
 * keyboard shortcuts and sign out.
 * Also hosts the keyboard-shortcuts dialog ("?" from anywhere).
 */
import { useBackdropClose } from "@/lib/dialog";
import { ta, type AdminKey } from "@toumun/i18n/admin";
import { useEffect, useRef } from "react";
import Link from "next/link";
import { ArrowSquareOut, CaretDown, Keyboard, ShieldCheck } from "@phosphor-icons/react";
import { Monogram } from "@/components/ui";
import { SignOutButton } from "@/components/sign-out";
import { Popover } from "@/components/popover";
import { useStaff } from "@/components/staff";
import { openShortcuts, SHORTCUTS_EVENT } from "@/lib/palette";
import { roleLabel } from "./role-label";

export function UserMenu({ storeUrl }: { storeUrl: string }) {
  const staff = useStaff();
  const name = staff?.name || ta("admin.role.staff");
  const role = roleLabel(staff?.roles ?? []);
  const item =
    "flex h-11 w-full items-center gap-2.5 rounded-sm px-3 text-left text-body-sm text-ink-2 hover:bg-sunken hover:text-ink";
  return (
    <Popover
      label={ta("admin.me.menu", { name })}
      labelOnButton={false}
      triggerClassName="h-11 border-transparent bg-transparent px-1.5 hover:border-transparent hover:bg-sunken aria-expanded:border-transparent aria-expanded:bg-sunken sm:px-2"
      trigger={
        <>
          <Monogram name={name} />
          <span className="sr-only">{ta("admin.me.menu", { name })}, </span>
          <span className="min-w-0 text-left max-xl:sr-only">
            <span className="leading-tight block max-w-40 truncate text-body-sm font-medium text-ink">
              {name}
            </span>
            <span className="block max-w-40 truncate text-caption text-ink-3">{role}</span>
          </span>
          <CaretDown size={12} aria-hidden className="hidden text-ink-3 xl:block" />
        </>
      }
      panelClassName="w-72"
    >
      {(close) => (
        <div>
          <div className="flex items-center gap-3 px-3 pt-2.5 pb-3">
            <Monogram name={name} className="size-10 text-body-sm" />
            <div className="min-w-0">
              <p className="truncate text-body-sm font-semibold text-ink">{name}</p>
              {staff?.email ? (
                <p className="truncate text-caption text-ink-3">{staff.email}</p>
              ) : null}
              <p className="mt-1 inline-flex rounded-xs bg-navy-subtle px-1.5 py-0.5 text-micro font-semibold text-navy">
                {role}
              </p>
            </div>
          </div>
          <div className="border-t border-line pt-1.5">
            <Link href="/security" className={item} onClick={close}>
              <ShieldCheck size={18} aria-hidden />
              {ta("admin.security.menu")}
            </Link>
            <a href={storeUrl} target="_blank" rel="noreferrer" className={item} onClick={close}>
              <ArrowSquareOut size={18} aria-hidden />
              {ta("admin.me.viewStore")}
              <span className="sr-only"> {ta("admin.common.opensInNewTab")}</span>
            </a>
            <button
              type="button"
              className={item}
              onClick={() => {
                close();
                openShortcuts();
              }}
            >
              <Keyboard size={18} aria-hidden />
              <span className="flex-1">{ta("admin.me.shortcuts")}</span>
              <kbd className="font-sans text-caption text-ink-3">?</kbd>
            </button>
            <SignOutButton className={item} />
          </div>
        </div>
      )}
    </Popover>
  );
}

const SHORTCUTS: [string, AdminKey][] = [
  ["Ctrl K", "admin.keys.palette"],
  ["/", "admin.keys.search"],
  ["J", "admin.keys.nextRow"],
  ["K", "admin.keys.prevRow"],
  ["Enter", "admin.keys.openRow"],
  ["X", "admin.keys.selectRow"],
  ["?", "admin.keys.help"],
];

/** "?" (outside text fields) shows the keyboard shortcuts. */
export function ShortcutsDialog() {
  const ref = useRef<HTMLDialogElement>(null);
  useBackdropClose(ref);
  useEffect(() => {
    const show = () => ref.current?.showModal();
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const typing = t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable);
      if (e.key === "?" && !typing && !document.querySelector("dialog[open]")) {
        e.preventDefault();
        show();
      }
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener(SHORTCUTS_EVENT, show);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener(SHORTCUTS_EVENT, show);
    };
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby="keys-title"
      className="max-w-sm m-auto w-[calc(100%-2rem)] rounded-md border border-line bg-surface p-0 text-ink shadow-e2"
    >
      <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
        <h2 id="keys-title" className="text-h3 font-semibold">
          {ta("admin.keys.title")}
        </h2>
        <button
          type="button"
          onClick={() => ref.current?.close()}
          className="-mr-2 inline-flex h-9 items-center rounded-sm px-3 text-body-sm text-ink-2 hover:bg-sunken hover:text-ink"
        >
          {ta("admin.keys.close")}
        </button>
      </div>
      <dl className="divide-y divide-line px-5 py-1">
        {SHORTCUTS.map(([k, label]) => (
          <div key={k} className="flex items-center justify-between gap-4 py-2.5">
            <dt className="text-body-sm text-ink-2">{ta(label)}</dt>
            <dd>
              <kbd className="bg-head inline-flex h-7 min-w-7 items-center justify-center rounded-xs border border-line px-2 font-sans text-caption font-medium text-ink">
                {k}
              </kbd>
            </dd>
          </div>
        ))}
      </dl>
    </dialog>
  );
}
