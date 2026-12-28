import * as Haptics from "expo-haptics";
import { Platform } from "react-native";

const safe = (p: () => Promise<void>) => {
  if (Platform.OS === "web") return;
  void p().catch(() => undefined);
};

/**
 * Haptics for key moments (phase1plan.md, motion and feedback). Calm by design: a light tick on
 * selection, one notification buzz for success, warning and error. Never on every tap.
 */
export const haptic = {
  /** A chip, tab or option changed. */
  select: () => safe(() => Haptics.selectionAsync()),
  /** A firm but small confirmation, e.g. added to cart. */
  tap: () => safe(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)),
  /** Order placed, payment done, order accepted. */
  success: () => safe(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)),
  /** A form error appeared. */
  warning: () => safe(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning)),
  /** Something failed. */
  error: () => safe(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error)),
};
