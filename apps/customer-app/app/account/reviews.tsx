import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { MyReview } from "@toumun/contracts";
import { formatDate } from "@toumun/utils/date";
import { Badge, Button, EmptyState, ErrorState, Field, Loading, Sheet, Text, color, gutter, s } from "@toumun/ui-native";
import { FlashList } from "@shopify/flash-list";
import { Image } from "expo-image";
import { router } from "expo-router";
import { PencilSimple } from "phosphor-react-native/src/icons/PencilSimple";
import { Star } from "phosphor-react-native/src/icons/Star";
import { Trash } from "phosphor-react-native/src/icons/Trash";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { RequireAuth } from "../../src/components/require-auth";
import { useApi } from "../../src/lib/api";
import { confirmAction } from "../../src/lib/confirm";
import { errorMessage } from "../../src/lib/errors";
import { mediaUrl } from "../../src/lib/media";
import { useAppT as useT } from "@toumun/i18n/app";

export default function MyReviewsScreen() {
  return (
    <RequireAuth next="/account/reviews">
      <ReviewsBody />
    </RequireAuth>
  );
}

const STATUS_LABEL = {
  published: "app.reviews.statusPublished",
  hidden: "app.reviews.statusHidden",
  reported: "app.reviews.statusReported",
} as const satisfies Record<MyReview["status"], string>;

function Stars({ rating, size = 16 }: { rating: number; size?: number }) {
  const t = useT();
  return (
    <View style={{ flexDirection: "row", gap: 2 }} accessibilityLabel={t("app.reviews.outOf5", { rating })}>
      {[1, 2, 3, 4, 5].map((n) => (
        <Star key={n} size={size} weight={n <= rating ? "fill" : "regular"} color={n <= rating ? color.warning : color.ink3} />
      ))}
    </View>
  );
}

function ReviewsBody() {
  const t = useT();
  const api = useApi();
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: ["account.reviews"], queryFn: () => api.account.reviews({}) });
  const [editing, setEditing] = useState<MyReview | null>(null);

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.account.deleteReview({ id }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["account.reviews"] }),
  });

  function confirmDelete(r: MyReview) {
    confirmAction({
      title: t("app.reviews.deleteTitle"),
      message: t("app.reviews.deleteMessage", { title: r.product.title }),
      confirmText: t("app.reviews.delete"),
      destructive: true,
      onConfirm: () => deleteMutation.mutate(r.id),
    });
  }

  if (query.isPending) return <Loading label={t("app.reviews.loading")} />;
  if (query.isError) return <ErrorState message={errorMessage(query.error)} onRetry={() => query.refetch()} />;
  if (query.data.length === 0) return <EmptyState title={t("app.reviews.emptyTitle")} body={t("app.reviews.emptyBody")} />;

  return (
    <View style={{ flex: 1 }}>
      {deleteMutation.isError ? (
        <Text variant="bodySm" tone="danger" style={{ paddingHorizontal: gutter, paddingTop: s(3) }}>
          {errorMessage(deleteMutation.error)}
        </Text>
      ) : null}
      <FlashList
        data={query.data}
        keyExtractor={(r) => r.id}
        contentContainerStyle={{ padding: gutter }}
        ItemSeparatorComponent={() => <View style={{ height: s(3) }} />}
        renderItem={({ item }) => (
          <View style={{ borderWidth: 1, borderColor: color.line, borderRadius: 12, padding: s(3), gap: s(2), backgroundColor: color.surface }}>
            <Pressable onPress={() => router.push(`/product/${item.product.slug}`)} accessibilityRole="link" style={{ flexDirection: "row", alignItems: "center", gap: s(2) }}>
              <View style={{ width: 44, height: 44, borderRadius: 6, backgroundColor: color.sunken, overflow: "hidden" }}>
                {item.product.imageKey ? <Image source={{ uri: mediaUrl(item.product.imageKey, 200) ?? undefined }} style={{ width: "100%", height: "100%" }} contentFit="cover" /> : null}
              </View>
              <View style={{ flex: 1 }}>
                <Text variant="label" numberOfLines={2}>
                  {item.product.title}
                </Text>
                <Text variant="caption" tone="ink3">
                  {item.storeName} · {formatDate(item.createdAt)}
                </Text>
              </View>
            </Pressable>
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
              <Stars rating={item.rating} />
              <Badge tone={item.status === "published" ? "success" : "warning"}>{t(STATUS_LABEL[item.status])}</Badge>
            </View>
            {item.body ? <Text variant="bodySm">{item.body}</Text> : null}
            {item.sellerReply ? (
              <View style={{ backgroundColor: color.sunken, borderRadius: 8, padding: s(2), gap: 2 }}>
                <Text variant="caption" tone="ink3">
                  {t("app.reviews.replyFrom", { shop: item.storeName })}
                </Text>
                <Text variant="bodySm" tone="ink2">
                  {item.sellerReply}
                </Text>
              </View>
            ) : null}
            <View style={{ flexDirection: "row", gap: s(2) }}>
              <Button title={t("app.reviews.edit")} size="sm" variant="secondary" icon={<PencilSimple size={16} color={color.ink} />} onPress={() => setEditing(item)} />
              <Button
                title={t("app.reviews.delete")}
                size="sm"
                variant="ghost"
                icon={<Trash size={16} color={color.danger} />}
                loading={deleteMutation.isPending && deleteMutation.variables === item.id}
                onPress={() => confirmDelete(item)}
              />
            </View>
          </View>
        )}
      />
      {editing ? <EditReviewSheet key={editing.id} review={editing} onClose={() => setEditing(null)} /> : null}
    </View>
  );
}

function EditReviewSheet({ review, onClose }: { review: MyReview; onClose: () => void }) {
  const t = useT();
  const api = useApi();
  const queryClient = useQueryClient();
  const [rating, setRating] = useState(review.rating);
  const [body, setBody] = useState(review.body);
  const [error, setError] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: () => api.account.updateReview({ id: review.id, rating, body: body.trim() }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["account.reviews"] });
      onClose();
    },
    onError: (e: unknown) => setError(errorMessage(e)),
  });

  return (
    <Sheet
      visible
      title={t("app.reviews.editTitle")}
      caption={review.product.title}
      onClose={onClose}
      footer={<Button title={t("app.reviews.save")} full loading={mutation.isPending} disabled={body.length > 2000} onPress={() => mutation.mutate()} />}
    >
      <View style={{ gap: s(2) }}>
        <Text variant="label">{t("app.reviews.yourRating")}</Text>
        <View style={{ flexDirection: "row", gap: s(2) }}>
          {[1, 2, 3, 4, 5].map((n) => (
            <Pressable key={n} onPress={() => setRating(n)} accessibilityRole="button" accessibilityLabel={t("app.reviews.stars", { count: n })} accessibilityState={{ selected: rating === n }} hitSlop={6}>
              <Star size={32} weight={n <= rating ? "fill" : "regular"} color={n <= rating ? color.warning : color.ink3} />
            </Pressable>
          ))}
        </View>
      </View>
      <Field label={t("app.reviews.yourReview")} value={body} onChangeText={setBody} multiline maxLength={2000} style={{ minHeight: 96, textAlignVertical: "top" }} />
      {error ? (
        <Text variant="bodySm" tone="danger">
          {error}
        </Text>
      ) : null}
    </Sheet>
  );
}
