import { ta } from "@toumun/i18n/admin";
import type { DataRequestStatus } from "@toumun/contracts";
import type { Tone } from "@toumun/ui-web";
import { Chip } from "./ui";

/** Data request (DPDP) status and due-date chips. Server and client safe. */
const TONE: Record<DataRequestStatus, Tone> = {
  open: "warning",
  in_progress: "info",
  completed: "success",
  rejected: "neutral",
};

export const DrStatusChip = ({ status }: { status: DataRequestStatus }) => (
  <Chip tone={TONE[status]}>{ta(`admin.dr.status.${status}`)}</Chip>
);

/** "Due in 12 days" / "Due today" / "3 days late". */
export function DueChip({ dueAt, now }: { dueAt: string; now?: number }) {
  const days = daysUntil(dueAt, now);
  if (days < 0) return <Chip tone="danger">{ta("admin.dr.late", { count: -days })}</Chip>;
  if (days === 0) return <Chip tone="danger">{ta("admin.dr.dueToday")}</Chip>;
  return <Chip tone={days <= 5 ? "warning" : "info"}>{ta("admin.dr.dueIn", { count: days })}</Chip>;
}

/** Whole days from now (or `now`) until `iso`; negative once it has passed. */
function daysUntil(iso: string, now = Date.now()): number {
  return Math.ceil((new Date(iso).getTime() - now) / 86_400_000);
}
