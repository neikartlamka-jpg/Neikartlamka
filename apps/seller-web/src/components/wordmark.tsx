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

/** The NEIKart name set as text (the owner's choice for every header), with "Seller Hub" after it. */
export function Wordmark({ className, hub = true }: { className?: string; hub?: boolean }) {
  return (
    <span className={cn("inline-flex items-baseline gap-2 whitespace-nowrap", className)}>
      <span className="text-h3 leading-none font-semibold tracking-[-0.02em] text-navy">
        NEIKart
      </span>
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
