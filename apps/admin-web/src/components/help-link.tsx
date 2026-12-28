/**
 * The "?" next to a page title or a tricky field: opens the matching help article in a new tab.
 * Server and client safe.
 *
 *   <PageHeader title="Payouts" meta={<HelpLink article="payouts" topic="payouts" />} />
 *   <HelpLink href="https://…" topic="commission rules" label />   // with the word "Help"
 *
 * `article` is a help-centre slug: it opens {store}/help?topic=<slug> (the help module routes it to the
 * article). Pass `href` to link somewhere else.
 */
import { ta } from "@toumun/i18n/admin";
import { Question } from "@phosphor-icons/react/ssr";
import { cn } from "@toumun/ui-web";

const SITE = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";

export function HelpLink({
  article,
  href,
  topic,
  label = false,
  className,
}: {
  article?: string;
  href?: string;
  /** What the help is about, for screen readers: "Help: payouts". */
  topic?: string;
  /** Show the word "Help" next to the icon. */
  label?: boolean;
  className?: string;
}) {
  const url = href ?? `${SITE}/help${article ? `?topic=${encodeURIComponent(article)}` : ""}`;
  const name = topic ? ta("admin.help.label", { topic }) : ta("admin.help.generic");
  return (
    <a
      href={url}
      target="_blank"
      rel="noreferrer"
      title={name}
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 rounded-full text-ink-3 transition-colors hover:text-navy",
        label ? "h-8 px-2 text-body-sm font-medium" : "size-8 justify-center",
        className,
      )}
    >
      <span
        aria-hidden="true"
        className="inline-flex size-5 items-center justify-center rounded-full ring-1 ring-current"
      >
        <Question size={13} weight="bold" />
      </span>
      {label ? <span>{ta("admin.help.word")}</span> : null}
      <span className="sr-only">
        {label ? ": " : ""}
        {name} {ta("admin.common.opensInNewTab")}
      </span>
    </a>
  );
}
