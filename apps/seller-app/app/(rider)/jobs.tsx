import { useState } from "react";
import { Linking, Pressable, RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { STATUS_LABEL, statusTone } from "@toumun/domain";
import { ts } from "@toumun/i18n/seller";
import { formatINR } from "@toumun/utils/money";
import { MAX_DELIVERY_ATTEMPTS, type RiderCashRow, type RiderJob } from "@toumun/contracts";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Loading,
  Notice,
  StatPill,
  Text,
  color,
  gutter,
  radius,
  s,
} from "@toumun/ui-native";
import { ReasonSheet } from "../../src/components/reason-sheet";
import { useAuth } from "../../src/lib/auth-context";
import {
  pendingFor,
  useRiderQueue,
  type QueuedAction,
  type StepType,
} from "../../src/lib/rider-queue";
import { useOnboardingState, useRiderJobs } from "../../src/lib/queries";
import { openInMaps } from "../../src/lib/maps";
import { MapPin } from "phosphor-react-native/src/icons/MapPin";

const SITE = process.env.EXPO_PUBLIC_SITE_URL ?? "https://neikart.in";

export default function RiderJobs() {
  const router = useRouter();
  const { api, me } = useAuth();
  const queryClient = useQueryClient();
  const jobs = useRiderJobs();
  const isSeller = me?.roles.includes("seller") ?? false;
  const onboarding = useOnboardingState(isSeller);
  const { queue, actions, results, offline, syncing } = useRiderQueue();
  const [failing, setFailing] = useState<RiderJob | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [agree, setAgree] = useState(false);
  const [dutyError, setDutyError] = useState<string | null>(null);

  const setOnDuty = useMutation({
    mutationFn: ({ onDuty, acceptTerms }: { onDuty: boolean; acceptTerms?: boolean }) =>
      api.rider.setOnDuty({ onDuty, acceptTerms, channel: "app" }),
    onMutate: () => setDutyError(null),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["rider", "jobs"] }),
    onError: () => setDutyError(ts("seller.rider.dutyChangeFailed")),
  });

  // Pickups and failed attempts go through the offline queue: saved on the phone, sent now or when back online.
  async function pickup(job: RiderJob) {
    if (!queue) return;
    setActionError(null);
    setBusyId(job.sellerOrderId);
    try {
      const out = await queue.run({
        type: "pickup",
        sellerOrderId: job.sellerOrderId,
        subOrderNo: job.subOrderNo,
      });
      if (out.kind === "refused") {
        queue.dismiss(out.id);
        setActionError(out.message);
      }
    } finally {
      setBusyId(null);
    }
  }

  async function fail(job: RiderJob, reason: string) {
    if (!queue) return;
    setFailing(null);
    setActionError(null);
    const out = await queue.run({
      type: "fail",
      sellerOrderId: job.sellerOrderId,
      subOrderNo: job.subOrderNo,
      reason,
    });
    if (out.kind === "refused") {
      queue.dismiss(out.id);
      setActionError(out.message);
    }
  }

  // One-tap steps (re-attempt, back to shop, return pickup and drop) go through the same offline queue.
  async function step(job: RiderJob, type: StepType) {
    if (!queue) return;
    setActionError(null);
    setBusyId(`${type}:${job.sellerOrderId}`);
    try {
      const out = await queue.run({
        type,
        sellerOrderId: job.sellerOrderId,
        subOrderNo: job.subOrderNo,
      });
      if (out.kind === "refused") {
        queue.dismiss(out.id);
        setActionError(out.message);
      }
    } finally {
      setBusyId(null);
    }
  }

  const openDeliver = (job: RiderJob) =>
    router.push({
      pathname: "/(rider)/deliver/[sellerOrderId]",
      params: {
        sellerOrderId: job.sellerOrderId,
        subOrderNo: job.subOrderNo,
        codAmountPaise: String(job.codAmountPaise),
      },
    });

  /** Buttons for a failed delivery (R3), a parcel going back to the shop, or a return being carried. */
  function stepActions(job: RiderJob, waitingHere: boolean) {
    if (waitingHere) return {};
    const btn = (label: string, type: StepType) => ({
      label,
      loading: busyId === `${type}:${job.sellerOrderId}`,
      onPress: () => void step(job, type),
    });
    if (job.kind === "return")
      return { primary: btn(ts("seller.rider.handedToShop"), "returnDropped") };
    if (job.kind === "rto")
      return { primary: btn(ts("seller.rider.handedBackToShop"), "finishRto") };
    return job.attempts < MAX_DELIVERY_ATTEMPTS
      ? {
          primary: btn(ts("seller.common.tryAgain"), "reattempt"),
          secondary: btn(ts("seller.rider.takeBackToShop"), "startRto"),
        }
      : { primary: btn(ts("seller.rider.takeBackToShop"), "startRto") };
  }

  if (jobs.isPending) return <Loading label={ts("seller.rider.loadingJobs")} />;
  // With a saved list, keep showing it when a refresh fails (no signal); the banner says so.
  if (!jobs.data)
    return (
      <ErrorState
        message={
          offline
            ? ts("seller.rider.noSignalNoSavedJobs")
            : ts("seller.rider.loadJobsFailed")
        }
        onRetry={() => void jobs.refetch()}
      />
    );
  const { available, mine, deliveredToday, cashInHandPaise, onDuty, termsAccepted } = jobs.data;
  const cashToday = jobs.data.cashToday ?? { items: [], totalPaise: 0 };
  const availableReturns = jobs.data.availableReturns ?? [];
  // Jobs picked up on the phone but not yet synced move to "My deliveries" straight away.
  const pickedHere = available.filter((j) => pendingFor(actions, j.sellerOrderId).pickup);
  // Jobs taken on the phone (claim) also move to "My deliveries" straight away.
  const claimedHere = available.filter(
    (j) => pendingFor(actions, j.sellerOrderId).step?.type === "claim",
  );
  const returnsHere = availableReturns.filter(
    (j) => pendingFor(actions, j.sellerOrderId).step?.type === "returnPickup",
  );
  const myJobs = [...mine, ...pickedHere, ...claimedHere, ...returnsHere];
  const openJobs = available.filter((j) => {
    const p = pendingFor(actions, j.sellerOrderId);
    return !p.pickup && p.step?.type !== "claim";
  });
  const openReturns = availableReturns.filter((j) => !pendingFor(actions, j.sellerOrderId).step);
  const waiting = actions.filter((a) => a.state === "waiting");
  const refused = actions.filter((a) => a.state === "refused");
  const toggleDuty = () => {
    if (!onDuty && !termsAccepted && !agree)
      return setDutyError(ts("seller.rider.acceptTermsFirstApp"));
    setOnDuty.mutate({
      onDuty: !onDuty,
      acceptTerms: !onDuty && !termsAccepted ? true : undefined,
    });
  };
  const canSwitchToSeller = isSeller && onboarding.data?.status === "active";

  return (
    <ScrollView
      contentContainerStyle={styles.body}
      refreshControl={
        <RefreshControl refreshing={jobs.isFetching} onRefresh={() => void jobs.refetch()} />
      }
    >
      <Text variant="h1">{ts("seller.rider.deliveryJobs")}</Text>
      {canSwitchToSeller ? (
        <Button
          title={ts("seller.rider.switchToSeller")}
          variant="secondary"
          onPress={() => router.push("/(tabs)")}
          full
        />
      ) : null}

      <Card style={styles.card}>
        <View style={styles.flexRow}>
          <View style={styles.flex}>
            <Text variant="label">{onDuty ? ts("seller.rider.onDuty") : ts("seller.rider.offDuty")}</Text>
            <Text variant="caption" tone="ink2">
              {onDuty ? ts("seller.rider.onDutyHintApp") : ts("seller.rider.offDutyHintApp")}
            </Text>
          </View>
          <Button
            title={onDuty ? ts("seller.rider.goOffDuty") : ts("seller.rider.goOnDuty")}
            variant={onDuty ? "secondary" : "primary"}
            size="sm"
            loading={setOnDuty.isPending}
            onPress={toggleDuty}
          />
        </View>
        {!termsAccepted ? (
          <Pressable
            accessibilityRole="checkbox"
            accessibilityState={{ checked: agree }}
            onPress={() => setAgree((a) => !a)}
            style={styles.agree}
          >
            <View style={[styles.box, agree ? styles.boxOn : null]}>
              {agree ? <Text style={styles.tick}>✓</Text> : null}
            </View>
            <Text variant="bodySm" style={styles.flex}>
              {/* The two links sit inside one message; split it around their placeholders. */}
              {ts("seller.rider.termsAgree")
                .split(/(\{terms\}|\{privacy\})/)
                .map((part, i) =>
                  part === "{terms}" || part === "{privacy}" ? (
                    <Text
                      key={i}
                      variant="bodySm"
                      style={styles.link}
                      onPress={() =>
                        Linking.openURL(
                          `${SITE}/legal/${part === "{terms}" ? "rider-terms" : "privacy"}`,
                        )
                      }
                    >
                      {part === "{terms}"
                        ? ts("seller.rider.riderTerms")
                        : ts("seller.common.privacyPolicy")}
                    </Text>
                  ) : (
                    part
                  ),
                )}
            </Text>
          </Pressable>
        ) : null}
        {dutyError ? <Notice tone="danger">{dutyError}</Notice> : null}
      </Card>

      <View style={styles.statRow}>
        <StatPill
          label={ts("seller.rider.deliveredToday")}
          value={deliveredToday}
          tone="success"
        />
        <StatPill label={ts("seller.rider.cashInHand")} value={formatINR(cashInHandPaise)} />
      </View>

      {waiting.length > 0 ? (
        <Notice
          tone={offline ? "warning" : "info"}
          action={
            !syncing && queue ? (
              <Button
                title={ts("seller.rider.syncNow")}
                variant="secondary"
                size="sm"
                onPress={() => void queue.flush()}
              />
            ) : undefined
          }
        >
          {offline
            ? ts("seller.rider.offlineWaiting", { count: waiting.length })
            : syncing
              ? ts("seller.rider.syncingActions", { count: waiting.length })
              : ts("seller.rider.actionsWaiting", { count: waiting.length })}
        </Notice>
      ) : offline ? (
        <Notice tone="warning">{ts("seller.rider.offlineSavedJobs")}</Notice>
      ) : null}

      {refused.map((a) => (
        <RefusedNotice
          key={a.id}
          action={a}
          onDismiss={() => queue?.dismiss(a.id)}
          onRetry={
            a.type === "deliver"
              ? () => {
                  const job = myJobs.find((j) => j.sellerOrderId === a.sellerOrderId);
                  queue?.dismiss(a.id);
                  if (job) openDeliver(job);
                }
              : undefined
          }
        />
      ))}

      {results
        .filter((r) => r.ok)
        .map((r) => (
          <Notice
            key={r.id}
            tone="success"
            action={
              <Button
                title={ts("seller.common.ok")}
                variant="ghost"
                size="sm"
                onPress={() => queue?.dismissResult(r.id)}
              />
            }
          >
            {ts("seller.rider.orderMessage", { orderNo: r.subOrderNo, message: r.message })}
          </Notice>
        ))}

      {actionError ? <Notice tone="danger">{actionError}</Notice> : null}

      <Text variant="h3">{ts("seller.rider.myDeliveries")}</Text>
      {myJobs.length === 0 ? (
        <EmptyState
          title={ts("seller.rider.noActiveDeliveries")}
          body={ts("seller.rider.pickUpJobBelow")}
        />
      ) : (
        myJobs.map((job, i) => {
          const p = pendingFor(actions, job.sellerOrderId);
          // The server sends the rider's jobs in route order (R1); ones taken on the phone follow.
          const stop = job.nextStop ? { n: i + 1, text: stopText(job) } : undefined;
          // Taken before it's packed: go to the shop; pick it up once the shop marks it ready.
          if (job.kind === "delivery" && (isPacking(job) || job.status === "ready_for_pickup"))
            return (
              <JobCard
                key={job.sellerOrderId}
                job={job}
                mine
                stop={stop}
                pending={
                  p.pickup
                    ? { label: ts("seller.rider.pickedUpWaiting") }
                    : p.step?.type === "claim"
                      ? { label: ts("seller.rider.takenWaiting") }
                      : undefined
                }
                primary={
                  job.status === "ready_for_pickup" && !p.pickup
                    ? {
                        label: ts("seller.rider.pickUp"),
                        loading: busyId === job.sellerOrderId,
                        onPress: () => void pickup(job),
                      }
                    : undefined
                }
              />
            );
          if (job.kind !== "delivery" || job.status === "delivery_failed")
            return (
              <JobCard
                key={`${job.kind}-${job.sellerOrderId}`}
                job={job}
                stop={stop}
                pending={
                  p.step
                    ? { label: ts("seller.rider.stepWaiting", { step: STEP_PENDING[p.step.type] }) }
                    : undefined
                }
                {...stepActions(job, Boolean(p.step))}
              />
            );
          const closedHere = Boolean(p.deliver || p.fail);
          return (
            <JobCard
              key={job.sellerOrderId}
              job={job}
              stop={stop}
              pending={
                p.deliver
                  ? {
                      label: ts("seller.rider.deliveredCodeNotChecked"),
                      note: ts("seller.rider.deliveredSavedNote"),
                    }
                  : p.fail
                    ? {
                        label: ts("seller.rider.problemReportedWaiting"),
                        note: ts("seller.rider.quotedReason", { reason: p.fail.reason }),
                      }
                    : p.pickup
                      ? { label: ts("seller.rider.pickedUpWaiting") }
                      : undefined
              }
              primary={
                closedHere
                  ? undefined
                  : { label: ts("seller.rider.markDelivered"), onPress: () => openDeliver(job) }
              }
              secondary={
                closedHere
                  ? undefined
                  : { label: ts("seller.rider.reportAProblem"), onPress: () => setFailing(job) }
              }
            />
          );
        })
      )}

      <CashToday items={cashToday.items} totalPaise={cashToday.totalPaise} />

      <Text variant="h3">{ts("seller.rider.availableNearby")}</Text>
      {!onDuty ? (
        <Notice tone="info">{ts("seller.rider.goOnDutyToSeeJobs")}</Notice>
      ) : openJobs.length === 0 ? (
        <EmptyState
          title={ts("seller.rider.noJobsTitle")}
          body={ts("seller.rider.noJobsBody")}
        />
      ) : (
        openJobs.map((job) => (
          <JobCard
            key={job.sellerOrderId}
            job={job}
            primary={
              isPacking(job)
                ? {
                    label: ts("seller.rider.takeJob"),
                    loading: busyId === `claim:${job.sellerOrderId}`,
                    onPress: () => void step(job, "claim"),
                  }
                : {
                    label: ts("seller.rider.pickUp"),
                    loading: busyId === job.sellerOrderId,
                    onPress: () => void pickup(job),
                  }
            }
          />
        ))
      )}

      {onDuty && openReturns.length ? (
        <>
          <Text variant="h3">{ts("seller.rider.returnsToCollect")}</Text>
          {openReturns.map((job) => (
            <JobCard
              key={`return-${job.sellerOrderId}`}
              job={job}
              primary={{
                label: ts("seller.rider.collectedTheReturn"),
                loading: busyId === `returnPickup:${job.sellerOrderId}`,
                onPress: () => void step(job, "returnPickup"),
              }}
            />
          ))}
        </>
      ) : null}

      <ReasonSheet
        visible={failing !== null}
        title={ts("seller.rider.whatWentWrong")}
        submitLabel={ts("seller.rider.reportProblem")}
        onClose={() => setFailing(null)}
        onSubmit={(reason) => {
          if (failing) void fail(failing, reason);
        }}
      />
    </ScrollView>
  );
}

/** Offered from the moment the shop accepts (phase1plan.md 9.12): it can be taken, not yet picked up. */
const isPacking = (job: RiderJob) =>
  job.kind === "delivery" && (job.status === "accepted" || job.status === "packed");

/** What the rider does at this job's next stop (R1). */
function stopText(job: RiderJob): string {
  if (job.nextStop === "pickup") return ts("seller.rider.pickUpAt", { name: job.pickup.name });
  if (job.kind === "delivery") return ts("seller.rider.deliverToName", { name: job.drop.name });
  if (job.kind === "return") return ts("seller.rider.handReturnTo", { name: job.drop.name });
  return ts("seller.rider.takeBackTo", { name: job.drop.name });
}

/** End-of-day summary (R2): today's cash-on-delivery payments, by order, and the total to hand over. */
function CashToday({ items, totalPaise }: { items: RiderCashRow[]; totalPaise: number }) {
  return (
    <Card style={styles.card}>
      <View style={styles.flexRow}>
        <Text variant="h3" style={styles.flex}>
          {ts("seller.rider.todaysCash")}
        </Text>
        <Text variant="body" weight="semibold" tabular>
          {formatINR(totalPaise)}
        </Text>
      </View>
      {items.length === 0 ? (
        <Text variant="bodySm" tone="ink2">
          {ts("seller.rider.noCashToday")}
        </Text>
      ) : (
        <>
          {items.map((c) => (
            <View
              key={c.sellerOrderId}
              style={styles.cashRow}
              accessible
              accessibilityLabel={ts("seller.rider.cashRowLabel", {
                orderNo: c.subOrderNo,
                amount: formatINR(c.amountPaise),
                time: clock(c.collectedAt),
              })}
            >
              <Text variant="bodySm" weight="medium" tabular style={styles.flex}>
                {c.subOrderNo}
              </Text>
              <Text variant="caption" tone="ink2" tabular>
                {clock(c.collectedAt)}
              </Text>
              <Text variant="bodySm" tabular style={styles.cashAmount}>
                {formatINR(c.amountPaise)}
              </Text>
            </View>
          ))}
          <View style={[styles.cashRow, styles.cashTotal]}>
            <Text variant="label" style={styles.flex}>
              {ts("seller.rider.totalToHandOver", { count: items.length })}
            </Text>
            <Text variant="label" tabular style={styles.cashAmount}>
              {formatINR(totalPaise)}
            </Text>
          </View>
        </>
      )}
    </Card>
  );
}

const clock = (iso: string, minusMinutes = 0) =>
  new Date(new Date(iso).getTime() - minusMinutes * 60_000).toLocaleTimeString("en-IN", {
    timeZone: "Asia/Kolkata",
    hour: "numeric",
    minute: "2-digit",
  });

const REFUSED_TITLE: Record<QueuedAction["type"], string> = {
  claim: ts("seller.rider.refused.claim"),
  pickup: ts("seller.rider.refused.pickup"),
  deliver: ts("seller.rider.refused.deliver"),
  fail: ts("seller.rider.refused.fail"),
  proof: ts("seller.rider.refused.proof"),
  reattempt: ts("seller.rider.refused.reattempt"),
  startRto: ts("seller.rider.refused.startRto"),
  finishRto: ts("seller.rider.refused.finishRto"),
  returnPickup: ts("seller.rider.refused.returnPickup"),
  returnDropped: ts("seller.rider.refused.returnDropped"),
};

const STEP_PENDING: Record<StepType, string> = {
  claim: ts("seller.rider.step.taken"),
  reattempt: ts("seller.rider.step.tryingAgain"),
  startRto: ts("seller.rider.badge.goingBackToShop"),
  finishRto: ts("seller.rider.step.handedBack"),
  returnPickup: ts("seller.rider.step.returnCollected"),
  returnDropped: ts("seller.rider.step.handedToShop"),
};

/** An action the server refused on sync (wrong code, job taken by someone else…): the rider decides what next. */
function RefusedNotice({
  action,
  onDismiss,
  onRetry,
}: {
  action: QueuedAction;
  onDismiss: () => void;
  onRetry?: () => void;
}) {
  return (
    <Card style={styles.refused}>
      <Text
        variant="label"
        tone="danger"
      >
        {ts("seller.rider.orderMessage", {
          orderNo: action.subOrderNo,
          message: REFUSED_TITLE[action.type],
        })}
      </Text>
      <Text variant="bodySm" tone="ink2">
        {action.error ?? ts("seller.rider.serverRefused")}
      </Text>
      <View style={styles.actions}>
        {onRetry ? <Button title={ts("seller.rider.enterCodeAgain")} size="sm" onPress={onRetry} /> : null}
        <Button title={ts("seller.common.dismiss")} variant="ghost" size="sm" onPress={onDismiss} />
      </View>
    </Card>
  );
}

function JobCard({
  job,
  mine = false,
  primary,
  secondary,
  pending,
  stop,
}: {
  job: RiderJob;
  /** Taken by this rider (changes the "shop is packing" hint). */
  mine?: boolean;
  /** Its place in the rider's route (R1): stop number and what happens there. */
  stop?: { n: number; text: string };
  primary?: { label: string; loading?: boolean; onPress: () => void };
  secondary?: { label: string; onPress: () => void };
  /** Something done on the phone that the server hasn't confirmed yet. */
  pending?: { label: string; note?: string };
}) {
  // A return starts at the customer and ends at the shop; a parcel going back (RTO) ends at the shop.
  const customer = job.kind === "return" ? job.pickup : job.drop;
  // A job nobody has taken shows only the customer's locality (the API leaves name and phone blank until then).
  const revealed = Boolean(customer.phone);
  const place = (p: { name: string; address: string }) => [p.name, p.address].filter(Boolean).join(", ");
  const mapToPickup =
    job.kind === "return" ? ts("seller.rider.mapToCustomer") : ts("seller.rider.mapToShop");
  const mapToDrop =
    job.kind === "delivery" ? ts("seller.rider.mapToCustomer") : ts("seller.rider.mapToShop");
  return (
    <Card style={styles.jobCard}>
      {stop ? (
        <View style={styles.flexRow} accessibilityLabel={ts("seller.rider.stopLabel", { n: stop.n, text: stop.text })}>
          <View style={styles.stopDot}>
            <Text variant="caption" tone="white" tabular>
              {String(stop.n)}
            </Text>
          </View>
          <Text variant="caption" tone="ink2" style={styles.flex} numberOfLines={1}>
            {stop.text}
          </Text>
        </View>
      ) : null}
      <View style={styles.flexRow}>
        <Text variant="body" weight="semibold" tabular style={styles.flex}>
          {job.subOrderNo}
        </Text>
        <Badge tone={pending ? "warning" : statusTone(job.status)}>
          {pending ? pending.label : STATUS_LABEL[job.status]}
        </Badge>
      </View>
      {pending?.note ? (
        <Text variant="caption" tone="ink2">
          {pending.note}
        </Text>
      ) : null}
      <Text variant="bodySm" tone="ink2">
        {job.distanceText
          ? ts("seller.rider.itemCountDistance", {
              count: job.itemCount,
              distance: job.distanceText,
            })
          : ts("seller.rider.itemCount", { count: job.itemCount })}
      </Text>
      <View style={styles.addressRow}>
        <Text variant="caption" tone="ink3">
          {job.kind === "return" ? ts("seller.rider.collect") : ts("seller.rider.pickup")}
        </Text>
        <Text variant="bodySm" style={styles.flex} numberOfLines={1}>
          {place(job.pickup)}
        </Text>
      </View>
      <View style={styles.addressRow}>
        <Text variant="caption" tone="ink3">
          {ts("seller.rider.drop")}
        </Text>
        <Text variant="bodySm" style={styles.flex} numberOfLines={1}>
          {place(job.drop)}
        </Text>
      </View>
      {revealed ? null : (
        <Text variant="caption" tone="ink3">
          {ts("seller.rider.detailsAfterTaking")}
        </Text>
      )}
      {job.promisedBy && job.minutesLeft !== null ? (
        <Text variant="bodySm" weight="semibold" tone={job.minutesLeft > 10 ? "warning" : "danger"}>
          {job.minutesLeft > 0
            ? ts("seller.rider.deliverByMinLeft", {
                time: new Date(job.promisedBy).toLocaleTimeString("en-IN", {
                  timeZone: "Asia/Kolkata",
                  hour: "numeric",
                  minute: "2-digit",
                }),
                minutes: job.minutesLeft,
              })
            : ts("seller.rider.oneHourMinLate", { minutes: -job.minutesLeft })}
        </Text>
      ) : null}
      {isPacking(job) ? (
        <Text variant="caption" tone="ink2">
          {mine
            ? job.promisedBy
              ? ts("seller.rider.packingBeAtCounter", { time: clock(job.promisedBy, 30) })
              : ts("seller.rider.packingHeadThere")
            : ts("seller.rider.packingTakeNow")}
        </Text>
      ) : job.kind === "return" ? (
        <Text variant="caption" tone="ink2">
          {ts("seller.rider.returnNoteApp")}
        </Text>
      ) : job.kind === "rto" ? (
        <Text variant="caption" tone="ink2">
          {ts("seller.rider.rtoNoteApp")}
        </Text>
      ) : job.status === "delivery_failed" ? (
        <Text variant="caption" tone="warning">
          {ts("seller.rider.attemptMissedShort", { attempt: job.attempts, max: MAX_DELIVERY_ATTEMPTS })}
        </Text>
      ) : null}
      {job.codAmountPaise > 0 ? (
        <Badge tone="warning">
          {ts("seller.rider.collectAmount", { amount: formatINR(job.codAmountPaise) })}
        </Badge>
      ) : null}
      {revealed ? (
        <View style={styles.actions}>
          <Button
            title={ts("seller.rider.callCustomer")}
            variant="ghost"
            size="sm"
            onPress={() => void Linking.openURL(`tel:${customer.phone}`)}
          />
        </View>
      ) : null}
      <View style={styles.actions}>
        {revealed || job.kind !== "return" ? (
          <Button
            title={mapToPickup}
            variant="secondary"
            size="sm"
            icon={<MapPin size={16} color={color.ink} />}
            accessibilityLabel={ts("seller.rider.openNameInMaps", { name: job.pickup.name })}
            onPress={() => void openInMaps(job.pickup)}
          />
        ) : null}
        {revealed || job.kind !== "delivery" ? (
          <Button
            title={mapToDrop}
            variant="secondary"
            size="sm"
            icon={<MapPin size={16} color={color.ink} />}
            accessibilityLabel={ts("seller.rider.openDropInMaps", { name: job.drop.name })}
            onPress={() => void openInMaps(job.drop)}
          />
        ) : null}
      </View>
      {primary || secondary ? (
        <View style={styles.actions}>
          {primary ? (
            <Button
              title={primary.label}
              loading={primary.loading}
              onPress={primary.onPress}
              style={styles.flex}
            />
          ) : null}
          {secondary ? (
            <Button title={secondary.label} variant="ghost" onPress={secondary.onPress} />
          ) : null}
        </View>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  agree: {
    flexDirection: "row",
    gap: s(3),
    alignItems: "flex-start",
    minHeight: 48,
    marginTop: s(3),
  },
  box: {
    width: 22,
    height: 22,
    borderRadius: radius.sm,
    borderWidth: 1.5,
    borderColor: color.ink3,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 1,
  },
  boxOn: { backgroundColor: color.navy, borderColor: color.navy },
  tick: { color: "#FFFFFF", fontSize: 14, lineHeight: 16 },
  link: { color: color.navy, textDecorationLine: "underline" },
  body: { padding: gutter, gap: s(4) },
  card: { gap: s(2) },
  flexRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  flex: { flex: 1 },
  statRow: { flexDirection: "row", flexWrap: "wrap", gap: s(3) },
  jobCard: { gap: s(2) },
  refused: { gap: s(2), borderColor: color.danger, borderWidth: 1 },
  addressRow: { flexDirection: "row", gap: 8 },
  actions: { flexDirection: "row", gap: 8 },
  stopDot: {
    minWidth: 20,
    height: 20,
    paddingHorizontal: 4,
    borderRadius: 10,
    backgroundColor: color.navy,
    alignItems: "center",
    justifyContent: "center",
  },
  cashRow: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 32 },
  cashAmount: { minWidth: 72, textAlign: "right" },
  cashTotal: { borderTopWidth: 1, borderTopColor: color.line, paddingTop: s(2) },
});
