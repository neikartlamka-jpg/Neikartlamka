import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAppT as useT } from "@toumun/i18n/app";
import { formatPhone } from "@toumun/utils/phone";
import {
  Button,
  Card,
  Divider,
  EmptyState,
  ErrorState,
  Loading,
  SectionTitle,
  Text,
  color,
  gutter,
  s,
  type LocalityOption,
} from "@toumun/ui-native";
import { ArrowUUpLeft } from "phosphor-react-native/src/icons/ArrowUUpLeft";
import { Bell } from "phosphor-react-native/src/icons/Bell";
import { BellSimpleRinging } from "phosphor-react-native/src/icons/BellSimpleRinging";
import { ChatCircleText } from "phosphor-react-native/src/icons/ChatCircleText";
import { CreditCard } from "phosphor-react-native/src/icons/CreditCard";
import { Gear } from "phosphor-react-native/src/icons/Gear";
import { Heart } from "phosphor-react-native/src/icons/Heart";
import { Lifebuoy } from "phosphor-react-native/src/icons/Lifebuoy";
import { MapPin } from "phosphor-react-native/src/icons/MapPin";
import { Money } from "phosphor-react-native/src/icons/Money";
import { Plus } from "phosphor-react-native/src/icons/Plus";
import { Scroll } from "phosphor-react-native/src/icons/Scroll";
import { SignOut } from "phosphor-react-native/src/icons/SignOut";
import { Star } from "phosphor-react-native/src/icons/Star";
import { Ticket } from "phosphor-react-native/src/icons/Ticket";
import { Trash } from "phosphor-react-native/src/icons/Trash";
import { router } from "expo-router";
import { useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { AddAddressSheet } from "../../src/components/add-address-sheet";
import { MenuGroup, MenuRow } from "../../src/components/menu-row";
import { RequireAuth } from "../../src/components/require-auth";
import { useApi } from "../../src/lib/api";
import { useAuth } from "../../src/lib/auth-context";
import { confirmAction } from "../../src/lib/confirm";
import { errorMessage } from "../../src/lib/errors";
import { LEGAL_PAGES, openLegal } from "../../src/lib/legal";

export default function AccountScreen() {
  return (
    <RequireAuth next="/(tabs)/account">
      <AccountBody />
    </RequireAuth>
  );
}

function AccountBody() {
  const t = useT();
  const auth = useAuth();
  const api = useApi();
  const queryClient = useQueryClient();
  const addressesQuery = useQuery({
    queryKey: ["account.addresses"],
    queryFn: () => api.account.addresses({}),
  });
  const localitiesQuery = useQuery({
    queryKey: ["location.localities"],
    queryFn: () => api.location.localities({}),
  });
  const unreadQuery = useQuery({
    queryKey: ["notifications.unreadCount"],
    queryFn: () => api.notifications.unreadCount({}),
    refetchInterval: 60_000,
  });

  const [adding, setAdding] = useState(false);

  const removeMutation = useMutation({
    mutationFn: (id: string) => api.account.removeAddress({ id }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["account.addresses"] }),
  });

  function confirmRemove(id: string, label: string) {
    confirmAction({
      title: t("app.account.removeAddressTitle"),
      message: t("app.account.removeAddressBody", { label }),
      confirmText: t("cart.remove"),
      destructive: true,
      onConfirm: () => removeMutation.mutate(id),
    });
  }

  function confirmSignOut() {
    confirmAction({
      title: t("account.signOut"),
      message: t("app.account.signOutBody"),
      confirmText: t("account.signOut"),
      destructive: true,
      onConfirm: () => void auth.signOut(),
    });
  }

  const localities: LocalityOption[] = (localitiesQuery.data ?? []).map((l) => ({
    id: l.id,
    name: l.name,
    pincode: l.pincode,
    serviceable: l.serviceable,
  }));

  return (
    <ScrollView
      style={{ backgroundColor: color.canvas }}
      contentContainerStyle={{ padding: gutter, gap: s(4), paddingBottom: s(10) }}
    >
      <Card style={{ gap: 4 }}>
        <Text variant="h3">{auth.me?.name ?? t("account.yours")}</Text>
        {auth.me?.phone ? (
          <Text variant="bodySm" tone="ink2">
            {formatPhone(auth.me.phone)}
          </Text>
        ) : null}
        {auth.me?.email ? (
          <Text variant="bodySm" tone="ink2">
            {auth.me.email}
          </Text>
        ) : null}
      </Card>

      <View style={{ gap: s(3) }}>
        <SectionTitle title={t("menu.activity")} />
        <MenuGroup>
          <MenuRow
            icon={<Bell size={20} color={color.ink2} />}
            title={t("account.notifications")}
            count={unreadQuery.data?.unread ?? 0}
            onPress={() => router.push("/account/notifications")}
          />
          <MenuRow
            icon={<Heart size={20} color={color.ink2} />}
            title={t("menu.wishlist")}
            onPress={() => router.push("/account/wishlist")}
          />
          <MenuRow
            icon={<BellSimpleRinging size={20} color={color.ink2} />}
            title={t("account.alerts")}
            caption={t("menu.alertsCaption")}
            onPress={() => router.push("/account/alerts")}
          />
          <MenuRow
            icon={<Star size={20} color={color.ink2} />}
            title={t("menu.reviews")}
            onPress={() => router.push("/account/reviews")}
          />
          <MenuRow
            icon={<ArrowUUpLeft size={20} color={color.ink2} />}
            title={t("menu.returns")}
            onPress={() => router.push("/account/returns")}
          />
          <MenuRow
            icon={<Money size={20} color={color.ink2} />}
            title={t("menu.refunds")}
            onPress={() => router.push("/account/refunds")}
          />
          <MenuRow
            icon={<CreditCard size={20} color={color.ink2} />}
            title={t("menu.payments")}
            onPress={() => router.push("/account/payments")}
          />
          <MenuRow
            icon={<Ticket size={20} color={color.ink2} />}
            title={t("menu.coupons")}
            onPress={() => router.push("/account/coupons")}
            last
          />
        </MenuGroup>
      </View>

      <View style={{ gap: s(3) }}>
        <SectionTitle title={t("menu.settingsHelp")} />
        <MenuGroup>
          <MenuRow
            icon={<Gear size={20} color={color.ink2} />}
            title={t("account.settings")}
            caption={t("menu.settingsCaption")}
            onPress={() => router.push("/account/settings")}
          />
          <MenuRow
            icon={<Lifebuoy size={20} color={color.ink2} />}
            title={t("menu.help")}
            caption={t("menu.helpCaption")}
            onPress={() => router.push("/account/report")}
          />
          <MenuRow
            icon={<ChatCircleText size={20} color={color.ink2} />}
            title={t("menu.tickets")}
            caption={t("menu.ticketsCaption")}
            onPress={() => router.push("/account/support")}
            last
          />
        </MenuGroup>
      </View>

      <View style={{ gap: s(3) }}>
        <SectionTitle
          title={t("menu.addresses")}
          action={
            <Pressable
              onPress={() => setAdding(true)}
              accessibilityRole="button"
              accessibilityLabel={t("app.account.addAddress")}
            >
              <Plus size={22} color={color.navy} />
            </Pressable>
          }
        />
        {addressesQuery.isPending ? (
          <Loading label={t("app.account.loadingAddresses")} />
        ) : addressesQuery.isError ? (
          <ErrorState
            message={errorMessage(addressesQuery.error)}
            onRetry={() => addressesQuery.refetch()}
          />
        ) : addressesQuery.data.length === 0 ? (
          <EmptyState
            title={t("app.account.noAddresses")}
            body={t("app.account.noAddressesBody")}
          />
        ) : (
          <View style={{ gap: s(2) }}>
            {addressesQuery.data.map((a) => (
              <Card key={a.id} style={{ flexDirection: "row", gap: s(2) }}>
                <MapPin size={20} color={color.ink2} />
                <View style={{ flex: 1, gap: 2 }}>
                  <Text variant="label">
                    {a.label}
                    {a.isDefault ? t("app.account.defaultSuffix") : ""}
                  </Text>
                  <Text variant="bodySm" tone="ink2">
                    {[a.name, a.line1, a.line2, a.landmark, a.locality, a.city, a.pincode]
                      .filter(Boolean)
                      .join(", ")}
                  </Text>
                  {!a.serviceable ? (
                    <Text variant="caption" tone="warning">
                      {t("app.account.notDeliverable")}
                    </Text>
                  ) : null}
                </View>
                <Pressable
                  onPress={() => confirmRemove(a.id, a.label)}
                  accessibilityRole="button"
                  accessibilityLabel={t("app.account.removeA11y", { label: a.label })}
                  hitSlop={8}
                >
                  <Trash size={18} color={color.danger} />
                </Pressable>
              </Card>
            ))}
          </View>
        )}
      </View>

      <View style={{ gap: s(3) }}>
        <SectionTitle title={t("app.account.policies")} />
        <MenuGroup>
          {LEGAL_PAGES.map((p, i) => (
            <MenuRow
              key={p.slug}
              icon={<Scroll size={20} color={color.ink2} />}
              title={t(p.titleKey)}
              caption={p.slug === "grievance" ? t("app.account.grievanceCaption") : undefined}
              onPress={() => openLegal(p.slug)}
              last={i === LEGAL_PAGES.length - 1}
            />
          ))}
        </MenuGroup>
      </View>

      <Divider />

      <Button
        title={t("account.signOut")}
        variant="secondary"
        icon={<SignOut size={18} color={color.ink} />}
        onPress={confirmSignOut}
      />

      <Text variant="caption" tone="ink3" align="center">
        NEIKart · v0.1.0
      </Text>

      <AddAddressSheet
        visible={adding}
        localities={localities}
        onClose={() => setAdding(false)}
        me={auth.me}
      />
    </ScrollView>
  );
}
