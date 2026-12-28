import { useState } from "react";
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocalSearchParams, useRouter } from "expo-router";
import { CheckSquare } from "phosphor-react-native/src/icons/CheckSquare";
import { Square } from "phosphor-react-native/src/icons/Square";
import type { PromotionRow } from "@toumun/contracts";
import { ts } from "@toumun/i18n/seller";
import { formatDateTime, IST } from "@toumun/utils/date";
import { formatINR } from "@toumun/utils/money";
import {
  Button,
  Card,
  Chip,
  ErrorState,
  Field,
  Loading,
  Notice,
  Text,
  color,
  gutter,
  s,
} from "@toumun/ui-native";
import { Gate, errorText } from "../../src/components/screen";
import { useAuth } from "../../src/lib/auth-context";
import { useSellerProducts } from "../../src/lib/queries";

type Start = "keep" | "now" | "tomorrow";
const DAYS = [1, 3, 7, 14, 30] as const;

/** Midnight India time, `daysAhead` days from today, as an ISO time with the +05:30 offset. */
function istMidnight(daysAhead: number): string {
  const d = new Date(Date.now() + daysAhead * 86_400_000);
  const ymd = new Intl.DateTimeFormat("en-CA", { timeZone: IST }).format(d);
  return `${ymd}T00:00:00+05:30`;
}

export default function PromotionEditScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  return (
    <Gate
      permission="catalog"
      title={id ? ts("seller.promotions.app.editTitle") : ts("seller.promotions.newOffer")}
    >
      <Form id={id} />
    </Gate>
  );
}

function Form({ id }: { id: string | undefined }) {
  const { api } = useAuth();
  const promos = useQuery({
    queryKey: ["promotions", "list"],
    queryFn: () => api.promotions.list({}),
    enabled: Boolean(id),
  });
  const chosen = useQuery({
    queryKey: ["promotions", "products", id],
    queryFn: () => api.promotions.products({ id: id! }),
    enabled: Boolean(id),
  });
  if (!id) return <Editor existing={null} initialProducts={[]} />;
  if (promos.isPending || chosen.isPending) return <Loading label={ts("seller.promotions.app.loadingOffer")} />;
  const existing = promos.data?.find((p) => p.id === id);
  if (promos.isError || chosen.isError || !existing)
    return (
      <ErrorState
        message={ts("seller.promotions.app.offerFailed")}
        onRetry={() => void Promise.all([promos.refetch(), chosen.refetch()])}
      />
    );
  return <Editor existing={existing} initialProducts={chosen.data} />;
}

function Editor({
  existing,
  initialProducts,
}: {
  existing: PromotionRow | null;
  initialProducts: string[];
}) {
  const { api } = useAuth();
  const router = useRouter();
  const queryClient = useQueryClient();
  const [title, setTitle] = useState(existing?.title ?? "");
  const [kind, setKind] = useState<"percent" | "flat">(existing?.kind ?? "percent");
  const [amount, setAmount] = useState(existing ? String(existing.value / 100) : "");
  const [start, setStart] = useState<Start>(existing ? "keep" : "now");
  const [days, setDays] = useState<(typeof DAYS)[number]>(7);
  const [picked, setPicked] = useState<Set<string>>(new Set(initialProducts));
  const [search, setSearch] = useState("");
  const products = useSellerProducts(search.trim(), "all");

  const num = Number(amount);
  const amountOk =
    /^\d+(\.\d{1,2})?$/.test(amount.trim()) &&
    num > 0 &&
    (kind === "percent" ? num <= 90 : num <= 5000);
  // Percent in basis points (10% = 1000), rupees in paise: both are × 100.
  const value = Math.round(num * 100);
  const valid = title.trim().length >= 3 && amountOk && picked.size > 0 && picked.size <= 50;

  const dates = (): { startsAt: string; endsAt: string } => {
    if (start === "keep" && existing)
      return { startsAt: existing.startsAt, endsAt: existing.endsAt };
    const startsAt = start === "now" ? new Date().toISOString() : istMidnight(1);
    const endsAt = new Date(new Date(startsAt).getTime() + days * 86_400_000).toISOString();
    return { startsAt, endsAt };
  };

  const save = useMutation({
    mutationFn: () => {
      const body = { title: title.trim(), kind, value, productIds: [...picked], ...dates() };
      return existing
        ? api.promotions.update({ id: existing.id, ...body })
        : api.promotions.create(body);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["promotions"] });
      router.back();
    },
  });

  const toggle = (pid: string) =>
    setPicked((old) => {
      const next = new Set(old);
      if (next.has(pid)) next.delete(pid);
      else next.add(pid);
      return next;
    });

  return (
    <KeyboardAvoidingView
      style={styles.flex}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        {existing?.status === "rejected" && existing.rejectReason ? (
          <Notice tone="danger">
            {ts("seller.promotions.app.notApproved", { reason: existing.rejectReason })}
          </Notice>
        ) : null}
        <Card style={styles.card}>
          <Field
            label={ts("seller.promotions.app.nameLabel")}
            help={ts("seller.promotions.app.nameHelp")}
            value={title}
            onChangeText={setTitle}
            maxLength={80}
          />
          <Text variant="label">{ts("seller.promotions.form.discount")}</Text>
          <View style={styles.chips}>
            <Chip
              label={ts("seller.promotions.form.percentOff")}
              selected={kind === "percent"}
              onPress={() => setKind("percent")}
            />
            <Chip
              label={ts("seller.promotions.app.rupeesOffEach")}
              selected={kind === "flat"}
              onPress={() => setKind("flat")}
            />
          </View>
          <Field
            label={
              kind === "percent"
                ? ts("seller.promotions.form.percentOff")
                : ts("seller.promotions.app.rupeesOffEachItem")
            }
            prefix={kind === "flat" ? "₹" : undefined}
            value={amount}
            onChangeText={(t) => setAmount(t.replace(/[^\d.]/g, ""))}
            keyboardType="decimal-pad"
            help={
              kind === "percent"
                ? ts("seller.promotions.app.percentHelp")
                : ts("seller.promotions.app.rupeesHelp", { amount: formatINR(500_000) })
            }
            error={
              amount && !amountOk
                ? kind === "percent"
                  ? ts("seller.promotions.app.percentError")
                  : ts("seller.promotions.app.rupeesError")
                : null
            }
          />
        </Card>

        <Card style={styles.card}>
          <Text variant="label">{ts("seller.promotions.app.when")}</Text>
          <View style={styles.chips}>
            {existing ? (
              <Chip
                label={ts("seller.promotions.app.keepDates")}
                selected={start === "keep"}
                onPress={() => setStart("keep")}
              />
            ) : null}
            <Chip
              label={ts("seller.promotions.app.onceApproved")}
              selected={start === "now"}
              onPress={() => setStart("now")}
            />
            <Chip
              label={ts("seller.promotions.app.fromTomorrow")}
              selected={start === "tomorrow"}
              onPress={() => setStart("tomorrow")}
            />
          </View>
          {start === "keep" && existing ? (
            <Text variant="bodySm" tone="ink2">
              {ts("seller.common.dateRange", {
                from: formatDateTime(existing.startsAt),
                to: formatDateTime(existing.endsAt),
              })}
            </Text>
          ) : (
            <>
              <Text variant="label">{ts("seller.promotions.app.howLong")}</Text>
              <View style={styles.chips}>
                {DAYS.map((d) => (
                  <Chip
                    key={d}
                    label={ts("seller.promotions.app.days", { count: d })}
                    selected={days === d}
                    onPress={() => setDays(d)}
                  />
                ))}
              </View>
            </>
          )}
        </Card>

        <Card style={styles.card}>
          <Text variant="label">
            {ts("seller.promotions.app.productsChosen", { count: picked.size })}
          </Text>
          <Field
            label={ts("seller.promotions.app.findProduct")}
            value={search}
            onChangeText={setSearch}
            placeholder={ts("seller.promotions.app.searchPlaceholder")}
          />
          {products.isPending ? (
            <Loading label={ts("seller.reports.app.loadingProducts")} />
          ) : products.isError ? (
            <ErrorState
              message={ts("seller.promotions.app.productsFailed")}
              onRetry={() => void products.refetch()}
            />
          ) : (
            products.data.map((p) => {
              const on = picked.has(p.id);
              return (
                <Pressable
                  key={p.id}
                  onPress={() => toggle(p.id)}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: on }}
                  accessibilityLabel={p.title}
                  style={styles.productRow}
                >
                  {on ? (
                    <CheckSquare size={24} color={color.navy} weight="fill" />
                  ) : (
                    <Square size={24} color={color.control} />
                  )}
                  <View style={styles.flex}>
                    <Text variant="bodySm" numberOfLines={1}>
                      {p.title}
                    </Text>
                    <Text variant="caption" tone="ink3" numberOfLines={1}>
                      {p.category}
                      {p.status !== "active" ? ts("seller.promotions.app.notOnSale") : ""}
                    </Text>
                  </View>
                </Pressable>
              );
            })
          )}
        </Card>

        {save.isError ? <Notice tone="danger">{errorText(save.error)}</Notice> : null}
        <Text variant="caption" tone="ink3">
          {ts("seller.promotions.app.note")}
        </Text>
        <Button
          title={
            existing
              ? ts("seller.promotions.app.saveAndSend")
              : ts("seller.promotions.sendForApproval")
          }
          full
          loading={save.isPending}
          disabled={!valid}
          onPress={() => save.mutate()}
        />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  body: { padding: gutter, gap: s(5) },
  card: { gap: s(3) },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  productRow: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 48 },
});
