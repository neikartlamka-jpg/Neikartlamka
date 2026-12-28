import { useState, type ReactNode } from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter, type Href } from "expo-router";
import { CaretRight } from "phosphor-react-native/src/icons/CaretRight";
import { formatINR } from "@toumun/utils/money";
import {
  Button,
  Card,
  Divider,
  ErrorState,
  KeyValue,
  Loading,
  Notice,
  StatPill,
  Text,
  color,
  gutter,
  s,
} from "@toumun/ui-native";
import { useAuth } from "../../src/lib/auth-context";
import type { SellerPermission } from "@toumun/contracts";
import { TrendCard } from "../../src/components/trend-card";
import { useIsWide } from "../../src/lib/layout";
import { useDisputesWaiting, useSellerHome, useStaffMe } from "../../src/lib/queries";
import { ts } from "@toumun/i18n/seller";

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

export default function Today() {
  const { api } = useAuth();
  const router = useRouter();
  const queryClient = useQueryClient();
  const home = useSellerHome();
  const staff = useStaffMe();
  const wide = useIsWide();
  const can = (p: SellerPermission) => staff.data?.permissions.includes(p) ?? false;
  const disputesWaiting = useDisputesWaiting(can("orders"));
  const [toggleError, setToggleError] = useState<string | null>(null);

  const setOpen = useMutation({
    mutationFn: (isOpen: boolean) => api.seller.setOpen({ isOpen }),
    onMutate: (isOpen) => {
      setToggleError(null);
      const prev = queryClient.getQueryData(["seller", "home"]);
      queryClient.setQueryData(["seller", "home"], (old: typeof home.data) =>
        old ? { ...old, store: { ...old.store, isOpen } } : old,
      );
      return { prev };
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.prev) queryClient.setQueryData(["seller", "home"], ctx.prev);
      setToggleError(ts("seller.home.toggleFailed"));
    },
    onSettled: () => void queryClient.invalidateQueries({ queryKey: ["seller", "home"] }),
  });

  if (home.isPending) return <Loading label={ts("seller.home.loadingDashboard")} />;
  if (home.isError)
    return (
      <ErrorState message={ts("seller.home.loadFailed")} onRetry={() => void home.refetch()} />
    );
  const { seller, store, counts, today, lowStock, totals, bestSellers, attention, rating, daily } =
    home.data;

  // Last 14 days against the 14 before, like the seller website's dashboard (plan 7.1).
  const recent = daily.slice(-14);
  const earlier = daily.slice(0, -14);
  const sales = sum(recent.map((d) => d.salesPaise));
  const salesBefore = sum(earlier.map((d) => d.salesPaise));
  const orders = sum(recent.map((d) => d.orders));
  const ordersBefore = sum(earlier.map((d) => d.orders));
  const aov = orders ? Math.round(sales / orders) : 0;
  const aovBefore = ordersBefore ? Math.round(salesBefore / ordersBefore) : 0;

  // Action items first (phase1plan.md, seller dashboard), only what this role can act on.
  const todo: { text: string; href: Href; urgent?: boolean }[] = [];
  if (can("orders") && counts.new > 0)
    todo.push({
      text: ts("seller.shell.alertNewOrders", { count: counts.new }),
      href: "/(tabs)/orders",
      urgent: true,
    });
  if (can("orders") && disputesWaiting > 0)
    todo.push({
      text: ts("seller.shell.alertDisputes", { count: disputesWaiting }),
      href: "/disputes",
      urgent: true,
    });
  if (can("orders") && counts.ready > 0)
    todo.push({
      text: ts("seller.home.todoWaitingRider", { count: counts.ready }),
      href: "/(tabs)/orders",
    });
  if (can("catalog") && attention.outOfStock > 0)
    todo.push({
      text: ts("seller.home.todoOutOfStock", { count: attention.outOfStock }),
      href: "/stock",
      urgent: true,
    });
  if (can("catalog") && lowStock > 0)
    todo.push({
      text: ts("seller.home.todoLowStock", { count: lowStock }),
      href: "/stock",
    });
  if (can("catalog") && attention.notApproved > 0)
    todo.push({
      text: ts("seller.home.todoNeedChanges", { count: attention.notApproved }),
      href: "/(tabs)/products",
    });
  if (can("catalog") && attention.unansweredReviews > 0)
    todo.push({
      text: ts("seller.home.todoReviewsWaiting", { count: attention.unansweredReviews }),
      href: "/reviews",
    });

  // The nine tiles the client listed, each shown only to roles that may see it.
  const tiles: { label: string; value: string; hint?: string; href?: Href }[] = [];
  if (can("reports"))
    tiles.push({
      label: ts("seller.home.totalSales"),
      value: formatINR(totals.salesPaise),
      href: "/reports",
    });
  tiles.push({
    label: ts("seller.home.todaysOrders"),
    value: String(today.orders),
    hint: can("reports") ? formatINR(today.salesPaise) : undefined,
    href: can("orders") ? "/(tabs)/orders" : undefined,
  });
  if (can("orders"))
    tiles.push({
      label: ts("seller.home.pendingOrders"),
      value: String(totals.pendingOrders),
      hint: ts("seller.home.notDeliveredYet"),
      href: "/(tabs)/orders",
    });
  if (can("catalog")) {
    tiles.push({
      label: ts("seller.home.productsListed"),
      value: String(totals.productsListed),
      href: "/(tabs)/products",
    });
    tiles.push({
      label: ts("seller.home.availableStock"),
      value: String(totals.availableUnits),
      hint: ts("seller.home.unitsFreeToSell"),
      href: "/stock",
    });
  }
  if (can("payouts")) {
    tiles.push({ label: ts("seller.home.totalEarnings"), value: formatINR(totals.earningsPaise) });
    tiles.push({
      label: ts("seller.home.pendingPayout"),
      value: formatINR(totals.pendingPayoutPaise),
      hint: ts("seller.home.paidWeeklyShort"),
    });
    tiles.push({
      label: ts("seller.home.completedPayouts"),
      value: formatINR(totals.completedPayoutPaise),
      href: "/statements",
    });
  }

  return (
    <ScrollView
      contentContainerStyle={styles.body}
      refreshControl={
        <RefreshControl refreshing={home.isFetching} onRefresh={() => void home.refetch()} />
      }
    >
      <View>
        <Text variant="h1">{store.name}</Text>
        <Text tone="ink2">{seller.displayName}</Text>
      </View>

      {can("settings") ? (
        <Card style={styles.openCard}>
          <View style={styles.flex}>
            <Text variant="label">
              {store.isOpen ? ts("seller.home.openForOrders") : ts("seller.shell.closed")}
            </Text>
            <Text variant="caption" tone="ink2">
              {store.isOpen ? ts("seller.home.canOrderNow") : ts("seller.home.cantOrder")}
            </Text>
          </View>
          <Button
            title={store.isOpen ? ts("seller.home.closeShop") : ts("seller.home.openShop")}
            variant={store.isOpen ? "secondary" : "primary"}
            size="sm"
            loading={setOpen.isPending}
            onPress={() => setOpen.mutate(!store.isOpen)}
          />
        </Card>
      ) : null}
      {toggleError ? <Notice tone="danger">{toggleError}</Notice> : null}

      {can("orders") ? (
        <View style={styles.statRow}>
          <StatPill
            label={ts("seller.home.statNew")}
            value={counts.new}
            tone={counts.new > 0 ? "navy" : "neutral"}
          />
          <StatPill label={ts("seller.home.statPreparing")} value={counts.preparing} />
          <StatPill
            label={ts("seller.home.statReady")}
            value={counts.ready}
            tone={counts.ready > 0 ? "warning" : "neutral"}
          />
          <StatPill label={ts("seller.home.stageOut")} value={counts.outForDelivery} />
        </View>
      ) : null}

      <Card style={styles.card}>
        <Text variant="h3">{ts("seller.shell.needsAttention")}</Text>
        {todo.length === 0 ? (
          <Text variant="bodySm" tone="ink2">
            {ts("seller.home.allCaughtUp")}
          </Text>
        ) : (
          todo.map((t, i) => (
            <View key={t.text}>
              {i > 0 ? <Divider /> : null}
              <LinkRow onPress={() => router.push(t.href)}>
                <View style={[styles.dot, t.urgent ? styles.dotUrgent : null]} />
                <Text variant="bodySm" style={styles.flex}>
                  {t.text}
                </Text>
              </LinkRow>
            </View>
          ))
        )}
      </Card>

      <View style={styles.tiles}>
        {tiles.map((t) => (
          <Pressable
            key={t.label}
            disabled={!t.href}
            onPress={() => (t.href ? router.push(t.href) : undefined)}
            accessibilityRole={t.href ? "button" : undefined}
            accessibilityLabel={
              t.hint
                ? ts("seller.home.tileA11yHint", { label: t.label, value: t.value, hint: t.hint })
                : ts("seller.home.tileA11y", { label: t.label, value: t.value })
            }
            style={({ pressed }) => [
              styles.tile,
              wide ? styles.tileWide : null,
              pressed ? styles.pressed : null,
            ]}
          >
            <Text variant="caption" tone="ink2" numberOfLines={1}>
              {t.label}
            </Text>
            <Text variant="h2" tabular numberOfLines={1} adjustsFontSizeToFit>
              {t.value}
            </Text>
            {t.hint ? (
              <Text variant="caption" tone="ink3" numberOfLines={1}>
                {t.hint}
              </Text>
            ) : null}
          </Pressable>
        ))}
      </View>

      {can("reports") ? (
        <View style={styles.card}>
          <Text variant="h3" accessibilityRole="header">
            {ts("seller.home.last14Days")}
          </Text>
          <View style={styles.tiles}>
            <TrendCard
              label={ts("seller.home.colSales")}
              value={formatINR(sales)}
              now={sales}
              before={salesBefore}
              period={ts("seller.home.previous14Days")}
              days={recent.map((d) => ({ date: d.date, value: d.salesPaise }))}
              format={formatINR}
            />
            <TrendCard
              label={ts("seller.nav.orders")}
              value={String(orders)}
              now={orders}
              before={ordersBefore}
              period={ts("seller.home.previous14Days")}
              days={recent.map((d) => ({ date: d.date, value: d.orders }))}
              format={(n) => ts("seller.home.orderCount", { count: n })}
            />
            <TrendCard
              label={ts("seller.home.kpiAov")}
              value={formatINR(aov)}
              now={aov}
              before={aovBefore}
              period={ts("seller.home.previous14Days")}
              format={formatINR}
            />
          </View>
        </View>
      ) : null}

      {can("reports") ? (
        <Card style={styles.card}>
          <View style={styles.row}>
            <Text variant="h3" style={styles.flex}>
              {ts("seller.home.bestSellers")}
            </Text>
            <Button
              title={ts("seller.nav.reports")}
              variant="ghost"
              size="sm"
              onPress={() => router.push("/reports")}
            />
          </View>
          <Text variant="caption" tone="ink3">
            {ts("seller.home.bestSellersHint")}
          </Text>
          {bestSellers.length === 0 ? (
            <Text variant="bodySm" tone="ink2">
              {ts("seller.home.bestSellersEmpty")}
            </Text>
          ) : (
            bestSellers.slice(0, 5).map((b, i) => (
              <View key={b.productId} style={styles.row}>
                <Text variant="bodySm" tone="ink3" tabular style={styles.rank}>
                  {i + 1}
                </Text>
                <Text variant="bodySm" style={styles.flex} numberOfLines={1}>
                  {b.title}
                </Text>
                <Text variant="caption" tone="ink2" tabular>
                  {ts("seller.home.unitsSold", { count: b.units })}
                </Text>
                <Text variant="bodySm" weight="medium" tabular>
                  {formatINR(b.salesPaise)}
                </Text>
              </View>
            ))
          )}
        </Card>
      ) : null}

      {can("catalog") && rating.count > 0 ? (
        <Card style={styles.card}>
          <KeyValue
            label={ts("seller.home.ratingFrom", { count: rating.count })}
            value={ts("seller.home.ratingOutOf5", { rating: rating.average.toFixed(1) })}
          />
        </Card>
      ) : null}
    </ScrollView>
  );
}

function LinkRow({ children, onPress }: { children: ReactNode; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={({ pressed }) => [styles.linkRow, pressed ? styles.pressed : null]}
    >
      {children}
      <CaretRight size={14} color={color.ink3} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  body: { padding: gutter, gap: s(5) },
  flex: { flex: 1 },
  card: { gap: s(2) },
  row: { flexDirection: "row", alignItems: "center", gap: 8 },
  openCard: { flexDirection: "row", alignItems: "center", gap: 12 },
  statRow: { flexDirection: "row", flexWrap: "wrap", gap: s(3) },
  linkRow: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 44 },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: color.control },
  dotUrgent: { backgroundColor: color.navy },
  tiles: { flexDirection: "row", flexWrap: "wrap", gap: s(3) },
  tile: {
    flexGrow: 1,
    flexBasis: "45%",
    backgroundColor: color.surface,
    borderWidth: 1,
    borderColor: color.line,
    borderRadius: 8,
    padding: s(3),
    gap: 2,
  },
  tileWide: { flexBasis: "30%" },
  pressed: { opacity: 0.7 },
  rank: { width: 20 },
});
