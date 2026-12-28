import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { TICKET_TOPICS } from "@toumun/contracts";
import { useAppT as useT } from "@toumun/i18n/app";
import { formatDate } from "@toumun/utils/date";
import { Button, Card, Chip, Field, Notice, SectionTitle, Text, color, gutter, s } from "@toumun/ui-native";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, View } from "react-native";
import { RequireAuth } from "../../src/components/require-auth";
import { useApi } from "../../src/lib/api";
import { errorMessage } from "../../src/lib/errors";

type Topic = (typeof TICKET_TOPICS)[number];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default function ReportProblemScreen() {
  const { orderId } = useLocalSearchParams<{ orderId?: string }>();
  return (
    <RequireAuth next={orderId ? `/account/report?orderId=${orderId}` : "/account/report"}>
      <ReportBody />
    </RequireAuth>
  );
}

function ReportBody() {
  const t = useT();
  const params = useLocalSearchParams<{ orderId?: string }>();
  const orderId = params.orderId && UUID.test(params.orderId) ? params.orderId : undefined;
  const api = useApi();
  const queryClient = useQueryClient();
  const orderQuery = useQuery({ queryKey: ["orders.get", orderId], queryFn: () => api.orders.get({ id: orderId ?? "" }), enabled: Boolean(orderId) });

  const [topic, setTopic] = useState<Topic>(orderId ? "order" : "other");
  const [message, setMessage] = useState("");
  const [touched, setTouched] = useState(false);

  const mutation = useMutation({
    mutationFn: () => api.support.report({ topic, orderId, message: message.trim(), page: orderId ? `/orders/${orderId}` : "/account/report", grievance: false }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["support.tickets"] }),
  });

  const tooShort = message.trim().length < 10;

  if (mutation.isSuccess) {
    const res = mutation.data;
    // The ticket number is bold, so the sentence is split around it.
    const ticketParts = t("app.report.ticketNumber", { ticketNo: "\u0000" }).split("\u0000");
    return (
      <ScrollView style={{ backgroundColor: color.canvas }} contentContainerStyle={{ padding: gutter, gap: s(4) }}>
        <Card style={{ gap: s(2) }}>
          <Text variant="h3">{t("app.report.thanksTitle")}</Text>
          <Text variant="body">
            {ticketParts[0]}
            <Text variant="body" weight="semibold" selectable>
              {res.ticketNo}
            </Text>
            {ticketParts[1]}
          </Text>
          <Text variant="bodySm" tone="ink2">
            {t("app.report.thanksBody", { ackBy: formatDate(res.acknowledgeBy), resolveBy: formatDate(res.resolveBy) })}
          </Text>
        </Card>
        <Button title={t("app.report.seeTickets")} onPress={() => router.replace("/account/support")} />
        <Button
          title={t("app.report.reportAnother")}
          variant="secondary"
          onPress={() => {
            setMessage("");
            setTouched(false);
            mutation.reset();
          }}
        />
      </ScrollView>
    );
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <ScrollView style={{ backgroundColor: color.canvas }} contentContainerStyle={{ padding: gutter, gap: s(4), paddingBottom: s(10) }} keyboardShouldPersistTaps="handled">
        <Text variant="bodySm" tone="ink2">
          {t("app.report.intro")}
        </Text>

        {orderId ? <Notice tone="info">{orderQuery.data ? t("app.report.aboutOrder", { orderNo: orderQuery.data.orderNo }) : t("app.report.aboutThisOrder")}</Notice> : null}

        <View style={{ gap: s(3) }}>
          <SectionTitle title={t("app.report.topicTitle")} />
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: s(2) }}>
            {TICKET_TOPICS.map((tp) => (
              <Chip key={tp} label={t(`ticketTopic.${tp}`)} selected={topic === tp} onPress={() => setTopic(tp)} />
            ))}
          </View>
        </View>

        <Field
          label={t("app.report.messageLabel")}
          help={t("app.report.messageHelp")}
          value={message}
          onChangeText={setMessage}
          onBlur={() => setTouched(true)}
          multiline
          maxLength={2000}
          style={{ minHeight: 120, textAlignVertical: "top" }}
          error={touched && tooShort ? t("app.report.tooShort") : null}
        />

        {mutation.isError ? (
          <Text variant="bodySm" tone="danger">
            {errorMessage(mutation.error)}
          </Text>
        ) : null}

        <Button
          title={t("app.report.send")}
          loading={mutation.isPending}
          disabled={tooShort}
          onPress={() => {
            setTouched(true);
            if (!tooShort) mutation.mutate();
          }}
        />
        <Button title={t("app.report.seeTickets")} variant="ghost" onPress={() => router.push("/account/support")} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
