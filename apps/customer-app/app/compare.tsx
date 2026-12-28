import { useQuery } from "@tanstack/react-query";
import type { CompareItem } from "@toumun/contracts";
import { Badge, Button, EmptyState, ErrorState, Loading, Price, Text, color, gutter, radius, s } from "@toumun/ui-native";
import { formatINR } from "@toumun/utils/money";
import { specLabel } from "@toumun/utils/spec-labels";
import { SECOND_HAND_RETURN_DAYS } from "@toumun/domain";
import { Image } from "expo-image";
import { router } from "expo-router";
import { Scales } from "phosphor-react-native/src/icons/Scales";
import { Star } from "phosphor-react-native/src/icons/Star";
import { X } from "phosphor-react-native/src/icons/X";
import type { ReactNode } from "react";
import { Pressable, ScrollView, View, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useApi } from "../src/lib/api";
import { useCart } from "../src/lib/cart";
import { useCompare } from "../src/lib/compare";
import { errorMessage } from "../src/lib/errors";
import { mediaUrl } from "../src/lib/media";
import { usePlace } from "../src/lib/place";
import type { AppTranslate as Translate } from "@toumun/i18n/app";
import { useAppT as useT } from "@toumun/i18n/app";

type Row = { label: string; raw: string[]; values: ReactNode[] };


function Cell({ children }: { children: ReactNode }) {
  return typeof children === "string" ? (
    <Text variant="bodySm" tone={children === "—" ? "ink3" : "ink"}>
      {children}
    </Text>
  ) : (
    <>{children}</>
  );
}

function buildRows(items: CompareItem[], t: Translate): Row[] {
  const text = (f: (i: CompareItem) => string) => items.map(f);
  const attrKeys = [...new Set(items.flatMap((i) => Object.keys(i.attrs)))];
  const simple = (label: string, f: (i: CompareItem) => string): Row => ({ label, raw: text(f), values: text(f) });
  return [
    {
      label: t("app.compare.price"),
      raw: text((i) => String(i.pricePaise)),
      values: items.map((i) => <Price key={i.id} pricePaise={i.pricePaise} mrpPaise={i.condition === "New" ? i.mrpPaise : i.pricePaise} size="md" />),
    },
    {
      label: t("app.compare.rating"),
      raw: text((i) => `${i.ratingAvg}:${i.ratingCount}`),
      values: items.map((i) =>
        i.ratingCount > 0 ? (
          <View key={i.id} style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
            <Star size={14} color={color.warning} weight="fill" />
            <Text variant="bodySm" weight="medium">
              {i.ratingAvg.toFixed(1)}
            </Text>
            <Text variant="caption" tone="ink3">
              ({i.ratingCount})
            </Text>
          </View>
        ) : (
          t("app.product.noRatings")
        ),
      ),
    },
    simple(t("app.compare.brand"), (i) => i.brand ?? "—"),
    simple(t("app.compare.condition"), (i) => i.condition),
    simple(t("app.compare.availability"), (i) => (i.inStock ? t("app.product.inStock") : t("app.product.outOfStock"))),
    {
      label: t("app.compare.soldBy"),
      raw: text((i) => i.store.slug),
      values: items.map((i) => (
        <Pressable key={i.id} onPress={() => router.push(`/shop/${i.store.slug}`)} accessibilityRole="link" style={{ gap: 2 }}>
          <Text variant="bodySm" weight="medium" style={{ color: color.navy }}>
            {i.store.isPlatformOwned ? "NEIKart" : i.store.name}
          </Text>
          <Text variant="caption" tone="ink3">
            {i.store.locality}
            {i.store.ratingAvg > 0 ? t("app.compare.shopRated", { rating: i.store.ratingAvg.toFixed(1) }) : ""}
          </Text>
        </Pressable>
      )),
    },
    simple(t("app.compare.delivery"), (i) => (i.delivery.deliverable ? i.delivery.etaText : t("app.compare.notDeliverable"))),
    simple(t("app.compare.deliveryFee"), (i) => (i.delivery.feePaise === 0 ? t("cart.free") : formatINR(i.delivery.feePaise))),
    simple(t("app.compare.returns"), (i) =>
      i.condition !== "New"
        ? t("returns.secondHandShort", { days: SECOND_HAND_RETURN_DAYS })
        : i.returnWindowDays > 0
          ? t("app.product.dayReturns", { days: i.returnWindowDays })
          : t("app.product.notReturnable"),
    ),
    simple(t("app.compare.countryOfOrigin"), (i) => i.countryOfOrigin),
    ...attrKeys.map((k) => simple(specLabel(k), (i) => i.attrs[k] ?? "—")),
    {
      label: t("app.compare.highlights"),
      raw: text((i) => i.highlights.join("|")),
      values: items.map((i) =>
        i.highlights.length ? (
          <View key={i.id} style={{ gap: 4 }}>
            {i.highlights.map((h) => (
              <Text key={h} variant="caption" tone="ink2">
                • {h}
              </Text>
            ))}
          </View>
        ) : (
          "—"
        ),
      ),
    },
  ];
}

export default function CompareScreen() {
  const t = useT();
  const api = useApi();
  const cart = useCart();
  const compare = useCompare();
  const insets = useSafeAreaInsets();
  const { width: winWidth } = useWindowDimensions();
  const ids = compare.items.map((e) => e.id);

  const { point, ready } = usePlace();
  const query = useQuery({
    queryKey: ["catalog.compare", ids, point],
    queryFn: () => api.catalog.compare({ ids, point }),
    enabled: compare.ready && ready && ids.length > 0,
    placeholderData: (prev) => prev,
  });

  if (!compare.ready) return <Loading label={t("app.compare.loadingList")} />;
  if (ids.length === 0)
    return (
      <EmptyState
        icon={<Scales size={32} color={color.ink3} />}
        title={t("app.compare.emptyTitle")}
        body={t("app.compare.emptyBody")}
        action={<Button title={t("app.compare.browse")} variant="secondary" onPress={() => router.replace("/")} />}
      />
    );
  if (query.isPending) return <Loading label={t("app.compare.loading")} />;
  if (query.isError) return <ErrorState message={errorMessage(query.error)} onRetry={() => query.refetch()} />;

  // Hidden or removed products drop out on the server; keep the order the customer picked.
  const items = ids.map((id) => query.data.items.find((i) => i.id === id)).filter((i): i is CompareItem => Boolean(i));
  if (items.length === 0)
    return (
      <EmptyState
        icon={<Scales size={32} color={color.ink3} />}
        title={t("app.compare.unavailableTitle")}
        body={t("app.compare.unavailableBody")}
        action={<Button title={t("app.compare.clearList")} variant="secondary" onPress={compare.clear} />}
      />
    );

  const rows = buildRows(items, t);
  const colW = Math.max(150, Math.floor((winWidth - gutter * 2) / Math.min(items.length, 2)));
  const tableW = colW * items.length;

  return (
    <ScrollView style={{ flex: 1, backgroundColor: color.canvas }} contentContainerStyle={{ paddingBottom: insets.bottom + s(6) }}>
      <View style={{ paddingHorizontal: gutter, paddingTop: s(3), paddingBottom: s(2), gap: 4 }}>
        <Text variant="h3">
          {t("app.compare.comparing", { count: items.length })}
        </Text>
        <Text variant="caption" tone="ink3">
          {items.length < 2
            ? t("app.compare.addOneMoreSame")
            : query.data.sameCategory
              ? t("app.compare.differMarked", { category: items[0]!.category.name })
              : t("app.compare.differentCategories")}
        </Text>
      </View>

      <ScrollView horizontal showsHorizontalScrollIndicator={items.length > 2} contentContainerStyle={{ paddingHorizontal: gutter }}>
        <View style={{ width: tableW, backgroundColor: color.surface, borderRadius: radius.md, borderWidth: 1, borderColor: color.line, overflow: "hidden" }}>
          {/* Product heads */}
          <View style={{ flexDirection: "row", borderBottomWidth: 1, borderBottomColor: color.line }}>
            {items.map((i, idx) => {
              const inCart = cart.qtyOf(i.defaultVariantId) > 0;
              return (
                <View key={i.id} style={{ width: colW, padding: s(3), gap: s(2), borderLeftWidth: idx === 0 ? 0 : 1, borderLeftColor: color.line }}>
                  <View>
                    <Pressable onPress={() => router.push(`/product/${i.slug}`)} accessibilityRole="link" accessibilityLabel={i.title}>
                      <View style={{ width: "100%", aspectRatio: 1, borderRadius: radius.sm, overflow: "hidden", backgroundColor: color.sunken }}>
                        {i.image ? (
                          <Image source={{ uri: mediaUrl(i.image.key, 400) ?? undefined }} style={{ width: "100%", height: "100%" }} contentFit="cover" accessibilityLabel={i.image.alt} />
                        ) : null}
                      </View>
                    </Pressable>
                    <Pressable
                      onPress={() => compare.remove(i.id)}
                      accessibilityRole="button"
                      accessibilityLabel={t("app.compare.removeItem", { title: i.title })}
                      hitSlop={8}
                      style={{
                        position: "absolute",
                        top: 6,
                        right: 6,
                        width: 28,
                        height: 28,
                        borderRadius: radius.full,
                        alignItems: "center",
                        justifyContent: "center",
                        backgroundColor: color.surface,
                        borderWidth: 1,
                        borderColor: color.line,
                      }}
                    >
                      <X size={14} color={color.ink} weight="bold" />
                    </Pressable>
                  </View>
                  <Pressable onPress={() => router.push(`/product/${i.slug}`)} accessibilityRole="link">
                    <Text variant="label" numberOfLines={2}>
                      {i.title}
                    </Text>
                  </Pressable>
                  {i.condition !== "New" ? <Badge tone="neutral">{t("app.product.secondHand")}</Badge> : null}
                  {!i.inStock ? (
                    <Badge tone="danger">{t("app.product.outOfStock")}</Badge>
                  ) : inCart ? (
                    <Button title={t("app.product.inCart")} size="sm" variant="secondary" onPress={() => router.push("/cart")} />
                  ) : (
                    <Button
                      title={t("app.product.addToCart")}
                      size="sm"
                      onPress={() =>
                        cart.add(
                          {
                            variantId: i.defaultVariantId,
                            productSlug: i.slug,
                            title: i.title,
                            variantLabel: null,
                            imageKey: i.image?.key ?? null,
                            pricePaise: i.pricePaise,
                            mrpPaise: i.mrpPaise,
                            storeName: i.store.name,
                            storeSlug: i.store.slug,
                            // Stock is re-checked by checkout.quote; the compare data only says in/out.
                            maxQty: 10,
                          },
                          1,
                        )
                      }
                    />
                  )}
                </View>
              );
            })}
          </View>

          {/* Attribute rows */}
          {rows.map((r, ri) => {
            const differs = items.length > 1 && new Set(r.raw).size > 1;
            return (
              <View key={r.label} style={{ borderTopWidth: ri === 0 ? 0 : 1, borderTopColor: color.line }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: s(2), paddingHorizontal: s(3), paddingVertical: 6, backgroundColor: color.sunken }}>
                  <Text variant="caption" tone="ink2">
                    {r.label}
                  </Text>
                  {differs ? <Badge tone="info">{t("app.compare.differs")}</Badge> : null}
                </View>
                <View style={{ flexDirection: "row" }}>
                  {r.values.map((v, idx) => (
                    <View key={items[idx]!.id} style={{ width: colW, padding: s(3), borderLeftWidth: idx === 0 ? 0 : 1, borderLeftColor: color.line }}>
                      <Cell>{v}</Cell>
                    </View>
                  ))}
                </View>
              </View>
            );
          })}
        </View>
      </ScrollView>

      <View style={{ paddingHorizontal: gutter, paddingTop: s(4) }}>
        <Button title={t("app.compare.clearList")} variant="ghost" onPress={compare.clear} />
      </View>
    </ScrollView>
  );
}
