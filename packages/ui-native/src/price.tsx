import { StyleSheet, View } from "react-native";
import { discountPercent, formatINR, spokenPrice } from "@toumun/utils/money";
import { Badge } from "./badge";
import { Text } from "./text";

/** Fixed order: price, struck-through MRP, discount badge. Read aloud as "₹340, was ₹400". */
export function Price({ pricePaise, mrpPaise, size = "md", showDiscount = true }: { pricePaise: number; mrpPaise?: number; size?: "sm" | "md" | "lg"; showDiscount?: boolean }) {
  const off = mrpPaise ? discountPercent(mrpPaise, pricePaise) : 0;
  return (
    <View style={styles.row} accessible accessibilityLabel={spokenPrice(pricePaise, mrpPaise)}>
      <Text variant={size === "lg" ? "h2" : size === "md" ? "body" : "bodySm"} weight="semibold" tabular>
        {formatINR(pricePaise)}
      </Text>
      {mrpPaise && mrpPaise > pricePaise ? (
        <Text variant={size === "lg" ? "bodySm" : "caption"} tone="ink3" tabular style={styles.mrp}>
          {formatINR(mrpPaise)}
        </Text>
      ) : null}
      {showDiscount && off > 0 ? <Badge tone="navy">{`${off}% off`}</Badge> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", columnGap: 8, rowGap: 2 },
  mrp: { textDecorationLine: "line-through" },
});
