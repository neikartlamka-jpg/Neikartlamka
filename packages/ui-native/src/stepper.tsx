import * as Haptics from "expo-haptics";
import { Pressable, StyleSheet, View } from "react-native";
import { Minus } from "phosphor-react-native/src/icons/Minus";
import { Plus } from "phosphor-react-native/src/icons/Plus";
import { Text } from "./text";
import { color, radius } from "./theme";

const tick = () => void Haptics.selectionAsync().catch(() => undefined);

/** Quantity stepper. Going below 1 removes the item, so the minus button says so. */
export function Stepper({ value, max, onChange, itemName }: { value: number; max: number; onChange: (next: number) => void; itemName: string }) {
  const atMax = value >= max;
  return (
    <View style={styles.wrap} accessibilityRole="adjustable" accessibilityLabel={`Quantity of ${itemName}`} accessibilityValue={{ text: String(value) }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={value <= 1 ? `Remove ${itemName}` : `One less ${itemName}`}
        onPress={() => {
          tick();
          onChange(value - 1);
        }}
        style={({ pressed }) => [styles.btn, pressed ? styles.pressed : null]}
      >
        <Minus size={18} color={color.white} weight="bold" />
      </Pressable>
      <Text variant="label" tone="white" tabular align="center" style={styles.value} accessibilityLiveRegion="polite">
        {value}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={atMax ? `No more ${itemName} in stock` : `One more ${itemName}`}
        accessibilityState={{ disabled: atMax }}
        disabled={atMax}
        onPress={() => {
          tick();
          onChange(value + 1);
        }}
        style={({ pressed }) => [styles.btn, pressed ? styles.pressed : null, atMax ? styles.off : null]}
      >
        <Plus size={18} color={color.white} weight="bold" />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flexDirection: "row", alignItems: "center", backgroundColor: color.navy, borderRadius: radius.sm, minHeight: 44, alignSelf: "flex-start" },
  btn: { width: 44, height: 44, alignItems: "center", justifyContent: "center", borderRadius: radius.sm },
  pressed: { backgroundColor: color.navyPressed },
  off: { opacity: 0.4 },
  value: { minWidth: 24 },
});
