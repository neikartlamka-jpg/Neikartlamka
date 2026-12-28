"use client";

import { useState, useSyncExternalStore } from "react";
import { ShareNetwork, WhatsappLogo } from "@phosphor-icons/react";
import { buttonClass, Button } from "@toumun/ui-web";
import { ts } from "@toumun/i18n/seller";

const noSubscribe = () => () => undefined;

/**
 * Sends the packing slip as text: WhatsApp (choose the chat there, e.g. the rider or a helper) or the
 * device's share sheet where the browser has one. The text comes from packages/utils/src/slip.ts.
 */
export function SlipShare({ text, subOrderNo }: { text: string; subOrderNo: string }) {
  const [copied, setCopied] = useState(false);
  // Known only in the browser; false on the server so the first render matches.
  const canShare = useSyncExternalStore(
    noSubscribe,
    () => typeof navigator.share === "function",
    () => false,
  );
  return (
    <>
      <a
        href={`https://wa.me/?text=${encodeURIComponent(text)}`}
        target="_blank"
        rel="noopener noreferrer"
        className={buttonClass({ variant: "secondary" })}
      >
        <WhatsappLogo size={18} aria-hidden /> {ts("seller.slip.sendOnWhatsapp")}
      </a>
      <Button
        variant="ghost"
        onClick={async () => {
          if (canShare) {
            await navigator
              .share({ title: ts("seller.slip.titleFor", { orderNo: subOrderNo }), text })
              .catch(() => undefined);
            return;
          }
          await navigator.clipboard.writeText(text).then(
            () => setCopied(true),
            () => setCopied(false),
          );
        }}
      >
        <ShareNetwork size={18} aria-hidden />{" "}
        {canShare
          ? ts("seller.common.share")
          : copied
            ? ts("seller.slip.copied")
            : ts("seller.slip.copyText")}
      </Button>
    </>
  );
}
