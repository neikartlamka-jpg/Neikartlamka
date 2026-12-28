import { useState } from "react";
import {
  KeyboardAvoidingView,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { Image } from "expo-image";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type * as ImagePicker from "expo-image-picker";
import { Camera } from "phosphor-react-native/src/icons/Camera";
import { Clock } from "phosphor-react-native/src/icons/Clock";
import { ImageSquare } from "phosphor-react-native/src/icons/ImageSquare";
import { SealCheck } from "phosphor-react-native/src/icons/SealCheck";
import { X } from "phosphor-react-native/src/icons/X";
import { MAX_DISPUTE_REPLY_PHOTOS, type SellerCaseDetail } from "@toumun/contracts";
import { ts } from "@toumun/i18n/seller";
import { formatDate, formatDateTime } from "@toumun/utils/date";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Field,
  IconButton,
  Loading,
  Notice,
  Text,
  color,
  gutter,
  haptic,
  s,
} from "@toumun/ui-native";
import { HowDisputesWork, PhotoGrid, THUMB } from "../../src/components/dispute-parts";
import { ScreenHeader, errorText } from "../../src/components/screen";
import { useAuth } from "../../src/lib/auth-context";
import { author, caseStatus, deadline, KIND_LABEL } from "../../src/lib/disputes";
import { errorStatus } from "../../src/lib/network";
import { pickImages, takePhoto, uploadDisputePhoto, UploadError } from "../../src/lib/upload";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** One dispute or question: case details with the deadline, the conversation with photos, and the reply box. */
export default function DisputeScreen() {
  const { id = "" } = useLocalSearchParams<{ id: string }>();
  const { api } = useAuth();
  const valid = UUID.test(id);
  const detail = useQuery({
    queryKey: ["seller", "disputes", "detail", id],
    queryFn: () => api.seller.disputes.detail({ id }),
    enabled: valid,
    refetchInterval: 60_000,
  });
  const header = (
    <ScreenHeader
      title={detail.data ? KIND_LABEL[detail.data.kind] : ts("seller.disputes.kind.dispute")}
    />
  );

  if (!valid || (detail.isError && [403, 404].includes(errorStatus(detail.error) ?? 0)))
    return (
      <>
        {header}
        <EmptyState title={ts("seller.disputes.app.notFound")} />
      </>
    );
  if (detail.isPending)
    return (
      <>
        {header}
        <Loading label={ts("seller.disputes.app.loadingCase")} />
      </>
    );
  if (detail.isError)
    return (
      <>
        {header}
        <ErrorState message={ts("seller.disputes.app.caseFailed")} onRetry={() => void detail.refetch()} />
      </>
    );
  return (
    <>
      {header}
      <CaseView c={detail.data} refreshing={detail.isRefetching} onRefresh={() => void detail.refetch()} />
    </>
  );
}

function CaseView({
  c,
  refreshing,
  onRefresh,
}: {
  c: SellerCaseDetail;
  refreshing: boolean;
  onRefresh: () => void;
}) {
  const router = useRouter();
  const isDispute = c.kind === "dispute";
  const [label, tone] = caseStatus(c.kind, c.status);
  const due = deadline(c);
  const dueTone = due?.late ? "danger" : due?.soon ? "warning" : "ink";
  const dueColor = due?.late ? color.danger : due?.soon ? color.warning : color.ink;

  return (
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <ScrollView
        contentContainerStyle={styles.body}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl refreshing={refreshing} tintColor={color.navy} colors={[color.navy]} onRefresh={onRefresh} />
        }
      >
        {/* Case details first, with the deadline, as on the seller website's phone layout. */}
        <Card style={styles.card}>
          <Text variant="h2" accessibilityRole="header">
            {c.subject}
          </Text>
          <Text variant="caption" tone="ink3">
            {[c.ticketNo, KIND_LABEL[c.kind], ts("seller.disputes.openedOn", { date: formatDate(c.createdAt) })].join(
              " · ",
            )}
          </Text>
          <View style={styles.badges}>
            <Badge tone={tone}>{label}</Badge>
            {c.needsReply ? (
              <Badge tone="navy">{ts("seller.disputes.needsReply")}</Badge>
            ) : isDispute && c.clock ? (
              <Badge tone="neutral">{ts("seller.disputes.waitingOnNeikart")}</Badge>
            ) : null}
          </View>
          {due && c.dueAt ? (
            <View style={styles.detail}>
              <Text variant="caption" tone="ink3">
                {ts("seller.disputes.deadlineLabel")}
              </Text>
              <View style={styles.inline}>
                <Clock size={16} color={dueColor} />
                <Text variant="label" tone={dueTone} style={styles.flex}>
                  {due.text}
                </Text>
              </View>
              <Text variant="caption" tone="ink3">
                {formatDateTime(c.dueAt)}
              </Text>
            </View>
          ) : null}
          {c.order ? (
            <View style={styles.detail}>
              <Text variant="caption" tone="ink3">
                {ts("seller.disputes.orderLabel")}
              </Text>
              <View style={styles.inline}>
                <Text variant="label" tabular selectable style={styles.flex}>
                  {c.order.subOrderNo}
                </Text>
                <Button
                  title={ts("seller.disputes.app.findOrder")}
                  variant="ghost"
                  size="sm"
                  onPress={() => router.push("/(tabs)/orders")}
                />
              </View>
            </View>
          ) : null}
          {c.outcome ? (
            <View style={styles.detail}>
              <Text variant="caption" tone="ink3">
                {ts("seller.disputes.outcomeLabel")}
              </Text>
              <View style={styles.inlineTop}>
                <SealCheck size={16} color={color.success} />
                <Text variant="bodySm" style={styles.flex}>
                  {c.outcome}
                </Text>
              </View>
            </View>
          ) : null}
        </Card>

        <Card style={styles.thread}>
          <Text variant="h3" style={styles.threadTitle}>
            {ts("seller.disputes.threadLabel")}
          </Text>
          {c.messages.map((m) => (
            <View
              key={m.id}
              style={[styles.message, m.authorRole === "seller" ? styles.shopMessage : null]}
            >
              <View style={styles.messageHead}>
                <Text variant="label" style={styles.flex}>
                  {author(m, isDispute)}
                </Text>
                <Text variant="caption" tone="ink3" tabular>
                  {formatDateTime(m.createdAt)}
                </Text>
              </View>
              <Text variant="bodySm" tone="ink2" selectable>
                {m.body}
              </Text>
              <PhotoGrid ids={m.photos.map((p) => p.id)} label={ts("seller.disputes.photosOn")} />
            </View>
          ))}
        </Card>

        {c.canReply ? (
          <ReplyBox c={c} />
        ) : (
          <Card style={styles.card}>
            <Text variant="bodySm" tone="ink2">
              {isDispute ? ts("seller.disputes.decidedNote") : ts("seller.disputes.closedNote")}
            </Text>
            <Button title={ts("seller.disputes.askUs")} variant="secondary" onPress={() => router.push("/help")} />
          </Card>
        )}

        {isDispute ? <HowDisputesWork /> : null}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

type Pending = { key: string; uri: string; mediaId: string | null };

/** Reply under the thread. On an open dispute the shop can add photos: each uploads at once and goes with the reply. */
function ReplyBox({ c }: { c: SellerCaseDetail }) {
  const { api, token } = useAuth();
  const queryClient = useQueryClient();
  const isDispute = c.kind === "dispute";
  const [message, setMessage] = useState("");
  const [photos, setPhotos] = useState<Pending[]>([]);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const uploading = photos.some((p) => !p.mediaId);
  const room = MAX_DISPUTE_REPLY_PHOTOS - photos.length;

  const reply = useMutation({
    mutationFn: () =>
      api.seller.disputes.reply({
        id: c.id,
        message: message.trim(),
        mediaIds: photos.flatMap((p) => (p.mediaId ? [p.mediaId] : [])),
      }),
    onSuccess: (next) => {
      haptic.success();
      queryClient.setQueryData(["seller", "disputes", "detail", c.id], next);
      void queryClient.invalidateQueries({ queryKey: ["seller", "disputes", "list"] });
      setMessage("");
      setPhotos([]);
      setSent(true);
    },
  });

  async function upload(assets: ImagePicker.ImagePickerAsset[]) {
    if (!token) return;
    for (const asset of assets) {
      const key = `${asset.uri}-${Math.random().toString(36).slice(2)}`;
      setPhotos((p) => [...p, { key, uri: asset.uri, mediaId: null }]);
      try {
        const mediaId = await uploadDisputePhoto(c.id, asset, token);
        setPhotos((p) => p.map((x) => (x.key === key ? { ...x, mediaId } : x)));
      } catch (e) {
        setPhotos((p) => p.filter((x) => x.key !== key));
        setPhotoError(e instanceof UploadError ? e.message : ts("seller.disputes.app.photoFailed"));
      }
    }
  }

  async function shoot() {
    setPhotoError(null);
    try {
      const asset = await takePhoto({ crop: false, permissionMessage: ts("seller.disputes.app.cameraPermission") });
      if (asset) await upload([asset]);
    } catch (e) {
      setPhotoError(e instanceof UploadError ? e.message : ts("seller.disputes.app.photoFailed"));
    }
  }

  async function gallery() {
    setPhotoError(null);
    try {
      const picked = await pickImages(room);
      if (!picked) return;
      if (picked.length > room) setPhotoError(ts("seller.disputes.tooManyPhotos", { max: MAX_DISPUTE_REPLY_PHOTOS }));
      await upload(picked.slice(0, room));
    } catch (e) {
      setPhotoError(e instanceof UploadError ? e.message : ts("seller.disputes.app.photoFailed"));
    }
  }

  const tooShort = message.trim().length > 0 && message.trim().length < 2;

  return (
    <Card style={styles.card}>
      <Field
        label={isDispute ? ts("seller.disputes.replyTitle") : ts("seller.disputes.replyTitleTicket")}
        value={message}
        onChangeText={(t) => {
          setMessage(t);
          setSent(false);
        }}
        multiline
        maxLength={2000}
        style={styles.multiline}
        help={isDispute ? ts("seller.disputes.replyHint") : ts("seller.disputes.replyHintTicket")}
        error={tooShort ? ts("seller.disputes.replyTooShort") : null}
      />

      {c.canAttach ? (
        <View style={styles.attach}>
          {photos.length ? (
            <View style={styles.pending} accessibilityLabel={ts("seller.disputes.pendingPhotos")}>
              {photos.map((p, i) => (
                <View key={p.key} style={styles.pendingItem}>
                  <View style={styles.frame}>
                    <Image
                      source={{ uri: p.uri }}
                      style={[styles.fill, p.mediaId ? null : styles.dim]}
                      contentFit="cover"
                      accessibilityLabel={ts("seller.disputes.photoAlt", { index: i + 1, total: photos.length })}
                    />
                    {p.mediaId ? null : (
                      <View style={styles.uploadingBar}>
                        <Text variant="caption" tone="ink2" align="center">
                          {ts("seller.disputes.uploading")}
                        </Text>
                      </View>
                    )}
                  </View>
                  {p.mediaId ? (
                    <IconButton
                      label={ts("seller.disputes.removePhoto", { index: i + 1 })}
                      style={styles.remove}
                      disabled={reply.isPending}
                      onPress={() => setPhotos((x) => x.filter((y) => y.key !== p.key))}
                    >
                      <X size={14} color={color.white} weight="bold" />
                    </IconButton>
                  ) : null}
                </View>
              ))}
            </View>
          ) : null}
          {room > 0 ? (
            <View style={styles.photoButtons}>
              <Button
                title={ts("seller.disputes.app.takePhoto")}
                variant="secondary"
                size="sm"
                icon={<Camera size={18} color={color.ink} />}
                disabled={reply.isPending}
                onPress={() => void shoot()}
              />
              <Button
                title={ts("seller.disputes.app.gallery")}
                variant="secondary"
                size="sm"
                icon={<ImageSquare size={18} color={color.ink} />}
                disabled={reply.isPending}
                onPress={() => void gallery()}
              />
            </View>
          ) : null}
          <Text variant="caption" tone="ink3">
            {ts("seller.disputes.photosHint", { max: MAX_DISPUTE_REPLY_PHOTOS })}
          </Text>
          {photoError ? <Notice tone="danger">{photoError}</Notice> : null}
        </View>
      ) : null}

      {reply.isError ? <Notice tone="danger">{errorText(reply.error)}</Notice> : null}
      {sent ? <Notice tone="success">{ts("seller.disputes.sent")}</Notice> : null}
      <Button
        title={ts("seller.disputes.send")}
        full
        loading={reply.isPending}
        disabled={message.trim().length < 2 || uploading}
        onPress={() => reply.mutate()}
      />
    </Card>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  body: { padding: gutter, gap: s(4), paddingBottom: s(8) },
  card: { gap: s(3) },
  badges: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  detail: { gap: 2 },
  inline: { flexDirection: "row", alignItems: "center", gap: 6 },
  inlineTop: { flexDirection: "row", alignItems: "flex-start", gap: 6 },
  thread: { paddingHorizontal: 0, paddingBottom: 0, overflow: "hidden" },
  threadTitle: { paddingHorizontal: s(4), paddingBottom: s(2) },
  message: {
    gap: s(1),
    paddingHorizontal: s(4),
    paddingVertical: s(3),
    borderTopWidth: 1,
    borderTopColor: color.line,
  },
  shopMessage: {
    backgroundColor: color.navySubtle,
    borderLeftWidth: 3,
    borderLeftColor: color.navy,
    paddingLeft: s(4) - 3,
  },
  messageHead: { flexDirection: "row", alignItems: "baseline", flexWrap: "wrap", gap: 8 },
  multiline: { minHeight: 112, textAlignVertical: "top" },
  attach: { gap: s(2) },
  pending: { flexDirection: "row", flexWrap: "wrap", gap: 12, paddingTop: 6 },
  pendingItem: { width: THUMB, height: THUMB },
  frame: {
    width: THUMB,
    height: THUMB,
    borderRadius: 6,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: color.line,
    backgroundColor: color.sunken,
  },
  fill: { width: "100%", height: "100%" },
  dim: { opacity: 0.5 },
  uploadingBar: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    paddingVertical: 2,
    backgroundColor: "rgba(255,255,255,0.9)",
  },
  remove: {
    position: "absolute",
    top: -10,
    right: -10,
    width: 32,
    height: 32,
    backgroundColor: color.ink,
  },
  photoButtons: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
});
