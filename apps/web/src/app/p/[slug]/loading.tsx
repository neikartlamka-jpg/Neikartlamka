import { getT } from "@/lib/prefs";

/** Product page skeleton: photo, title and price box where they will appear, so opening a product never jumps. */
export default async function Loading() {
  const t = await getT();
  return (
    <div className="skel-delay container-page flex flex-col gap-3 pt-2.5 sm:pt-3" aria-busy="true">
      <span className="sr-only" role="status">
        {t("common.loading")}
      </span>
      <div className="h-4 w-64 max-w-full rounded-xs bg-sunken" />
      <div className="grid gap-4 rounded-md bg-surface p-4 shadow-e1 ring-1 ring-line/70 sm:p-5 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="grid gap-4 md:grid-cols-[minmax(0,26rem)_1fr]">
          <div className="shimmer aspect-square w-full rounded-md" />
          <div className="flex flex-col gap-3">
            <div className="h-4 w-28 rounded-xs bg-sunken" />
            <div className="shimmer h-8 w-4/5 rounded-xs" />
            <div className="h-4 w-40 rounded-xs bg-sunken" />
            <div className="mt-4 flex flex-col gap-2">
              <div className="h-4 w-3/4 rounded-xs bg-sunken" />
              <div className="h-4 w-2/3 rounded-xs bg-sunken" />
              <div className="h-4 w-1/2 rounded-xs bg-sunken" />
            </div>
          </div>
        </div>
        <div className="flex flex-col gap-3 rounded-md p-4 ring-1 ring-line/70">
          <div className="shimmer h-8 w-32 rounded-xs" />
          <div className="h-4 w-48 rounded-xs bg-sunken" />
          <div className="h-20 w-full rounded-md bg-sunken" />
          <div className="mt-2 grid grid-cols-2 gap-2">
            <div className="h-12 rounded-sm bg-sunken" />
            <div className="h-12 rounded-sm bg-sunken" />
          </div>
        </div>
      </div>
    </div>
  );
}
