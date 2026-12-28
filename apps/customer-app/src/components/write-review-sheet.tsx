import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { ReviewableItem } from "@toumun/contracts";
import { Button, Field, Sheet, Text, color, haptic, s } from "@toumun/ui-native";
import { Star } from "phosphor-react-native/src/icons/Star";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { useApi } from "../lib/api";
import { errorMessage } from "../lib/errors";
import { useAppT as useT } from "@toumun/i18n/app";
import {
  ReviewPhotoPicker,
  reviewPhotoIds,
  reviewPhotosUploading,
  type PickedReviewPhoto,
} from "./review-photos";

const WORDS = [
  "app.reviews.word1",
  "app.reviews.word2",
  "app.reviews.word3",
  "app.reviews.word4",
  "app.reviews.word5",
] as const;

/** Rate a delivered item: stars (required) and a few words (optional). One review per item. */
export function WriteReviewSheet({ item, onClose }: { item: ReviewableItem; onClose: () => void }) {
  const t = useT();
  const api = useApi();
  const qc = useQueryClient();
  const [rating, setRating] = useState(0);
  const [body, setBody] = useState("");
  const [photos, setPhotos] = useState<PickedReviewPhoto[]>([]);
  const [photoNote, setPhotoNote] = useState<string | null>(null);
  const uploading = reviewPhotosUploading(photos);
  const mutation = useMutation({
    mutationFn: () =>
      api.account.createReview({
        orderItemId: item.orderItemId,
        rating,
        body: body.trim(),
        photoIds: reviewPhotoIds(photos),
      }),
    onSuccess: () => {
      haptic.success();
      void qc.invalidateQueries({ queryKey: ["account.reviewable"] });
      void qc.invalidateQueries({ queryKey: ["account.reviews"] });
      onClose();
    },
  });

  return (
    <Sheet
      visible
      title={t("app.reviews.rateTitle")}
      caption={item.variantLabel ? `${item.title} · ${item.variantLabel}` : item.title}
      onClose={onClose}
      footer={
        <Button
          title={t("app.reviews.post")}
          full
          disabled={rating === 0 || uploading}
          loading={mutation.isPending}
          onPress={() => mutation.mutate()}
        />
      }
    >
      <View style={{ gap: s(2) }}>
        <View style={{ flexDirection: "row", gap: s(2) }}>
          {[1, 2, 3, 4, 5].map((n) => (
            <Pressable
              key={n}
              onPress={() => {
                haptic.select();
                setRating(n);
              }}
              accessibilityRole="button"
              accessibilityLabel={t("app.reviews.stars", { count: n })}
              accessibilityState={{ selected: rating === n }}
              hitSlop={6}
            >
              <Star
                size={36}
                weight={n <= rating ? "fill" : "regular"}
                color={n <= rating ? color.warning : color.ink3}
              />
            </Pressable>
          ))}
        </View>
        <Text variant="bodySm" tone="ink2">
          {rating ? t(WORDS[rating - 1]!) : t("app.reviews.tapStar")}
        </Text>
      </View>
      <Field
        label={t("app.reviews.bodyLabel")}
        value={body}
        onChangeText={setBody}
        multiline
        maxLength={2000}
        placeholder={t("app.reviews.bodyPlaceholder")}
        style={{ minHeight: 96, textAlignVertical: "top" }}
      />
      <ReviewPhotoPicker
        orderItemId={item.orderItemId}
        photos={photos}
        onChange={setPhotos}
        onError={setPhotoNote}
      />
      {photoNote ? (
        <Text variant="bodySm" tone="danger">
          {photoNote}
        </Text>
      ) : null}
      <Text variant="caption" tone="ink3">
        {t("app.reviews.shownWith")}
      </Text>
      {mutation.isError ? (
        <Text variant="bodySm" tone="danger" accessibilityLiveRegion="polite">
          {errorMessage(mutation.error)}
        </Text>
      ) : null}
    </Sheet>
  );
}
