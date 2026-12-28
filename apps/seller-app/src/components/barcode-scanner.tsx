import { useEffect, useRef } from "react";
import { Linking, Modal, Platform, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { CameraView, useCameraPermissions } from "expo-camera";
import { Barcode } from "phosphor-react-native/src/icons/Barcode";
import { Button, Text, color, gutter, haptic, s } from "@toumun/ui-native";
import { ts } from "@toumun/i18n/seller";

const TYPES = [
  "ean13",
  "ean8",
  "upc_a",
  "upc_e",
  "code128",
  "code39",
  "code93",
  "itf14",
  "qr",
] as const;

/** Opens the camera to read a product barcode. Hands back the code once, then closes. */
export function BarcodeScanner({
  visible,
  onClose,
  onScanned,
}: {
  visible: boolean;
  onClose: () => void;
  onScanned: (code: string) => void;
}) {
  const [permission, requestPermission] = useCameraPermissions();
  const done = useRef(false);
  useEffect(() => {
    if (visible) done.current = false;
  }, [visible]);

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="fullScreen"
      onRequestClose={onClose}
    >
      <SafeAreaView style={styles.root}>
        <View style={styles.head}>
          <Text variant="h3" style={styles.flex}>
            {ts("seller.products.scanBarcode")}
          </Text>
          <Button title={ts("seller.common.close")} variant="ghost" size="sm" onPress={onClose} />
        </View>
        {!permission ? null : permission.granted ? (
          <View style={styles.cameraWrap}>
            <CameraView
              style={StyleSheet.absoluteFill}
              facing="back"
              barcodeScannerSettings={{ barcodeTypes: [...TYPES] }}
              onBarcodeScanned={({ data }) => {
                if (done.current || !data) return;
                done.current = true;
                haptic.success();
                onScanned(data.trim());
              }}
            />
            <View style={styles.frame} pointerEvents="none" />
            <View style={styles.hint}>
              <Text variant="bodySm" tone="white" align="center">
                {ts("seller.products.scanHint")}
              </Text>
            </View>
          </View>
        ) : (
          <View style={styles.ask}>
            <View style={styles.icon}>
              <Barcode size={28} color={color.navy} />
            </View>
            <Text variant="h3" align="center">
              {ts("seller.products.cameraNeeded")}
            </Text>
            <Text tone="ink2" align="center">
              {ts("seller.products.cameraNeededBody")}
            </Text>
            {permission.canAskAgain ? (
              <Button title={ts("seller.products.allowCamera")} onPress={() => void requestPermission()} />
            ) : Platform.OS !== "web" ? (
              <Button
                title={ts("seller.common.openPhoneSettings")}
                variant="secondary"
                onPress={() => void Linking.openSettings()}
              />
            ) : null}
          </View>
        )}
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: color.canvas },
  head: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: gutter,
    paddingVertical: s(2),
  },
  flex: { flex: 1 },
  cameraWrap: {
    flex: 1,
    backgroundColor: color.ink,
    justifyContent: "center",
    alignItems: "center",
  },
  frame: {
    width: "72%",
    aspectRatio: 1.6,
    borderWidth: 2,
    borderColor: color.white,
    borderRadius: 12,
  },
  hint: { position: "absolute", bottom: s(8), left: gutter, right: gutter },
  ask: { flex: 1, padding: gutter, gap: s(4), justifyContent: "center", alignItems: "center" },
  icon: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: color.navySubtle,
    alignItems: "center",
    justifyContent: "center",
  },
});
