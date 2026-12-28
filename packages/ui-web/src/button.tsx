import type { ButtonHTMLAttributes } from "react";
import { cn } from "./cn";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";
export type ButtonSize = "sm" | "md" | "lg";

/**
 * Class names for anything that should look like a button (also used on links).
 * One primary button per view. Labels are sentence case and say what happens.
 */
export function buttonClass({
  variant = "primary",
  size = "md",
  full = false,
  className,
}: { variant?: ButtonVariant; size?: ButtonSize; full?: boolean; className?: string } = {}): string {
  return cn(
    "inline-flex select-none items-center justify-center gap-2 rounded-sm font-medium whitespace-nowrap",
    "transition-[background-color,border-color,color,transform] duration-100 ease-standard active:scale-[0.98]",
    "disabled:cursor-not-allowed disabled:opacity-50 aria-disabled:cursor-not-allowed aria-disabled:opacity-50",
    size === "sm" && "h-9 px-3 text-body-sm",
    size === "md" && "h-11 px-4 text-body-sm",
    size === "lg" && "h-12 px-5 text-body",
    variant === "primary" && "bg-navy text-white hover:bg-navy-pressed",
    variant === "secondary" && "border border-control bg-surface text-ink hover:border-ink hover:bg-sunken",
    variant === "ghost" && "text-ink hover:bg-sunken",
    variant === "danger" && "bg-danger text-white hover:brightness-90",
    full && "w-full",
    className,
  );
}

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  full?: boolean;
  loading?: boolean;
}

export function Button({ variant, size, full, loading, className, children, type = "button", disabled, ...rest }: ButtonProps) {
  return (
    <button
      type={type}
      className={buttonClass({ variant, size, full, className })}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...rest}
    >
      {loading ? <Spinner /> : null}
      {children}
    </button>
  );
}

export function Spinner({ className }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn("size-4 animate-spin rounded-full border-2 border-current border-r-transparent motion-reduce:animate-none", className)}
    />
  );
}
