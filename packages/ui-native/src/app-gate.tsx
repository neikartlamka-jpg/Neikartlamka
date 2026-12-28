import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { AppState, Linking, Pressable, ScrollView, View } from "react-native";
import type { PlatformConfig } from "@toumun/contracts";
import { Button } from "./button";
import { Text } from "./text";
import { color, s } from "./theme";

/**
 * Forced update and maintenance banner for the customer and seller apps (phase2plan.md 4.15). Asks the API's
 * platform.config at start-up and whenever the app comes back to the foreground:
 *   - the app is older than the minimum the owner set → only the "Please update" screen is shown;
 *   - the maintenance message is on → a banner above the app; everything keeps working.
 * Offline or API trouble never blocks the app: the last answer stays, and with none the app opens normally.
 *
 *   <AppGate load={() => api.platform.config({ app: "customer", platform: Platform.OS, version })} labels={…}>
 */
export interface AppGateLabels {
  updateTitle: string;
  updateBody: string;
  updateButton: string;
  /** Shown when no store link is set yet. */
  updateNoStore: string;
  /** "Close" on the maintenance banner. */
  dismiss: string;
}

export function AppGate({
  load,
  labels,
  children,
  onConfig,
  topInset = 0,
}: {
  load: () => Promise<PlatformConfig>;
  labels: AppGateLabels;
  children: ReactNode;
  /** Gets every fresh answer (e.g. to keep the feature flags). */
  onConfig?: (c: PlatformConfig) => void;
  /** Safe-area top inset: the banner floats just below the status bar, over the screen's own header. */
  topInset?: number;
}) {
  const [config, setConfig] = useState<PlatformConfig | null>(null);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const loadRef = useRef(load);
  const onConfigRef = useRef(onConfig);
  useEffect(() => {
    loadRef.current = load;
    onConfigRef.current = onConfig;
  });

  const refresh = useCallback(async () => {
    try {
      const c = await loadRef.current();
      setConfig(c);
      onConfigRef.current?.(c);
    } catch {
      // Keep the last answer; never block the app because the check failed.
    }
  }, []);

  useEffect(() => {
    void refresh();
    const sub = AppState.addEventListener("change", (st) => {
      if (st === "active") void refresh();
    });
    return () => sub.remove();
  }, [refresh]);

  if (config?.update.required) return <UpdateScreen labels={labels} storeUrl={config.update.storeUrl} topInset={topInset} />;
  const message = config?.maintenance.on ? config.maintenance.message : "";
  return (
    <View style={{ flex: 1 }}>
      {children}
      {message && dismissed !== message ? (
        <View
          accessibilityRole="alert"
          style={{
            position: "absolute",
            top: topInset + s(2),
            left: s(3),
            right: s(3),
            flexDirection: "row",
            alignItems: "center",
            gap: s(2),
            backgroundColor: color.warningSubtle,
            borderWidth: 1,
            borderColor: color.line,
            borderRadius: 8,
            paddingLeft: s(4),
          }}
        >
          <Text variant="bodySm" tone="ink" style={{ flex: 1, paddingVertical: s(3) }}>
            {message}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={labels.dismiss}
            onPress={() => setDismissed(message)}
            hitSlop={8}
            style={{ minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center" }}
          >
            <Text variant="label" tone="ink2">
              ✕
            </Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

function UpdateScreen({ labels, storeUrl, topInset }: { labels: AppGateLabels; storeUrl: string | null; topInset: number }) {
  return (
    <ScrollView
      contentContainerStyle={{ flexGrow: 1, justifyContent: "center", padding: s(6), paddingTop: topInset + s(6), gap: s(4), backgroundColor: color.canvas }}
    >
      <Text variant="h1" accessibilityRole="header">
        {labels.updateTitle}
      </Text>
      <Text variant="body" tone="ink2">
        {labels.updateBody}
      </Text>
      {storeUrl ? (
        <Button title={labels.updateButton} full onPress={() => void Linking.openURL(storeUrl)} />
      ) : (
        <Text variant="bodySm" tone="ink3">
          {labels.updateNoStore}
        </Text>
      )}
    </ScrollView>
  );
}
