import { Info } from "@phosphor-icons/react/ssr";
import { api } from "@/lib/api";

/**
 * The owner's maintenance message (admin Settings → Apps & maintenance), shown across the top of every page while
 * it's switched on. Read through platform.config (cached on the API for 30 s, and here for 30 s per server process);
 * if the API can't be reached the page simply shows no banner.
 */
let memo: { at: number; on: boolean; message: string } | null = null;
const TTL_MS = 30_000;

async function maintenance() {
  if (memo && Date.now() - memo.at < TTL_MS) return memo;
  try {
    const c = await api.platform.config({ app: "web", platform: "web" });
    memo = { at: Date.now(), on: c.maintenance.on, message: c.maintenance.message };
  } catch {
    memo = { at: Date.now(), on: false, message: "" };
  }
  return memo;
}

export async function MaintenanceBanner() {
  const m = await maintenance();
  if (!m.on || !m.message) return null;
  return (
    <div role="status" className="border-b border-warning/40 bg-warning-subtle text-ink">
      <p className="mx-auto flex max-w-7xl items-start gap-2 px-4 py-2.5 text-body-sm">
        <Info size={18} weight="fill" aria-hidden className="mt-0.5 shrink-0 text-warning" />
        <span className="min-w-0 break-words">{m.message}</span>
      </p>
    </div>
  );
}
