import { useState } from "react";
import { RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import type { ProductReportRow } from "@toumun/contracts";
import { ts } from "@toumun/i18n/seller";
import { formatDay } from "@toumun/utils/date";
import { formatINR } from "@toumun/utils/money";
import {
  Badge,
  Button,
  Card,
  Chip,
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
import { Gate, errorText } from "../src/components/screen";
import { useAuth } from "../src/lib/auth-context";
import { shareCsv, sharePdf } from "../src/lib/documents";

const PERIODS = [7, 30, 90] as const;
type Period = (typeof PERIODS)[number];
const rupees = (paise: number) => (paise / 100).toFixed(2);

export default function ReportsScreen() {
  return (
    <Gate permission="reports" title={ts("seller.reports.title")}>
      <Reports />
    </Gate>
  );
}

function Reports() {
  const { api, token } = useAuth();
  const [days, setDays] = useState<Period>(30);
  const [busy, setBusy] = useState<"pdf" | "csv" | null>(null);
  const [shareError, setShareError] = useState<string | null>(null);
  const sales = useQuery({
    queryKey: ["reports", "sales", days],
    queryFn: () => api.reports.sales({ days }),
  });
  const breakdown = useQuery({
    queryKey: ["reports", "breakdown", days],
    queryFn: () => api.reports.breakdown({ days }),
  });

  const run = async (kind: "pdf" | "csv", job: () => Promise<void>) => {
    setBusy(kind);
    setShareError(null);
    try {
      await job();
    } catch (e) {
      setShareError(errorText(e, ts("seller.reports.app.shareFailed")));
    } finally {
      setBusy(null);
    }
  };

  const today = new Date().toISOString().slice(0, 10);
  const sharePdfReport = () =>
    run("pdf", () =>
      sharePdf({
        path: `/pdf/report?days=${days}`,
        fileName: `NEIKart-report-${days}d-${today}.pdf`,
        title: ts("seller.reports.app.pdfTitle"),
        token,
      }),
    );
  const shareCsvReport = () =>
    run("csv", async () => {
      const rows = breakdown.data?.products ?? [];
      await shareCsv({
        fileName: `NEIKart-products-${days}d-${today}.csv`,
        title: ts("seller.reports.salesByProduct"),
        header: [
          ts("seller.reports.col.product"),
          ts("seller.reports.col.category"),
          ts("seller.reports.app.unitsSold"),
          ts("seller.reports.app.salesRs"),
          ts("seller.reports.col.inStock"),
          ts("seller.reports.app.selling"),
        ],
        rows: rows.map((p) => [
          p.title,
          p.category,
          p.unitsSold,
          rupees(p.salesPaise),
          p.inStock,
          MOVEMENT[p.movement].label,
        ]),
      });
    });

  const daily = sales.data ?? [];
  const total = daily.reduce(
    (t, d) => ({
      orders: t.orders + d.orders,
      units: t.units + d.unitsSold,
      sales: t.sales + d.salesPaise,
    }),
    { orders: 0, units: 0, sales: 0 },
  );
  const peak = Math.max(1, ...daily.map((d) => d.salesPaise));
  const products = breakdown.data?.products ?? [];
  const fast = products.filter((p) => p.movement === "fast").slice(0, 8);
  const slow = products.filter((p) => p.movement === "slow").slice(0, 8);

  return (
    <ScrollView
      contentContainerStyle={styles.body}
      refreshControl={
        <RefreshControl
          refreshing={sales.isRefetching || breakdown.isRefetching}
          tintColor={color.navy}
          colors={[color.navy]}
          onRefresh={() => void Promise.all([sales.refetch(), breakdown.refetch()])}
        />
      }
    >
      <View style={styles.chips}>
        {PERIODS.map((p) => (
          <Chip
            key={p}
            label={ts("seller.reports.lastDays", { days: p })}
            selected={days === p}
            onPress={() => setDays(p)}
          />
        ))}
      </View>

      {sales.isPending ? (
        <Loading label={ts("seller.reports.app.loadingSales")} />
      ) : sales.isError ? (
        <ErrorState
          message={ts("seller.reports.app.salesFailed")}
          onRetry={() => void sales.refetch()}
        />
      ) : (
        <Card style={styles.card}>
          <Text variant="h3">{ts("seller.reports.sales")}</Text>
          <View style={styles.stats}>
            <StatPill label={ts("seller.reports.sales")} value={formatINR(total.sales)} tone="navy" />
            <StatPill label={ts("seller.reports.orders")} value={total.orders} />
            <StatPill label={ts("seller.reports.app.units")} value={total.units} />
          </View>
          <View
            style={styles.chart}
            accessible
            accessibilityLabel={ts("seller.reports.app.chartLabel", {
              days,
              amount: formatINR(peak === 1 ? 0 : peak),
            })}
          >
            {daily.map((d) => (
              <View key={d.date} style={styles.barSlot}>
                <View
                  style={[
                    styles.bar,
                    { height: `${Math.max(2, (d.salesPaise / peak) * 100)}%` },
                    d.salesPaise === 0 ? styles.barEmpty : null,
                  ]}
                />
              </View>
            ))}
          </View>
          {daily.length > 0 ? (
            <View style={styles.axis}>
              <Text variant="caption" tone="ink3">
                {formatDay(daily[0]!.date)}
              </Text>
              <Text variant="caption" tone="ink3">
                {ts("seller.reports.app.today")}
              </Text>
            </View>
          ) : null}
          <Text variant="caption" tone="ink3">
            {ts("seller.reports.app.countsNote")}
          </Text>
        </Card>
      )}

      {breakdown.isPending ? (
        <Loading label={ts("seller.reports.app.loadingProducts")} />
      ) : breakdown.isError ? (
        <ErrorState
          message={ts("seller.reports.app.productSalesFailed")}
          onRetry={() => void breakdown.refetch()}
        />
      ) : (
        <>
          <MoverList
            title={ts("seller.reports.app.sellingFast")}
            note={ts("seller.reports.app.sellingFastNote")}
            rows={fast}
            empty={ts("seller.reports.app.sellingFastEmpty")}
          />
          <MoverList
            title={ts("seller.reports.app.sellingSlowly")}
            note={ts("seller.reports.app.sellingSlowlyNote")}
            rows={slow}
            empty={ts("seller.reports.slowMoversEmpty")}
          />
          {breakdown.data.categories.length > 0 ? (
            <Card style={styles.card}>
              <Text variant="h3">{ts("seller.reports.app.byCategory")}</Text>
              {breakdown.data.categories.map((c) => (
                <KeyValue
                  key={c.category}
                  label={ts("seller.reports.app.categorySold", {
                    category: c.category,
                    count: c.unitsSold,
                  })}
                  value={formatINR(c.salesPaise)}
                />
              ))}
            </Card>
          ) : null}
        </>
      )}

      <Card style={styles.card}>
        <Text variant="h3">{ts("seller.reports.app.shareOrSave")}</Text>
        <Text variant="bodySm" tone="ink2">
          {ts("seller.reports.app.shareBody")}
        </Text>
        {shareError ? <Notice tone="danger">{shareError}</Notice> : null}
        <View style={styles.row}>
          <Button
            title={ts("seller.reports.app.pdfReport")}
            variant="secondary"
            loading={busy === "pdf"}
            disabled={busy !== null}
            onPress={() => void sharePdfReport()}
            style={styles.flex}
          />
          <Button
            title={ts("seller.reports.app.spreadsheet")}
            variant="secondary"
            loading={busy === "csv"}
            disabled={busy !== null || !breakdown.data}
            onPress={() => void shareCsvReport()}
            style={styles.flex}
          />
        </View>
      </Card>
    </ScrollView>
  );
}

const MOVEMENT = {
  fast: { label: ts("seller.reports.app.fast"), tone: "success" },
  steady: { label: ts("seller.reports.steady"), tone: "neutral" },
  slow: { label: ts("seller.reports.app.slow"), tone: "warning" },
} as const;

function MoverList({
  title,
  note,
  rows,
  empty,
}: {
  title: string;
  note: string;
  rows: ProductReportRow[];
  empty: string;
}) {
  return (
    <Card style={styles.card}>
      <Text variant="h3">{title}</Text>
      <Text variant="bodySm" tone="ink2">
        {note}
      </Text>
      {rows.length === 0 ? (
        <Text variant="bodySm" tone="ink3">
          {empty}
        </Text>
      ) : (
        rows.map((p, i) => (
          <View key={p.productId}>
            {i > 0 ? <Divider style={styles.divider} /> : null}
            <View style={styles.row}>
              <View style={styles.flex}>
                <Text variant="bodySm" numberOfLines={1}>
                  {p.title}
                </Text>
                <Text variant="caption" tone="ink3">
                  {ts("seller.reports.app.soldInStock", { sold: p.unitsSold, stock: p.inStock })}
                </Text>
              </View>
              <Text variant="bodySm" weight="medium" tabular>
                {formatINR(p.salesPaise)}
              </Text>
              <Badge tone={MOVEMENT[p.movement].tone}>{MOVEMENT[p.movement].label}</Badge>
            </View>
          </View>
        ))
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  body: { padding: gutter, gap: s(5) },
  flex: { flex: 1 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  card: { gap: s(3) },
  stats: { flexDirection: "row", flexWrap: "wrap", gap: s(3) },
  chart: { height: 96, flexDirection: "row", alignItems: "flex-end", gap: 2 },
  barSlot: { flex: 1, height: "100%", justifyContent: "flex-end" },
  bar: { backgroundColor: color.navy, borderTopLeftRadius: 2, borderTopRightRadius: 2 },
  barEmpty: { backgroundColor: color.line },
  axis: { flexDirection: "row", justifyContent: "space-between" },
  row: { flexDirection: "row", alignItems: "center", gap: 8 },
  divider: { marginVertical: 6 },
});
