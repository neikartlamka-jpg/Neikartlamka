/**
 * Banner status chips and the plain-language targeting and schedule lines. A plain module (not "use client"), so
 * server pages and the client list can both read these values.
 */
import { ta } from "@toumun/i18n/admin";
import type { AdminBannerRow } from "@toumun/contracts";
import type { Tone } from "@toumun/ui-web";
import { dateTime } from "@/lib/format";

export const BANNER_STATE: Record<AdminBannerRow["state"], { label: string; tone: Tone }> = {
  live: { label: ta("admin.banners.state.live"), tone: "success" },
  scheduled: { label: ta("admin.banners.state.scheduled"), tone: "info" },
  ended: { label: ta("admin.banners.state.ended"), tone: "neutral" },
  archived: { label: ta("admin.banners.state.archived"), tone: "neutral" },
};

export function targeting(b: Pick<AdminBannerRow, "pincodes" | "localities">) {
  if (!b.pincodes.length && !b.localities.length) return ta("admin.banners.everyone");
  const parts: string[] = [];
  if (b.pincodes.length) parts.push(ta("admin.banners.pincodeCount", { count: b.pincodes.length }));
  if (b.localities.length)
    parts.push(ta("admin.banners.localityCount", { count: b.localities.length }));
  return parts.join(", ");
}

export function schedule(b: Pick<AdminBannerRow, "activeFrom" | "activeTo">) {
  return b.activeTo
    ? ta("admin.banners.runs", { from: dateTime(b.activeFrom), to: dateTime(b.activeTo) })
    : ta("admin.banners.runsOpen", { from: dateTime(b.activeFrom) });
}
