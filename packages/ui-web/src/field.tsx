import type { InputHTMLAttributes, ReactNode } from "react";
import { cn } from "./cn";

export const inputClass = cn(
  "h-11 w-full rounded-sm border border-control bg-surface px-3 text-body text-ink placeholder:text-ink-3",
  "transition-colors duration-100 hover:border-ink",
  "aria-invalid:border-danger",
);

/** Label above, helper/error below, linked with aria-describedby. Never placeholder-only. */
export function Field({
  id,
  label,
  hint,
  error,
  children,
  className,
}: {
  id: string;
  label: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      <label htmlFor={id} className="text-body-sm font-medium text-ink">
        {label}
      </label>
      {children}
      {error ? (
        <p id={`${id}-error`} className="text-body-sm text-danger">
          {error}
        </p>
      ) : hint ? (
        <p id={`${id}-hint`} className="text-body-sm text-ink-3">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

export function Input({ className, ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={cn(inputClass, className)} {...rest} />;
}
