"use client";

import { ta } from "@toumun/i18n/admin";
import { Printer } from "@phosphor-icons/react";
import { Button } from "@toumun/ui-web";

/** Opens the browser's print dialog ("Save as PDF" there gives a PDF). */
export function PrintButton() {
  return (
    <Button onClick={() => window.print()}>
      <Printer size={18} aria-hidden />
      {ta("admin.ownStore.slip.print")}
    </Button>
  );
}
