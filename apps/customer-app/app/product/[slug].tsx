import { OfflineBanner } from "../../src/components/offline-banner";
import { useQuery } from "@tanstack/react-query";
import { formatDay } from "@toumun/utils/date";
import { type ProductDetail } from "@toumun/contracts";
import { SECOND_HAND_RETURN_DAYS, arrivalText } from "@toumun/domain";
import { formatINR } from "@toumun/utils/money";
import { whatsappLink } from "@toumun/utils/phone";
import { specLabel, uniqueSpecs } from "@toumun/utils/spec-labels";
import {
  Badge,
  Button,
  Card,
  Chip,
  Divider,
  ErrorState,
  KeyValue,
  Loading,
  Price,
  SectionTitle,
  Stepper,
  Text,
  color,
  gutter,
  haptic,
  s,
} from "@toumun/ui-native";
import { FlashList } from "@shopify/flash-list";
import { Image } from "expo-image";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { ArrowCounterClockwise } from "phosphor-react-native/src/icons/ArrowCounterClockwise";
import { Check } from "phosphor-react-native/src/icons/Check";
import { Scales } from "phosphor-react-native/src/icons/Scales";
import { SealCheck } from "phosphor-react-native/src/icons/SealCheck";
import { SealWarning } from "phosphor-react-native/src/icons/SealWarning";
import { ShareNetwork } from "phosphor-react-native/src/icons/ShareNetwork";
import { Star } from "phosphor-react-native/src/icons/Star";
import { Storefront } from "phosphor-react-native/src/icons/Storefront";
import { Tag } from "phosphor-react-native/src/icons/Tag";
import { Truck } from "phosphor-react-native/src/icons/Truck";
import { WhatsappLogo } from "phosphor-react-native/src/icons/WhatsappLogo";
import { useEffect, useMemo, useState } from "react";
import { Linking, Pressable, ScrollView, Share, View, useWindowDimensions } from "react-native";
import { CompareBar } from "../../src/components/compare-bar";
import { ProductRail } from "../../src/components/product-rail";
import { RecentlyViewed } from "../../src/components/recently-viewed";
import { ReportReviewSheet } from "../../src/components/report-review-sheet";
import { StockAlertButtons } from "../../src/components/stock-alert-buttons";
import { WishlistHeart } from "../../src/components/wishlist-heart";
import { useAuth } from "../../src/lib/auth-context";
import { useCart } from "../../src/lib/cart";
import { useCompare } from "../../src/lib/compare";
import { recordView } from "../../src/lib/history";
import { useApi } from "../../src/lib/api";
import { errorMessage } from "../../src/lib/errors";
import { openLegal } from "../../src/lib/legal";
import { SITE_URL } from "../../src/lib/links";
import { mediaUrl } from "../../src/lib/media";
import { usePlace } from "../../src/lib/place";
import { ReviewPhotoStrip } from "../../src/components/review-photos";
import type { AppTranslate as Translate } from "@toumun/i18n/app";
import { useAppT as useT } from "@toumun/i18n/app";

/** Same wording as the website: "Arrives in 30–40 min", "Arrives tomorrow, 8–9 am", "Made to order: ready in 12 days…". */
const arrival = arrivalText;

/**
 * "Product details" rows, the website's list (p/[slug]/page.tsx): brand, specifications, country of
 * origin, the Legal Metrology record (manufacturer / packer, net quantity, best before, consumer care…),
 * HSN code and GST. Keys read as people say them ("bestBefore" → "Best before").
 */
function productSpecs(p: ProductDetail, t: Translate): [string, string][] {
  return uniqueSpecs([
    ...(p.brand ? [[t("app.compare.brand"), p.brand] as [string, string]] : []),
    ...Object.entries(p.attrs).map(([k, v]) => [specLabel(k), String(v)] as [string, string]),
    [t("app.compare.countryOfOrigin"), p.countryOfOrigin],
    ...Object.entries(p.legal)
      .filter(([, v]) => v.trim() !== "")
      .map(([k, v]) => [specLabel(k), v] as [string, string]),
    ...(p.hsnCode ? [[t("app.product.hsnCode"), p.hsnCode] as [string, string]] : []),
    ["GST", t("app.product.gstIncluded", { rate: p.gstRateBps / 100 })],
  ]);
}

export default function ProductScreen() {
  const t = useT();
  const { slug } = useLocalSearchParams<{ slug: string }>();
  const api = useApi();
  const cart = useCart();
  const compare = useCompare();
  const { width: winWidth } = useWindowDimensions();
  const [imageIndex, setImageIndex] = useState(0);
  const [reporting, setReporting] = useState<{ id: string; authorName: string } | null>(null);

  const { me, loading: authLoading } = useAuth();
  // The delivery line is for the browsing locality: the one picked in the "Deliver to" chip, else the
  // default saved address (shops can deliver by radius, pincode or locality).
  const { place, point, ready: placeReady, openPicker } = usePlace();
  const query = useQuery({
    queryKey: ["catalog.product", slug, point],
    queryFn: () => api.catalog.product({ slug, point }),
    enabled: Boolean(slug) && placeReady,
  });
  const productId = query.data?.id;

  // Adds the product to "Recently viewed" (account when signed in, this phone otherwise).
  useEffect(() => {
    if (productId && !authLoading) void recordView(api, Boolean(me), productId);
  }, [api, productId, me, authLoading]);

  const firstVariantOptions = query.data?.variants[0]?.options;
  const [selected, setSelected] = useState<Record<string, string>>(firstVariantOptions ?? {});

  const variant = useMemo(() => {
    const data = query.data;
    if (!data) return undefined;
    const exact = data.variants.find((v) =>
      Object.entries(selected).every(([k, val]) => v.options[k] === val),
    );
    return exact ?? data.variants[0];
  }, [query.data, selected]);

  if (query.isPending) return <Loading label={t("app.product.loading")} />;
  if (!query.data)
    return <ErrorState message={errorMessage(query.error)} onRetry={() => query.refetch()} />;
  const data = query.data;
  if (!variant) return <ErrorState message={t("app.product.noOptions")} />;

  const qty = cart.qtyOf(variant.id);
  const maxQty = Math.max(0, variant.available);
  const inCompare = compare.has(data.id);
  const out = variant.available <= 0;
  const shopName = data.store.isPlatformOwned ? "NEIKart" : data.store.name;
  // A product appears once per screen: "More from this shop" owns the shop's items.
  const fromStoreIds = new Set(data.fromStore.map((x) => x.id));
  const related = data.related.filter((x) => !fromStoreIds.has(x.id) && x.id !== data.id);

  const addToCart = () => {
    cart.add(
      {
        variantId: variant.id,
        productSlug: data.slug,
        title: data.title,
        variantLabel: Object.values(variant.options).join(" · ") || null,
        imageKey: data.images[0]?.key ?? null,
        pricePaise: variant.pricePaise,
        mrpPaise: variant.mrpPaise,
        storeName: data.store.name,
        storeSlug: data.store.slug,
        maxQty,
      },
      1,
    );
    haptic.tap();
  };

  const share = () => {
    const url = `${SITE_URL}/p/${data.slug}`;
    void Share.share({ message: t("app.product.shareMessage", { title: data.title, url }), url, title: data.title }).catch(
      () => undefined,
    );
  };

  return (
    <View style={{ flex: 1, backgroundColor: color.canvas }}>
      <ScrollView
        style={{ flex: 1, backgroundColor: color.canvas }}
        contentContainerStyle={{ paddingBottom: s(10) }}
      >
        <Stack.Screen
          options={{
            title: data.title.length > 24 ? `${data.title.slice(0, 24)}…` : data.title,
            headerRight: () => (
              <View style={{ flexDirection: "row", alignItems: "center", gap: s(2) }}>
                <WishlistHeart
                  productId={data.id}
                  title={data.title}
                  returnTo={`/product/${data.slug}`}
                  variant="plain"
                  size={22}
                />
                <Pressable
                  onPress={share}
                  accessibilityRole="button"
                  accessibilityLabel={t("app.product.share")}
                  hitSlop={10}
                  style={{ padding: 4 }}
                >
                  <ShareNetwork size={22} color={color.ink} />
                </Pressable>
              </View>
            ),
          }}
        />
        <OfflineBanner
          message={t("app.product.offline")}
          style={{ marginHorizontal: gutter, marginVertical: s(2) }}
        />

        <View>
          <FlashList
            data={data.images}
            keyExtractor={(img) => img.key}
            horizontal
            pagingEnabled
            showsHorizontalScrollIndicator={false}
            onMomentumScrollEnd={(e) =>
              setImageIndex(Math.round(e.nativeEvent.contentOffset.x / winWidth))
            }
            renderItem={({ item }) => (
              <View style={{ width: winWidth, aspectRatio: 1, backgroundColor: color.sunken }}>
                <Image
                  source={{ uri: mediaUrl(item.key, 1600) ?? undefined }}
                  placeholder={item.blurhash ? { blurhash: item.blurhash } : undefined}
                  placeholderContentFit="cover"
                  transition={item.blurhash ? 150 : 0}
                  style={{ width: "100%", height: "100%" }}
                  contentFit="cover"
                  accessibilityLabel={item.alt}
                />
              </View>
            )}
            ListEmptyComponent={
              <View style={{ width: winWidth, aspectRatio: 1, backgroundColor: color.sunken }} />
            }
          />
          {data.images.length > 1 ? (
            <View
              style={{ flexDirection: "row", justifyContent: "center", gap: 6, marginTop: s(2) }}
            >
              {data.images.map((img, i) => (
                <View
                  key={img.key}
                  style={{
                    width: 6,
                    height: 6,
                    borderRadius: 3,
                    backgroundColor: i === imageIndex ? color.navy : color.line,
                  }}
                />
              ))}
            </View>
          ) : null}
        </View>

        <View style={{ paddingHorizontal: gutter, paddingTop: s(4), gap: s(2) }}>
          {data.secondHand ? (
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: s(2) }}>
              <Badge tone="neutral" icon={<Tag size={12} color={color.ink} />}>
                {t("app.product.secondHandCondition", { condition: t(`condition.${data.secondHand.condition}`) })}
              </Badge>
            </View>
          ) : null}
          {data.brand ? (
            <Text variant="caption" tone="ink3">
              {data.brand}
            </Text>
          ) : null}
          <Text variant="h2">{data.title}</Text>
          {data.ratingCount > 0 ? (
            <Pressable
              style={{ flexDirection: "row", alignItems: "center", gap: 6 }}
              accessibilityRole="text"
            >
              <Star size={16} color={color.warning} weight="fill" />
              <Text variant="bodySm" weight="medium">
                {data.ratingAvg.toFixed(1)}
              </Text>
              <Text variant="bodySm" tone="ink3">
                {t("app.product.ratingsSold", { count: data.ratingCount, sold: data.soldCount })}
              </Text>
            </Pressable>
          ) : null}
          {/* Second-hand items never show a struck-through MRP or discount (phase1plan.md 9.11). */}
          <Price
            pricePaise={variant.pricePaise}
            mrpPaise={data.secondHand ? variant.pricePaise : variant.mrpPaise}
            size="lg"
          />
          {variant.offer ? (
            <Text variant="caption" tone="success">
              {t("app.product.offer", {
                offer: variant.offer.title,
                price: formatINR(variant.offer.unitPriceBeforePaise),
                date: formatDay(variant.offer.endsAt),
              })}
            </Text>
          ) : null}
          {!data.secondHand && variant.mrpPaise > variant.pricePaise ? (
            <Text variant="caption" tone="ink3">
              {t("app.product.lowest30d", { price: formatINR(variant.lowest30dPaise) })}
            </Text>
          ) : null}

          <View
            style={{
              flexDirection: "row",
              alignItems: "flex-start",
              gap: s(2),
              backgroundColor: color.sunken,
              borderRadius: 8,
              paddingHorizontal: s(3),
              paddingVertical: s(2),
            }}
          >
            <Truck size={20} color={color.navy} />
            <View style={{ flex: 1 }}>
              <Text variant="label">
                {data.delivery.deliverable
                  ? arrival(data.delivery.etaText)
                  : t("app.product.notDelivered")}
              </Text>
              {data.delivery.deliverable ? (
                <Text variant="caption" tone="ink2">
                  {data.delivery.feePaise === 0
                    ? t("app.product.freeDelivery")
                    : data.delivery.freeAbovePaise
                      ? t("app.product.deliveryFeeFreeOver", {
                          fee: formatINR(data.delivery.feePaise),
                          threshold: formatINR(data.delivery.freeAbovePaise),
                        })
                      : t("app.product.deliveryFee", { fee: formatINR(data.delivery.feePaise) })}
                </Text>
              ) : null}
              <Pressable
                onPress={openPicker}
                accessibilityRole="button"
                accessibilityLabel={t("app.product.deliveringTo", { place: place.label, pincode: place.pincode })}
                hitSlop={{ top: 8, bottom: 8 }}
                style={{ minHeight: 32, justifyContent: "center" }}
              >
                <Text variant="caption" tone="ink3">
                  {t("app.product.toPlace", { place: place.label, pincode: place.pincode })}
                  <Text variant="caption" weight="semibold" style={{ color: color.navy }}>
                    {t("app.product.change")}
                  </Text>
                </Text>
              </Pressable>
            </View>
          </View>

          {data.optionAxes.map((axis) => (
            <View key={axis.name} style={{ gap: s(1) }}>
              <Text variant="label">{axis.name}</Text>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: s(2) }}>
                {axis.values.map((val) => (
                  <Chip
                    key={val}
                    label={val}
                    selected={selected[axis.name] === val}
                    onPress={() => setSelected((prev) => ({ ...prev, [axis.name]: val }))}
                  />
                ))}
              </View>
            </View>
          ))}

          <Text variant="bodySm" tone={out ? "danger" : "ink2"} accessibilityLiveRegion="polite">
            {out
              ? t("app.product.outInOption")
              : variant.available <= 5
                ? t("app.product.onlyLeft", { count: variant.available, shop: data.store.name })
                : t("app.product.inStockAt", { shop: data.store.name })}
          </Text>
          {out ? (
            <Badge tone="danger">{t("app.product.outOfStock")}</Badge>
          ) : (
            <View style={{ flexDirection: "row", gap: s(3), alignItems: "center" }}>
              <View style={{ flex: 1 }}>
                {qty > 0 ? (
                  <Stepper
                    value={qty}
                    max={Math.min(maxQty, 10)}
                    itemName={data.title}
                    onChange={(n) => cart.setQty(variant.id, n)}
                  />
                ) : (
                  <Button title={t("app.product.addToCart")} variant="secondary" full onPress={addToCart} />
                )}
              </View>
              <View style={{ flex: 1 }}>
                <Button
                  title={t("app.product.buyNow")}
                  full
                  onPress={() => {
                    if (qty === 0) addToCart();
                    router.push("/(tabs)/cart");
                  }}
                />
              </View>
            </View>
          )}
          <StockAlertButtons
            productId={data.id}
            variantId={variant.id}
            outOfStock={variant.available <= 0}
            returnTo={`/product/${data.slug}`}
          />
          <Button
            title={inCompare ? t("app.product.addedToCompare") : t("app.product.compare")}
            variant="secondary"
            icon={
              inCompare ? (
                <Check size={16} color={color.navy} weight="bold" />
              ) : (
                <Scales size={16} color={color.ink} />
              )
            }
            accessibilityState={{ selected: inCompare }}
            onPress={() =>
              compare.toggle({
                id: data.id,
                slug: data.slug,
                title: data.title,
                imageKey: data.images[0]?.key ?? null,
                categoryPath: data.category.path,
                categoryName: data.category.name,
              })
            }
          />
        </View>

        <Divider style={{ marginVertical: s(4) }} />

        <View style={{ paddingHorizontal: gutter, gap: s(3) }}>
          <ReturnsNote data={data} />
          <SoldBy data={data} shopName={shopName} />
        </View>

        <Divider style={{ marginVertical: s(4) }} />

        {data.secondHand ? (
          <>
            <View style={{ paddingHorizontal: gutter }}>
              <SecondHandCard secondHand={data.secondHand} />
            </View>
            <Divider style={{ marginVertical: s(4) }} />
          </>
        ) : null}

        <View style={{ paddingHorizontal: gutter, gap: s(3) }}>
          <SectionTitle title={t("app.product.about")} />
          <Text variant="bodySm" tone="ink2">
            {data.description}
          </Text>
          {data.highlights.length > 0 ? (
            <View style={{ gap: 4 }}>
              {data.highlights.map((h) => (
                <Text key={h} variant="bodySm" tone="ink2">
                  • {h}
                </Text>
              ))}
            </View>
          ) : null}
        </View>

        <Divider style={{ marginVertical: s(4) }} />

        <View style={{ paddingHorizontal: gutter, gap: s(1) }}>
          <SectionTitle title={t("app.product.details")} />
          {/* Same rows and order as the website: brand, specifications, then the Legal Metrology
              declarations (country of origin, manufacturer or packer, net quantity, best before,
              consumer care), HSN and GST. */}
          {productSpecs(data, t).map(([label, value], i) => (
            <KeyValue key={`${label}-${i}`} label={label} value={value} />
          ))}
          <KeyValue
            label={t("app.product.returnWindow")}
            value={
              data.secondHand
                ? t("returns.secondHandShort", { days: SECOND_HAND_RETURN_DAYS })
                : data.category.returnWindowDays === 0
                  ? t("app.product.notReturnable")
                  : t("app.product.days", { count: data.category.returnWindowDays })
            }
          />
        </View>

        {data.reviews.length > 0 ? (
          <>
            <Divider style={{ marginVertical: s(4) }} />
            <View style={{ paddingHorizontal: gutter, gap: s(3) }}>
              <SectionTitle title={t("app.product.reviewsCount", { count: data.ratingCount })} />
              <View style={{ gap: 4 }}>
                {[5, 4, 3, 2, 1].map((star) => (
                  <View
                    key={star}
                    style={{ flexDirection: "row", alignItems: "center", gap: s(2) }}
                  >
                    <Text variant="caption" tone="ink3" style={{ width: 36 }}>{`${star}★`}</Text>
                    <View
                      style={{
                        flex: 1,
                        height: 6,
                        backgroundColor: color.sunken,
                        borderRadius: 3,
                        overflow: "hidden",
                      }}
                    >
                      <View
                        style={{
                          width: `${data.ratingCount > 0 ? ((data.ratingBreakdown[star - 1] ?? 0) / data.ratingCount) * 100 : 0}%`,
                          height: "100%",
                          backgroundColor: color.navy,
                        }}
                      />
                    </View>
                    <Text variant="caption" tone="ink3" style={{ width: 28, textAlign: "right" }}>
                      {data.ratingBreakdown[star - 1] ?? 0}
                    </Text>
                  </View>
                ))}
              </View>
              {data.reviews.map((r) => (
                <Card key={r.id} style={{ gap: 6 }}>
                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      flexWrap: "wrap",
                      gap: s(2),
                    }}
                  >
                    <Text variant="label">{r.authorName}</Text>
                    <Badge tone="warning">{`${r.rating}★`}</Badge>
                    {r.verified ? (
                      <Badge
                        tone="success"
                        icon={<SealCheck size={12} color={color.success} weight="fill" />}
                      >
                        {t("app.product.verifiedPurchase")}
                      </Badge>
                    ) : null}
                  </View>
                  {r.body ? (
                    <Text variant="bodySm" tone="ink2">
                      {r.body}
                    </Text>
                  ) : null}
                  <ReviewPhotoStrip ids={r.photos} author={r.authorName} />
                  {r.sellerReply ? (
                    <View
                      style={{
                        backgroundColor: color.sunken,
                        borderRadius: 8,
                        padding: s(2),
                        gap: 2,
                      }}
                    >
                      <Text variant="caption" weight="medium">
                        {t("app.product.sellerReply")}
                      </Text>
                      <Text variant="caption" tone="ink2">
                        {r.sellerReply}
                      </Text>
                    </View>
                  ) : null}
                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "space-between",
                    }}
                  >
                    <Text variant="caption" tone="ink3">
                      {formatDay(r.createdAt)}
                      {r.edited ? t("app.product.edited") : ""}
                    </Text>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={t("app.product.reportReviewBy", { name: r.authorName })}
                      hitSlop={10}
                      onPress={() => {
                        if (!me) {
                          router.push({
                            pathname: "/(auth)/sign-in",
                            params: { next: `/product/${data.slug}` },
                          });
                          return;
                        }
                        setReporting({ id: r.id, authorName: r.authorName });
                      }}
                    >
                      <Text variant="caption" tone="ink2">
                        {t("app.product.report")}
                      </Text>
                    </Pressable>
                  </View>
                </Card>
              ))}
            </View>
          </>
        ) : null}

        {related.length > 0 ? (
          <>
            <Divider style={{ marginVertical: s(4) }} />
            <ProductRail
              title={t("app.product.recommended")}
              items={related}
              href={data.breadcrumbs.at(-1)?.href}
            />
          </>
        ) : null}

        {data.fromStore.length > 0 ? (
          <>
            <Divider style={{ marginVertical: s(4) }} />
            <ProductRail
              title={t("app.product.moreFrom", { shop: shopName })}
              items={data.fromStore}
              href={`/s/${data.store.slug}`}
            />
          </>
        ) : null}

        <View style={{ marginTop: s(4) }}>
          <RecentlyViewed excludeId={data.id} />
        </View>
      </ScrollView>
      <CompareBar />
      {reporting ? (
        <ReportReviewSheet
          key={reporting.id}
          reviewId={reporting.id}
          authorName={reporting.authorName}
          onClose={() => setReporting(null)}
        />
      ) : null}
    </View>
  );
}

/** Returns and payment, as the website says them (with the policy one tap away). */
function ReturnsNote({ data }: { data: ProductDetail }) {
  const t = useT();
  const days = data.secondHand ? 0 : data.category.returnWindowDays;
  return (
    <View style={{ flexDirection: "row", gap: s(2) }}>
      <ArrowCounterClockwise size={20} color={color.navy} />
      <View style={{ flex: 1, gap: 2 }}>
        <Text variant="bodySm" tone="ink2">
          {data.secondHand ? (
            <Text variant="bodySm" weight="semibold">
              {t("app.product.secondHandLead")}{" "}
            </Text>
          ) : days > 0 ? (
            <Text variant="bodySm" weight="semibold">
              {t("app.product.dayReturnsLead", { days })}{" "}
            </Text>
          ) : (
            <Text variant="bodySm" weight="semibold">
              {t("app.product.notReturnableLead")}{" "}
            </Text>
          )}
          {data.secondHand
            ? t("returns.secondHandRule", { days: SECOND_HAND_RETURN_DAYS })
            : days > 0
              ? t("app.product.riderCollects")
              : t("app.product.replacementIfDamaged")}
        </Text>
        <Pressable
          onPress={() => openLegal("returns")}
          accessibilityRole="link"
          hitSlop={8}
          style={{ alignSelf: "flex-start" }}
        >
          <Text
            variant="bodySm"
            weight="medium"
            style={{ color: color.navy, textDecorationLine: "underline" }}
          >
            {t("app.product.returnPolicy")}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

/** "Sold by": the shop, WhatsApp, and the seller's legal identity (Consumer Protection (E-Commerce) Rules). */
function SoldBy({ data, shopName }: { data: ProductDetail; shopName: string }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const store = data.store;
  const wa = store.whatsappPhone
    ? whatsappLink(
        store.whatsappPhone,
        t("app.product.whatsappMessage", { shop: store.name, title: data.title }),
      )
    : null;
  return (
    <Card style={{ gap: s(3) }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: s(3) }}>
        <Storefront size={28} color={color.navy} />
        <View style={{ flex: 1, gap: 2 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
            <Text variant="caption" tone="ink3">
              {t("app.product.soldByDot")}
            </Text>
            <SealCheck size={12} color={color.success} weight="fill" />
            <Text variant="caption" tone="success">
              {t("app.product.verifiedShop")}
            </Text>
          </View>
          <Text variant="label">{shopName}</Text>
          <Text variant="caption" tone="ink3">
            {store.ratingCount > 0
              ? `${store.ratingAvg.toFixed(1)}★ (${store.ratingCount}) · `
              : ""}
            {store.locality}
          </Text>
        </View>
        <Button
          title={t("app.product.visit")}
          variant="secondary"
          size="sm"
          accessibilityLabel={t("app.product.visitShop", { shop: store.name })}
          onPress={() => router.push(`/shop/${store.slug}`)}
        />
      </View>
      {wa ? (
        <Button
          title={t("app.product.askWhatsapp")}
          variant="secondary"
          icon={<WhatsappLogo size={18} color={color.ink} />}
          onPress={() => void Linking.openURL(wa).catch(() => undefined)}
        />
      ) : null}
      <Pressable
        onPress={() => setOpen((v) => !v)}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        style={{
          minHeight: 40,
          justifyContent: "center",
          borderTopWidth: 1,
          borderTopColor: color.line,
        }}
      >
        <Text variant="caption" tone="ink2" weight="medium">
          {open ? t("app.product.hideSellerDetails") : t("app.product.sellerDetails")}
        </Text>
      </Pressable>
      {open ? (
        <View style={{ gap: 2 }}>
          <KeyValue label={t("app.product.seller")} value={store.sellerLegalName} />
          <KeyValue label={t("app.product.address")} value={store.address} />
          {store.gstin ? <KeyValue label="GSTIN" value={store.gstin} /> : null}
          {store.msmeNo ? <KeyValue label="Udyam (MSME)" value={store.msmeNo} /> : null}
        </View>
      ) : null}
    </Card>
  );
}

/** Used item: condition, the seller's note, and the "sold as seen" rule (phase1plan.md 9.11). */
function SecondHandCard({ secondHand }: { secondHand: NonNullable<ProductDetail["secondHand"]> }) {
  const t = useT();
  return (
    <Card style={{ gap: s(2) }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: s(2) }}>
        <SealWarning size={20} color={color.ink} />
        <Text
          variant="h3"
          style={{ flex: 1 }}
        >
          {t("app.product.usedItem", { condition: t(`condition.${secondHand.condition}`) })}
        </Text>
      </View>
      {secondHand.conditionNote ? (
        <Text variant="bodySm" tone="ink2">
          {secondHand.conditionNote}
        </Text>
      ) : null}
      <View style={{ gap: 2 }}>
        {secondHand.priceWhenNewPaise ? (
          <KeyValue label={t("app.product.priceWhenNew")} value={formatINR(secondHand.priceWhenNewPaise)} />
        ) : null}
        <KeyValue
          label={t("app.product.billAndBox")}
          value={secondHand.hasBillAndBox ? t("app.product.included") : t("app.product.notIncluded")}
        />
      </View>
      <Text variant="caption" tone="ink3">
        {`${t("returns.secondHandRule", { days: SECOND_HAND_RETURN_DAYS })} ${t("app.product.checkPhotos")}`}
      </Text>
    </Card>
  );
}
