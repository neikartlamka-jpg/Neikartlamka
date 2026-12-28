import { useState } from "react";
import { Pressable, RefreshControl, StyleSheet, View } from "react-native";
import { FlashList } from "@shopify/flash-list";
import { useLocalSearchParams, useRouter } from "expo-router";
import { CaretRight } from "phosphor-react-native/src/icons/CaretRight";
import { ChatsCircle } from "phosphor-react-native/src/icons/ChatsCircle";
import { Clock } from "phosphor-react-native/src/icons/Clock";
import { Image as ImageIcon } from "phosphor-react-native/src/icons/Image";
import { Scales } from "phosphor-react-native/src/icons/Scales";
import { SELLER_CASE_SHOW, type SellerCaseRow } from "@toumun/contracts";
import { ts } from "@toumun/i18n/seller";
import {
  Badge,
  Button,
  Card,
  Chip,
  EmptyState,
  ErrorState,
  Loading,
  Text,
  color,
  gutter,
  s,
} from "@toumun/ui-native";
import { HowDisputesWork } from "../../src/components/dispute-parts";
import { ScreenHeader } from "../../src/components/screen";
import { useAuth } from "../../src/lib/auth-context";
import { caseStatus, deadline, KIND_LABEL } from "../../src/lib/disputes";
import { ago } from "../../src/lib/format";
import { useDisputes, useStaffMe } from "../../src/lib/queries";

type Tab = "disputes" | "mine";
type Show = (typeof SELLER_CASE_SHOW)[number];
const SHOW_LABEL: Record<Show, string> = {
  open: ts("seller.disputes.show.open"),
  done: ts("seller.disputes.show.done"),
  all: ts("seller.disputes.show.all"),
};

/**
 * Disputes and tickets (phase2plan.md 4.5), the same cases as the seller website's /disputes: customer disputes about
 * this shop's orders with the reply deadline, and the member's own questions to NEIKart. Opens from Account → More,
 * from the Today list and from /disputes links.
 */
export default function DisputesScreen() {
  const { me, loading } = useAuth();
  const staff = useStaffMe(!loading && Boolean(me));
  const title = ts("seller.disputes.title");
  if (loading || staff.isPending)
    return (
      <>
        <ScreenHeader title={title} />
        <Loading label={ts("seller.disputes.app.loading")} />
      </>
    );
  if (staff.isError || !staff.data)
    return (
      <>
        <ScreenHeader title={title} />
        <ErrorState message={ts("seller.auth.couldntLoadShop")} onRetry={() => void staff.refetch()} />
      </>
    );
  return (
    <>
      <ScreenHeader title={title} />
      <Disputes canDisputes={staff.data.permissions.includes("orders")} />
    </>
  );
}

function Disputes({ canDisputes }: { canDisputes: boolean }) {
  const router = useRouter();
  const params = useLocalSearchParams<{ tab?: string; show?: string }>();
  const [tab, setTab] = useState<Tab>(!canDisputes || params.tab === "mine" ? "mine" : "disputes");
  const [show, setShow] = useState<Show>(SELLER_CASE_SHOW.find((x) => x === params.show) ?? "open");
  const list = useDisputes(tab, show);
  const [pulling, setPulling] = useState(false);
  const counts = list.data?.counts;

  const header = (
    <View style={styles.head}>
      <Text variant="bodySm" tone="ink2">
        {ts("seller.disputes.description")}
      </Text>
      {canDisputes ? (
        <View style={styles.chips} accessibilityRole="tablist" accessibilityLabel={ts("seller.disputes.tabsLabel")}>
          <Chip
            label={
              counts && (counts.needsReply || counts.disputesOpen)
                ? `${ts("seller.disputes.tab.disputes")} (${counts.needsReply || counts.disputesOpen})`
                : ts("seller.disputes.tab.disputes")
            }
            selected={tab === "disputes"}
            onPress={() => setTab("disputes")}
          />
          <Chip
            label={
              counts?.mineOpen
                ? `${ts("seller.disputes.tab.mine")} (${counts.mineOpen})`
                : ts("seller.disputes.tab.mine")
            }
            selected={tab === "mine"}
            onPress={() => setTab("mine")}
          />
        </View>
      ) : null}
      <View style={styles.chips} accessibilityLabel={ts("seller.disputes.showLabel")}>
        {SELLER_CASE_SHOW.map((x) => (
          <Chip key={x} label={SHOW_LABEL[x]} selected={show === x} onPress={() => setShow(x)} />
        ))}
      </View>
    </View>
  );

  const footer = (
    <View style={styles.footer}>
      {tab === "disputes" ? <HowDisputesWork /> : null}
      <Button
        title={ts("seller.disputes.askUs")}
        variant="secondary"
        full
        onPress={() => router.push("/help")}
      />
    </View>
  );

  if (list.isPending)
    return (
      <View style={styles.root}>
        {header}
        <Loading label={ts("seller.disputes.app.loading")} />
      </View>
    );
  if (list.isError)
    return (
      <View style={styles.root}>
        {header}
        <ErrorState message={ts("seller.disputes.app.loadFailed")} onRetry={() => void list.refetch()} />
      </View>
    );

  const empty = (
    <EmptyState
      icon={<Scales size={32} color={color.ink3} />}
      title={
        tab === "mine"
          ? ts("seller.disputes.emptyMineTitle")
          : show === "done"
            ? ts("seller.disputes.emptyDoneTitle")
            : ts("seller.disputes.emptyOpenTitle")
      }
      body={
        tab === "mine"
          ? ts("seller.disputes.emptyMineBody")
          : show === "done"
            ? ts("seller.disputes.emptyDoneBody")
            : ts("seller.disputes.emptyOpenBody")
      }
    />
  );

  return (
    <View style={styles.root}>
      <FlashList
        data={list.data.items}
        keyExtractor={(c) => c.id}
        contentContainerStyle={styles.list}
        ListHeaderComponent={header}
        ListEmptyComponent={empty}
        ListFooterComponent={footer}
        ItemSeparatorComponent={() => <View style={styles.gap} />}
        refreshControl={
          <RefreshControl
            refreshing={pulling}
            tintColor={color.navy}
            colors={[color.navy]}
            onRefresh={() => {
              setPulling(true);
              void list.refetch().finally(() => setPulling(false));
            }}
          />
        }
        renderItem={({ item }) => (
          <CaseCard c={item} onPress={() => router.push(`/disputes/${item.id}`)} />
        )}
      />
    </View>
  );
}

function CaseCard({ c, onPress }: { c: SellerCaseRow; onPress: () => void }) {
  const [label, tone] = caseStatus(c.kind, c.status);
  const due = deadline(c);
  const dueTone = due?.late ? "danger" : due?.soon ? "warning" : "ink2";
  const dueColor = due?.late ? color.danger : due?.soon ? color.warning : color.ink2;
  const spoken = [label, c.needsReply ? ts("seller.disputes.needsReply") : null, due?.text]
    .filter(Boolean)
    .join(". ");
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={ts("seller.disputes.app.openCase", {
        subject: c.subject,
        status: spoken,
        meta: `${c.ticketNo}, ${KIND_LABEL[c.kind]}`,
      })}
      style={({ pressed }) => [pressed ? styles.pressed : null]}
    >
      <Card style={styles.card}>
        <View style={styles.badges}>
          <Badge tone={tone}>{label}</Badge>
          {c.needsReply ? <Badge tone="navy">{ts("seller.disputes.needsReply")}</Badge> : null}
        </View>
        {due ? (
          <View style={styles.meta}>
            <Clock size={16} color={dueColor} />
            <Text variant="label" tone={dueTone} style={styles.flex}>
              {due.text}
            </Text>
          </View>
        ) : null}
        <View style={styles.titleRow}>
          <Text variant="label" numberOfLines={2} style={styles.flex}>
            {c.subject}
          </Text>
          <CaretRight size={16} color={color.ink3} />
        </View>
        <Text variant="caption" tone="ink3">
          {[
            c.ticketNo,
            KIND_LABEL[c.kind],
            c.order ? ts("seller.disputes.order", { subOrderNo: c.order.subOrderNo }) : null,
          ]
            .filter(Boolean)
            .join(" · ")}
        </Text>
        <View style={styles.meta}>
          <ChatsCircle size={14} color={color.ink3} />
          <Text variant="caption" tone="ink3">
            {ts("seller.disputes.messages", { count: c.messageCount })}
          </Text>
          {c.photoCount ? (
            <>
              <ImageIcon size={14} color={color.ink3} />
              <Text variant="caption" tone="ink3">
                {ts("seller.disputes.photos", { count: c.photoCount })}
              </Text>
            </>
          ) : null}
          <Text variant="caption" tone="ink3" style={styles.flex} numberOfLines={1}>
            {ts("seller.disputes.lastActivity", { when: ago(c.lastMessageAt ?? c.createdAt) })}
          </Text>
        </View>
      </Card>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  flex: { flex: 1 },
  head: { gap: s(3), paddingBottom: s(3) },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  list: { padding: gutter },
  gap: { height: s(3) },
  footer: { gap: s(3), paddingTop: s(5) },
  card: { gap: s(2) },
  badges: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  meta: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 6 },
  titleRow: { flexDirection: "row", alignItems: "flex-start", gap: 8 },
  pressed: { opacity: 0.7 },
});
