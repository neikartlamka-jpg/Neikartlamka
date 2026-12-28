import { useEffect, useState } from "react";
import { Pressable, RefreshControl, StyleSheet, View } from "react-native";
import { Barcode } from "phosphor-react-native/src/icons/Barcode";
import { FlashList } from "@shopify/flash-list";
import { useRouter } from "expo-router";
import { Image } from "expo-image";
import { MagnifyingGlass } from "phosphor-react-native/src/icons/MagnifyingGlass";
import { Plus } from "phosphor-react-native/src/icons/Plus";
import { formatINR } from "@toumun/utils/money";
import type { SellerProduct } from "@toumun/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Badge,
  Button,
  Card,
  Chip,
  EmptyState,
  ErrorState,
  Field,
  IconButton,
  Loading,
  Notice,
  Text,
  color,
  gutter,
  radius,
  s,
} from "@toumun/ui-native";
import { BarcodeScanner } from "../../src/components/barcode-scanner";
import { ProductEditor } from "../../src/components/product-editor";
import { statusBadge } from "../../src/components/product-form";
import { mediaUrl } from "../../src/lib/api";
import { useAuth } from "../../src/lib/auth-context";
import { useIsWide } from "../../src/lib/layout";
import { useSellerProducts } from "../../src/lib/queries";
import { ts } from "@toumun/i18n/seller";

const FILTERS = ["all", "low", "out", "hidden"] as const;
const FILTER_LABEL: Record<(typeof FILTERS)[number], string> = {
  all: ts("seller.common.all"),
  low: ts("seller.stock.lowStock"),
  out: ts("seller.stock.outOfStock"),
  hidden: ts("seller.products.statusArchived"),
};

function priceRange(product: SellerProduct): string {
  const prices = product.variants.map((v) => v.pricePaise);
  if (prices.length === 0) return ts("seller.products.noVariants");
  const min = Math.min(...prices);
  const max = Math.max(...prices);
  return min === max
    ? formatINR(min)
    : ts("seller.products.priceRangeDash", { lo: formatINR(min), hi: formatINR(max) });
}

function totalStock(product: SellerProduct): number {
  return product.variants.reduce((n, v) => n + v.onHand, 0);
}

/** Only live and hidden products can be hidden or shown; drafts and products in review can't change. */
const canToggle = (p: SellerProduct) => p.status === "active" || p.status === "archived";

/**
 * Bulk hide/show (SW1): "Select" on the list, tick products, then hide or show them and confirm the count.
 * Shown at the bottom of the screen while products are ticked.
 */
function BulkBar({
  chosen,
  onDone,
  onClear,
}: {
  chosen: SellerProduct[];
  onDone: (message: string) => void;
  onClear: () => void;
}) {
  const { api } = useAuth();
  const queryClient = useQueryClient();
  const [confirm, setConfirm] = useState<"hide" | "show" | null>(null);
  const toHide = chosen.filter((p) => p.status === "active");
  const toShow = chosen.filter((p) => p.status === "archived");
  const change = useMutation({
    mutationFn: (action: "hide" | "show") =>
      api.seller.setProductsVisible({
        productIds: (action === "hide" ? toHide : toShow).map((p) => p.id),
        visible: action === "show",
      }),
    onSuccess: (r, action) => {
      setConfirm(null);
      const main = ts(action === "hide" ? "seller.products.bulkHidden" : "seller.products.bulkShown", {
        count: r.changed,
      });
      onDone(
        r.skipped
          ? `${main} ${ts("seller.products.bulkSkippedShort", { count: r.skipped })}`
          : main,
      );
      void queryClient.invalidateQueries({ queryKey: ["seller"] });
    },
  });
  return (
    <View style={styles.bulk} accessibilityLiveRegion="polite">
      {confirm ? (
        <>
          <Text variant="bodySm">
            {confirm === "hide"
              ? ts("seller.products.confirmHide", { count: toHide.length })
              : ts("seller.products.confirmShow", { count: toShow.length })}
          </Text>
          <View style={styles.bulkRow}>
            <Button
              title={
                confirm === "hide"
                  ? ts("seller.products.yesHide", { count: toHide.length })
                  : ts("seller.products.yesShow", { count: toShow.length })
              }
              size="sm"
              loading={change.isPending}
              onPress={() => change.mutate(confirm)}
              style={styles.flex}
            />
            <Button
              title={ts("seller.common.cancel")}
              size="sm"
              variant="ghost"
              disabled={change.isPending}
              onPress={() => setConfirm(null)}
            />
          </View>
        </>
      ) : (
        <>
          <Text variant="label">
            {ts("seller.products.selectedCount", { count: chosen.length })}
          </Text>
          <View style={styles.bulkRow}>
            <Button
              title={ts("seller.products.hideCount", { count: toHide.length })}
              size="sm"
              variant="secondary"
              disabled={!toHide.length}
              onPress={() => setConfirm("hide")}
              style={styles.flex}
            />
            <Button
              title={ts("seller.products.showCount", { count: toShow.length })}
              size="sm"
              variant="secondary"
              disabled={!toShow.length}
              onPress={() => setConfirm("show")}
              style={styles.flex}
            />
            <Button title={ts("seller.common.clear")} size="sm" variant="ghost" onPress={onClear} />
          </View>
        </>
      )}
      {change.isError ? (
        <Text variant="caption" tone="danger">
          {change.error instanceof Error && change.error.message
            ? change.error.message
            : ts("seller.products.bulkFailed")}
        </Text>
      ) : null}
    </View>
  );
}

/** Draft and not-approved listings can be sent for approval from the list. */
function SubmitButton({ productId }: { productId: string }) {
  const { api } = useAuth();
  const queryClient = useQueryClient();
  const submit = useMutation({
    mutationFn: () => api.seller.submitProduct({ id: productId }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["seller"] }),
  });
  return (
    <View style={styles.submit}>
      <Button
        title={ts("seller.products.sendForApproval")}
        size="sm"
        variant="secondary"
        loading={submit.isPending}
        onPress={() => submit.mutate()}
      />
      {submit.isError ? (
        <Text variant="caption" tone="danger">
          {submit.error instanceof Error && submit.error.message
            ? submit.error.message
            : ts("seller.products.submitFailed")}
        </Text>
      ) : null}
    </View>
  );
}

export default function Products() {
  const router = useRouter();
  const [input, setInput] = useState("");
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>("all");
  const products = useSellerProducts(q, filter);
  const [scanning, setScanning] = useState(false);
  // Tablet: the list on the left, the chosen product's editor on the right (docs/phase1-gaps.md SA8).
  const wide = useIsWide();
  const [selected, setSelected] = useState<string | null>(null);
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [bulkDone, setBulkDone] = useState<string | null>(null);
  const list = products.data ?? [];
  const chosen = list.filter((p) => picked.has(p.id) && canToggle(p));
  const togglePick = (id: string) =>
    setPicked((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const stopSelecting = () => {
    setSelecting(false);
    setPicked(new Set());
  };
  const shownId = wide ? (list.find((p) => p.id === selected)?.id ?? list[0]?.id ?? null) : null;

  useEffect(() => {
    const id = setTimeout(() => setQ(input.trim()), 300);
    return () => clearTimeout(id);
  }, [input]);

  return (
    <View style={styles.root}>
      <View style={styles.head}>
        <View style={styles.searchRow}>
          <Field
            label={ts("seller.products.searchProducts")}
            value={input}
            onChangeText={setInput}
            placeholder={ts("seller.products.nameOrSku")}
            autoCorrect={false}
            containerStyle={styles.flex}
          />
          <IconButton label={ts("seller.products.scanBarcode")} onPress={() => setScanning(true)} style={styles.scan}>
            <Barcode size={22} color={color.white} />
          </IconButton>
        </View>
        <View style={styles.filterRow}>
          <View style={styles.chips}>
            {FILTERS.map((f) => (
              <Chip
                key={f}
                label={FILTER_LABEL[f]}
                selected={filter === f}
                onPress={() => setFilter(f)}
              />
            ))}
          </View>
          <Button
            title={selecting ? ts("seller.common.done") : ts("seller.products.select")}
            size="sm"
            variant="ghost"
            accessibilityLabel={
              selecting
                ? ts("seller.products.stopSelecting")
                : ts("seller.products.selectToHideShow")
            }
            onPress={() => {
              setBulkDone(null);
              if (selecting) stopSelecting();
              else setSelecting(true);
            }}
          />
          <IconButton
            label={ts("seller.products.addProduct")}
            onPress={() => router.push("/product/new")}
            style={styles.add}
          >
            <Plus size={20} color={color.white} weight="bold" />
          </IconButton>
        </View>
      </View>

      {bulkDone ? (
        <View style={styles.doneNotice}>
          <Notice tone="success">{bulkDone}</Notice>
        </View>
      ) : null}

      {products.isPending ? (
        <Loading label={ts("seller.products.loadingProducts")} />
      ) : products.isError ? (
        <ErrorState message={ts("seller.products.loadListFailed")} onRetry={() => void products.refetch()} />
      ) : products.data.length === 0 ? (
        <EmptyState
          icon={<MagnifyingGlass size={32} color={color.ink3} />}
          title={ts("seller.products.noneFound")}
          body={q ? ts("seller.products.tryDifferentSearch") : ts("seller.products.addFirstToSell")}
        />
      ) : (
        <View style={wide ? styles.split : styles.root}>
          <View style={wide ? styles.listPane : styles.root}>
            <FlashList
              data={products.data}
              extraData={{ selecting, picked }}
              keyExtractor={(p) => p.id}
              contentContainerStyle={styles.list}
              refreshControl={
                <RefreshControl
                  refreshing={products.isFetching}
                  onRefresh={() => void products.refetch()}
                />
              }
              ItemSeparatorComponent={() => <View style={styles.gap} />}
              renderItem={({ item: product }) => {
                const stock = totalStock(product);
                const badge = statusBadge(product.status);
                const canSubmit = product.status === "draft" || product.status === "rejected";
                const ticked = picked.has(product.id) && canToggle(product);
                if (selecting)
                  return (
                    <Pressable
                      accessibilityRole="checkbox"
                      accessibilityLabel={
                        canToggle(product)
                          ? product.title
                          : ts("seller.products.cantToggleTitleApp", { title: product.title })
                      }
                      accessibilityState={{ checked: ticked, disabled: !canToggle(product) }}
                      disabled={!canToggle(product)}
                      onPress={() => togglePick(product.id)}
                    >
                      <Card
                        style={[
                          styles.card,
                          ticked ? styles.cardOn : null,
                          !canToggle(product) ? styles.cardOff : null,
                        ]}
                      >
                        <View style={[styles.box, ticked ? styles.boxOn : null]}>
                          {ticked ? <Text style={styles.tick}>✓</Text> : null}
                        </View>
                        <View style={styles.flex}>
                          <Text variant="label" numberOfLines={1}>
                            {product.title}
                          </Text>
                          <View style={styles.badgeRow}>
                            <Badge tone={badge.tone}>{badge.label}</Badge>
                            <Text variant="caption" tone="ink3">
                              {priceRange(product)}
                            </Text>
                          </View>
                        </View>
                      </Card>
                    </Pressable>
                  );
                return (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() =>
                      wide
                        ? setSelected(product.id)
                        : router.push({ pathname: "/product/[id]", params: { id: product.id } })
                    }
                    accessibilityState={wide ? { selected: shownId === product.id } : undefined}
                  >
                    <Card style={[styles.card, shownId === product.id ? styles.cardOn : null]}>
                      <View style={styles.thumb}>
                        {product.imageKey ? (
                          <Image
                            source={{ uri: mediaUrl(product.imageKey) }}
                            style={styles.image}
                            contentFit="cover"
                          />
                        ) : null}
                      </View>
                      <View style={styles.flex}>
                        <Text variant="label" numberOfLines={1}>
                          {product.title}
                        </Text>
                        <Text variant="caption" tone="ink3" numberOfLines={1}>
                          {product.category}
                        </Text>
                        <View style={styles.badgeRow}>
                          <Text variant="bodySm" weight="medium" tabular>
                            {priceRange(product)}
                          </Text>
                          <Badge tone={badge.tone}>{badge.label}</Badge>
                          <Badge tone={stock === 0 ? "danger" : stock < 5 ? "warning" : "neutral"}>
                            {stock === 0
                              ? ts("seller.stock.outOfStock")
                              : ts("seller.products.inStockCount", { count: stock })}
                          </Badge>
                        </View>
                        {canSubmit ? <SubmitButton productId={product.id} /> : null}
                      </View>
                    </Card>
                  </Pressable>
                );
              }}
            />
          </View>
          {wide && shownId ? (
            <View style={styles.detailPane}>
              <ProductEditor key={shownId} id={shownId} onDeleted={() => setSelected(null)} />
            </View>
          ) : null}
        </View>
      )}

      {selecting && chosen.length ? (
        <BulkBar
          chosen={chosen}
          onClear={() => setPicked(new Set())}
          onDone={(message) => {
            setBulkDone(message);
            stopSelecting();
          }}
        />
      ) : null}

      <BarcodeScanner
        visible={scanning}
        onClose={() => setScanning(false)}
        onScanned={(code) => {
          // Barcodes match the SKU the seller gave each size or colour.
          setScanning(false);
          setFilter("all");
          setInput(code);
          setQ(code);
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  head: { padding: gutter, gap: s(3) },
  filterRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  searchRow: { flexDirection: "row", alignItems: "flex-end", gap: 8 },
  scan: { backgroundColor: color.navy, marginBottom: 2 },
  split: { flex: 1, flexDirection: "row" },
  listPane: { width: 380, borderRightWidth: 1, borderRightColor: color.line },
  detailPane: { flex: 1 },
  cardOn: { borderColor: color.navy },
  chips: { flex: 1, flexDirection: "row", flexWrap: "wrap", gap: 8 },
  add: { backgroundColor: color.navy },
  list: { paddingHorizontal: gutter, paddingBottom: gutter },
  gap: { height: s(3) },
  card: { flexDirection: "row", gap: 12, alignItems: "center" },
  flex: { flex: 1 },
  thumb: {
    width: 56,
    height: 56,
    borderRadius: 8,
    backgroundColor: color.sunken,
    overflow: "hidden",
  },
  image: { width: "100%", height: "100%" },
  submit: { marginTop: 8, gap: 4, alignItems: "flex-start" },
  cardOff: { opacity: 0.5 },
  box: {
    width: 22,
    height: 22,
    borderRadius: radius.sm,
    borderWidth: 1.5,
    borderColor: color.ink3,
    alignItems: "center",
    justifyContent: "center",
  },
  boxOn: { backgroundColor: color.navy, borderColor: color.navy },
  tick: { color: color.white, fontSize: 14, lineHeight: 16 },
  bulk: {
    gap: s(2),
    padding: gutter,
    borderTopWidth: 1,
    borderTopColor: color.line,
    backgroundColor: color.surface,
  },
  bulkRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  doneNotice: { paddingHorizontal: gutter, paddingBottom: s(2) },
  badgeRow: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 4, flexWrap: "wrap" },
});
