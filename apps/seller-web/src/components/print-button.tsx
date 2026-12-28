"use client";

import { Printer } from "@phosphor-icons/react";
import { Button } from "@toumun/ui-web";
import { ts } from "@toumun/i18n/seller";

/** Opens the browser's print dialog; "Save as PDF" there gives the PDF without any extra library. */
export function PrintButton({
  label = ts("seller.common.print"),
  variant,
}: {
  label?: string;
  variant?: "primary" | "secondary";
}) {
  return (
    <Button variant={variant} onClick={() => window.print()}>
      <Printer size={18} aria-hidden /> {label}
    </Button>
  );
}
