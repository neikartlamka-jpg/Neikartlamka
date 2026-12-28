"use client";

import { Fingerprint } from "@phosphor-icons/react";
import { PasskeyList, PasskeyOffer } from "@toumun/ui-web/passkey";
import { API_URL } from "@/lib/client-api";

/** The one-time "sign in faster next time" card after a sign-in. Sits above the phone bottom bar. */
export function PasskeyOfferCard() {
  return (
    <PasskeyOffer
      apiUrl={API_URL}
      icon={<Fingerprint size={24} />}
      className="bottom-[calc(4.5rem+env(safe-area-inset-bottom))] lg:bottom-6"
    />
  );
}

/** Account page: this person's passkeys. Hidden in browsers without passkey support. */
export function PasskeySettings() {
  return <PasskeyList apiUrl={API_URL} className="mt-8" />;
}
