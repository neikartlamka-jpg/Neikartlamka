import { useState } from "react";
import {
  KeyboardAvoidingView,
  Linking,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { useRouter } from "expo-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CaretDown } from "phosphor-react-native/src/icons/CaretDown";
import { CaretRight } from "phosphor-react-native/src/icons/CaretRight";
import { EnvelopeSimple } from "phosphor-react-native/src/icons/EnvelopeSimple";
import { WhatsappLogo } from "phosphor-react-native/src/icons/WhatsappLogo";
import { TICKET_STATUS_LABEL, TICKET_TOPICS, TICKET_TOPIC_LABEL } from "@toumun/contracts";
import { formatDateTime, formatRelativeDay } from "@toumun/utils/date";
import {
  Badge,
  Button,
  Card,
  Chip,
  Divider,
  Field,
  Notice,
  Text,
  color,
  gutter,
  s,
} from "@toumun/ui-native";
import { ScreenHeader, errorText } from "../src/components/screen";
import { useAuth } from "../src/lib/auth-context";
import { ts } from "@toumun/i18n/seller";

const EMAIL = process.env.EXPO_PUBLIC_SUPPORT_EMAIL;
const WHATSAPP = process.env.EXPO_PUBLIC_SUPPORT_WHATSAPP?.replace(/\D/g, "");

/** Topics that make sense for a shop (the ticket topics are shared with customers). */
const SHOP_TOPICS = [
  "order",
  "payment",
  "delivery",
  "product",
  "account",
  "website",
  "other",
] as const;
type Topic = (typeof SHOP_TOPICS)[number];
const SHOP_TOPIC_LABEL: Record<Topic, string> = {
  ...TICKET_TOPIC_LABEL,
  payment: ts("seller.help.topicPayment"),
  product: ts("seller.help.topicProduct"),
  account: ts("seller.help.topicAccount"),
};

const FAQ = [
  {
    q: ts("seller.help.faqNewOrderQ"),
    a: ts("seller.help.faqNewOrderAApp"),
  },
  {
    q: ts("seller.help.faqCantFulfilQ"),
    a: ts("seller.help.faqCantFulfilA"),
  },
  {
    q: ts("seller.help.faqPaidQ"),
    a: ts("seller.help.faqPaidAApp"),
  },
  {
    q: ts("seller.help.faqCodQ"),
    a: ts("seller.help.faqCodA"),
  },
  {
    q: ts("seller.help.faqApprovalQ"),
    a: ts("seller.help.faqApprovalAApp"),
  },
  {
    q: ts("seller.help.faqStockQ"),
    a: ts("seller.help.faqStockA"),
  },
];

export default function HelpScreen() {
  const { api } = useAuth();
  const router = useRouter();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState<string | null>(null);
  const [topic, setTopic] = useState<Topic>("order");
  const [message, setMessage] = useState("");
  const [sent, setSent] = useState<string | null>(null);
  const tickets = useQuery({
    queryKey: ["support.tickets"],
    queryFn: () => api.support.tickets({}),
  });
  const send = useMutation({
    mutationFn: () =>
      api.support.report({
        topic: (TICKET_TOPICS as readonly string[]).includes(topic) ? topic : "other",
        message: message.trim(),
        page: "seller-app/help",
        grievance: false,
      }),
    onSuccess: (t) => {
      setMessage("");
      setSent(
        ts("seller.help.ticketSent", {
          ticketNo: t.ticketNo,
          date: formatDateTime(t.acknowledgeBy),
        }),
      );
      void queryClient.invalidateQueries({ queryKey: ["support.tickets"] });
    },
  });
  const valid = message.trim().length >= 10;

  return (
    <KeyboardAvoidingView
      style={styles.flex}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <ScreenHeader title={ts("seller.nav.help")} />
      <ScrollView
        contentContainerStyle={styles.body}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={tickets.isRefetching}
            tintColor={color.navy}
            colors={[color.navy]}
            onRefresh={() => void tickets.refetch()}
          />
        }
      >
        {WHATSAPP || EMAIL ? (
          <Card style={styles.card}>
            <Text variant="h3">{ts("seller.help.talkToUs")}</Text>
            <View style={styles.row}>
              {WHATSAPP ? (
                <Button
                  title={ts("seller.help.whatsappUs")}
                  icon={<WhatsappLogo size={18} color={color.white} />}
                  onPress={() =>
                    void Linking.openURL(`https://wa.me/${WHATSAPP}`).catch(() => undefined)
                  }
                />
              ) : null}
              {EMAIL ? (
                <Button
                  title={ts("seller.help.email")}
                  variant="secondary"
                  icon={<EnvelopeSimple size={18} color={color.ink} />}
                  onPress={() =>
                    void Linking.openURL(
                      `mailto:${EMAIL}?subject=${encodeURIComponent(ts("seller.help.emailSubject"))}`,
                    ).catch(() => undefined)
                  }
                />
              ) : null}
            </View>
          </Card>
        ) : null}

        {/* Disputes and every ticket thread, with photos and deadlines, live on their own screen. */}
        <Card style={styles.card}>
          <View style={styles.row}>
            <Text variant="h3" style={styles.flex}>
              {ts("seller.nav.disputes")}
            </Text>
            <Button
              title={ts("seller.common.open")}
              variant="ghost"
              size="sm"
              accessibilityLabel={ts("seller.disputes.title")}
              onPress={() => router.push("/disputes")}
            />
          </View>
          <Text variant="bodySm" tone="ink2">
            {ts("seller.nav.disputesHint")}
          </Text>
        </Card>

        <Card style={styles.card}>
          <Text variant="h3">{ts("seller.help.writeToUs")}</Text>
          <Text variant="bodySm" tone="ink2">
            {ts("seller.help.writeIntroApp")}
          </Text>
          <View style={styles.chips}>
            {SHOP_TOPICS.map((t) => (
              <Chip
                key={t}
                label={SHOP_TOPIC_LABEL[t]}
                selected={topic === t}
                onPress={() => setTopic(t)}
              />
            ))}
          </View>
          <Field
            label={ts("seller.help.yourMessage")}
            value={message}
            onChangeText={(t) => {
              setMessage(t);
              setSent(null);
            }}
            multiline
            maxLength={2000}
            style={styles.multiline}
            help={
              message.trim().length > 0 && !valid
                ? ts("seller.help.moreChars")
                : undefined
            }
          />
          {send.isError ? <Notice tone="danger">{errorText(send.error)}</Notice> : null}
          {sent ? <Notice tone="success">{sent}</Notice> : null}
          <Button
            title={ts("seller.help.send")}
            full
            loading={send.isPending}
            disabled={!valid}
            onPress={() => send.mutate()}
          />
        </Card>

        {tickets.data && tickets.data.length > 0 ? (
          <Card style={styles.card}>
            <Text variant="h3">{ts("seller.help.yourTickets")}</Text>
            {tickets.data.slice(0, 10).map((t, i) => {
              const last = t.messages[t.messages.length - 1];
              return (
                <View key={t.id} style={styles.ticket}>
                  {i > 0 ? <Divider style={styles.divider} /> : null}
                  <View style={styles.row}>
                    <Text variant="label" style={styles.flex} numberOfLines={1}>
                      {t.subject}
                    </Text>
                    <Badge
                      tone={t.status === "resolved" || t.status === "closed" ? "success" : "info"}
                    >
                      {TICKET_STATUS_LABEL[t.status]}
                    </Badge>
                  </View>
                  <Text variant="caption" tone="ink3">
                    {ts("seller.help.ticketMeta", {
                      ticketNo: t.ticketNo,
                      when: formatRelativeDay(t.updatedAt),
                    })}
                  </Text>
                  {last?.fromSupport ? (
                    <Text variant="bodySm" tone="ink2" numberOfLines={3}>
                      {ts("seller.help.supportReply", { body: last.body })}
                    </Text>
                  ) : null}
                </View>
              );
            })}
          </Card>
        ) : null}

        <Card style={styles.card}>
          <Text variant="h3">{ts("seller.help.commonQuestions")}</Text>
          {FAQ.map((f, i) => {
            const isOpen = open === f.q;
            return (
              <View key={f.q}>
                {i > 0 ? <Divider style={styles.divider} /> : null}
                <Pressable
                  onPress={() => setOpen(isOpen ? null : f.q)}
                  accessibilityRole="button"
                  accessibilityState={{ expanded: isOpen }}
                  style={styles.faqHead}
                >
                  <Text variant="label" style={styles.flex}>
                    {f.q}
                  </Text>
                  {isOpen ? (
                    <CaretDown size={18} color={color.ink3} />
                  ) : (
                    <CaretRight size={18} color={color.ink3} />
                  )}
                </Pressable>
                {isOpen ? (
                  <Text variant="bodySm" tone="ink2">
                    {f.a}
                  </Text>
                ) : null}
              </View>
            );
          })}
        </Card>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  body: { padding: gutter, gap: s(5) },
  card: { gap: s(3) },
  row: { flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  multiline: { minHeight: 112, textAlignVertical: "top" },
  ticket: { gap: 2 },
  divider: { marginVertical: 6 },
  faqHead: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 44 },
});
