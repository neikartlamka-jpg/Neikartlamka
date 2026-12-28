import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { AccountSettings } from "@toumun/contracts";
import { formatPhone } from "@toumun/utils/phone";
import {
  Button,
  Card,
  ErrorState,
  Field,
  Loading,
  SectionTitle,
  Text,
  color,
  gutter,
  s,
} from "@toumun/ui-native";
import { NotificationPreferencesCard, StepUpCode } from "@toumun/ui-native/account";
import { PreferencesCard } from "@toumun/ui-native/prefs";
import { router } from "expo-router";
import { Devices } from "phosphor-react-native/src/icons/Devices";
import { ShieldCheck } from "phosphor-react-native/src/icons/ShieldCheck";
import { LockKey } from "phosphor-react-native/src/icons/LockKey";
import { useState } from "react";
import { useAppT as useT } from "@toumun/i18n/app";
import { ScrollView, Switch, View } from "react-native";
import { MenuGroup, MenuRow } from "../../src/components/menu-row";
import { RequireAuth } from "../../src/components/require-auth";
import { useApi } from "../../src/lib/api";
import { useAuth } from "../../src/lib/auth-context";
import { errorMessage } from "../../src/lib/errors";
import { prefs } from "../../src/lib/prefs";
import { useSensitiveScreen } from "../../src/lib/screen-privacy";

export default function AccountSettingsScreen() {
  useSensitiveScreen("account-security");
  return (
    <RequireAuth next="/account/settings">
      <SettingsBody />
    </RequireAuth>
  );
}

type Toggle = "emailOrderUpdates" | "whatsappOrderUpdates" | "marketingOptIn";

function SettingsBody() {
  const t = useT();
  const api = useApi();
  const auth = useAuth();
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ["account.settings"],
    queryFn: () => api.account.settings({}),
  });

  const [form, setForm] = useState<{ name: string; email: string } | null>(null);
  const [saved, setSaved] = useState(false);
  const [stepUpCode, setStepUpCode] = useState("");
  // Until the customer edits, the form shows what's saved on the server.
  const name = form?.name ?? query.data?.name ?? "";
  const email = form?.email ?? query.data?.email ?? "";
  const setName = (v: string) => setForm({ name: v, email });
  const setEmail = (v: string) => setForm({ name, email: v });

  function store(next: AccountSettings) {
    queryClient.setQueryData(["account.settings"], next);
    void auth.refresh();
  }

  const profileMutation = useMutation({
    mutationFn: () =>
      api.account.updateSettings({
        name: name.trim(),
        email: email.trim(),
        ...(stepUpCode.length === 6 ? { stepUpCode } : {}),
      }),
    onSuccess: (next) => {
      store(next);
      setSaved(true);
      setStepUpCode("");
    },
  });

  const toggleMutation = useMutation({
    mutationFn: (patch: Partial<Record<Toggle, boolean>>) => api.account.updateSettings(patch),
    onSuccess: store,
  });

  if (query.isPending) return <Loading label={t("app.settings.loading")} />;
  if (query.isError)
    return <ErrorState message={errorMessage(query.error)} onRetry={() => query.refetch()} />;
  const settings = query.data;

  const nameError =
    name.trim().length > 0 && name.trim().length < 2 ? t("app.settings.nameShort") : null;
  const emailError =
    email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())
      ? t("app.settings.emailInvalid")
      : null;
  const dirty = name.trim() !== settings.name || email.trim() !== (settings.email ?? "");
  // Replacing or removing an email that's already on the account needs a security code (step-up).
  const emailChanging =
    Boolean(settings.email) && email.trim().toLowerCase() !== (settings.email ?? "").toLowerCase();

  function setToggle(key: Toggle, value: boolean) {
    queryClient.setQueryData<AccountSettings>(["account.settings"], (old) =>
      old ? { ...old, [key]: value } : old,
    );
    toggleMutation.mutate(
      { [key]: value },
      { onError: () => void queryClient.invalidateQueries({ queryKey: ["account.settings"] }) },
    );
  }

  return (
    <ScrollView
      style={{ backgroundColor: color.canvas }}
      contentContainerStyle={{ padding: gutter, gap: s(4), paddingBottom: s(10) }}
      keyboardShouldPersistTaps="handled"
    >
      <View style={{ gap: s(3) }}>
        <SectionTitle title={t("app.settings.yourDetails")} />
        <Card style={{ gap: s(3) }}>
          <Field
            label={t("app.settings.name")}
            value={name}
            onChangeText={(v) => {
              setName(v);
              setSaved(false);
            }}
            autoComplete="name"
            maxLength={60}
            error={nameError}
          />
          <Field
            label={t("app.auth.email")}
            help={t("app.settings.emailHelp")}
            value={email}
            onChangeText={(v) => {
              setEmail(v);
              setSaved(false);
            }}
            autoComplete="email"
            keyboardType="email-address"
            autoCapitalize="none"
            maxLength={120}
            error={emailError}
          />
          {settings.phone ? (
            <View style={{ gap: 2 }}>
              <Text variant="label">{t("app.settings.phone")}</Text>
              <Text variant="bodySm" tone="ink2">
                {t("app.settings.phoneNote", { phone: formatPhone(settings.phone) })}
              </Text>
            </View>
          ) : null}
          {emailChanging && !emailError ? (
            <StepUpCode api={api} purpose="email" value={stepUpCode} onChange={setStepUpCode} />
          ) : null}
          {profileMutation.isError ? (
            <Text variant="bodySm" tone="danger">
              {errorMessage(profileMutation.error)}
            </Text>
          ) : null}
          {saved && !dirty ? (
            <Text variant="bodySm" tone="success">
              {t("prefs.saved")}
            </Text>
          ) : null}
          <Button
            title={t("app.settings.saveDetails")}
            loading={profileMutation.isPending}
            disabled={
              !dirty ||
              Boolean(nameError) ||
              Boolean(emailError) ||
              name.trim().length < 2 ||
              (emailChanging && stepUpCode.length !== 6)
            }
            onPress={() => profileMutation.mutate()}
          />
        </Card>
      </View>

      <PreferencesCard store={prefs} />

      <NotificationPreferencesCard
        api={api}
        audience="customer"
        title={t("account.notifications")}
        reloadKey={`${settings.email ?? ""}|${settings.whatsappOrderUpdates}|${settings.whatsappAvailable}`}
        hints={{
          email: t("app.settings.emailHint"),
          ...(settings.whatsappAvailable ? { whatsapp: t("app.settings.whatsappHint") } : {}),
        }}
      />

      <View style={{ gap: s(3) }}>
        <SectionTitle title={t("app.settings.whatsappOffers")} />
        <Card style={{ gap: s(3) }}>
          {settings.whatsappAvailable ? (
            <ToggleRow
              label={t("app.settings.whatsappUpdates")}
              value={settings.whatsappOrderUpdates}
              onChange={(v) => setToggle("whatsappOrderUpdates", v)}
            />
          ) : null}
          <ToggleRow
            label={t("app.settings.offers")}
            note={t("app.settings.offersNote")}
            value={settings.marketingOptIn}
            onChange={(v) => setToggle("marketingOptIn", v)}
          />
          {toggleMutation.isError ? (
            <Text variant="bodySm" tone="danger">
              {errorMessage(toggleMutation.error)}
            </Text>
          ) : null}
        </Card>
      </View>

      <View style={{ gap: s(3) }}>
        <SectionTitle title={t("app.settings.securityPrivacy")} />
        <MenuGroup>
          <MenuRow
            icon={<LockKey size={20} color={color.ink2} />}
            title={t("app.security.title")}
            caption={t("app.security.caption")}
            onPress={() => router.push("/account/security")}
          />
          <MenuRow
            icon={<Devices size={20} color={color.ink2} />}
            title={t("app.devices.title")}
            caption={t("app.devices.caption")}
            onPress={() => router.push("/account/devices")}
          />
          <MenuRow
            icon={<ShieldCheck size={20} color={color.ink2} />}
            title={t("app.privacy.title")}
            caption={
              settings.deletionRequest
                ? t("app.privacy.captionRequested", { ticket: settings.deletionRequest.ticketNo })
                : t("app.privacy.caption")
            }
            onPress={() => router.push("/account/privacy")}
            last
          />
        </MenuGroup>
      </View>
    </ScrollView>
  );
}

function ToggleRow({
  label,
  note,
  value,
  disabled,
  onChange,
}: {
  label: string;
  note?: string;
  value: boolean;
  disabled?: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: s(3) }}>
      <View style={{ flex: 1, gap: 2 }}>
        <Text variant="body" tone={disabled ? "disabled" : "ink"}>
          {label}
        </Text>
        {note ? (
          <Text variant="caption" tone="ink3">
            {note}
          </Text>
        ) : null}
      </View>
      <Switch
        value={value}
        onValueChange={onChange}
        disabled={disabled}
        accessibilityLabel={label}
        trackColor={{ false: color.line, true: color.navy }}
        thumbColor={color.surface}
      />
    </View>
  );
}
