import { useMemo, useState, type ReactNode } from "react";
import { ActivityIndicator, View } from "react-native";
import { RadioRow } from "./choice";
import { Field } from "./field";
import { Sheet } from "./sheet";
import { Text } from "./text";
import { color, s } from "./theme";

export interface LocalityOption {
  id: string;
  name: string;
  pincode: string;
  serviceable: boolean;
}

/** Bottom-sheet picker for the delivery area, filterable by name or pincode. */
export function LocalityPicker({
  visible,
  localities,
  selectedId,
  onSelect,
  onClose,
  title = "Choose your area",
  caption = "We deliver from shops close to you",
  intro,
  loading = false,
}: {
  visible: boolean;
  localities: LocalityOption[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onClose: () => void;
  title?: string;
  caption?: string;
  /** Shown above the search field, e.g. a line of explanation or the customer's saved addresses. */
  intro?: ReactNode;
  /** The list is still loading: shows a spinner instead of "No matching area found". */
  loading?: boolean;
}) {
  const [q, setQ] = useState("");
  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) return localities;
    return localities.filter((l) => l.name.toLowerCase().includes(needle) || l.pincode.includes(needle));
  }, [localities, q]);

  return (
    <Sheet visible={visible} title={title} caption={caption} onClose={onClose}>
      {intro}
      <Field label="Search" placeholder="Area name or pincode" value={q} onChangeText={setQ} autoCapitalize="none" autoCorrect={false} />
      <View style={{ gap: s(2) }}>
        {loading && localities.length === 0 ? (
          <View accessibilityRole="progressbar" accessibilityLabel="Loading areas" style={{ paddingVertical: s(4) }}>
            <ActivityIndicator color={color.navy} />
          </View>
        ) : filtered.length === 0 ? (
          <Text variant="bodySm" tone="ink2">
            No matching area found.
          </Text>
        ) : (
          filtered.map((l) => (
            <RadioRow
              key={l.id}
              label={l.name}
              note={l.serviceable ? l.pincode : `${l.pincode} · Not serviceable yet`}
              selected={l.id === selectedId}
              disabled={!l.serviceable}
              onPress={() => {
                onSelect(l.id);
                onClose();
              }}
            />
          ))
        )}
      </View>
    </Sheet>
  );
}
