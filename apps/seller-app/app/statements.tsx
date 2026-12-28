import { useState } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { FileText } from "phosphor-react-native/src/icons/FileText";
import { ts } from "@toumun/i18n/seller";
import { IST } from "@toumun/utils/date";
import { Button, Card, Divider, Notice, Text, color, gutter, s } from "@toumun/ui-native";
import { Gate, errorText } from "../src/components/screen";
import { useAuth } from "../src/lib/auth-context";
import { sharePdf } from "../src/lib/documents";

/** The last `n` months in India time, newest first, as YYYY-MM. */
function recentMonths(n: number): string[] {
  const ym = new Intl.DateTimeFormat("en-CA", { timeZone: IST, year: "numeric", month: "2-digit" })
    .format(new Date())
    .slice(0, 7);
  let [y, m] = ym.split("-").map(Number) as [number, number];
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    out.push(`${y}-${String(m).padStart(2, "0")}`);
    m -= 1;
    if (m === 0) {
      m = 12;
      y -= 1;
    }
  }
  return out;
}

const monthName = (ym: string) =>
  new Intl.DateTimeFormat("en-IN", { month: "long", year: "numeric", timeZone: "UTC" }).format(
    new Date(`${ym}-01T00:00:00Z`),
  );

/** Indian financial year so far: 1 April to today. */
function financialYearToDate(): { from: string; to: string; label: string } {
  const to = new Intl.DateTimeFormat("en-CA", { timeZone: IST }).format(new Date());
  const [y, m] = to.split("-").map(Number) as [number, number];
  const startYear = m >= 4 ? y : y - 1;
  return {
    from: `${startYear}-04-01`,
    to,
    label: ts("seller.statement.app.financialYear", {
      start: startYear,
      end: String((startYear + 1) % 100).padStart(2, "0"),
    }),
  };
}

export default function StatementsScreen() {
  return (
    <Gate permission="payouts" title={ts("seller.statement.app.title")}>
      <Statements />
    </Gate>
  );
}

function Statements() {
  const { token } = useAuth();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const months = recentMonths(6);
  const fy = financialYearToDate();

  const download = async (key: string, query: string, label: string) => {
    setBusy(key);
    setError(null);
    try {
      await sharePdf({
        path: `/pdf/statement?${query}`,
        fileName: `NEIKart-statement-${key}.pdf`,
        title: ts("seller.statement.app.shareTitle", { label }),
        token,
      });
    } catch (e) {
      setError(errorText(e, ts("seller.statement.app.downloadFailed")));
    } finally {
      setBusy(null);
    }
  };

  return (
    <ScrollView contentContainerStyle={styles.body}>
      <Text tone="ink2">
        {ts("seller.statement.app.intro")}
      </Text>
      {error ? <Notice tone="danger">{error}</Notice> : null}
      <Card style={styles.card}>
        {months.map((ym, i) => (
          <View key={ym}>
            {i > 0 ? <Divider style={styles.divider} /> : null}
            <Row
              label={monthName(ym)}
              note={i === 0 ? ts("seller.statement.app.thisMonth") : undefined}
              loading={busy === ym}
              disabled={busy !== null}
              onPress={() => void download(ym, `month=${ym}`, monthName(ym))}
            />
          </View>
        ))}
      </Card>
      <Card style={styles.card}>
        <Row
          label={fy.label}
          note={ts("seller.statement.app.financialYearNote")}
          loading={busy === "fy"}
          disabled={busy !== null}
          onPress={() => void download(`fy-${fy.from}`, `from=${fy.from}&to=${fy.to}`, fy.label)}
        />
      </Card>
      <Text variant="caption" tone="ink3">
        {ts("seller.statement.app.otherPeriod")}
      </Text>
    </ScrollView>
  );
}

function Row({
  label,
  note,
  loading,
  disabled,
  onPress,
}: {
  label: string;
  note?: string;
  loading: boolean;
  disabled: boolean;
  onPress: () => void;
}) {
  return (
    <View style={styles.row}>
      <FileText size={22} color={color.ink2} />
      <View style={styles.flex}>
        <Text variant="label">{label}</Text>
        {note ? (
          <Text variant="caption" tone="ink3">
            {note}
          </Text>
        ) : null}
      </View>
      <Button
        title={ts("seller.reports.pdf")}
        size="sm"
        variant="secondary"
        loading={loading}
        disabled={disabled}
        onPress={onPress}
        accessibilityLabel={ts("seller.statement.app.downloadFor", { label })}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  body: { padding: gutter, gap: s(5) },
  flex: { flex: 1 },
  card: { gap: s(1) },
  row: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 48 },
  divider: { marginVertical: 4 },
});
