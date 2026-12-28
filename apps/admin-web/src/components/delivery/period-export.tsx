"use client";

import { ExportMenu, TableProvider } from "../data-table-client";

/**
 * The shared Export menu (CSV / Excel / PDF from admin.exports) for a report whose export takes its own fixed options
 * (a period, a number of days) rather than the list's filters.
 */
export function FixedExport({ kind, params }: { kind: string; params: Record<string, string> }) {
  return (
    <TableProvider id={`export-${kind}`} path="" params={params} rowIds={[]} density="comfortable">
      <ExportMenu kind={kind} />
    </TableProvider>
  );
}
