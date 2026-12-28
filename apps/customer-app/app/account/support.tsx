import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { MyTicket } from "@toumun/contracts";
import { useAppT as useT } from "@toumun/i18n/app";
import { formatDate, formatDateTime } from "@toumun/utils/date";
import { Badge, type BadgeTone, Button, EmptyState, ErrorState, Field, Loading, Text, color, gutter, s } from "@toumun/ui-native";
import { router } from "expo-router";
import { CaretDown } from "phosphor-react-native/src/icons/CaretDown";
import { CaretRight } from "phosphor-react-native/src/icons/CaretRight";
import { useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, View } from "react-native";
import { RequireAuth } from "../../src/components/require-auth";
import { useApi } from "../../src/lib/api";
import { errorMessage } from "../../src/lib/errors";

export default function MyTicketsScreen() {
  return (
    <RequireAuth next="/account/support">
      <TicketsBody />
    </RequireAuth>
  );
}

const TONE: Record<MyTicket["status"], BadgeTone> = { open: "info", acknowledged: "navy", resolved: "success", closed: "neutral" };

function TicketsBody() {
  const t = useT();
  const api = useApi();
  const query = useQuery({ queryKey: ["support.tickets"], queryFn: () => api.support.tickets({}) });
  const [openId, setOpenId] = useState<string | null>(null);

  if (query.isPending) return <Loading label={t("app.support.loading")} />;
  if (query.isError) return <ErrorState message={errorMessage(query.error)} onRetry={() => query.refetch()} />;
  if (query.data.length === 0) {
    return <EmptyState title={t("app.support.emptyTitle")} body={t("app.support.emptyBody")} action={<Button title={t("footer.reportProblem")} onPress={() => router.push("/account/report")} />} />;
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <ScrollView style={{ backgroundColor: color.canvas }} contentContainerStyle={{ padding: gutter, gap: s(3), paddingBottom: s(10) }} keyboardShouldPersistTaps="handled">
        <Button title={t("app.support.reportNew")} variant="secondary" onPress={() => router.push("/account/report")} />
        {query.data.map((tk) => (
          <TicketCard key={tk.id} ticket={tk} open={openId === tk.id} onToggle={() => setOpenId(openId === tk.id ? null : tk.id)} />
        ))}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function TicketCard({ ticket, open, onToggle }: { ticket: MyTicket; open: boolean; onToggle: () => void }) {
  const t = useT();
  const api = useApi();
  const queryClient = useQueryClient();
  const [reply, setReply] = useState("");

  const mutation = useMutation({
    mutationFn: () => api.support.reply({ id: ticket.id, message: reply.trim() }),
    onSuccess: (updated) => {
      queryClient.setQueryData<MyTicket[]>(["support.tickets"], (old) => old?.map((tk) => (tk.id === updated.id ? updated : tk)));
      setReply("");
    },
  });

  const canReply = ticket.status !== "closed";
  const last = ticket.messages[ticket.messages.length - 1];

  return (
    <View style={{ borderWidth: 1, borderColor: color.line, borderRadius: 12, backgroundColor: color.surface, overflow: "hidden" }}>
      <Pressable
        onPress={onToggle}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        style={({ pressed }) => [{ padding: s(3), gap: s(2) }, pressed ? { backgroundColor: color.sunken } : null]}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: s(2) }}>
          <View style={{ flex: 1 }}>
            <Text variant="label" numberOfLines={2}>
              {ticket.subject}
            </Text>
            <Text variant="caption" tone="ink3">
              {ticket.ticketNo} · {formatDate(ticket.createdAt)}
              {ticket.order ? ` · ${ticket.order.subOrderNo || ticket.order.orderNo}` : ""}
            </Text>
          </View>
          {open ? <CaretDown size={18} color={color.ink3} /> : <CaretRight size={18} color={color.ink3} />}
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: s(2) }}>
          <Badge tone={TONE[ticket.status]}>{ticket.statusLabel}</Badge>
          {!open && last ? (
            <Text variant="caption" tone="ink3" numberOfLines={1} style={{ flex: 1 }}>
              {t(last.fromSupport ? "app.support.lastFromSupport" : "app.support.lastFromYou", { body: last.body })}
            </Text>
          ) : null}
        </View>
      </Pressable>

      {open ? (
        <View style={{ padding: s(3), paddingTop: 0, gap: s(2) }}>
          {ticket.status === "open" && ticket.acknowledgeBy ? (
            <Text variant="caption" tone="ink3">
              {t("app.support.replyBy", { date: formatDate(ticket.acknowledgeBy) })}
            </Text>
          ) : null}
          {ticket.messages.map((m) => (
            <View
              key={m.id}
              style={{
                alignSelf: m.fromSupport ? "flex-start" : "flex-end",
                maxWidth: "88%",
                backgroundColor: m.fromSupport ? color.sunken : color.navySubtle,
                borderRadius: 10,
                padding: s(2),
                gap: 2,
              }}
            >
              <Text variant="caption" tone="ink3">
                {m.fromSupport ? t("app.support.fromSupport") : t("app.support.fromYou")} · {formatDateTime(m.createdAt)}
              </Text>
              <Text variant="bodySm" selectable>
                {m.body}
              </Text>
            </View>
          ))}
          {ticket.order ? <Button title={t("app.support.viewOrder")} size="sm" variant="ghost" onPress={() => router.push(`/order/${ticket.order?.id ?? ""}`)} /> : null}
          {canReply ? (
            <View style={{ gap: s(2) }}>
              <Field label={t("app.support.reply")} value={reply} onChangeText={setReply} multiline maxLength={2000} style={{ minHeight: 72, textAlignVertical: "top" }} />
              {mutation.isError ? (
                <Text variant="bodySm" tone="danger">
                  {errorMessage(mutation.error)}
                </Text>
              ) : null}
              <Button title={t("app.support.sendReply")} size="sm" loading={mutation.isPending} disabled={reply.trim().length < 2} onPress={() => mutation.mutate()} />
            </View>
          ) : (
            <Text variant="caption" tone="ink3">
              {t("app.support.closed")}
            </Text>
          )}
        </View>
      ) : null}
    </View>
  );
}
