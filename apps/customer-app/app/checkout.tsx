import { useQuery } from "@tanstack/react-query";
import { type Address, type PaymentHandoff } from "@toumun/contracts";
import type { AppTranslate as Translate } from "@toumun/i18n/app";
import { useAppT as useT } from "@toumun/i18n/app";
import { formatINR } from "@toumun/utils/money";
import { Badge, Button, Card, EmptyState, Loading, Notice, RadioRow, SectionTitle, Sheet, Text, color, gutter, s } from "@toumun/ui-native";
import * as Crypto from "expo-crypto";
import { Image } from "expo-image";
import { router } from "expo-router";
import { CreditCard } from "phosphor-react-native/src/icons/CreditCard";
import { MapPin } from "phosphor-react-native/src/icons/MapPin";
import { Storefront } from "phosphor-react-native/src/icons/Storefront";
import { useRef, useState } from "react";
import type { ComponentType, ReactNode } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { AddAddressSheet } from "../src/components/add-address-sheet";
import { Bill } from "../src/components/bill";
import { PaymentSheet, type PayResult } from "../src/components/payment-sheet";
import { RequireAuth } from "../src/components/require-auth";
import { useApi } from "../src/lib/api";
import { useAuth } from "../src/lib/auth-context";
import { deviceId } from "../src/lib/client-id";
import { fixCart, useCart } from "../src/lib/cart";
import { errorMessage } from "../src/lib/errors";
import { mediaUrl } from "../src/lib/media";
import { isNetworkError, setOnline, useOnline } from "../src/lib/offline";
import { useQuote } from "../src/lib/quote";
import { useSensitiveScreen } from "../src/lib/screen-privacy";

export default function CheckoutScreen() {
  useSensitiveScreen("checkout");
  return (
    <RequireAuth next="/checkout">
      <CheckoutBody />
    </RequireAuth>
  );
}

function CheckoutBody() {
  const t = useT();
  const OFFLINE_CHECKOUT = t("app.checkout.offline");
  const api = useApi();
  const auth = useAuth();
  const cart = useCart();

  const addressesQuery = useQuery({ queryKey: ["account.addresses"], queryFn: () => api.account.addresses({}) });
  const localitiesQuery = useQuery({ queryKey: ["location.localities"], queryFn: () => api.location.localities({}) });
  const addresses = addressesQuery.data ?? [];

  const [addressId, setAddressId] = useState<string | null>(null);
  const [choosingAddress, setChoosingAddress] = useState(false);
  const [addingAddress, setAddingAddress] = useState(addressesQuery.isSuccess && addresses.length === 0);
  const [method, setMethod] = useState<"online" | "cod">("online");
  const [placing, setPlacing] = useState(false);
  const [placeError, setPlaceError] = useState<string | null>(null);
  const [payment, setPayment] = useState<{ handoff: PaymentHandoff; orderId: string } | null>(null);
  const [addressesInitialized, setAddressesInitialized] = useState(false);
  const idempotencyKey = useRef(Crypto.randomUUID()).current;
  const online = useOnline();

  if (addressesQuery.isSuccess && !addressesInitialized) {
    setAddressesInitialized(true);
    if (addresses.length > 0) setAddressId(addresses.find((a) => a.isDefault)?.id ?? addresses[0]?.id ?? null);
    else setAddingAddress(true);
  }

  const lines = cart.lines.map((l) => ({ variantId: l.variantId, qty: l.qty }));
  const { quote, loading, error } = useQuote(cart.ready && addressId ? { lines, paymentMethod: method, addressId } : null);
  const address = addresses.find((a) => a.id === addressId) ?? null;
  const localities = (localitiesQuery.data ?? []).map((l) => ({ id: l.id, name: l.name, pincode: l.pincode, serviceable: l.serviceable }));

  if (cart.ready && cart.lines.length === 0 && !placing && !payment) {
    return (
      <EmptyState title={t("cart.empty")} body={t("app.checkout.emptyBody")} action={<Button title={t("cart.startShopping")} onPress={() => router.replace("/(tabs)")} />} />
    );
  }

  const lineIssues = quote?.stores.some((st) => st.lines.some((l) => l.problem)) ?? false;
  const problems = quote?.problems ?? [];
  const blocked = !quote || !address || loading || problems.length > 0 || lineIssues || (method === "cod" && !quote.cod.allowed);

  async function place() {
    if (!quote || !address) return;
    if (!online) {
      setPlaceError(OFFLINE_CHECKOUT);
      return;
    }
    setPlacing(true);
    setPlaceError(null);
    try {
      const r = await api.checkout.place({
        lines,
        couponCode: quote.couponCode ?? undefined,
        paymentMethod: method,
        addressId: address.id,
        idempotencyKey,
        deviceId: await deviceId().catch(() => undefined),
      });
      cart.clear();
      setPlacing(false);
      if (r.payment) setPayment({ handoff: r.payment, orderId: r.orderId });
      else router.replace(`/order/${r.orderId}?placed=1`);
    } catch (e) {
      // No answer: the same idempotency key is sent again on retry, so the order can never be placed twice.
      if (isNetworkError(e)) setOnline(false);
      setPlaceError(isNetworkError(e) ? OFFLINE_CHECKOUT : errorMessage(e));
      setPlacing(false);
    }
  }

  function handlePaymentDone(result: PayResult) {
    const orderId = payment?.orderId;
    setPayment(null);
    if (!orderId) return;
    if (result.status === "paid") router.replace(`/order/${orderId}?placed=1`);
    else if (result.status === "failed") router.replace(`/order/${orderId}?payment=failed`);
    else router.replace(`/order/${orderId}?payment=pending`);
  }

  const placeLabel = quote
    ? method === "online"
      ? t("checkout.payAmount", { amount: formatINR(quote.totalPaise) })
      : t("checkout.placeOrderAmount", { amount: formatINR(quote.totalPaise) })
    : t("checkout.placeOrder");

  return (
    <ScrollView style={{ backgroundColor: color.canvas }} contentContainerStyle={{ padding: gutter, gap: s(4), paddingBottom: s(10) }}>
      {!online ? <Notice tone="warning">{OFFLINE_CHECKOUT}</Notice> : null}
      <Section icon={MapPin} title={t("checkout.address")}>
        {address ? (
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", gap: s(3) }}>
            <View style={{ flex: 1, gap: 2 }}>
              <Text variant="caption" tone="ink3">
                {address.label}
              </Text>
              <AddressText a={address} />
            </View>
            <Button title={t("app.checkout.change")} variant="secondary" size="sm" onPress={() => setChoosingAddress(true)} />
          </View>
        ) : (
          <Button title={t("app.checkout.addAddress")} onPress={() => setAddingAddress(true)} />
        )}
      </Section>

      <Section icon={Storefront} title={t("app.checkout.yourItems")}>
        {!quote ? (
          <Loading label={t("app.checkout.pricing")} />
        ) : (
          <View style={{ gap: s(4) }}>
            {lineIssues ? (
              <Notice tone="warning" action={<Button title={t("cart.updateShort")} variant="secondary" size="sm" onPress={() => fixCart(cart, quote)} />}>
                {t("app.checkout.itemsChanged")}
              </Notice>
            ) : null}
            {quote.stores.map((st) => (
              <View key={st.storeId} style={{ gap: s(2) }}>
                <Text variant="bodySm" weight="semibold">
                  {st.name}
                </Text>
                <Text variant="caption" tone={st.express ? "success" : "ink3"}>
                  {st.express ? t("cart.express") : t("app.checkout.deliveryEta", { eta: st.etaShort })}
                </Text>
                {st.lines.map((l) => (
                  <View key={l.variantId} style={{ flexDirection: "row", alignItems: "center", gap: s(2) }}>
                    <View style={{ width: 40, height: 40, borderRadius: 6, backgroundColor: color.sunken, overflow: "hidden" }}>
                      {l.imageKey ? <Image source={{ uri: mediaUrl(l.imageKey, 200) ?? undefined }} style={{ width: "100%", height: "100%" }} contentFit="cover" /> : null}
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text variant="bodySm" numberOfLines={1}>
                        {l.title}
                      </Text>
                      <Text variant="caption" tone="ink3">
                        {l.variantLabel ? `${l.variantLabel} · ` : ""}
                        {t("app.checkout.qty", { qty: l.qty })}
                        {l.condition ? ` · ${t("app.cart.secondHandCondition", { condition: t(`condition.${l.condition}`) })}` : ""}
                      </Text>
                    </View>
                    <Text variant="bodySm" weight="medium" tabular>
                      {formatINR(l.lineTotalPaise)}
                    </Text>
                  </View>
                ))}
              </View>
            ))}
            <Pressable accessibilityRole="link" onPress={() => router.push("/(tabs)/cart")}>
              <Text variant="label" tone="ink">
                {t("app.checkout.editCart")}
              </Text>
            </Pressable>
          </View>
        )}
      </Section>

      <Section icon={CreditCard} title={t("app.payment.title")}>
        <RadioRow label={t("checkout.online")} note={t("app.checkout.onlineNote")} selected={method === "online"} onPress={() => setMethod("online")} right={<Badge tone="navy">{t("app.checkout.fastest")}</Badge>} />
        <RadioRow
          label={t("checkout.cod")}
          note={
            quote && !quote.cod.allowed
              ? (quote.cod.reason ?? t("app.checkout.codUnavailable"))
              : quote && quote.codFeePaise > 0
                ? t("app.checkout.codNoteFee", { fee: formatINR(quote.codFeePaise) })
                : t("app.checkout.codNote")
          }
          selected={method === "cod"}
          disabled={Boolean(quote && !quote.cod.allowed)}
          onPress={() => setMethod("cod")}
        />
      </Section>

      <Card>
        <SectionTitle title={t("app.bill.title")} />
        {quote ? <Bill quote={quote} paymentMethod={method} stale={loading} /> : address ? <Loading label={t("app.checkout.calculating")} /> : <Text variant="bodySm" tone="ink2">{t("app.checkout.addAddressForTotal")}</Text>}
        {error ? (
          <Text variant="bodySm" tone="danger" style={{ marginTop: s(2) }}>
            {error}
          </Text>
        ) : null}
        {problems.length > 0 ? (
          <View style={{ marginTop: s(2), gap: 4 }}>
            {problems.map((p) => (
              <Text key={p} variant="bodySm" tone="danger">
                {p}
              </Text>
            ))}
          </View>
        ) : null}
        {placeError && !(placeError === OFFLINE_CHECKOUT && !online) ? <Notice tone="danger">{placeError}</Notice> : null}
        <Button title={online ? placeLabel : t("app.checkout.offlineButton")} full loading={placing} disabled={blocked || !online} onPress={place} style={{ marginTop: s(4) }} />
      </Card>

      {choosingAddress ? (
        <Sheet visible={choosingAddress} title={t("app.checkout.chooseAddress")} onClose={() => setChoosingAddress(false)}>
          <View style={{ gap: s(2) }}>
            {addresses.map((a) => (
              <RadioRow
                key={a.id}
                label={a.isDefault ? t("app.checkout.defaultAddress", { label: a.label }) : a.label}
                note={addressNote(t, a)}
                selected={a.id === addressId}
                disabled={!a.serviceable}
                onPress={() => {
                  setAddressId(a.id);
                  setChoosingAddress(false);
                }}
              />
            ))}
          </View>
          <Button
            title={t("app.checkout.addNewAddress")}
            variant="ghost"
            onPress={() => {
              setChoosingAddress(false);
              setAddingAddress(true);
            }}
          />
        </Sheet>
      ) : null}

      <AddAddressSheet
        visible={addingAddress}
        localities={localities}
        me={auth.me}
        onSaved={(a) => setAddressId(a.id)}
        onClose={() => setAddingAddress(false)}
      />

      <PaymentSheet visible={Boolean(payment)} handoff={payment?.handoff ?? null} orderId={payment?.orderId ?? null} onDone={handlePaymentDone} />
    </ScrollView>
  );
}

function Section({ icon: Icon, title, children }: { icon: ComponentType<{ size?: number; color?: string }>; title: string; children: ReactNode }) {
  return (
    <Card style={{ gap: s(3) }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: s(2) }}>
        <Icon size={20} color={color.navy} />
        <Text variant="h3">{title}</Text>
      </View>
      {children}
    </Card>
  );
}

function AddressText({ a }: { a: Address }) {
  return (
    <Text variant="bodySm" tone="ink2">
      {a.name} · {[a.line1, a.line2, a.landmark, a.locality, a.city, a.pincode].filter(Boolean).join(", ")}
    </Text>
  );
}

function addressNote(t: Translate, a: Address): string {
  const text = [a.line1, a.line2, a.locality, a.city, a.pincode].filter(Boolean).join(", ");
  return a.serviceable ? text : t("app.checkout.notDelivering", { address: text });
}
