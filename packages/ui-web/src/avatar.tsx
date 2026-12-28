import { initials } from "@toumun/utils/text";
import { cn } from "./cn";

/** Owner avatar. Real owner photos replace initials once sellers upload them. */
export function Avatar({ name, src, size = 48, className }: { name: string; src?: string | null; size?: number; className?: string }) {
  return (
    <span
      className={cn("inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-navy-subtle font-semibold text-navy", className)}
      style={{ width: size, height: size, fontSize: Math.round(size * 0.36) }}
      aria-hidden="true"
    >
      {src ? (
        // A small, already-resized photo from our media pipeline, shared by apps with different image setups: plain <img>.
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt="" width={size} height={size} loading="lazy" decoding="async" className="size-full object-cover" />
      ) : (
        initials(name)
      )}
    </span>
  );
}
