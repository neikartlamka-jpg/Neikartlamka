import type { HomeBanner } from "@toumun/contracts";
import { useAppT as useT } from "@toumun/i18n/app";
import { Badge, IconButton, Text, color, gutter, s } from "@toumun/ui-native";
import { Image } from "expo-image";
import { router } from "expo-router";
import { CaretLeft } from "phosphor-react-native/src/icons/CaretLeft";
import { CaretRight } from "phosphor-react-native/src/icons/CaretRight";
import { useRef, useState } from "react";
import {
  AccessibilityInfo,
  Pressable,
  ScrollView,
  View,
  useWindowDimensions,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ScrollViewInstance,
} from "react-native";
import { useReducedMotion } from "react-native-reanimated";
import { adClicked, useAdSlot, useOnScreen } from "../lib/ads";
import { WIDE_MIN } from "../lib/layout";
import { resolveHref } from "../lib/links";
import { mediaUrl } from "../lib/media";

/**
 * Home promotional banners (phase1plan.md Home: "a set the visitor moves through with buttons or swipe,
 * never on a timer"). Swipe pages one banner at a time; the previous / next buttons do the same for
 * people who can't or don't swipe. Paid banners carry a visible "Sponsored" label.
 */
export function BannerSet({ banners }: { banners: HomeBanner[] }) {
  const t = useT();
  const ref = useRef<ScrollViewInstance>(null);
  const reduced = useReducedMotion();
  const win = useWindowDimensions();
  // The measured width once laid out (less than the window beside the tablet rail).
  const [measured, setMeasured] = useState(0);
  const width = measured || win.width;
  const [index, setIndex] = useState(0);
  const count = banners.length;
  const at = Math.min(index, Math.max(count - 1, 0));
  // A paid banner counts a view while it is the page shown and the set is on screen (lib/ads.tsx).
  const { onLayout: adLayout, onScreen } = useOnScreen();
  useAdSlot(onScreen ? [banners[at]?.adId] : []);
  if (count === 0) return null;
  const wide = width >= WIDE_MIN;

  function go(next: number) {
    const i = Math.max(0, Math.min(count - 1, next));
    if (i === at) return;
    ref.current?.scrollTo({ x: i * width, animated: !reduced });
    setIndex(i);
    AccessibilityInfo.announceForAccessibility(
      t("app.home.bannerAnnounce", { at: i + 1, count, title: banners[i]!.title }),
    );
  }

  function settle(e: NativeSyntheticEvent<NativeScrollEvent>) {
    if (width > 0) setIndex(Math.round(e.nativeEvent.contentOffset.x / width));
  }

  return (
    <View
      onLayout={(e) => {
        adLayout(e);
        const w = Math.round(e.nativeEvent.layout.width);
        if (w === measured) return;
        setMeasured(w);
        // Rotation or a new window size: stay on the same banner.
        ref.current?.scrollTo({ x: at * w, animated: false });
      }}
      style={{ gap: s(2) }}
    >
      <ScrollView
        ref={ref}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        scrollEnabled={count > 1}
        onMomentumScrollEnd={settle}
        accessibilityLabel={count > 1 ? t("app.home.bannersA11y", { count }) : undefined}
      >
        {banners.map((b, i) => (
          <Pressable
            key={`${b.href}-${i}`}
            onPress={() => {
              adClicked(b.adId);
              router.push(resolveHref(b.href));
            }}
            accessibilityRole="link"
            accessibilityLabel={[b.title, b.subtitle, b.isSponsored ? t("app.home.sponsored") : null]
              .filter(Boolean)
              .join(". ")}
            accessibilityHint={
              count > 1 ? t("app.home.bannerPosition", { at: i + 1, count }) : undefined
            }
            style={({ pressed }) => ({ width, opacity: pressed ? 0.92 : 1 })}
          >
            <View
              style={{
                width: "100%",
                aspectRatio: wide ? 3 : 16 / 7,
                backgroundColor: color.sunken,
              }}
            >
              {b.image ? (
                <Image
                  source={{ uri: mediaUrl(b.image.key, wide ? 1600 : 800) ?? undefined }}
                  placeholder={b.image.blurhash ? { blurhash: b.image.blurhash } : undefined}
                  style={{ width: "100%", height: "100%" }}
                  contentFit="cover"
                  accessible={false}
                />
              ) : null}
              {b.isSponsored ? (
                <View style={{ position: "absolute", top: s(3), left: gutter }}>
                  <Badge>{t("app.home.sponsored")}</Badge>
                </View>
              ) : null}
            </View>
            <View style={{ paddingHorizontal: gutter, paddingTop: s(2) }}>
              <Text variant="h3" numberOfLines={2}>
                {b.title}
              </Text>
              {b.subtitle ? (
                <Text variant="bodySm" tone="ink2" numberOfLines={2}>
                  {b.subtitle}
                </Text>
              ) : null}
            </View>
          </Pressable>
        ))}
      </ScrollView>

      {count > 1 ? (
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            paddingLeft: gutter,
            paddingRight: gutter - s(2),
          }}
        >
          <View
            style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 6 }}
            accessible
            accessibilityLabel={t("app.home.bannerPosition", { at: at + 1, count })}
            accessibilityLiveRegion="polite"
          >
            {banners.map((b, i) => (
              <View
                key={`${b.href}-dot-${i}`}
                style={{
                  width: i === at ? 16 : 6,
                  height: 6,
                  borderRadius: 3,
                  backgroundColor: i === at ? color.navy : color.line,
                }}
              />
            ))}
          </View>
          <IconButton label={t("app.home.prevBanner")} disabled={at === 0} onPress={() => go(at - 1)}>
            <CaretLeft size={20} color={color.ink} />
          </IconButton>
          <IconButton label={t("app.home.nextBanner")} disabled={at === count - 1} onPress={() => go(at + 1)}>
            <CaretRight size={20} color={color.ink} />
          </IconButton>
        </View>
      ) : null}
    </View>
  );
}
