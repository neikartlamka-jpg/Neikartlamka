import { StyleSheet, View } from "react-native";
import { color } from "./theme";

/** The woven band: ink, navy and one madder thread. Decoration only, used on the order-confirmed and sign-in screens. */
export function SelvedgeStripe() {
  return (
    <View style={styles.band} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <View style={[styles.thread, { flex: 6, backgroundColor: color.ink }]} />
      <View style={[styles.thread, { flex: 1, backgroundColor: color.thread }]} />
      <View style={[styles.thread, { flex: 3, backgroundColor: color.navy }]} />
      <View style={[styles.thread, { flex: 1, backgroundColor: color.thread }]} />
      <View style={[styles.thread, { flex: 6, backgroundColor: color.ink }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  band: { flexDirection: "row", height: 6, alignSelf: "stretch" },
  thread: { height: 6 },
});
