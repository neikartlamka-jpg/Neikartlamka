import { cn } from "@toumun/ui-web";

// The full logo cut out on a transparent background and trimmed (public/brand/logo-96/192/384.webp, made from
// logo.png: stray background pixels removed, white edge fringe taken out so it sits cleanly on the navy header).
const LOGO_W = 530;
const LOGO_H = 192;

/**
 * The complete logo, never cropped. Height comes from the class; width follows the aspect ratio. `sizes` is the
 * width it shows at (h-8 ≈ 88 px, h-10 ≈ 110 px, h-12 ≈ 132 px), so phones and laptops fetch the 17 KB file
 * and only large, sharp screens fetch the bigger one.
 */
export function Logo({
  className = "h-9",
  priority = true,
  sizes = "110px",
}: {
  className?: string;
  priority?: boolean;
  sizes?: string;
}) {
  return (
    // A fixed file set: next/image adds nothing here (unoptimized), and a plain <img> can carry the srcset.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src="/brand/logo-192.webp"
      srcSet="/brand/logo-96.webp 265w, /brand/logo-192.webp 530w, /brand/logo-384.webp 1059w"
      sizes={sizes}
      alt=""
      width={LOGO_W}
      height={LOGO_H}
      decoding="async"
      loading={priority ? "eager" : "lazy"}
      fetchPriority={priority ? "high" : undefined}
      className={cn("w-auto shrink-0 object-contain", className)}
    />
  );
}

/** The name alone, set as one word: "NEI" semibold, "Kart" regular. `onDark` for the navy header. */
export function BrandName({ className, onDark = false }: { className?: string; onDark?: boolean }) {
  return (
    <span
      className={cn(
        "leading-none tracking-[-0.02em] whitespace-nowrap",
        onDark ? "text-white" : "text-ink",
        className,
      )}
    >
      <span className="font-semibold">NEI</span>
      <span className={onDark ? "font-normal text-white/85" : "font-normal"}>Kart</span>
    </span>
  );
}

/** Logo + the shop's name in Plex semibold. */
export function Wordmark({
  className,
  logoClassName = "h-7",
}: {
  className?: string;
  logoClassName?: string;
}) {
  return (
    <span className={className}>
      <span className="inline-flex items-center gap-1.5">
        <Logo className={logoClassName} />
        <span className="text-h3 leading-none tracking-[-0.01em] whitespace-nowrap text-ink">
          <span className="font-semibold">NEI</span>Kart
        </span>
      </span>
    </span>
  );
}
