import Link from "next/link";
import { buttonClass } from "@toumun/ui-web";
import { ts } from "@toumun/i18n/seller";

export default function NotFound() {
  return (
    <main
      id="main"
      className="flex min-h-dvh flex-col items-center justify-center gap-3 px-6 text-center"
    >
      <h1 className="text-h1 font-semibold text-ink">{ts("seller.errors.notFoundTitle")}</h1>
      <p className="text-body-sm text-ink-2">{ts("seller.errors.notFoundBody")}</p>
      <Link href="/" className={buttonClass({ className: "mt-2" })}>
        {ts("seller.common.goToDashboard")}
      </Link>
    </main>
  );
}
