import { useState } from "react";
import { KeyboardAvoidingView, Platform, RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Redirect, Stack } from "expo-router";
import { ROLE_HINT, ROLE_LABEL, STAFF_ROLES, type StaffMember, type StaffRole } from "@toumun/contracts";
import { formatPhone, normalizeIndianMobile } from "@toumun/utils/phone";
import { Button, Card, Chip, Divider, ErrorState, Field, Loading, Notice, Text, color, fontFamily, gutter, s } from "@toumun/ui-native";
import { StepUpCode } from "@toumun/ui-native/account";
import { useAuth } from "../src/lib/auth-context";
import { useStaffList, useStaffMe } from "../src/lib/queries";
import { ts } from "@toumun/i18n/seller";
import { useSensitiveScreen } from "../src/lib/screen-privacy";

const needsStepUp = (e: unknown) =>
  Boolean(e && typeof e === "object" && "data" in e && (e.data as { stepUpRequired?: unknown } | undefined)?.stepUpRequired);

const message = (e: unknown) =>
  e instanceof Error && e.message ? e.message : ts("seller.common.somethingWentWrongShort");

/**
 * Staff: the owner invites helpers by phone or email, changes their role or removes them. Same rules as the seller
 * website: adding someone is confirmed with a security code (one confirmation covers further invites for 5 minutes,
 * so the code box only appears when the API asks for it).
 */
export default function StaffScreen() {
  useSensitiveScreen("staff-invite");
  const { api, me, loading } = useAuth();
  const queryClient = useQueryClient();
  const staff = useStaffMe(!loading && Boolean(me));
  const isOwner = staff.data?.permissions.includes("staff") ?? false;
  const list = useStaffList(isOwner);

  const [by, setBy] = useState<"phone" | "email">("phone");
  const [contact, setContact] = useState("");
  const [role, setRole] = useState<StaffRole>("packer");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [needCode, setNeedCode] = useState(false);
  const [code, setCode] = useState("");

  const refresh = () => void queryClient.invalidateQueries({ queryKey: ["staff", "list"] });

  const invite = useMutation({
    mutationFn: () => {
      if (by === "phone") {
        const phone = normalizeIndianMobile(contact);
        if (!phone) throw new Error(ts("seller.settings.phoneInvalid"));
        return api.staff.invite({ phone, role, stepUpCode: needCode ? code : undefined });
      }
      return api.staff.invite({ email: contact.trim(), role, stepUpCode: needCode ? code : undefined });
    },
    onSuccess: () => {
      setError(null);
      setContact("");
      setNeedCode(false);
      setCode("");
      setDone(
        ts("seller.staff.invitedApp", {
          role: ROLE_LABEL[role],
          contact: by === "phone" ? ts("seller.staff.thisNumber") : ts("seller.staff.thisEmail"),
        }),
      );
      refresh();
    },
    onError: (e) => {
      setDone(null);
      if (needsStepUp(e) && !needCode) {
        setNeedCode(true);
        setError(null);
        return;
      }
      setError(message(e));
    },
  });

  if (loading || staff.isPending) return <Loading label={ts("seller.common.loading")} />;
  if (!me || !isOwner) return <Redirect href="/" />;

  return (
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <Stack.Screen
        options={{
          headerShown: true,
          title: ts("seller.nav.staff"),
          headerShadowVisible: false,
          headerStyle: { backgroundColor: color.canvas },
          headerTitleStyle: { fontFamily: fontFamily.semibold, fontSize: 18, color: color.ink },
          headerTintColor: color.navy,
        }}
      />
      <ScrollView
        contentContainerStyle={styles.body}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={list.isFetching} onRefresh={() => void list.refetch()} />}
      >
        <Card style={styles.card}>
          <Text variant="h3">{ts("seller.staff.inviteSomeone")}</Text>
          <View style={styles.chips}>
            <Chip label={ts("seller.staff.mobileNumber")} selected={by === "phone"} onPress={() => setBy("phone")} />
            <Chip label={ts("seller.staff.email")} selected={by === "email"} onPress={() => setBy("email")} />
          </View>
          {by === "phone" ? (
            <Field
              label={ts("seller.staff.theirMobile")}
              prefix="+91"
              value={contact}
              onChangeText={(t) => setContact(t.replace(/\D/g, "").slice(0, 10))}
              keyboardType="phone-pad"
              maxLength={10}
            />
          ) : (
            <Field label={ts("seller.staff.theirEmail")} value={contact} onChangeText={setContact} keyboardType="email-address" autoCapitalize="none" autoCorrect={false} />
          )}
          <Text variant="label">{ts("seller.staff.role")}</Text>
          <View style={styles.chips}>
            {STAFF_ROLES.map((r) => (
              <Chip key={r} label={ROLE_LABEL[r]} selected={role === r} onPress={() => setRole(r)} />
            ))}
          </View>
          <Text variant="caption" tone="ink2">
            {ROLE_HINT[role]}
          </Text>
          {needCode ? <StepUpCode api={api} purpose="staff" value={code} onChange={setCode} /> : null}
          {error ? <Notice tone="danger">{error}</Notice> : null}
          {done ? <Notice tone="success">{done}</Notice> : null}
          <Button
            title={ts("seller.staff.sendInvite")}
            loading={invite.isPending}
            disabled={needCode && code.length !== 6}
            onPress={() => invite.mutate()}
            full
          />
        </Card>

        {list.isPending ? (
          <Loading label={ts("seller.staff.loadingStaff")} />
        ) : list.isError ? (
          <ErrorState message={ts("seller.staff.loadFailed")} onRetry={() => void list.refetch()} />
        ) : (
          <>
            <Card style={styles.card}>
              <Text variant="h3">{ts("seller.staff.people")}</Text>
              {list.data.members.map((m, i) => (
                <View key={m.userId} style={styles.card}>
                  {i > 0 ? <Divider /> : null}
                  <MemberRow member={m} onChanged={refresh} />
                </View>
              ))}
            </Card>
            {list.data.invites.length > 0 ? (
              <Card style={styles.card}>
                <Text variant="h3">{ts("seller.staff.waiting")}</Text>
                <Text variant="caption" tone="ink2">
                  {ts("seller.staff.waitingHintApp")}
                </Text>
                {list.data.invites.map((inv) => (
                  <View key={inv.id} style={styles.row}>
                    <View style={styles.flex}>
                      <Text variant="bodySm" tabular>
                        {inv.phone ? formatPhone(inv.phone) : inv.email}
                      </Text>
                      <Text variant="caption" tone="ink3">
                        {ROLE_LABEL[inv.role]}
                      </Text>
                    </View>
                    <Button
                      title={ts("seller.common.cancel")}
                      variant="ghost"
                      size="sm"
                      onPress={() => void api.staff.cancelInvite({ id: inv.id }).then(refresh, (e: unknown) => setError(message(e)))}
                    />
                  </View>
                ))}
              </Card>
            ) : null}
          </>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function MemberRow({ member, onChanged }: { member: StaffMember; onChanged: () => void }) {
  const { api } = useAuth();
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const change = useMutation({
    mutationFn: (next: StaffRole) => api.staff.setRole({ userId: member.userId, role: next }),
    onSuccess: onChanged,
    onError: (e) => setError(message(e)),
  });
  const remove = useMutation({
    mutationFn: () => api.staff.remove({ userId: member.userId }),
    onSuccess: onChanged,
    onError: (e) => setError(message(e)),
  });
  const fixed = member.role === "owner" || member.isYou;
  return (
    <View style={styles.card}>
      <View style={styles.row}>
        <View style={styles.flex}>
          <Text variant="bodySm" weight="medium">
            {member.name}
            {member.isYou ? ` ${ts("seller.staff.you")}` : ""}
          </Text>
          <Text variant="caption" tone="ink3" tabular>
            {[member.phone ? formatPhone(member.phone) : null, member.email].filter(Boolean).join(" · ")}
          </Text>
        </View>
        {fixed ? <Text variant="bodySm" tone="ink2">{ROLE_LABEL[member.role]}</Text> : null}
      </View>
      {fixed ? null : (
        <>
          <View style={styles.chips}>
            {STAFF_ROLES.map((r) => (
              <Chip key={r} label={ROLE_LABEL[r]} selected={member.role === r} disabled={change.isPending} onPress={() => change.mutate(r)} />
            ))}
          </View>
          {confirm ? (
            <View style={styles.row}>
              <Button title={ts("seller.staff.removeNow")} variant="danger" size="sm" loading={remove.isPending} onPress={() => remove.mutate()} />
              <Button title={ts("seller.staff.keep")} variant="ghost" size="sm" onPress={() => setConfirm(false)} />
            </View>
          ) : (
            <Button title={ts("seller.staff.removeFromShop")} variant="ghost" size="sm" onPress={() => setConfirm(true)} />
          )}
        </>
      )}
      {error ? <Notice tone="danger">{error}</Notice> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  body: { padding: gutter, gap: s(5) },
  card: { gap: s(2) },
  row: { flexDirection: "row", alignItems: "center", gap: 12 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: s(2) },
});
