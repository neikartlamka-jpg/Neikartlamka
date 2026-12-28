import { useMutation } from "@tanstack/react-query";
import {
  REVIEW_REPORT_REASONS,
  type ReviewReportReason,
} from "@toumun/contracts";
import { Button, Field, RadioRow, Sheet, Text, s } from "@toumun/ui-native";
import { useState } from "react";
import { View } from "react-native";
import { useApi } from "../lib/api";
import { errorMessage } from "../lib/errors";
import { useAppT as useT } from "@toumun/i18n/app";

/** "Report this review": a reason and an optional note for the NEIKart team. The review stays up until they decide. */
export function ReportReviewSheet({
  reviewId,
  authorName,
  onClose,
}: {
  reviewId: string;
  authorName: string;
  onClose: () => void;
}) {
  const t = useT();
  const api = useApi();
  const [reason, setReason] = useState<ReviewReportReason | null>(null);
  const [note, setNote] = useState("");
  const mutation = useMutation({
    mutationFn: () =>
      api.account.reportReview({ reviewId, reason: reason!, note: note.trim() || undefined }),
  });

  return (
    <Sheet
      visible
      title={mutation.isSuccess ? t("app.reviews.reportThanks") : t("app.reviews.reportTitle")}
      caption={mutation.isSuccess ? undefined : t("app.reviews.reviewBy", { name: authorName })}
      onClose={onClose}
      footer={
        mutation.isSuccess ? (
          <Button title={t("app.reviews.done")} full onPress={onClose} />
        ) : (
          <Button
            title={t("app.reviews.sendReport")}
            full
            disabled={!reason}
            loading={mutation.isPending}
            onPress={() => mutation.mutate()}
          />
        )
      }
    >
      {mutation.isSuccess ? (
        <Text variant="body" tone="ink2">
          {t("app.reviews.reportSentBody")}
        </Text>
      ) : (
        <View style={{ gap: s(2) }}>
          <Text variant="label">{t("app.reviews.reportWhatsWrong")}</Text>
          {REVIEW_REPORT_REASONS.map((r) => (
            <RadioRow
              key={r}
              label={t(`reviewReport.${r}`)}
              selected={reason === r}
              onPress={() => setReason(r)}
            />
          ))}
          <Field
            label={t("app.reviews.reportNote")}
            value={note}
            onChangeText={setNote}
            multiline
            maxLength={500}
            style={{ minHeight: 72, textAlignVertical: "top" }}
          />
          {mutation.isError ? (
            <Text variant="bodySm" tone="danger" accessibilityLiveRegion="polite">
              {errorMessage(mutation.error)}
            </Text>
          ) : null}
        </View>
      )}
    </Sheet>
  );
}
