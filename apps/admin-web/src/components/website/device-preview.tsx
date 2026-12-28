"use client";

/**
 * Phone and desktop previews side by side on wide screens (xl+), as two tabs below that.
 * Each frame lays its content out at the real device width (390 px phone, 1280 px desktop) and scales it down
 * with a CSS transform to fit the space, so what staff see is what customers get, never overflowing.
 *
 *   <DevicePreview phone={<Slide device="phone" … />} desktop={<Slide device="desktop" … />} />
 *   <DevicePreview phone={<iframe … />} desktop={<iframe … />} height={{ phone: 844, desktop: 800 }} />
 */
import { ta } from "@toumun/i18n/admin";
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { DesktopTower, DeviceMobile } from "@phosphor-icons/react";
import { cn } from "@toumun/ui-web";

export const PHONE_W = 390;
export const DESKTOP_W = 1280;

/** Lays `children` out `width` px wide and scales it to the box it is given (never larger than 1:1). */
export function ScaledFrame({
  width,
  height,
  maxScale = 1,
  children,
  className,
  label,
}: {
  width: number;
  /** Fixed height at full size (iframes). Omit to follow the content's height. */
  height?: number;
  maxScale?: number;
  children: ReactNode;
  className?: string;
  label: string;
}) {
  const outer = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0);
  const [innerH, setInnerH] = useState(height ?? 0);

  useEffect(() => {
    const o = outer.current;
    const i = inner.current;
    if (!o || !i) return;
    const measure = () => {
      setScale(Math.min(maxScale, o.clientWidth / width));
      if (height === undefined) setInnerH(i.offsetHeight);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(o);
    ro.observe(i);
    return () => ro.disconnect();
  }, [width, height, maxScale]);

  return (
    <div
      ref={outer}
      role="group"
      aria-label={label}
      className={cn("relative w-full min-w-0 overflow-hidden", className)}
      // Reserve the scaled height so nothing below jumps.
      style={{ height: scale ? innerH * scale : undefined, minHeight: scale ? undefined : 120 }}
    >
      <div
        ref={inner}
        className="absolute top-0 left-0 origin-top-left"
        style={{
          width,
          height,
          transform: `scale(${scale || 0.0001})`,
          visibility: scale ? "visible" : "hidden",
        }}
      >
        {children}
      </div>
    </div>
  );
}

/** A phone outline around content laid out 390 px wide. */
export function PhoneFrame({
  children,
  height,
  className,
}: {
  children: ReactNode;
  height?: number;
  className?: string;
}) {
  return (
    <div className={cn("mx-auto w-full max-w-[22rem]", className)}>
      <div className="rounded-[1.75rem] border border-line bg-ink p-2 shadow-e1">
        <div className="overflow-hidden rounded-[1.25rem] bg-canvas">
          <ScaledFrame width={PHONE_W} height={height} label={ta("admin.website.phoneFrame")}>
            {children}
          </ScaledFrame>
        </div>
      </div>
    </div>
  );
}

/** A browser-window outline around content laid out 1280 px wide. */
export function DesktopFrame({
  children,
  height,
  className,
}: {
  children: ReactNode;
  height?: number;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "w-full min-w-0 overflow-hidden rounded-md border border-line bg-surface shadow-e1",
        className,
      )}
    >
      <div
        aria-hidden="true"
        className="flex h-7 items-center gap-1.5 border-b border-line bg-sunken px-3"
      >
        <span className="size-2.5 rounded-full bg-control" />
        <span className="size-2.5 rounded-full bg-control" />
        <span className="size-2.5 rounded-full bg-control" />
      </div>
      <div className="bg-canvas">
        <ScaledFrame width={DESKTOP_W} height={height} label={ta("admin.website.desktopFrame")}>
          {children}
        </ScaledFrame>
      </div>
    </div>
  );
}

type Device = "phone" | "desktop";

export function DevicePreview({
  phone,
  desktop,
  height,
  className,
  layout = "row",
}: {
  phone: ReactNode;
  desktop: ReactNode;
  /** Fixed heights at full size (for iframes). */
  height?: { phone?: number; desktop?: number };
  className?: string;
  /**
   * Below xl always two tabs. From xl: "row" = phone and desktop side by side, "column" = phone above desktop
   * (for a side column), "tabs" = still tabs.
   */
  layout?: "row" | "column" | "tabs";
}) {
  const id = useId();
  const stacked = layout === "tabs";
  const [tab, setTab] = useState<Device>("phone");
  const tabs: { id: Device; label: string; icon: ReactNode }[] = [
    {
      id: "phone",
      label: ta("admin.website.previewPhone"),
      icon: <DeviceMobile size={16} aria-hidden />,
    },
    {
      id: "desktop",
      label: ta("admin.website.previewDesktop"),
      icon: <DesktopTower size={16} aria-hidden />,
    },
  ];
  const onKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight" && e.key !== "Home" && e.key !== "End")
      return;
    e.preventDefault();
    const next: Device = tab === "phone" ? "desktop" : "phone";
    setTab(e.key === "Home" ? "phone" : e.key === "End" ? "desktop" : next);
    requestAnimationFrame(() =>
      document
        .getElementById(
          `${id}-tab-${e.key === "Home" ? "phone" : e.key === "End" ? "desktop" : next}`,
        )
        ?.focus(),
    );
  };
  return (
    <div className={cn("min-w-0", className)}>
      <div
        role="tablist"
        aria-label={ta("admin.website.previewDevice")}
        className={cn(
          "mb-3 inline-flex rounded-sm border border-line bg-sunken p-0.5",
          !stacked && "xl:hidden",
        )}
      >
        {tabs.map((t) => (
          <button
            key={t.id}
            id={`${id}-tab-${t.id}`}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            aria-controls={`${id}-panel-${t.id}`}
            tabIndex={tab === t.id ? 0 : -1}
            onClick={() => setTab(t.id)}
            onKeyDown={onKey}
            className={cn(
              "inline-flex h-10 items-center gap-2 rounded-[5px] px-3.5 text-body-sm transition-colors",
              tab === t.id
                ? "bg-surface font-medium text-ink shadow-e1"
                : "text-ink-2 hover:text-ink",
            )}
          >
            {t.icon}
            {t.label}
          </button>
        ))}
      </div>
      <div
        className={cn(
          "grid min-w-0 gap-6",
          layout === "row" && "xl:grid-cols-[minmax(0,18rem)_minmax(0,1fr)] xl:items-start",
        )}
      >
        <div
          id={`${id}-panel-phone`}
          role="tabpanel"
          aria-labelledby={`${id}-tab-phone`}
          className={cn("min-w-0", tab !== "phone" && (stacked ? "hidden" : "max-xl:hidden"))}
        >
          <p
            className={cn(
              "mb-2 hidden items-center gap-1.5 text-caption font-medium text-ink-3",
              !stacked && "xl:flex",
            )}
          >
            <DeviceMobile size={14} aria-hidden />
            {ta("admin.website.previewPhone")}
          </p>
          <PhoneFrame height={height?.phone}>{phone}</PhoneFrame>
        </div>
        <div
          id={`${id}-panel-desktop`}
          role="tabpanel"
          aria-labelledby={`${id}-tab-desktop`}
          className={cn("min-w-0", tab !== "desktop" && (stacked ? "hidden" : "max-xl:hidden"))}
        >
          <p
            className={cn(
              "mb-2 hidden items-center gap-1.5 text-caption font-medium text-ink-3",
              !stacked && "xl:flex",
            )}
          >
            <DesktopTower size={14} aria-hidden />
            {ta("admin.website.previewDesktop")}
          </p>
          <DesktopFrame height={height?.desktop}>{desktop}</DesktopFrame>
        </div>
      </div>
    </div>
  );
}
