import { useState, type ReactNode } from "react";
import { RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { SELLER_STATUS_LABEL, type OnboardingState } from "@toumun/contracts";
import { Badge, type BadgeTone, Button, Card, Divider, KeyValue, Notice, Text, gutter, s } from "@toumun/ui-native";
import { ts } from "@toumun/i18n/seller";
import { useAuth } from "../../src/lib/auth-context";
import { useOnboardingState } from "../../src/lib/queries";

const STATUS_COPY: Record<OnboardingState["status"], { label: string; tone: BadgeTone }> = {
  none: { label: SELLER_STATUS_LABEL.none, tone: "neutral" },
  draft: { label: SELLER_STATUS_LABEL.draft, tone: "neutral" },
  kyc_pending: { label: SELLER_STATUS_LABEL.kyc_pending, tone: "info" },
  needs_changes: { label: SELLER_STATUS_LABEL.needs_changes, tone: "warning" },
  active: { label: SELLER_STATUS_LABEL.active, tone: "success" },
  suspended: { label: SELLER_STATUS_LABEL.suspended, tone: "danger" },
  rejected: { label: SELLER_STATUS_LABEL.rejected, tone: "danger" },
};

export default function OnboardingHub() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { api, signOut } = useAuth();
  const onboarding = useOnboardingState();
  const [error, setError] = useState<string | null>(null);
  const state = onboarding.data;

  const submit = useMutation({
    mutationFn: () => api.onboarding.submit({}),
    onSuccess: (next) => {
      setError(null);
      queryClient.setQueryData(["onboarding", "state"], next);
    },
    onError: () => setError(ts("seller.onboarding.submitFailed")),
  });

  if (!state) return null;

  const canEdit = state.status === "none" || state.status === "draft" || state.status === "needs_changes";
  const canSubmit = canEdit && state.missing.length === 0;
  const terminal = state.status === "suspended" || state.status === "rejected";
  const copy = STATUS_COPY[state.status];

  return (
    <ScrollView
      contentContainerStyle={styles.body}
      refreshControl={<RefreshControl refreshing={onboarding.isFetching} onRefresh={() => void onboarding.refetch()} />}
    >
      <View style={styles.headRow}>
        <Text variant="h1" style={styles.flex}>
          {ts("seller.onboarding.setUpShop")}
        </Text>
        <Badge tone={copy.tone}>{copy.label}</Badge>
      </View>

      {state.reviewNote ? (
        <Notice tone={state.status === "needs_changes" ? "warning" : "danger"}>{state.reviewNote}</Notice>
      ) : state.status === "kyc_pending" ? (
        <Notice tone="info">{ts("seller.onboarding.reviewing")}</Notice>
      ) : terminal ? (
        <Notice tone="danger">
          {state.status === "rejected" ? ts("seller.onboarding.notApprovedApp") : ts("seller.onboarding.suspendedApp")}
        </Notice>
      ) : null}

      <Card style={styles.card}>
        <CardHead title={ts("seller.onboarding.business")} action={canEdit ? <Button title={ts("seller.common.edit")} variant="ghost" size="sm" onPress={() => router.push("/(onboarding)/business")} /> : undefined} />
        <View style={styles.cardBody}>
          {state.business ? (
            <>
              <KeyValue label={ts("seller.onboarding.legalName")} value={state.business.legalName} />
              <KeyValue label={ts("seller.onboarding.displayName")} value={state.business.displayName} />
              <KeyValue label={ts("seller.onboarding.pan")} value={state.business.panLast4 ? `•••••${state.business.panLast4}` : ts("seller.onboarding.notAdded")} />
            </>
          ) : (
            <Text tone="ink2">{ts("seller.onboarding.notAddedYet")}</Text>
          )}
        </View>
      </Card>

      <Card style={styles.card}>
        <CardHead title={ts("seller.onboarding.shop")} action={canEdit ? <Button title={ts("seller.common.edit")} variant="ghost" size="sm" onPress={() => router.push("/(onboarding)/shop")} /> : undefined} />
        <View style={styles.cardBody}>
          {state.shop ? (
            <>
              <KeyValue label={ts("seller.onboarding.shopName")} value={state.shop.name} />
              <KeyValue label={ts("seller.onboarding.locality")} value={state.shop.locality || ts("seller.onboarding.notSet")} />
              <KeyValue label={ts("seller.onboarding.prepTime")} value={ts("seller.onboarding.prepMinutes", { minutes: state.shop.prepMinutes })} />
            </>
          ) : (
            <Text tone="ink2">{ts("seller.onboarding.notAddedYet")}</Text>
          )}
        </View>
      </Card>

      <Card style={styles.card}>
        <CardHead title={ts("seller.onboarding.payout")} action={canEdit ? <Button title={ts("seller.common.edit")} variant="ghost" size="sm" onPress={() => router.push("/(onboarding)/payout")} /> : undefined} />
        <View style={styles.cardBody}>
          {state.payout ? (
            <>
              <KeyValue
                label={state.payout.method === "bank" ? ts("seller.onboarding.bankAccount") : ts("seller.onboarding.upi")}
                value={state.payout.method === "bank" ? `•••• ${state.payout.accountLast4 ?? ""}` : (state.payout.upiId ?? "")}
              />
              {state.payout.addedByStaff && canEdit ? <Notice tone="warning">{ts("seller.onboarding.payoutByStaff")}</Notice> : null}
            </>
          ) : (
            <Text tone="ink2">{ts("seller.onboarding.notAddedYet")}</Text>
          )}
        </View>
      </Card>

      <Card style={styles.card}>
        <CardHead title={ts("seller.onboarding.documents")} action={canEdit ? <Button title={ts("seller.common.manage")} variant="ghost" size="sm" onPress={() => router.push("/(onboarding)/documents")} /> : undefined} />
        <View style={styles.cardBody}>
          {state.docs.length === 0 ? (
            <Text tone="ink2">{ts("seller.onboarding.noDocs")}</Text>
          ) : (
            state.docs.map((d) => <KeyValue key={d.docType} label={d.docType.replace(/_/g, " ")} value={d.status} />)
          )}
        </View>
      </Card>

      {state.missing.length > 0 ? (
        <Card style={styles.card}>
          <CardHead title={ts("seller.onboarding.stillNeededTitle")} />
          <View style={styles.cardBody}>
            {state.missing.map((m, i) => (
              <View key={m}>
                {i > 0 ? <Divider style={styles.divider} /> : null}
                <Text tone="ink2">{m}</Text>
              </View>
            ))}
          </View>
        </Card>
      ) : null}

      {error ? <Notice tone="danger">{error}</Notice> : null}

      {canEdit ? (
        <Button
          title={state.status === "needs_changes" ? ts("seller.onboarding.resubmit") : ts("seller.onboarding.submitForReview")}
          onPress={() => submit.mutate()}
          loading={submit.isPending}
          disabled={!canSubmit}
          full
        />
      ) : null}

      <Button title={ts("seller.common.signOut")} variant="ghost" onPress={() => void signOut()} full />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  body: { padding: gutter, gap: s(5) },
  headRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  flex: { flex: 1 },
  card: { gap: s(3) },
  cardBody: { gap: s(2) },
  divider: { marginVertical: s(2) },
  head: { flexDirection: "row", alignItems: "center", gap: 12 },
});

function CardHead({ title, action }: { title: string; action?: ReactNode }) {
  return (
    <View style={styles.head}>
      <Text variant="h3" accessibilityRole="header" style={styles.flex}>
        {title}
      </Text>
      {action}
    </View>
  );
}
