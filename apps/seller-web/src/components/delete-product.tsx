"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@toumun/ui-web";
import { clientApi, errorMessage } from "@/lib/client-api";
import { ts } from "@toumun/i18n/seller";

export function DeleteProduct({ id }: { id: string }) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function remove() {
    setBusy(true);
    setError(null);
    try {
      await clientApi.seller.deleteProduct({ id });
      router.replace("/products");
      router.refresh();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  }

  return (
    <div className="mt-3">
      {confirming ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-body-sm text-ink">{ts("seller.products.deleteConfirm")}</span>
          <Button variant="danger" size="sm" loading={busy} onClick={remove}>
            {ts("seller.products.deleteYes")}
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setConfirming(false)} disabled={busy}>
            {ts("seller.products.deleteKeep")}
          </Button>
        </div>
      ) : (
        <Button variant="secondary" size="sm" onClick={() => setConfirming(true)}>
          {ts("seller.products.delete")}
        </Button>
      )}
      {error ? (
        <p role="alert" className="mt-2 text-body-sm text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}
