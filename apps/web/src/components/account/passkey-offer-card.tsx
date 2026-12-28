"use client";

import { Fingerprint } from "@/components/icons";
import { PasskeyOffer } from "@toumun/ui-web/passkey";
import { API_URL } from "@/lib/client-api";

/** The one-time "sign in faster next time" card after a sign-in. Sits above the phone bottom bar. */
export default function PasskeyOfferCard() {
  return (
    <PasskeyOffer
      apiUrl={API_URL}
      icon={<Fingerprint size={24} />}
      className="bottom-[calc(4.75rem+env(safe-area-inset-bottom))] lg:bottom-6"
    />
  );
}
