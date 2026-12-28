import { ta } from "@toumun/i18n/admin";
import Link from "next/link";
import { buttonClass } from "@toumun/ui-web";

export default function NotFound() {
  return (
    <main
      id="main"
      className="flex min-h-dvh flex-col items-center justify-center gap-3 px-4 text-center"
    >
      <p className="num text-display font-semibold text-navy">404</p>
      <h1 className="text-h2 font-semibold">{ta("admin.notFound.title")}</h1>
      <p className="max-w-sm text-body-sm text-ink-2">{ta("admin.notFound.body")}</p>
      <Link href="/" className={buttonClass({ className: "mt-3" })}>
        {ta("admin.notFound.back")}
      </Link>
    </main>
  );
}
