import { pickerLocales, type PrefsStore } from "@toumun/i18n";
import { usePrefsState, useT } from "@toumun/i18n/react";
import { Switch, View } from "react-native";
import { RadioRow } from "./choice";
import { Card, SectionTitle } from "./layout";
import { Text } from "./text";
import { color, s } from "./theme";

/**
 * "Language and data" for the apps' settings screens: language choice and data saver.
 * Both are saved on the phone right away (no Save button).
 */
export function PreferencesCard({ store }: { store: PrefsStore }) {
  const t = useT();
  const state = usePrefsState(store);
  const saver = state.dataSaverChoice ?? state.slowNetwork;
  const auto = state.dataSaverChoice === null && state.slowNetwork;
  const languages = pickerLocales();
  return (
    <View style={{ gap: s(3) }}>
      <SectionTitle title={t("prefs.title")} />
      <Card style={{ gap: s(3) }}>
        {languages.length > 1 ? (
          <View
            style={{ gap: s(2) }}
            accessibilityRole="radiogroup"
            accessibilityLabel={t("prefs.language")}
          >
            <Text variant="label">{t("prefs.language")}</Text>
            {languages.map((l) => (
              <RadioRow
                key={l.code}
                label={l.label}
                note={l.label === l.english ? undefined : l.english}
                selected={state.locale === l.code}
                onPress={() => void store.setLocale(l.code)}
              />
            ))}
            <Text variant="caption" tone="ink3">
              {t("prefs.languageHelp")}
            </Text>
          </View>
        ) : null}
        <View style={{ flexDirection: "row", alignItems: "center", gap: s(3) }}>
          <View style={{ flex: 1, gap: 2 }}>
            <Text variant="body">{t("prefs.dataSaver")}</Text>
            <Text variant="caption" tone="ink3">
              {auto ? t("prefs.dataSaverAuto") : t("prefs.dataSaverHelp")}
            </Text>
          </View>
          <Switch
            value={saver}
            onValueChange={(v) => void store.setDataSaver(v)}
            accessibilityLabel={t("prefs.dataSaver")}
            trackColor={{ false: color.line, true: color.navy }}
            thumbColor={color.surface}
          />
        </View>
      </Card>
    </View>
  );
}
