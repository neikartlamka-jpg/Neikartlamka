"use client";

import Link from "@/components/link";
import { useEffect, useRef, useState } from "react";
import { Heart } from "@/components/icons";
import { cn } from "@toumun/ui-web";
import { useSignedIn } from "@/components/session-hint";
import { useT } from "@toumun/i18n/react";
import { setSaved, useWishlistIds } from "@/lib/wishlist";

/**
 * Save-for-later heart. On a card it is a round button on the photo; on the product page it is a
 * full row ("Save to wishlist"). Guests get a short note with a sign-in link instead.
 */
export function WishlistHeart({
  productId,
  title,
  variant = "card",
  className,
}: {
  productId: string;
  title: string;
  variant?: "card" | "page";
  className?: string;
}) {
  const t = useT();
  const signedIn = useSignedIn();
  const saved = useWishlistIds(signedIn).has(productId);
  const [pop, setPop] = useState(false);
  const [note, setNote] = useState<{ kind: "guest" | "error"; text: string; next?: string } | null>(
    null,
  );
  const wrap = useRef<HTMLSpanElement>(null);

  // Close the note on outside click or Escape.
  useEffect(() => {
    if (!note) return;
    const close = (e: Event) => {
      if (
        e instanceof KeyboardEvent ? e.key === "Escape" : !wrap.current?.contains(e.target as Node)
      )
        setNote(null);
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", close);
    };
  }, [note]);

  const onClick = async () => {
    if (!signedIn) {
      const next = `${window.location.pathname}${window.location.search}`;
      setNote({ kind: "guest", text: t("web.wishlist.signInToSave"), next });
      return;
    }
    setNote(null);
    if (!saved) setPop(true);
    const err = await setSaved(productId, !saved, t("web.wishlist.updateFailed"));
    if (err) setNote({ kind: "error", text: err });
  };

  const label = saved
    ? t("web.wishlist.removeItem", { title })
    : t("web.wishlist.saveItem", { title });
  const icon = (
    <Heart
      size={variant === "card" ? 18 : 20}
      weight={saved ? "fill" : "regular"}
      aria-hidden
      onAnimationEnd={() => setPop(false)}
      className={cn(saved ? "text-danger" : "text-ink-2", pop && "heart-pop")}
    />
  );

  return (
    <span ref={wrap} className={cn("relative inline-flex", className)}>
      {variant === "card" ? (
        <button
          type="button"
          onClick={onClick}
          aria-pressed={saved}
          aria-label={label}
          className="relative z-10 inline-flex size-9 items-center justify-center rounded-full bg-surface/95 shadow-e1 ring-1 ring-line/70 transition-transform duration-150 hover:ring-ink/40 active:scale-95"
        >
          {icon}
        </button>
      ) : (
        <button
          type="button"
          onClick={onClick}
          aria-pressed={saved}
          className="inline-flex min-h-11 items-center gap-2.5 text-body-sm font-medium text-ink hover:text-navy"
        >
          {icon}
          <span>{saved ? t("web.wishlist.saved") : t("web.wishlist.save")}</span>
          <span className="sr-only">: {title}</span>
        </button>
      )}
      {note ? (
        <span
          role="status"
          className={cn(
            "absolute z-20 mt-1 w-56 rounded-sm bg-surface p-3 text-body-sm text-ink shadow-e2 ring-1 ring-line",
            variant === "card" ? "top-full right-0" : "top-full left-0",
          )}
        >
          {note.text}
          {note.kind === "guest" ? (
            <Link
              href={`/account?next=${encodeURIComponent(note.next ?? "/")}`}
              className="mt-2 block font-medium text-navy underline hover:text-navy-pressed"
            >
              {t("account.signIn")}
            </Link>
          ) : null}
        </span>
      ) : null}
    </span>
  );
}
