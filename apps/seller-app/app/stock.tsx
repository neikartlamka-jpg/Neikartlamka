import { useState } from "react";
import { Pressable, RefreshControl, StyleSheet, View } from "react-native";
import { FlashList } from "@shopify/flash-list";
import { useQuery } from "@tanstack/react-query";
import { useLocalSearchParams } from "expo-router";
import { Image } from "expo-image";
import { Barcode } from "phosphor-react-native/src/icons/Barcode";
import { CloudSlash } from "phosphor-react-native/src/icons/CloudSlash";
import type { StockRow } from "@toumun/contracts";
import { formatRelativeDay } from "@toumun/utils/date";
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
  Sheet,
  Text,
  color,
  gutter,
  s,
} from "@toumun/ui-native";
import { BarcodeScanner } from "../src/components/barcode-scanner";
import { Gate } from "../src/components/screen";
import { mediaUrl } from "../src/lib/api";
import { useAuth } from "../src/lib/auth-context";
import { useStockQueue, type StockEdit } from "../src/lib/stock-queue";
import { ts } from "@toumun/i18n/seller";

const FILTERS = ["all", "low", "out"] as const;
type Filter = (typeof FILTERS)[number];
const FILTER_LABEL: Record<Filter, string> = {
  all: ts("seller.common.all"),
  low: ts("seller.stock.low"),
  out: ts("seller.stock.outOfStock"),
};

const REASON: Record<string, string> = {
  adjust: ts("seller.stock.reason.adjust"),
  restock: ts("seller.stock.reason.restock"),
  sale: ts("seller.stock.reason.sale"),
  reserve: ts("seller.stock.reason.reserve"),
  release: ts("seller.stock.reason.release"),
  return: ts("seller.stock.reason.return"),
};

export default function StockScreen() {
  return (
    <Gate permission="catalog" title={ts("seller.stock.title")}>
      <Stock />
    </Gate>
  );
}

function Stock() {
  const { api } = useAuth();
  const params = useLocalSearchParams<{ q?: string }>();
  const [filter, setFilter] = useState<Filter>("all");
  const [search, setSearch] = useState(params.q ?? "");
  const [scanning, setScanning] = useState(false);
  const [editing, setEditing] = useState<StockRow | null>(null);
  const queue = useStockQueue();
  const stock = useQuery({
    queryKey: ["stock", "list", filter],
    queryFn: () => api.stock.list({ filter }),
  });

  const term = search.trim().toLowerCase();
  const rows = (stock.data ?? []).filter(
    (r) =>
      !term ||
      r.productTitle.toLowerCase().includes(term) ||
      r.sku.toLowerCase().includes(term) ||
      r.variantLabel.toLowerCase().includes(term),
  );
  const waitingFor = (variantId: string) => queue.edits.find((e) => e.variantId === variantId);

  return (
    <View style={styles.root}>
      <View style={styles.head}>
        <View style={styles.searchRow}>
          <Field
            label={ts("seller.stock.findProduct")}
            value={search}
            onChangeText={setSearch}
            placeholder={ts("seller.stock.findPlaceholder")}
            autoCorrect={false}
            containerStyle={styles.flex}
          />
          <IconButton label={ts("seller.products.scanBarcode")} onPress={() => setScanning(true)} style={styles.scan}>
            <Barcode size={22} color={color.white} />
          </IconButton>
        </View>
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
        <QueueNotice edits={queue.edits} offline={queue.offline} onDismiss={queue.dismiss} />
      </View>

      {stock.isPending ? (
        <Loading label={ts("seller.stock.loading")} />
      ) : stock.isError && !stock.data ? (
        <ErrorState
          message={ts("seller.stock.loadFailed")}
          onRetry={() => void stock.refetch()}
        />
      ) : rows.length === 0 ? (
        <EmptyState
          title={term ? ts("seller.stock.nothingMatches") : ts("seller.stock.nothingHere")}
          body={
            term
              ? ts("seller.stock.nothingMatchesBody")
              : filter === "all"
                ? ts("seller.stock.emptyAllBody")
                : ts("seller.stock.emptyFilterBody")
          }
        />
      ) : (
        <FlashList
          data={rows}
          keyExtractor={(r) => r.variantId}
          contentContainerStyle={styles.list}
          ItemSeparatorComponent={() => <View style={styles.gap} />}
          refreshControl={
            <RefreshControl
              refreshing={stock.isRefetching}
              tintColor={color.navy}
              colors={[color.navy]}
              onRefresh={() => {
                queue.retry();
                void stock.refetch();
              }}
            />
          }
          renderItem={({ item }) => (
            <StockLine
              row={item}
              pending={waitingFor(item.variantId)}
              onPress={() => setEditing(item)}
            />
          )}
        />
      )}

      <EditSheet
        row={editing}
        pending={editing ? waitingFor(editing.variantId) : undefined}
        onClose={() => setEditing(null)}
        onSave={async (onHand) => {
          if (!editing) return null;
          const out = await queue.setStock(
            editing.variantId,
            `${editing.productTitle} · ${editing.variantLabel}`,
            onHand,
          );
          if (out.kind === "refused") return out.message;
          setEditing(null);
          return null;
        }}
      />

      <BarcodeScanner
        visible={scanning}
        onClose={() => setScanning(false)}
        onScanned={(code) => {
          setScanning(false);
          setFilter("all");
          setSearch(code);
          const hit = (stock.data ?? []).filter((r) => r.sku.toLowerCase() === code.toLowerCase());
          if (hit.length === 1) setEditing(hit[0]!);
        }}
      />
    </View>
  );
}

function QueueNotice({
  edits,
  offline,
  onDismiss,
}: {
  edits: StockEdit[];
  offline: boolean;
  onDismiss: (id: string) => void;
}) {
  const waiting = edits.filter((e) => e.state === "waiting");
  const refused = edits.filter((e) => e.state === "refused");
  if (waiting.length === 0 && refused.length === 0) return null;
  return (
    <View style={styles.notices}>
      {waiting.length > 0 ? (
        <View style={styles.offline}>
          <CloudSlash size={18} color={color.warning} />
          <Text variant="bodySm" tone="warning" style={styles.flex}>
            {offline
              ? ts("seller.stock.queuedOffline", { count: waiting.length })
              : ts("seller.stock.sending", { count: waiting.length })}
          </Text>
        </View>
      ) : null}
      {refused.map((e) => (
        <Notice
          key={e.id}
          tone="danger"
          action={<Button title={ts("seller.common.ok")} variant="ghost" size="sm" onPress={() => onDismiss(e.id)} />}
        >
          {ts("seller.stock.notChanged", { label: e.label, count: e.onHand, error: e.error ?? "" })}
        </Notice>
      ))}
    </View>
  );
}

function StockLine({
  row,
  pending,
  onPress,
}: {
  row: StockRow;
  pending: StockEdit | undefined;
  onPress: () => void;
}) {
  const tone =
    row.available <= 0 ? "danger" : row.available <= row.lowStockAt ? "warning" : "neutral";
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={ts("seller.stock.lineLabel", {
        title: row.productTitle,
        variant: row.variantLabel,
        count: row.available,
      })}
    >
      <Card style={styles.card}>
        <View style={styles.thumb}>
          {row.imageKey ? (
            <Image
              source={{ uri: mediaUrl(row.imageKey, 200) }}
              style={styles.image}
              contentFit="cover"
            />
          ) : null}
        </View>
        <View style={styles.flex}>
          <Text variant="label" numberOfLines={1}>
            {row.productTitle}
          </Text>
          <Text variant="caption" tone="ink3" numberOfLines={1}>
            {row.variantLabel} · {row.sku}
          </Text>
          <View style={styles.badges}>
            <Badge tone={tone}>
              {row.available <= 0
                ? ts("seller.stock.outOfStock")
                : ts("seller.products.available", { count: row.available })}
            </Badge>
            {row.reserved > 0 ? (
              <Text variant="caption" tone="ink3">
                {ts("seller.stock.heldForOrders", { count: row.reserved })}
              </Text>
            ) : null}
            {pending?.state === "waiting" ? (
              <Badge tone="info">{ts("seller.stock.saving", { count: pending.onHand })}</Badge>
            ) : null}
          </View>
        </View>
        <Text variant="h3" tabular>
          {pending?.state === "waiting" ? pending.onHand : row.onHand}
        </Text>
      </Card>
    </Pressable>
  );
}

function EditSheet({
  row,
  pending,
  onClose,
  onSave,
}: {
  row: StockRow | null;
  pending: StockEdit | undefined;
  onClose: () => void;
  onSave: (onHand: number) => Promise<string | null>;
}) {
  const { api } = useAuth();
  const [value, setValue] = useState("");
  const [openFor, setOpenFor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // Prefill when the sheet opens for another variant (adjust-state-during-render, as in CourierSheet).
  if ((row?.variantId ?? null) !== openFor) {
    setOpenFor(row?.variantId ?? null);
    setValue(row ? String(pending?.state === "waiting" ? pending.onHand : row.onHand) : "");
    setError(null);
  }
  const history = useQuery({
    queryKey: ["stock", "movements", row?.variantId],
    queryFn: () => api.stock.movements({ variantId: row!.variantId }),
    enabled: Boolean(row),
  });

  const n = Number(value);
  const valid = /^\d{1,6}$/.test(value.trim()) && n <= 100_000;
  const tooLow = row ? valid && n < row.reserved : false;
  const bump = (d: number) => setValue(String(Math.max(0, (Number(value) || 0) + d)));

  return (
    <Sheet
      visible={row !== null}
      title={ts("seller.stock.changeStock")}
      caption={row ? `${row.productTitle} · ${row.variantLabel}` : undefined}
      onClose={onClose}
      footer={
        <Button
          title={ts("seller.common.save")}
          full
          loading={saving}
          disabled={!valid || tooLow}
          onPress={async () => {
            setSaving(true);
            setError(await onSave(n));
            setSaving(false);
          }}
        />
      }
    >
      <Field
        label={ts("seller.stock.unitsOnHand")}
        help={
          row
            ? row.reserved > 0
              ? ts("seller.stock.unitsHelpHeld", { count: row.reserved })
              : ts("seller.stock.unitsHelp")
            : undefined
        }
        value={value}
        onChangeText={(t) => setValue(t.replace(/[^\d]/g, ""))}
        keyboardType="number-pad"
        error={tooLow && row ? ts("seller.stock.atLeastHeld", { count: row.reserved }) : error}
      />
      <View style={styles.bumps}>
        {[-1, 1, 5, 10].map((d) => (
          <Chip key={d} label={d > 0 ? `+${d}` : String(d)} onPress={() => bump(d)} />
        ))}
      </View>
      {history.data && history.data.length > 0 ? (
        <View style={styles.history}>
          <Text variant="label">{ts("seller.stock.recentChanges")}</Text>
          {history.data.slice(0, 5).map((m) => (
            <View key={m.id} style={styles.historyRow}>
              <Text variant="bodySm" tone="ink2" style={styles.flex}>
                {REASON[m.reason] ?? ts("seller.stock.reason.changed")} · {formatRelativeDay(m.createdAt)}
              </Text>
              <Text variant="bodySm" weight="medium" tabular>
                {m.delta > 0 ? `+${m.delta}` : m.delta}
              </Text>
            </View>
          ))}
        </View>
      ) : null}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  flex: { flex: 1 },
  head: { padding: gutter, gap: s(3) },
  searchRow: { flexDirection: "row", alignItems: "flex-end", gap: 8 },
  scan: { backgroundColor: color.navy, marginBottom: 2 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  notices: { gap: 8 },
  offline: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    padding: s(3),
    borderRadius: 8,
    backgroundColor: color.warningSubtle,
  },
  list: { paddingHorizontal: gutter, paddingBottom: gutter },
  gap: { height: s(3) },
  card: { flexDirection: "row", alignItems: "center", gap: 12 },
  thumb: {
    width: 48,
    height: 48,
    borderRadius: 8,
    backgroundColor: color.sunken,
    overflow: "hidden",
  },
  image: { width: "100%", height: "100%" },
  badges: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8, marginTop: 4 },
  bumps: { flexDirection: "row", gap: 8, marginTop: s(2) },
  history: { gap: 6, marginTop: s(4) },
  historyRow: { flexDirection: "row", alignItems: "center", gap: 8 },
});
