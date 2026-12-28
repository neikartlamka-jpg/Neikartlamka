import { ProductGridSkeleton } from "@/components/product-card";
import { getT } from "@/lib/prefs";

/**
 * Generic page skeleton shaped like the shelf layout. Appears only after 300 ms, so fast
 * navigations never flash it; the shimmer is a slow sweep on loom (static under reduced motion).
 */
export default async function Loading() {
  const t = await getT();
  return (
    <div className="skel-delay container-page flex flex-col gap-3 pt-2.5 sm:pt-3" aria-busy="true">
      <span className="sr-only" role="status">
        {t("common.loading")}
      </span>
      <div className="h-4 w-48 rounded-xs bg-sunken" />
      <div className="flex flex-col gap-2 rounded-md bg-surface p-4 shadow-e1 ring-1 ring-line/70 sm:p-5">
        <div className="shimmer h-7 w-2/3 max-w-sm rounded-xs" />
        <div className="h-4 w-1/2 max-w-xs rounded-xs bg-sunken" />
      </div>
      <div className="rounded-md bg-surface p-2 shadow-e1 ring-1 ring-line/70 sm:p-3">
        <ProductGridSkeleton count={10} />
      </div>
    </div>
  );
}
