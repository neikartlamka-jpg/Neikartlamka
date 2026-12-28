import { useState } from "react";
import { Modal, Pressable, StyleSheet, View } from "react-native";
import { Image } from "expo-image";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { X } from "phosphor-react-native/src/icons/X";
import { ts } from "@toumun/i18n/seller";
import { Card, Divider, IconButton, Text, color, s } from "@toumun/ui-native";
import { API_URL } from "../lib/api";
import { useAuth } from "../lib/auth-context";

/** Evidence photos are private: streamed by the API to shop members with order access, with the app's token. */
export function useEvidenceSource() {
  const { token } = useAuth();
  return (id: string) => ({
    uri: `${API_URL}/returns/photo/${id}`,
    headers: token ? { Authorization: `Bearer ${token}` } : undefined,
  });
}

/** Size of one evidence thumbnail: a fixed square, so long rows wrap instead of overflowing. */
export const THUMB = 88;

/** Evidence photos in fixed square frames; a tap opens the photo full screen. */
export function PhotoGrid({ ids, label }: { ids: string[]; label: string }) {
  const source = useEvidenceSource();
  const [zoom, setZoom] = useState<string | null>(null);
  if (!ids.length) return null;
  return (
    <>
      <View style={styles.grid} accessibilityLabel={label}>
        {ids.map((id, i) => (
          <Pressable
            key={id}
            onPress={() => setZoom(id)}
            accessibilityRole="imagebutton"
            accessibilityLabel={ts("seller.disputes.photoOpen", { index: i + 1, total: ids.length })}
            style={({ pressed }) => [styles.frame, pressed ? styles.pressed : null]}
          >
            <Image source={source(id)} style={styles.fill} contentFit="cover" cachePolicy="none" />
          </Pressable>
        ))}
      </View>
      <PhotoViewer id={zoom} onClose={() => setZoom(null)} />
    </>
  );
}

/** One evidence photo full screen, fitted inside the screen; closes with the button, a tap or the back gesture. */
export function PhotoViewer({ id, onClose }: { id: string | null; onClose: () => void }) {
  const source = useEvidenceSource();
  const insets = useSafeAreaInsets();
  return (
    <Modal
      visible={id !== null}
      transparent
      animationType="fade"
      onRequestClose={onClose}
      supportedOrientations={["portrait", "landscape"]}
    >
      <View style={[styles.viewer, { paddingTop: insets.top + s(2), paddingBottom: insets.bottom + s(4) }]}>
        <View style={styles.viewerBar}>
          <IconButton label={ts("seller.disputes.app.closePhoto")} onPress={onClose} style={styles.close}>
            <X size={22} color={color.white} weight="bold" />
          </IconButton>
        </View>
        {id ? (
          <Image
            source={source(id)}
            style={styles.full}
            contentFit="contain"
            cachePolicy="none"
            accessibilityLabel={ts("seller.disputes.photoFullAlt")}
          />
        ) : null}
      </View>
    </Modal>
  );
}

/** The three steps of a dispute, under the list and the thread (same words as the seller website). */
export function HowDisputesWork() {
  const steps = [
    ts("seller.disputes.howStep1"),
    ts("seller.disputes.howStep2"),
    ts("seller.disputes.howStep3"),
  ];
  return (
    <Card style={styles.how}>
      <Text variant="h3">{ts("seller.disputes.howItWorks")}</Text>
      {steps.map((step, i) => (
        <View key={step} style={styles.step}>
          <View style={styles.stepNo} accessible={false}>
            <Text variant="caption" weight="semibold" style={styles.stepNoText}>
              {String(i + 1)}
            </Text>
          </View>
          <Text variant="bodySm" tone="ink2" style={styles.flex}>
            {step}
          </Text>
        </View>
      ))}
      <Divider />
      <Text variant="caption" tone="ink3">
        {ts("seller.disputes.howNote")}
      </Text>
    </Card>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  frame: {
    width: THUMB,
    height: THUMB,
    borderRadius: 6,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: color.line,
    backgroundColor: color.sunken,
  },
  fill: { width: "100%", height: "100%" },
  pressed: { opacity: 0.7 },
  viewer: { flex: 1, backgroundColor: "rgba(0,0,0,0.92)", paddingHorizontal: s(4) },
  viewerBar: { flexDirection: "row", justifyContent: "flex-end" },
  close: { backgroundColor: "rgba(255,255,255,0.16)" },
  full: { flex: 1, width: "100%" },
  how: { gap: s(3) },
  step: { flexDirection: "row", alignItems: "flex-start", gap: 12 },
  stepNo: {
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: color.navySubtle,
  },
  stepNoText: { color: color.navy },
});
