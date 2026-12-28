import { RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { useRouter } from "expo-router";
import { Bicycle } from "phosphor-react-native/src/icons/Bicycle";
import { formatDate } from "@toumun/utils/date";
import { formatINR } from "@toumun/utils/money";
import { formatPhone } from "@toumun/utils/phone";
import {
  Badge,
  Button,
  Card,
  Divider,
  ErrorState,
  KeyValue,
  Loading,
  Text,
  color,
  gutter,
  s,
} from "@toumun/ui-native";
import { useUnreadNotifications } from "../../src/components/notification-bell";
import { ShopMenu } from "../../src/components/shop-menu";
import { useAuth } from "../../src/lib/auth-context";
import { ROLE_LABEL, type SellerPermission } from "@toumun/contracts";
import { useDisputesWaiting, usePayouts, useSellerHome, useStaffMe } from "../../src/lib/queries";
import { paymentFeeLabel, ts } from "@toumun/i18n/seller";
import { feeRateForLabel } from "@toumun/domain";

export default function Account() {
  const router = useRouter();
  const { me, signOut } = useAuth();
  const home = useSellerHome();
  const staff = useStaffMe();
  const can = (p: SellerPermission) => staff.data?.permissions.includes(p) ?? false;
  // Earnings and bank details only for roles that may see them (the owner).
  const payouts = usePayouts(can("payouts"));
  const isRider = me?.roles.includes("rider") ?? false;
  const unread = useUnreadNotifications().data?.unread ?? 0;
  const disputesWaiting = useDisputesWaiting(can("orders"));

  return (
    <ScrollView
      contentContainerStyle={styles.body}
      refreshControl={
        <RefreshControl
          refreshing={home.isFetching || payouts.isFetching}
          onRefresh={() =>
            void Promise.all([
              home.refetch(),
              staff.refetch(),
              can("payouts") ? payouts.refetch() : null,
            ])
          }
        />
      }
    >
      <Text variant="h1">{ts("seller.account.title")}</Text>

      <Card style={styles.card}>
        <KeyValue label={ts("seller.account.name")} value={me?.name ?? ""} />
        {me?.phone ? (
          <KeyValue label={ts("seller.account.phone")} value={formatPhone(me.phone)} />
        ) : null}
        {home.data ? (
          <KeyValue label={ts("seller.account.shop")} value={home.data.store.name} />
        ) : null}
        {staff.data ? (
          <KeyValue label={ts("seller.account.yourRole")} value={ROLE_LABEL[staff.data.role]} />
        ) : null}
      </Card>

      <ShopMenu can={can} waiting={{ disputes: disputesWaiting }} />

      {can("staff") ? (
        <Card style={styles.card}>
          <View style={styles.row}>
            <Text variant="h3" style={styles.flex}>
              {ts("seller.nav.staff")}
            </Text>
            <Button
              title={ts("seller.common.manage")}
              variant="ghost"
              size="sm"
              onPress={() => router.push("/staff")}
            />
          </View>
          <Text variant="bodySm" tone="ink2">
            {ts("seller.account.staffBody")}
          </Text>
        </Card>
      ) : null}

      <Card style={styles.card}>
        <View style={styles.row}>
          <Text variant="h3" style={styles.flex}>
            {ts("seller.account.notificationsHeading")}
          </Text>
          <Button
            title={ts("seller.common.open")}
            variant="ghost"
            size="sm"
            onPress={() => router.push("/notifications")}
            accessibilityLabel={
              unread
                ? ts("seller.account.openNotificationsUnread", { count: unread })
                : ts("seller.account.openNotifications")
            }
          />
        </View>
        <Text variant="bodySm" tone="ink2">
          {unread
            ? ts("seller.account.notificationsUnread", { count: unread })
            : ts("seller.account.notificationsCaughtUp")}
        </Text>
      </Card>

      <Card style={styles.card}>
        <View style={styles.row}>
          <Text variant="h3" style={styles.flex}>
            {ts("seller.account.settingsTitle")}
          </Text>
          <Button
            title={ts("seller.common.open")}
            variant="ghost"
            size="sm"
            onPress={() => router.push("/account-settings")}
            accessibilityLabel={ts("seller.account.openSettings")}
          />
        </View>
        <Text variant="bodySm" tone="ink2">
          {can("payouts")
            ? ts("seller.account.settingsSummaryPayouts")
            : ts("seller.account.settingsSummary")}
        </Text>
      </Card>

      {isRider ? (
        <Button
          title={ts("seller.account.switchToRider")}
          variant="secondary"
          icon={<Bicycle size={20} color={color.navy} />}
          onPress={() => router.push("/(rider)/jobs")}
          full
        />
      ) : null}

      {can("settings") ? (
        <>
          <Card style={styles.card}>
            <View style={styles.row}>
              <Text variant="h3" style={styles.flex}>
                {ts("seller.account.myStore")}
              </Text>
              <Button
                title={ts("seller.common.edit")}
                variant="ghost"
                size="sm"
                onPress={() => router.push("/my-store")}
              />
            </View>
            <Text variant="bodySm" tone="ink2">
              {ts("seller.account.myStoreBody")}
            </Text>
          </Card>

          <Card style={styles.card}>
            <View style={styles.row}>
              <Text variant="h3" style={styles.flex}>
                {ts("seller.nav.shopSettings")}
              </Text>
              <Button
                title={ts("seller.common.edit")}
                variant="ghost"
                size="sm"
                onPress={() => router.push("/shop-settings")}
              />
            </View>
            <Text variant="bodySm" tone="ink2">
              {ts("seller.account.shopSettingsBody")}
            </Text>
          </Card>
        </>
      ) : null}

      {can("payouts") ? (
        <Card style={styles.card}>
          <Text variant="h3">{ts("seller.account.payouts.title")}</Text>
          {payouts.isPending ? (
            <Loading label={ts("seller.account.payouts.loading")} />
          ) : payouts.isError ? (
            <ErrorState
              message={ts("seller.account.payouts.loadFailed")}
              onRetry={() => void payouts.refetch()}
            />
          ) : (
            <>
              <KeyValue
                label={ts("seller.account.payouts.balance")}
                value={formatINR(payouts.data.balancePaise)}
                strong
                tone="success"
              />
              <KeyValue
                label={ts("seller.account.payouts.upcoming")}
                value={formatINR(payouts.data.upcomingPaise)}
              />
              {payouts.data.lines.length > 0 ? (
                <View style={styles.lines}>
                  <Divider style={styles.divider} />
                  {payouts.data.lines.slice(0, 8).map((line) => (
                    <View key={line.subOrderNo} style={styles.lineRow}>
                      <View style={styles.flex}>
                        <Text variant="bodySm" tabular>
                          {line.subOrderNo}
                        </Text>
                        <Text variant="caption" tone="ink3">
                          {formatDate(line.date)}
                        </Text>
                        {line.discountFundedPaise > 0 ? (
                          <Text variant="caption" tone="ink3" tabular>
                            {ts("seller.account.payouts.discountFunded", {
                              amount: formatINR(line.discountFundedPaise),
                            })}
                          </Text>
                        ) : null}
                        {line.paymentFeePaise > 0 ? (
                          <Text variant="caption" tone="ink3" tabular>
                            {ts("seller.account.payouts.paymentFee", {
                              line: paymentFeeLabel(line.paymentFeeBps),
                              amount: formatINR(line.paymentFeePaise),
                            })}
                          </Text>
                        ) : null}
                        {line.refundAdjustmentPaise > 0 ? (
                          <Text variant="caption" tone="ink3" tabular>
                            {ts("seller.account.payouts.refundAdjustment", {
                              amount: formatINR(line.refundAdjustmentPaise),
                            })}
                          </Text>
                        ) : null}
                      </View>
                      <View style={styles.lineRight}>
                        <Text variant="bodySm" weight="medium" tabular>
                          {formatINR(Math.max(0, line.payablePaise - line.refundAdjustmentPaise))}
                        </Text>
                        <Badge tone={line.settled ? "success" : "neutral"}>
                          {line.settled
                            ? ts("seller.account.payouts.settled")
                            : ts("seller.account.payouts.pending")}
                        </Badge>
                      </View>
                    </View>
                  ))}
                  {payouts.data.paymentFee.shopPays || payouts.data.lines.some((l) => l.paymentFeePaise > 0) ? (
                    <Text variant="caption" tone="ink3">
                      {ts("seller.payouts.paymentFeeNote", {
                        line: paymentFeeLabel(
                          feeRateForLabel(
                            payouts.data.lines.map((l) => l.paymentFeeBps),
                            payouts.data.paymentFee.bps,
                          ),
                        ),
                      })}
                    </Text>
                  ) : null}
                </View>
              ) : null}
              {payouts.data.history.length > 0 ? (
                <View style={styles.lines}>
                  <Divider style={styles.divider} />
                  <Text variant="h3">{ts("seller.payouts.history.title")}</Text>
                  {payouts.data.history.slice(0, 6).map((h) => (
                    <View key={h.id} style={styles.lineRow}>
                      <View style={styles.flex}>
                        <Text variant="bodySm">
                          {formatDate(h.periodStart)} – {formatDate(h.periodEnd)}
                        </Text>
                        <Text variant="caption" tone="ink3" tabular>
                          {h.utr
                            ? ts("seller.account.payouts.utr", { utr: h.utr })
                            : ts("seller.account.payouts.noBankReference")}
                        </Text>
                      </View>
                      <View style={styles.lineRight}>
                        <Text variant="bodySm" weight="medium" tabular>
                          {formatINR(h.netPaise)}
                        </Text>
                        <Badge
                          tone={
                            h.status === "paid"
                              ? "success"
                              : h.status === "failed"
                                ? "danger"
                                : "neutral"
                          }
                        >
                          {h.status === "paid"
                            ? ts("seller.payouts.status.paid")
                            : h.status === "failed"
                              ? ts("seller.payouts.status.failed")
                              : h.status === "on_hold"
                                ? ts("seller.payouts.status.onHold")
                                : ts("seller.payouts.status.scheduled")}
                        </Badge>
                      </View>
                    </View>
                  ))}
                </View>
              ) : null}
              <Text variant="caption" tone="ink3">
                {ts("seller.account.payoutsNote")}
              </Text>
            </>
          )}
        </Card>
      ) : null}

      <Button
        title={ts("seller.common.signOut")}
        variant="ghost"
        onPress={() => void signOut()}
        full
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  body: { padding: gutter, gap: s(5) },
  card: { gap: s(2) },
  row: { flexDirection: "row", alignItems: "center", gap: 12 },
  flex: { flex: 1 },
  lines: { gap: s(2) },
  divider: { marginVertical: 4 },
  lineRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  lineRight: { alignItems: "flex-end", gap: 4 },
});
