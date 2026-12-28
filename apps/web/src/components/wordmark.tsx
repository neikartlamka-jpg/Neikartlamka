import Image from "next/image";
import { cn } from "@toumun/ui-web";

// Full logo from public/brand/logo.jpeg, background made transparent and trimmed (public/brand/logo-*.webp).
const LOGO_W = 1055;
const LOGO_H = 384;

/** The complete logo, never cropped. Height comes from the class; width follows the aspect ratio. */
export function Logo({
  className = "h-9",
  priority = true,
}: {
  className?: string;
  priority?: boolean;
}) {
  return (
    <Image
      src="/brand/logo-384.webp"
      alt=""
      width={LOGO_W}
      height={LOGO_H}
      unoptimized
      priority={priority}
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
