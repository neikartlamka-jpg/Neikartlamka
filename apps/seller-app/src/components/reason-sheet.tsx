import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { Button, Field, Notice, RadioRow, Sheet, Text } from "@toumun/ui-native";
import { ts } from "@toumun/i18n/seller";

const OTHER = "__other__";

/** Bottom sheet asking why: a pick list of presets plus "Something else" with free text, min 3 characters. */
export function ReasonSheet({
  visible,
  title,
  caption,
  presets,
  submitLabel,
  loading,
  error,
  onClose,
  onSubmit,
}: {
  visible: boolean;
  title: string;
  caption?: string;
  presets?: string[];
  submitLabel: string;
  loading?: boolean;
  error?: string | null;
  onClose: () => void;
  onSubmit: (reason: string) => void;
}) {
  const [picked, setPicked] = useState<string>(presets?.[0] ?? OTHER);
  const [other, setOther] = useState("");
  const [validation, setValidation] = useState<string | null>(null);
  const [wasVisible, setWasVisible] = useState(visible);

  // Resets the form when the sheet opens again, for a new order. This runs during render
  // (React's documented pattern for "adjusting state when a prop changes"), not in an effect,
  // so it can't cause the cascading-render issue a useEffect-based reset would.
  if (visible !== wasVisible) {
    setWasVisible(visible);
    if (visible) {
      setPicked(presets?.[0] ?? OTHER);
      setOther("");
      setValidation(null);
    }
  }

  const reason = (picked === OTHER ? other : picked).trim();

  function submit() {
    if (reason.length < 3) {
      setValidation(ts("seller.orders.tellWhy"));
      return;
    }
    setValidation(null);
    onSubmit(reason);
  }

  return (
    <Sheet
      visible={visible}
      title={title}
      caption={caption}
      onClose={onClose}
      footer={
        <View style={styles.footerRow}>
          <Button title={ts("seller.orders.keepOrder")} variant="ghost" onPress={onClose} disabled={loading} style={styles.flex} />
          <Button title={submitLabel} variant="danger" loading={loading} onPress={submit} style={styles.flex} />
        </View>
      }
    >
      {presets && presets.length > 0 ? (
        <View style={styles.presets}>
          {[...presets, OTHER].map((value) => {
            const label = value === OTHER ? ts("seller.orders.somethingElse") : value;
            return <RadioRow key={value} label={label} selected={picked === value} onPress={() => setPicked(value)} />;
          })}
        </View>
      ) : null}
      {picked === OTHER ? (
        <Field label={presets && presets.length > 0 ? ts("seller.orders.sayWhat") : ts("seller.orders.reason")} value={other} onChangeText={setOther} maxLength={200} multiline autoFocus={!presets || presets.length === 0} />
      ) : null}
      {validation ? <Notice tone="danger">{validation}</Notice> : null}
      {error ? <Notice tone="danger">{error}</Notice> : null}
      {!presets || presets.length === 0 ? (
        <Text variant="caption" tone="ink3">
          {ts("seller.orders.atLeast3")}
        </Text>
      ) : null}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  presets: { gap: 8 },
  footerRow: { flexDirection: "row", gap: 8 },
  flex: { flex: 1 },
});
