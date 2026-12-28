"use client";

import { useEffect } from "react";
import { recordView } from "@/lib/history";
import { useSignedIn } from "@/components/session-hint";

/** Adds the product to "Recently viewed" (account when signed in, this device otherwise). Renders nothing. */
export function TrackView({ productId }: { productId: string }) {
  const signedIn = useSignedIn();
  useEffect(() => {
    void recordView(productId, signedIn);
  }, [productId, signedIn]);
  return null;
}
