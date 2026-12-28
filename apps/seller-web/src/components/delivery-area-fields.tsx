"use client";

import type { ComponentProps } from "react";
import type { DeliveryMode } from "@toumun/contracts";
import { deliveryAreaProblem } from "@toumun/domain";
import { ts } from "@toumun/i18n/seller";
import {
  DeliveryAreaFields as SharedFields,
  type DeliveryAreaLabels,
} from "@toumun/ui-web/delivery-area";
import { km } from "@/lib/format";

/** The seller website's words for the shared delivery-area fields (@toumun/ui-web/delivery-area). */
const LABELS: DeliveryAreaLabels = {
  legend: ts("seller.delivery.whereYouDeliver"),
  note: ts("seller.delivery.outsideAreaNote"),
  modes: {
    radius: {
      label: ts("seller.delivery.mode.radius"),
      note: ts("seller.delivery.mode.radiusNote"),
    },
    pincodes: {
      label: ts("seller.delivery.mode.pincodes"),
      note: ts("seller.delivery.mode.pincodesNote"),
    },
    zones: { label: ts("seller.delivery.mode.zones"), note: ts("seller.delivery.mode.zonesNote") },
  },
  howFar: ts("seller.delivery.howFar"),
  upTo: (distance) => ts("seller.delivery.upTo", { distance }),
  addPincode: ts("seller.delivery.addPincode"),
  addPincodeHint: ts("seller.delivery.addPincodeHint"),
  add: ts("seller.common.add"),
  pinFormat: ts("seller.delivery.pinFormat"),
  pincodesList: ts("seller.delivery.pincodesList"),
  removePincode: (pin) => ts("seller.delivery.removePincode", { pin }),
  noPincodes: ts("seller.delivery.noPincodes"),
  localitiesYouDeliver: ts("seller.delivery.localitiesYouDeliver"),
  chosenCount: (count) => ts("seller.delivery.chosenCount", { count }),
  localityListFailed: ts("seller.delivery.localityListFailed"),
};

/** Checks the chosen area before saving; null when it is fine. */
export function deliveryAreaError(mode: DeliveryMode, pincodes: string[], zones: string[]) {
  const problem = deliveryAreaProblem(mode, pincodes, zones);
  if (problem === "noPincode") return ts("seller.delivery.errNoPincode");
  if (problem === "noZone") return ts("seller.delivery.errNoZone");
  return null;
}

/** "Where you deliver" in the onboarding wizard: the shared fields with the seller website's copy. */
export function DeliveryAreaFields(
  props: Omit<ComponentProps<typeof SharedFields>, "labels" | "formatDistance">,
) {
  return <SharedFields labels={LABELS} formatDistance={km} {...props} />;
}
