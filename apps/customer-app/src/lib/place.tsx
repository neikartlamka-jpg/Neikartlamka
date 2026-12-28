/**
 * The delivery locality the customer browses for: the same "Deliver to New Lamka · 795006" choice as the
 * website's header chip (phase1plan.md Header and Home). Kept on the phone, so guests have it too.
 *
 * Which place counts, in order:
 * 1. a locality (or saved address) this customer picked here; a pick made as a guest counts for guests
 *    and for an account without addresses,
 * 2. signed in: the default saved address,
 * 3. New Lamka, and the picker opens on the first visit to Home.
 *
 * Every catalogue read sends `point` from here, so "Shops near you", ETAs, "Delivery today", "Delivery
 * within 1 hour" and serviceability are for this place.
 */
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useQuery } from "@tanstack/react-query";
import {
  DEFAULT_PLACE,
  parsePlace,
  placeFromAddress,
  placeFromLocality,
  placePoint,
  sameLocality,
  serializePlace,
  type Place,
} from "@toumun/domain";
import { useAppT as useT } from "@toumun/i18n/app";
import { LocalityPicker, RadioRow, Text, s, type LocalityOption } from "@toumun/ui-native";
import { createContext, use, useEffect, useState, type ReactNode } from "react";
import { View } from "react-native";
import { useApi } from "./api";
import { useAuth } from "./auth-context";

const KEY = "nk.place";
const PROMPTED_KEY = "nk.placePrompted";

interface Stored {
  place: Place;
  /** Who picked it: an account id, or null for a guest. */
  userId: string | null;
  /** Set when a saved address was picked (marks it in the picker). */
  addressId: string | null;
}

export type PlacePoint = ReturnType<typeof placePoint>;

interface PlaceApi {
  place: Place;
  /** The catalogue `point` for `place`. Put it in query keys: a new place loads new results. */
  point: PlacePoint;
  /** "picked" in the picker, the default saved "address", or the "default" (New Lamka). */
  source: "picked" | "address" | "default";
  /** The place is settled (phone storage read; signed in: addresses loaded). Wait for it before loading. */
  ready: boolean;
  /** Nothing chosen yet and the picker hasn't been offered on this phone: Home opens it once. */
  shouldPrompt: boolean;
  openPicker: () => void;
}

const PlaceContext = createContext<PlaceApi | null>(null);

function readStored(raw: string | null): Stored | null {
  const place = parsePlace(raw);
  if (!place || !raw) return null;
  const extra = JSON.parse(raw) as { userId?: unknown; addressId?: unknown };
  return {
    place,
    userId: typeof extra.userId === "string" ? extra.userId : null,
    addressId: typeof extra.addressId === "string" ? extra.addressId : null,
  };
}

/** The place in the shared stored form (`serializePlace`), plus who picked it. */
function writeStored(s: Stored): void {
  const place = JSON.parse(serializePlace(s.place)) as Record<string, unknown>;
  const value = JSON.stringify({ ...place, userId: s.userId, addressId: s.addressId });
  AsyncStorage.setItem(KEY, value).catch(() => undefined);
}

export function PlaceProvider({ children }: { children: ReactNode }) {
  const t = useT();
  const api = useApi();
  const { me, loading: authLoading } = useAuth();
  const [loaded, setLoaded] = useState(false);
  const [stored, setStored] = useState<Stored | null>(null);
  const [prompted, setPrompted] = useState(true);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let alive = true;
    Promise.all([AsyncStorage.getItem(KEY), AsyncStorage.getItem(PROMPTED_KEY)])
      .then(([raw, wasPrompted]) => {
        if (!alive) return;
        setStored(readStored(raw));
        setPrompted(wasPrompted === "1");
      })
      .catch(() => undefined)
      .finally(() => {
        if (alive) setLoaded(true);
      });
    return () => {
      alive = false;
    };
  }, []);

  const addresses = useQuery({
    queryKey: ["account.addresses"],
    queryFn: () => api.account.addresses({}),
    enabled: Boolean(me),
  });
  const localities = useQuery({
    queryKey: ["location.localities"],
    queryFn: () => api.location.localities({}),
    enabled: open,
    staleTime: 10 * 60_000,
  });

  const saved = me ? (addresses.data ?? []) : [];
  const defaultAddress = saved.find((a) => a.isDefault) ?? saved[0];
  const pickedHere = stored && (!me || stored.userId === me.id) ? stored : null;

  let place: Place = DEFAULT_PLACE;
  let source: PlaceApi["source"] = "default";
  if (pickedHere) {
    place = pickedHere.place;
    source = "picked";
  } else if (defaultAddress) {
    place = placeFromAddress(defaultAddress);
    source = "address";
  } else if (stored) {
    place = stored.place;
    source = "picked";
  }

  const ready = loaded && !authLoading && (Boolean(pickedHere) || !me || !addresses.isLoading);

  function choose(next: Place, addressId: string | null) {
    const s: Stored = { place: next, userId: me?.id ?? null, addressId };
    setStored(s);
    writeStored(s);
  }

  function close() {
    setOpen(false);
    if (!prompted) {
      setPrompted(true);
      AsyncStorage.setItem(PROMPTED_KEY, "1").catch(() => undefined);
    }
  }

  const list = localities.data ?? [];
  const options: LocalityOption[] = list.map((l) => ({
    id: l.id,
    name: l.name,
    pincode: l.pincode,
    serviceable: l.serviceable,
  }));
  const pickedAddressId =
    source === "address" ? (defaultAddress?.id ?? null) : (pickedHere?.addressId ?? null);
  const selectedLocality = pickedAddressId
    ? null
    : (list.find((l) => sameLocality(place, l))?.id ?? null);

  const value: PlaceApi = {
    place,
    point: placePoint(place),
    source,
    ready,
    shouldPrompt: ready && source === "default" && !prompted,
    openPicker: () => setOpen(true),
  };

  return (
    <PlaceContext value={value}>
      {children}
      <LocalityPicker
        visible={open}
        title={t("app.place.pickerTitle")}
        caption={t("app.place.pickerCaption")}
        localities={options}
        loading={localities.isPending}
        selectedId={selectedLocality}
        onSelect={(id) => {
          const l = list.find((x) => x.id === id);
          if (l) choose(placeFromLocality(l), null);
        }}
        onClose={close}
        intro={
          <View style={{ gap: s(3) }}>
            <Text variant="bodySm" tone="ink2">
              {t("app.place.pickerIntro")}
            </Text>
            {saved.length > 0 ? (
              <View style={{ gap: s(2) }}>
                <Text variant="label" accessibilityRole="header">
                  {t("account.addresses")}
                </Text>
                {saved.map((a) => (
                  <RadioRow
                    key={a.id}
                    label={`${a.label} · ${a.locality}`}
                    note={
                      a.serviceable
                        ? `${a.line1}, ${a.pincode}`
                        : t("app.place.notServiceable", { pincode: a.pincode })
                    }
                    selected={a.id === pickedAddressId}
                    disabled={!a.serviceable}
                    onPress={() => {
                      choose(placeFromAddress(a), a.id);
                      close();
                    }}
                  />
                ))}
                <Text variant="label" accessibilityRole="header" style={{ marginTop: s(2) }}>
                  {t("app.place.orChoose")}
                </Text>
              </View>
            ) : null}
          </View>
        }
      />
    </PlaceContext>
  );
}

/** The browsing place and the picker. */
export function usePlace(): PlaceApi {
  const ctx = use(PlaceContext);
  if (!ctx) throw new Error("usePlace outside PlaceProvider");
  return ctx;
}
