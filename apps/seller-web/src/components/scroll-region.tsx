import type { ReactNode } from "react";

/**
 * A scrolling box for wide or long tables. Keyboard users must be able to focus it to scroll it
 * (WCAG 2.1.1, axe "scrollable-region-focusable"), so it is a named, focusable region.
 */
export function ScrollRegion({
  label,
  className,
  children,
}: {
  label: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- scrollable regions need focus to scroll by keyboard
    <div role="region" aria-label={label} tabIndex={0} className={className}>
      {children}
    </div>
  );
}
