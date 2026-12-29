import Image from "next/image";
import { cn } from "@toumun/ui-web";

// The full logo cut out on a transparent background and trimmed (public/brand/logo-96/192/384.webp, made from
// logo.png: stray background pixels removed, white edge fringe taken out so it sits cleanly on the navy header).
const LOGO_W = 530;
const LOGO_H = 192;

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
      src="/brand/logo-192.webp"
      alt=""
      width={LOGO_W}
      height={LOGO_H}
      unoptimized
      priority={priority}
      className={cn("w-auto shrink-0 object-contain", className)}
    />
  );
}

/** The NEIKart logo (the owner's choice for every header, 29 Dec), with "Seller Hub" after it. */
export function Wordmark({ className, hub = true }: { className?: string; hub?: boolean }) {
  return (
    <span className={cn("inline-flex items-center gap-2 whitespace-nowrap", className)}>
      <Logo className="h-7" />
      <span className="sr-only">NEIKart</span>
      {/* A space so the name reads "NEIKart Seller Hub" to screen readers and copy-paste. */}
      {hub ? " " : null}
      {hub ? (
        <span className="rounded-xs bg-navy-subtle px-1.5 py-0.5 text-caption leading-none font-semibold text-navy">
          Seller Hub
        </span>
      ) : null}
    </span>
  );
}
