import type { Metadata } from "next";
import Link from "next/link";
import {
  CaretRight,
  EnvelopeSimple,
  MapPin,
  Phone,
  Scales,
  WhatsappLogo,
} from "@phosphor-icons/react/ssr";
import { CONTACT } from "@toumun/domain";
import { HelpTicket } from "@/components/help-ticket";
import { PageHeader } from "@/components/hub";
import { ts } from "@toumun/i18n/seller";

export const metadata: Metadata = { title: ts("seller.nav.help") };

const EMAIL = process.env.NEXT_PUBLIC_SUPPORT_EMAIL || CONTACT.email;
const API = process.env.API_URL ?? process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";
const SITE = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";
type HelpGroup = { category: string; articles: { slug: string; title: string; excerpt: string }[] };
const WHATSAPP = process.env.NEXT_PUBLIC_SUPPORT_WHATSAPP?.replace(/\D/g, "");

const FAQ = [
  {
    q: ts("seller.help.faqNewOrderQ"),
    a: ts("seller.help.faqNewOrderAWeb"),
  },
  {
    q: ts("seller.help.faqCantFulfilQ"),
    a: ts("seller.help.faqCantFulfilA"),
  },
  {
    q: ts("seller.help.faqPaidQ"),
    a: ts("seller.help.faqPaidAWeb"),
  },
  {
    q: ts("seller.help.faqCodQ"),
    a: ts("seller.help.faqCodA"),
  },
  {
    q: ts("seller.help.faqApprovalQ"),
    a: ts("seller.help.faqApprovalAWeb"),
  },
  {
    q: ts("seller.help.faqSecondHandQ"),
    a: ts("seller.help.faqSecondHandA"),
  },
  {
    q: ts("seller.help.faqDeliveryChargeQ"),
    a: ts("seller.help.faqDeliveryChargeA"),
  },
  {
    q: ts("seller.help.faqBankQ"),
    a: ts("seller.help.faqBankA"),
  },
];

/** Articles the team writes for sellers (admin → Website → Help articles); read on the shop site. */
async function sellerArticles() {
  try {
    const res = await fetch(`${API}/rpc/content/helpArticles`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: SITE },
      body: JSON.stringify({ json: { audience: "seller" } }),
      next: { revalidate: 300 },
    });
    if (!res.ok) return [];
    const { json } = (await res.json()) as { json: HelpGroup[] };
    return json;
  } catch {
    return [];
  }
}

export default async function HelpPage() {
  const articles = await sellerArticles();
  return (
    <div className="max-w-3xl">
      <PageHeader title={ts("seller.nav.help")} description={ts("seller.help.pageDescription")} />

      <section
        aria-labelledby="contact"
        className="rounded-sm border border-line bg-surface p-4 md:p-5"
      >
        <h2 id="contact" className="text-h2 font-semibold text-ink">
          {ts("seller.help.talkToUs")}
        </h2>
        {EMAIL || WHATSAPP ? (
          <div className="mt-3 flex flex-wrap gap-3">
            {WHATSAPP ? (
              <a
                href={`https://wa.me/${WHATSAPP}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 rounded-sm bg-navy px-4 py-2.5 text-body-sm font-medium text-white hover:opacity-90"
              >
                <WhatsappLogo size={18} aria-hidden /> {ts("seller.help.whatsappUs")}
              </a>
            ) : null}
            <a
              href={`tel:${CONTACT.phone}`}
              className="inline-flex items-center gap-2 rounded-sm border border-line px-4 py-2.5 text-body-sm font-medium text-ink hover:bg-sunken"
            >
              <Phone size={18} aria-hidden />{" "}
              <span className="tabular-nums">{CONTACT.phoneDisplay}</span>
            </a>
            {EMAIL ? (
              <a
                href={`mailto:${EMAIL}?subject=${encodeURIComponent(ts("seller.help.emailSubject"))}`}
                className="inline-flex items-center gap-2 rounded-sm border border-line px-4 py-2.5 text-body-sm font-medium text-ink hover:bg-sunken"
              >
                <EnvelopeSimple size={18} aria-hidden /> {EMAIL}
              </a>
            ) : null}
          </div>
        ) : (
          <p className="mt-2 text-body-sm text-ink-2">{ts("seller.help.noContact")}</p>
        )}
        <address className="mt-3 flex items-start gap-2 text-body-sm text-ink-2 not-italic">
          <MapPin size={18} aria-hidden className="mt-0.5 shrink-0 text-navy" /> {CONTACT.address}
        </address>
        <p className="mt-3 text-caption text-ink-3">{ts("seller.help.mentionOrder")}</p>
      </section>

      <Link
        href="/disputes"
        className="mt-4 flex items-center gap-3 rounded-sm border border-line bg-surface p-4 hover:border-ink-3 hover:bg-canvas md:p-5"
      >
        <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-navy-subtle text-navy">
          <Scales size={20} aria-hidden />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-body font-semibold text-ink">
            {ts("seller.help.casesTitle")}
          </span>
          <span className="mt-0.5 block text-body-sm text-ink-2">
            {ts("seller.help.casesBody")}
          </span>
        </span>
        <CaretRight size={18} aria-hidden className="shrink-0 text-ink-3" />
      </Link>

      <section
        aria-labelledby="write"
        className="mt-4 rounded-sm border border-line bg-surface p-4 md:p-5"
      >
        <h2 id="write" className="text-h2 font-semibold text-ink">
          {ts("seller.help.writeToUs")}
        </h2>
        <p className="mt-1 text-body-sm text-ink-2">{ts("seller.help.writeIntroWeb")}</p>
        <HelpTicket />
      </section>

      <section aria-labelledby="faq" className="mt-8">
        <h2 id="faq" className="text-h2 font-semibold text-ink">
          {ts("seller.help.commonQuestions")}
        </h2>
        <div className="mt-3 divide-y divide-line rounded-sm border border-line bg-surface">
          {FAQ.map((f) => (
            <details key={f.q} className="group px-4 py-3">
              <summary className="cursor-pointer list-none text-body font-medium text-ink marker:hidden">
                {f.q}
              </summary>
              <p className="mt-2 text-body-sm text-ink-2">{f.a}</p>
            </details>
          ))}
        </div>
      </section>

      {articles.length > 0 ? (
        <section aria-labelledby="more" className="mt-8">
          <h2 id="more" className="text-h2 font-semibold text-ink">
            {ts("seller.help.moreAnswers")}
          </h2>
          {articles.map((g) => (
            <div key={g.category} className="mt-3">
              <h3 className="tracking-wide text-caption font-semibold text-ink-3 uppercase">
                {g.category}
              </h3>
              <ul className="mt-1 divide-y divide-line rounded-sm border border-line bg-surface">
                {g.articles.map((a) => (
                  <li key={a.slug}>
                    <a
                      href={`${SITE}/help/${a.slug}?for=seller`}
                      target="_blank"
                      rel="noopener"
                      className="group flex min-h-11 items-center gap-3 px-4 py-3 hover:bg-canvas"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block text-body font-medium text-ink group-hover:underline">
                          {a.title}
                        </span>
                        {a.excerpt ? (
                          <span className="mt-0.5 line-clamp-2 block text-body-sm text-ink-2">
                            {a.excerpt}
                          </span>
                        ) : null}
                      </span>
                      <span className="sr-only">{ts("seller.help.opensInNewTab")}</span>
                      <CaretRight size={16} aria-hidden className="shrink-0 text-ink-3" />
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </section>
      ) : null}
    </div>
  );
}
