"use client";

import { ta } from "@toumun/i18n/admin";
import { Printer } from "@phosphor-icons/react";
import { Button } from "@toumun/ui-web";

export function PrintSheetButton() {
  return (
    <Button variant="primary" onClick={() => window.print()}>
      <Printer size={18} aria-hidden />
      {ta("admin.inventory.counts.sheetPrint")}
    </Button>
  );
}
