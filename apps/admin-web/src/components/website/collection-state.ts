import { ta } from "@toumun/i18n/admin";
import type { AdminCollectionRow } from "@toumun/contracts";
import type { Tone } from "@toumun/ui-web";

type C = Pick<AdminCollectionRow, "isActive" | "startsAt" | "endsAt" | "archivedAt">;

/** What a collection is doing now: archived, off, scheduled, ended or showing. */
export function collectionState(c: C, now = Date.now()): { label: string; tone: Tone } {
  if (c.archivedAt) return { label: ta("admin.collections.state.archived"), tone: "neutral" };
  if (!c.isActive) return { label: ta("admin.collections.state.off"), tone: "neutral" };
  if (c.startsAt && new Date(c.startsAt).getTime() > now)
    return { label: ta("admin.collections.state.scheduled"), tone: "info" };
  if (c.endsAt && new Date(c.endsAt).getTime() <= now)
    return { label: ta("admin.collections.state.ended"), tone: "neutral" };
  return { label: ta("admin.collections.state.showing"), tone: "success" };
}

export function homepageState(on: AdminCollectionRow["onHomepage"]): { label: string; tone: Tone } {
  if (on === "on") return { label: ta("admin.collections.home.on"), tone: "navy" };
  if (on === "off") return { label: ta("admin.collections.home.off"), tone: "warning" };
  return { label: ta("admin.collections.home.no"), tone: "neutral" };
}
