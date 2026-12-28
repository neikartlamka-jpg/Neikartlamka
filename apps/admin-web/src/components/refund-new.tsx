"use client";

import { ta } from "@toumun/i18n/admin";
import { useState } from "react";
import Link from "next/link";
import { CheckCircle, ShieldCheck } from "@phosphor-icons/react";
import type { AdminRefundResult } from "@toumun/contracts";
import { buttonClass } from "@toumun/ui-web";
import { RefundForm, refundDoneText, type RefundPart } from "./order-ops";

/** /refunds/new step 2: the refund form for the chosen order, then what happened and where to go next. */
export function RefundNew({ orderId, parts }: { orderId: string; parts: RefundPart[] }) {
  const [done, setDone] = useState<AdminRefundResult | null>(null);
  if (done)
    return (
      <div role="status" className="flex flex-col items-start gap-3 px-5 py-6">
        <p className="flex items-start gap-2 text-body font-medium text-ink">
          {done.status === "awaiting_approval" ? (
            <ShieldCheck size={20} aria-hidden className="mt-0.5 shrink-0 text-warning" />
          ) : (
            <CheckCircle size={20} aria-hidden className="mt-0.5 shrink-0 text-success" />
          )}
          {refundDoneText(done)}
        </p>
        <div className="flex flex-wrap gap-2">
          <Link href={`/orders/${orderId}`} className={buttonClass({ variant: "secondary" })}>
            {ta("admin.refundNew.openOrder")}
          </Link>
          <Link href="/refunds/new" className={buttonClass({ variant: "ghost" })}>
            {ta("admin.refundNew.another")}
          </Link>
        </div>
      </div>
    );
  return <RefundForm parts={parts} onDone={setDone} footerClassName="static bg-transparent" />;
}
