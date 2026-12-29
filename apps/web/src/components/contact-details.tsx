import { EnvelopeSimple, MapPin, Phone } from "@phosphor-icons/react/ssr";
import { CONTACT } from "@toumun/domain";
import { getT } from "@/lib/prefs";

/** NEIKart's phone, email and address: in the footer and the help centre. */
export async function ContactDetails({ className = "" }: { className?: string }) {
  const t = await getT();
  const row = "flex min-h-10 items-start gap-2.5 text-body-sm text-ink-2";
  const icon = "mt-0.5 shrink-0 text-navy";
  return (
    <address className={`not-italic ${className}`}>
      <ul className="flex flex-col">
        <li>
          <a
            href={`tel:${CONTACT.phone}`}
            className={`${row} transition-colors hover:text-ink hover:underline`}
          >
            <Phone size={18} aria-hidden className={icon} />
            <span>
              <span className="sr-only">{t("footer.call")}: </span>
              <span className="tabular-nums">{CONTACT.phoneDisplay}</span>
            </span>
          </a>
        </li>
        <li>
          <a
            href={`mailto:${CONTACT.email}`}
            className={`${row} break-all transition-colors hover:text-ink hover:underline`}
          >
            <EnvelopeSimple size={18} aria-hidden className={icon} />
            <span>
              <span className="sr-only">{t("footer.email")}: </span>
              {CONTACT.email}
            </span>
          </a>
        </li>
        <li className={row}>
          <MapPin size={18} aria-hidden className={icon} />
          <span>
            <span className="sr-only">{t("footer.address")}: </span>
            {CONTACT.address}
          </span>
        </li>
      </ul>
    </address>
  );
}
