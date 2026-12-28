"use client";

import { lazy, Suspense, useState, useSyncExternalStore } from "react";
import { hasJustSignedIn } from "@toumun/ui-web/passkey-flag";

/**
 * The card and the passkey client download only on the page after a sign-in, not with every page.
 * React.lazy rather than next/dynamic: the card never renders on the server, and next/dynamic would add
 * its own loader code to every page.
 */
const OfferCard = lazy(() => import("./passkey-offer-card"));

const noop = () => () => {};

/** The one-time "sign in faster next time" card after a sign-in (see passkey-offer-card.tsx). */
export function PasskeyOfferCard() {
  const flagged = useSyncExternalStore(noop, hasJustSignedIn, () => false);
  // Latched: the card clears the flag as it opens and must stay mounted after that.
  const [show, setShow] = useState(false);
  if (flagged && !show) setShow(true);
  return show ? (
    <Suspense fallback={null}>
      <OfferCard />
    </Suspense>
  ) : null;
}
