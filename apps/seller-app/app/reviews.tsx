import { useState } from "react";
import { RefreshControl, StyleSheet, View } from "react-native";
import { FlashList } from "@shopify/flash-list";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Star } from "phosphor-react-native/src/icons/Star";
import {
  REVIEW_REPORT_REASONS,
  REVIEW_REPORT_REASON_LABEL,
  type ReviewReportReason,
  type SellerReviewRow,
} from "@toumun/contracts";
import { ts } from "@toumun/i18n/seller";
import { formatRelativeDay } from "@toumun/utils/date";
import {
  Badge,
  Button,
  Card,
  Chip,
  EmptyState,
  ErrorState,
  Field,
  Loading,
  RadioRow,
  Sheet,
  Text,
  color,
  gutter,
  s,
} from "@toumun/ui-native";
import { Gate, errorText } from "../src/components/screen";
import { useAuth } from "../src/lib/auth-context";

type Show = "all" | "unanswered";

export default function ReviewsScreen() {
  return (
    <Gate permission="catalog" title={ts("seller.reviews.title")}>
      <Reviews />
    </Gate>
  );
}

function Reviews() {
  const { api } = useAuth();
  const queryClient = useQueryClient();
  const [show, setShow] = useState<Show>("unanswered");
  const [replying, setReplying] = useState<SellerReviewRow | null>(null);
  const [reporting, setReporting] = useState<SellerReviewRow | null>(null);
  const reviews = useQuery({ queryKey: ["reviews", "list"], queryFn: () => api.reviews.list({}) });

  const update = (row: SellerReviewRow) => {
    queryClient.setQueryData<SellerReviewRow[]>(["reviews", "list"], (old) =>
      old?.map((r) => (r.id === row.id ? row : r)),
    );
    void queryClient.invalidateQueries({ queryKey: ["seller", "home"] });
  };

  const all = reviews.data ?? [];
  const unanswered = all.filter((r) => !r.sellerReply).length;
  const rows = show === "unanswered" ? all.filter((r) => !r.sellerReply) : all;
  const average = all.length ? all.reduce((n, r) => n + r.rating, 0) / all.length : 0;

  if (reviews.isPending) return <Loading label={ts("seller.reviews.app.loading")} />;
  if (reviews.isError)
    return (
      <ErrorState
        message={ts("seller.reviews.app.loadFailed")}
        onRetry={() => void reviews.refetch()}
      />
    );

  return (
    <View style={styles.root}>
      <View style={styles.head}>
        {all.length > 0 ? (
          <Text tone="ink2">
            {ts("seller.reviews.app.summary", {
              average: average.toFixed(1),
              count: all.length,
            })}
          </Text>
        ) : null}
        <View style={styles.chips}>
          <Chip
            label={ts("seller.reviews.app.waiting", { count: unanswered })}
            selected={show === "unanswered"}
            onPress={() => setShow("unanswered")}
          />
          <Chip
            label={ts("seller.common.all")}
            selected={show === "all"}
            onPress={() => setShow("all")}
          />
        </View>
      </View>
      {rows.length === 0 ? (
        <EmptyState
          icon={<Star size={32} color={color.ink3} />}
          title={
            show === "unanswered" && all.length > 0
              ? ts("seller.reviews.app.caughtUp")
              : ts("seller.reviews.noneYet")
          }
          body={
            show === "unanswered" && all.length > 0
              ? ts("seller.reviews.app.caughtUpBody")
              : ts("seller.reviews.app.emptyBody")
          }
        />
      ) : (
        <FlashList
          data={rows}
          keyExtractor={(r) => r.id}
          contentContainerStyle={styles.list}
          ItemSeparatorComponent={() => <View style={styles.gap} />}
          refreshControl={
            <RefreshControl
              refreshing={reviews.isRefetching}
              tintColor={color.navy}
              colors={[color.navy]}
              onRefresh={() => void reviews.refetch()}
            />
          }
          renderItem={({ item }) => (
            <ReviewCard
              review={item}
              onReply={() => setReplying(item)}
              onReport={() => setReporting(item)}
            />
          )}
        />
      )}
      {/* Keyed by review, so each one opens with an empty form. */}
      <ReplySheet
        key={`reply-${replying?.id}`}
        review={replying}
        onClose={() => setReplying(null)}
        onDone={update}
      />
      <ReportSheet
        key={`report-${reporting?.id}`}
        review={reporting}
        onClose={() => setReporting(null)}
        onDone={update}
      />
    </View>
  );
}

function Stars({ rating }: { rating: number }) {
  return (
    <View style={styles.stars} accessible accessibilityLabel={ts("seller.reviews.app.stars", { rating })}>
      {[1, 2, 3, 4, 5].map((n) => (
        <Star
          key={n}
          size={14}
          weight={n <= rating ? "fill" : "regular"}
          color={n <= rating ? color.navy : color.control}
        />
      ))}
    </View>
  );
}

function ReviewCard({
  review,
  onReply,
  onReport,
}: {
  review: SellerReviewRow;
  onReply: () => void;
  onReport: () => void;
}) {
  return (
    <Card style={styles.card}>
      <View style={styles.row}>
        <Stars rating={review.rating} />
        <Text variant="caption" tone="ink3" style={styles.flex}>
          {review.authorName} · {formatRelativeDay(review.createdAt)}
        </Text>
        {review.verified ? <Badge tone="success">{ts("seller.reviews.verified")}</Badge> : null}
      </View>
      <Text variant="label" numberOfLines={1}>
        {review.productTitle}
      </Text>
      {review.body ? <Text>{review.body}</Text> : null}
      {review.sellerReply ? (
        <View style={styles.reply}>
          <Text variant="caption" tone="ink3">
            {ts("seller.reviews.yourReply")}
          </Text>
          <Text variant="bodySm">{review.sellerReply}</Text>
        </View>
      ) : null}
      <View style={styles.actions}>
        {!review.sellerReply ? <Button title={ts("seller.reviews.reply")} size="sm" onPress={onReply} /> : null}
        {review.reported ? (
          <Badge tone="info">{ts("seller.reviews.app.reported")}</Badge>
        ) : (
          <Button
            title={ts("seller.reviews.reportToNeikart")}
            size="sm"
            variant="ghost"
            onPress={onReport}
          />
        )}
      </View>
    </Card>
  );
}

function ReplySheet({
  review,
  onClose,
  onDone,
}: {
  review: SellerReviewRow | null;
  onClose: () => void;
  onDone: (row: SellerReviewRow) => void;
}) {
  const { api } = useAuth();
  const [text, setText] = useState("");
  const reply = useMutation({
    mutationFn: () => api.reviews.reply({ reviewId: review!.id, reply: text.trim() }),
    onSuccess: (row) => {
      onDone(row);
      onClose();
    },
  });
  const valid = text.trim().length >= 2 && text.trim().length <= 1000;
  return (
    <Sheet
      visible={review !== null}
      title={ts("seller.reviews.app.replyTitle")}
      caption={review?.productTitle}
      onClose={onClose}
      footer={
        <Button
          title={ts("seller.reviews.postReply")}
          full
          loading={reply.isPending}
          disabled={!valid}
          onPress={() => reply.mutate()}
        />
      }
    >
      {review?.body ? (
        <Text tone="ink2" numberOfLines={4}>
          “{review.body}”
        </Text>
      ) : null}
      <Field
        label={ts("seller.reviews.yourReply")}
        help={ts("seller.reviews.app.replyHelp")}
        value={text}
        onChangeText={setText}
        multiline
        maxLength={1000}
        style={styles.multiline}
        error={reply.isError ? errorText(reply.error) : null}
      />
    </Sheet>
  );
}

function ReportSheet({
  review,
  onClose,
  onDone,
}: {
  review: SellerReviewRow | null;
  onClose: () => void;
  onDone: (row: SellerReviewRow) => void;
}) {
  const { api } = useAuth();
  const [reason, setReason] = useState<ReviewReportReason | null>(null);
  const [note, setNote] = useState("");
  const report = useMutation({
    mutationFn: () =>
      api.reviews.report({
        reviewId: review!.id,
        reason: reason!,
        note: note.trim() || undefined,
      }),
    onSuccess: () => {
      if (review) onDone({ ...review, reported: true });
      onClose();
    },
  });
  return (
    <Sheet
      visible={review !== null}
      title={ts("seller.reviews.reportToNeikart")}
      caption={review?.productTitle}
      onClose={onClose}
      footer={
        <Button
          title={ts("seller.reviews.report.send")}
          full
          loading={report.isPending}
          disabled={!reason}
          onPress={() => report.mutate()}
        />
      }
    >
      <Text variant="bodySm" tone="ink2">
        {ts("seller.reviews.app.reportBody")}
      </Text>
      {REVIEW_REPORT_REASONS.map((r) => (
        <RadioRow
          key={r}
          label={REVIEW_REPORT_REASON_LABEL[r]}
          selected={reason === r}
          onPress={() => setReason(r)}
        />
      ))}
      <Field
        label={ts("seller.reviews.app.reportNote")}
        value={note}
        onChangeText={setNote}
        maxLength={500}
        multiline
        style={styles.multiline}
        error={report.isError ? errorText(report.error) : null}
      />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  flex: { flex: 1 },
  head: { padding: gutter, gap: s(3) },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  list: { paddingHorizontal: gutter, paddingBottom: gutter },
  gap: { height: s(3) },
  card: { gap: s(2) },
  row: { flexDirection: "row", alignItems: "center", gap: 8 },
  stars: { flexDirection: "row", gap: 2 },
  reply: { backgroundColor: color.sunken, borderRadius: 8, padding: s(3), gap: 2 },
  actions: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 },
  multiline: { minHeight: 96, textAlignVertical: "top" },
});
