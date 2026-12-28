import { ta } from "@toumun/i18n/admin";
import type { TicketStatus } from "@toumun/contracts";
import type { Tone } from "@toumun/ui-web";
import { Chip } from "./ui";

/** Staff-facing words for a ticket's status (customers see TICKET_STATUS_LABEL instead). */
export const TICKET_LABEL: Record<TicketStatus, string> = {
  open: ta("admin.support.status.open"),
  acknowledged: ta("admin.support.status.acknowledged"),
  resolved: ta("admin.support.status.resolved"),
  closed: ta("admin.support.status.closed"),
};
const TICKET_TONE: Record<TicketStatus, Tone> = {
  open: "warning",
  acknowledged: "info",
  resolved: "success",
  closed: "neutral",
};

export const TicketChip = ({ status }: { status: TicketStatus }) => (
  <Chip tone={TICKET_TONE[status]}>{TICKET_LABEL[status]}</Chip>
);

export const KindChip = ({ kind }: { kind: "help" | "grievance" | "dispute" }) =>
  kind === "grievance" ? (
    <Chip tone="danger">{ta("admin.support.kind.grievance")}</Chip>
  ) : kind === "dispute" ? (
    <Chip tone="warning">{ta("admin.care.kind.dispute")}</Chip>
  ) : (
    <Chip tone="navy">{ta("admin.support.kind.help")}</Chip>
  );

export const OverdueChip = () => <Chip tone="danger">{ta("admin.support.overdue")}</Chip>;
