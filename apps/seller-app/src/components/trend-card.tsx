import { StyleSheet, View } from "react-native";
import Svg, { Circle, Path } from "react-native-svg";
import { ArrowDownRight } from "phosphor-react-native/src/icons/ArrowDownRight";
import { ArrowUpRight } from "phosphor-react-native/src/icons/ArrowUpRight";
import { ts } from "@toumun/i18n/seller";
import { formatDay } from "@toumun/utils/date";
import { Text, color, radius, s } from "@toumun/ui-native";

/*
 * Period-compare figures for the dashboard, like the seller website's KPI strip (apps/seller-web
 * components/charts.tsx Sparkline + hub.tsx Delta): the figure, its change against the previous period
 * and a small trend line. The line is decorative; each card reads as one sentence to screen readers
 * (figure, change, best day).
 */

/** Change against the previous period, as shown and as spoken. Up is good for every figure we show. */
export function periodChange(now: number, before: number) {
  if (before === 0) return null;
  const pct = Math.round(((now - before) / before) * 100);
  return { pct: Math.abs(pct), up: pct >= 0 };
}

/** Tiny trend line. Fewer than 3 days with activity would draw a misleading spike, so it draws nothing. */
export function Sparkline({
  values,
  width = 88,
  height = 28,
}: {
  values: number[];
  width?: number;
  height?: number;
}) {
  if (values.filter((v) => v > 0).length < 3) return null;
  const max = Math.max(1, ...values);
  const step = values.length > 1 ? width / (values.length - 1) : width;
  const pts = values.map((v, i) => [i * step, height - 2 - (v / max) * (height - 4)] as const);
  const line = pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join(" ");
  const last = pts.at(-1);
  return (
    <Svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Path d={`${line} L${width} ${height} L0 ${height} Z`} fill={color.navy} opacity={0.08} />
      <Path
        d={line}
        fill="none"
        stroke={color.navy}
        strokeWidth={1.75}
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      {last ? <Circle cx={last[0]} cy={last[1]} r={2.5} fill={color.navy} /> : null}
    </Svg>
  );
}

export function TrendCard({
  label,
  value,
  now,
  before,
  period,
  days,
  format,
}: {
  label: string;
  /** The figure as shown, e.g. "₹12,340". */
  value: string;
  now: number;
  before: number;
  /** "previous 14 days". */
  period: string;
  /** One value per day, oldest first, for the trend line and the spoken best day. Omit for no line. */
  days?: { date: string; value: number }[];
  format: (n: number) => string;
}) {
  const change = periodChange(now, before);
  const best = days?.reduce<{ date: string; value: number } | null>(
    (b, d) => (d.value > 0 && (!b || d.value > b.value) ? d : b),
    null,
  );
  const spoken = [
    ts("seller.reports.trend.figure", { label, value }),
    change
      ? ts(change.up ? "seller.reports.trend.up" : "seller.reports.trend.down", {
          pct: change.pct,
          period,
        })
      : ts("seller.reports.trend.none", { period }),
    best
      ? ts("seller.reports.trend.bestDay", {
          date: formatDay(best.date),
          value: format(best.value),
        })
      : null,
  ]
    .filter(Boolean)
    .join(". ");
  return (
    <View style={styles.card} accessible accessibilityLabel={`${spoken}.`}>
      <Text variant="caption" tone="ink2" numberOfLines={1}>
        {label}
      </Text>
      <View style={styles.row}>
        <Text variant="h2" tabular numberOfLines={1} adjustsFontSizeToFit style={styles.value}>
          {value}
        </Text>
        {days ? <Sparkline values={days.map((d) => d.value)} /> : null}
      </View>
      {change ? (
        <View style={styles.row}>
          <View style={[styles.badge, change.up ? styles.badgeUp : styles.badgeDown]}>
            {change.up ? (
              <ArrowUpRight size={12} weight="bold" color={color.success} />
            ) : (
              <ArrowDownRight size={12} weight="bold" color={color.danger} />
            )}
            <Text
              variant="caption"
              weight="semibold"
              tabular
              tone={change.up ? "success" : "danger"}
            >
              {ts("seller.reports.trend.percent", { pct: change.pct })}
            </Text>
          </View>
          <Text variant="caption" tone="ink3" numberOfLines={1} style={styles.flex}>
            {ts("seller.reports.trend.versus", { period })}
          </Text>
        </View>
      ) : (
        <Text variant="caption" tone="ink3" numberOfLines={1}>
          {ts("seller.reports.trend.none", { period })}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    flexGrow: 1,
    flexBasis: "45%",
    backgroundColor: color.surface,
    borderWidth: 1,
    borderColor: color.line,
    borderRadius: radius.sm,
    padding: s(3),
    gap: 4,
  },
  row: { flexDirection: "row", alignItems: "center", gap: s(2) },
  value: { flexShrink: 1 },
  flex: { flex: 1 },
  badge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
    paddingHorizontal: 4,
    borderRadius: radius.xs,
  },
  badgeUp: { backgroundColor: color.successSubtle },
  badgeDown: { backgroundColor: color.dangerSubtle },
});
