"use client";

import { Reveal } from "@/components/reveal";

/** Uses a made-up id: revealing it shows the API's answer (an error toast for an unknown customer). */
export function RevealDemo() {
  return (
    <Reveal
      masked="+91 98•••••101"
      entityType="customer"
      entityId="00000000-0000-4000-8000-000000000000"
      field="phone"
    />
  );
}
