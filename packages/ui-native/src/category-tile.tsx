import { Image } from "expo-image";
import { Pressable, StyleSheet, View } from "react-native";
import { Text } from "./text";
import { color } from "./theme";

/** Round image tile with a name, used for category grids and rails. */
export function CategoryTile({ name, imageUri, onPress, size = 72 }: { name: string; imageUri: string | null; onPress: () => void; size?: number }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={name} onPress={onPress} style={styles.wrap}>
      <View style={[styles.circle, { width: size, height: size, borderRadius: size / 2 }]}>
        {imageUri ? <Image source={{ uri: imageUri }} style={StyleSheet.absoluteFill} contentFit="cover" /> : null}
      </View>
      <Text variant="caption" align="center" numberOfLines={2} style={[styles.label, { width: size + 16 }]}>
        {name}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  wrap: { alignItems: "center", gap: 6 },
  circle: { backgroundColor: color.sunken, overflow: "hidden", borderWidth: 1, borderColor: color.line },
  label: { marginTop: 2 },
});
