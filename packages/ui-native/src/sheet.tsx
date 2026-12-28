import type { ReactNode } from "react";
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { X } from "phosphor-react-native/src/icons/X";
import { IconButton } from "./button";
import { Text } from "./text";
import { color, radius } from "./theme";

/** Bottom sheet for pickers and short forms. Closes with the back button, the scrim or the close button. */
export function Sheet({ visible, title, caption, onClose, children, footer }: { visible: boolean; title: string; caption?: string; onClose: () => void; children: ReactNode; footer?: ReactNode }) {
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={styles.root}>
        <Pressable style={styles.scrim} onPress={onClose} accessibilityRole="button" accessibilityLabel="Close" />
        <View style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 16) }]} accessibilityViewIsModal>
          <View style={styles.head}>
            <View style={styles.flex}>
              {caption ? (
                <Text variant="caption" tone="ink3">
                  {caption}
                </Text>
              ) : null}
              <Text variant="h2" accessibilityRole="header">
                {title}
              </Text>
            </View>
            <IconButton label="Close" onPress={onClose}>
              <X size={22} color={color.ink2} />
            </IconButton>
          </View>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.body}>
            {children}
          </ScrollView>
          {footer ? <View style={styles.footer}>{footer}</View> : null}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  root: { flex: 1, justifyContent: "flex-end" },
  scrim: { ...StyleSheet.absoluteFill, backgroundColor: "rgba(22,26,24,0.5)" },
  sheet: { backgroundColor: color.surface, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, maxHeight: "88%" },
  head: { flexDirection: "row", alignItems: "flex-start", gap: 8, paddingLeft: 20, paddingRight: 8, paddingTop: 16 },
  body: { paddingHorizontal: 20, paddingTop: 8, paddingBottom: 16, gap: 12 },
  footer: { paddingHorizontal: 20, paddingTop: 12, gap: 12, borderTopWidth: 1, borderTopColor: color.line },
});
