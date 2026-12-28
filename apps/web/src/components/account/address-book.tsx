"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { MapPin, Plus, Trash } from "@phosphor-icons/react";
import type { Address } from "@toumun/contracts";
import { Badge, Button, EmptyState } from "@toumun/ui-web";
import { clientApi, errorMessage } from "@/lib/client-api";
import { AddressForm, AddressText, type LocalityOption } from "./address-form";
import { useT } from "@toumun/i18n/react";

export function AddressBook({
  initial,
  localities,
  me,
}: {
  initial: Address[];
  localities: LocalityOption[];
  me: { name: string; phone: string | null };
}) {
  const router = useRouter();
  const t = useT();
  const [adding, setAdding] = useState(initial.length === 0);
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);

  return (
    <div>
      {initial.length === 0 && !adding ? (
        <EmptyState
          title={t("web.account.addresses.empty")}
          body={t("web.account.addresses.emptyBody")}
          className="rounded-md bg-surface shadow-e1 ring-1 ring-line/70"
        />
      ) : null}
      {initial.length ? (
        <ul className="grid gap-2 sm:grid-cols-2 sm:gap-3 lg:grid-cols-3">
          {initial.map((a) => (
            <li
              key={a.id}
              className="flex flex-col rounded-md bg-surface p-4 shadow-e1 ring-1 ring-line/70"
            >
              <div className="mb-2 flex flex-wrap items-center gap-2 border-b border-line pb-2">
                <MapPin size={18} aria-hidden className="text-navy" />
                <span className="text-body-sm font-semibold text-ink">{a.label}</span>
                {a.isDefault ? (
                  <Badge tone="navy">{t("web.account.addresses.default")}</Badge>
                ) : null}
                {!a.serviceable ? (
                  <Badge tone="warning">{t("web.account.addresses.notDelivering")}</Badge>
                ) : null}
              </div>
              <p className="flex-1 text-body-sm">
                <AddressText a={a} />
              </p>
              <div className="mt-3 border-t border-line pt-1">
                <Button
                  variant="ghost"
                  size="sm"
                  className="-ml-3"
                  loading={removing === a.id}
                  onClick={async () => {
                    setRemoving(a.id);
                    setError(null);
                    try {
                      await clientApi.account.removeAddress({ id: a.id });
                      router.refresh();
                    } catch (e) {
                      setError(errorMessage(e));
                    } finally {
                      setRemoving(null);
                    }
                  }}
                >
                  {removing === a.id ? null : <Trash size={16} aria-hidden />} {t("cart.remove")}
                </Button>
              </div>
            </li>
          ))}
          {!adding ? (
            <li className="flex">
              <button
                type="button"
                onClick={() => setAdding(true)}
                className="flex min-h-20 w-full items-center justify-center gap-2 rounded-md border-2 border-dashed border-control bg-surface p-4 text-body font-semibold text-ink transition-colors hover:border-navy hover:text-navy sm:min-h-44 sm:flex-col"
              >
                <Plus size={24} aria-hidden /> {t("web.account.addresses.add")}
              </button>
            </li>
          ) : null}
        </ul>
      ) : null}
      {error ? (
        <p
          role="alert"
          className="mt-4 rounded-sm bg-danger-subtle px-3 py-2.5 text-body-sm text-danger"
        >
          {error}
        </p>
      ) : null}
      <div className="mt-3">
        {adding ? (
          <section
            aria-labelledby="new-address"
            className="max-w-2xl rounded-md bg-surface p-5 shadow-e1 ring-1 ring-line/70 md:p-6"
          >
            <h2 id="new-address" className="mb-5 text-h3 font-semibold text-ink">
              {t("web.account.addresses.new")}
            </h2>
            <AddressForm
              localities={localities}
              defaults={me}
              onSaved={() => {
                setAdding(false);
                router.refresh();
              }}
              onCancel={initial.length ? () => setAdding(false) : undefined}
            />
          </section>
        ) : initial.length === 0 ? (
          <Button variant="secondary" onClick={() => setAdding(true)}>
            <Plus size={18} aria-hidden /> {t("web.account.addresses.add")}
          </Button>
        ) : null}
      </div>
    </div>
  );
}
