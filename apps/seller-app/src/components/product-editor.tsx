import { useState } from "react";
import { Alert, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from "react-native";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "phosphor-react-native/src/icons/Plus";
import type { ProductForEdit } from "@toumun/contracts";
import {
  Badge,
  Button,
  Card,
  ErrorState,
  Loading,
  Notice,
  Text,
  color,
  gutter,
  s,
} from "@toumun/ui-native";
import { mediaUrl } from "../lib/api";
import { useAuth } from "../lib/auth-context";
import { useCategories } from "../lib/queries";
import {
  CategorySheet,
  DetailsFields,
  PhotoPicker,
  VariantFields,
  checkDetails,
  detailsPayload,
  draftFromProduct,
  emptyVariant,
  statusBadge,
  variantPayload,
  type DetailsDraft,
  type PhotoItem,
  type VariantDraft,
} from "./product-form";
import { ts } from "@toumun/i18n/seller";

type SellerVariant = ProductForEdit["variants"][number];
const message = (e: unknown) =>
  e instanceof Error && e.message ? e.message : ts("seller.common.somethingWentWrongShort");

/**
 * The full product editor: photos, details, variants, visibility and delete. Used by the product screen on
 * phones and as the detail pane next to the product list on tablets. `onDeleted` runs after a delete.
 */
export function ProductEditor({ id, onDeleted }: { id: string; onDeleted: () => void }) {
  const { api } = useAuth();
  const product = useQuery({
    queryKey: ["seller", "product", id],
    queryFn: () => api.seller.product({ id }),
  });

  if (product.isPending) return <Loading label={ts("seller.products.loadingProduct")} />;
  if (product.isError)
    return (
      <ErrorState
        message={ts("seller.products.loadOneFailed")}
        onRetry={() => void product.refetch()}
      />
    );
  return <Editor key={product.data.id} product={product.data} onDeleted={onDeleted} />;
}

function Editor({ product, onDeleted }: { product: ProductForEdit; onDeleted: () => void }) {
  const { api, token } = useAuth();
  const queryClient = useQueryClient();
  const categories = useCategories();
  const [photos, setPhotos] = useState<PhotoItem[]>(() =>
    product.imageKeys.map((key) => ({ key, uri: mediaUrl(key) })),
  );
  const [draft, setDraft] = useState<DetailsDraft>(() => draftFromProduct(product));
  const [pickerOpen, setPickerOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  const category = categories.data?.find((c) => c.id === draft.categoryId);
  const live = product.status === "active" || product.status === "archived";
  const canSubmit = product.status === "draft" || product.status === "rejected";
  const badge = statusBadge(product.status);
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ["seller"] });

  const save = useMutation({
    mutationFn: (submit: boolean) => {
      const problem = checkDetails(draft, category, photos.length);
      if (problem) throw new Error(problem);
      return api.seller.updateProduct({
        id: product.id,
        ...detailsPayload(draft, category!),
        imageKeys: photos.map((p) => p.key),
        submit,
      });
    },
    onSuccess: (r) => {
      setError(null);
      refresh();
      Alert.alert(
        r.pendingChanges
          ? ts("seller.products.changesSent")
          : r.status === "draft"
            ? ts("seller.products.draftSavedTitle")
            : ts("seller.products.sentForApprovalTitle"),
        r.pendingChanges
          ? ts("seller.products.changesSentBody")
          : r.status === "draft"
            ? ts("seller.products.draftSavedBody")
            : ts("seller.products.sentForApprovalBody"),
      );
    },
    onError: (e) => setError(message(e)),
  });

  const visibility = useMutation({
    mutationFn: (visible: boolean) =>
      api.seller.setProductVisible({ productId: product.id, visible }),
    onSuccess: refresh,
    onError: (e) => setError(message(e)),
  });

  const remove = useMutation({
    mutationFn: () => api.seller.deleteProduct({ id: product.id }),
    onSuccess: () => {
      refresh();
      onDeleted();
    },
    onError: (e) => setError(message(e)),
  });

  return (
    <KeyboardAvoidingView
      style={styles.flex}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        <View style={styles.headRow}>
          <Text variant="h2" style={styles.flex} numberOfLines={2}>
            {product.title}
          </Text>
          <Badge tone={badge.tone}>{badge.label}</Badge>
        </View>
        {product.status === "rejected" && product.rejectReason ? (
          <Notice tone="danger">
            {ts("seller.products.notApprovedReason", { reason: product.rejectReason })}
          </Notice>
        ) : null}
        {product.pendingChanges ? (
          <Notice tone="info">
            {ts("seller.products.pendingChangesShort")}
          </Notice>
        ) : null}
        {!product.pendingChanges && live && product.rejectReason ? (
          <Notice tone="warning">
            {ts("seller.products.changesNotApproved", { reason: product.rejectReason })}
          </Notice>
        ) : null}

        <PhotoPicker
          photos={photos}
          onChange={setPhotos}
          token={token}
          secondHand={category?.isSecondHand ?? false}
        />
        <DetailsFields
          draft={draft}
          onChange={(p) => setDraft((d) => ({ ...d, ...p }))}
          category={category}
          onPickCategory={() => setPickerOpen(true)}
        />

        {error ? <Notice tone="danger">{error}</Notice> : null}
        {live ? (
          <>
            <Text variant="bodySm" tone="ink2">
              {ts("seller.products.liveNoteApp")}
            </Text>
            <Button
              title={ts("seller.products.sendChanges")}
              onPress={() => save.mutate(true)}
              loading={save.isPending}
              full
            />
          </>
        ) : canSubmit ? (
          <>
            <Button
              title={ts("seller.products.sendForApproval")}
              onPress={() => save.mutate(true)}
              loading={save.isPending && save.variables === true}
              disabled={save.isPending}
              full
            />
            <Button
              title={ts("seller.products.saveDraft")}
              variant="secondary"
              onPress={() => save.mutate(false)}
              loading={save.isPending && save.variables === false}
              disabled={save.isPending}
              full
            />
          </>
        ) : (
          <Button
            title={ts("seller.common.saveChanges")}
            onPress={() => save.mutate(true)}
            loading={save.isPending}
            full
          />
        )}

        <Text variant="h3">{ts("seller.products.variantsTitleApp")}</Text>
        {product.variants.map((v) => (
          <VariantEditor
            key={`${v.id}:${v.label}:${v.sku}:${v.pricePaise}:${v.mrpPaise}:${v.onHand}:${v.isActive}`}
            productId={product.id}
            variant={v}
            canRemove={product.variants.length > 1}
          />
        ))}
        {adding ? (
          <NewVariant productId={product.id} onDone={() => setAdding(false)} />
        ) : (
          <Button
            title={ts("seller.products.addAnotherVariant")}
            variant="secondary"
            icon={<Plus size={20} color={color.ink} />}
            onPress={() => setAdding(true)}
            full
          />
        )}

        {live ? (
          <Button
            title={
              product.status === "active"
                ? ts("seller.products.hideFromCustomers")
                : ts("seller.products.showToCustomers")
            }
            variant="secondary"
            loading={visibility.isPending}
            onPress={() => visibility.mutate(product.status !== "active")}
            full
          />
        ) : null}
        {product.canDelete ? (
          <Button
            title={ts("seller.products.delete")}
            variant="ghost"
            loading={remove.isPending}
            onPress={() =>
              Alert.alert(
                ts("seller.products.deleteTitle"),
                ts("seller.products.deleteBody"),
                [
                  { text: ts("seller.products.deleteKeep"), style: "cancel" },
                  {
                    text: ts("seller.common.delete"),
                    style: "destructive",
                    onPress: () => remove.mutate(),
                  },
                ],
              )
            }
            full
          />
        ) : (
          <Text variant="caption" tone="ink3">
            {ts("seller.products.cannotDeleteNoteApp")}
          </Text>
        )}
      </ScrollView>

      <CategorySheet
        visible={pickerOpen}
        categories={categories.data ?? []}
        selected={draft.categoryId}
        onSelect={(c) => setDraft((d) => ({ ...d, categoryId: c.id }))}
        onClose={() => setPickerOpen(false)}
      />
    </KeyboardAvoidingView>
  );
}

const fromVariant = (v: SellerVariant): VariantDraft => ({
  size: v.size,
  colour: v.colour,
  sku: v.sku,
  price: String(v.pricePaise / 100),
  mrp: String(v.mrpPaise / 100),
  onHand: String(v.onHand),
});

function VariantEditor({
  productId,
  variant,
  canRemove,
}: {
  productId: string;
  variant: SellerVariant;
  canRemove: boolean;
}) {
  const { api } = useAuth();
  const queryClient = useQueryClient();
  const [value, setValue] = useState<VariantDraft>(() => fromVariant(variant));
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ["seller"] });

  const save = useMutation({
    mutationFn: () => {
      const v = variantPayload(value, false);
      if (typeof v === "string") throw new Error(v);
      if (v.onHand < variant.reserved)
        throw new Error(
          ts("seller.products.belowOpenOrders", { count: variant.reserved }),
        );
      return api.seller.saveVariant({ productId, variantId: variant.id, variant: v });
    },
    onSuccess: () => {
      setError(null);
      setSaved(true);
      refresh();
    },
    onError: (e) => {
      setSaved(false);
      setError(message(e));
    },
  });
  const toggle = useMutation({
    mutationFn: () =>
      api.seller.updateVariant({
        variantId: variant.id,
        pricePaise: variant.pricePaise,
        mrpPaise: variant.mrpPaise,
        onHand: variant.onHand,
        isActive: !variant.isActive,
      }),
    onSuccess: refresh,
    onError: (e) => setError(message(e)),
  });
  const remove = useMutation({
    mutationFn: () => api.seller.removeVariant({ variantId: variant.id }),
    onSuccess: (r) => {
      refresh();
      if (!r.deleted)
        Alert.alert(
          ts("seller.products.stoppedSellingTitle"),
          ts("seller.products.stoppedSellingBody"),
        );
    },
    onError: (e) => setError(message(e)),
  });

  return (
    <Card style={styles.card}>
      <View style={styles.headRow}>
        <Text variant="label" style={styles.flex}>
          {variant.label || ts("seller.products.standard")}
        </Text>
        {variant.reserved > 0 ? (
          <Badge tone="info">
            {ts("seller.products.inOpenOrders", { count: variant.reserved })}
          </Badge>
        ) : null}
        {!variant.isActive ? <Badge tone="neutral">{ts("seller.products.notOnSale")}</Badge> : null}
      </View>
      <VariantFields value={value} onChange={(p) => setValue((v) => ({ ...v, ...p }))} />
      {error ? (
        <Notice tone="danger">{error}</Notice>
      ) : saved && !save.isPending ? (
        <Notice tone="success">{ts("seller.common.saved")}</Notice>
      ) : null}
      <Button title={ts("seller.common.save")} onPress={() => save.mutate()} loading={save.isPending} full />
      <View style={styles.row}>
        <Button
          title={
            variant.isActive ? ts("seller.products.stopSelling") : ts("seller.products.sellAgain")
          }
          variant="secondary"
          size="sm"
          loading={toggle.isPending}
          onPress={() => toggle.mutate()}
          style={styles.flex}
        />
        {canRemove ? (
          <Button
            title={ts("seller.common.remove")}
            variant="ghost"
            size="sm"
            loading={remove.isPending}
            onPress={() =>
              Alert.alert(ts("seller.products.removeVariantTitle"), undefined, [
                { text: ts("seller.products.deleteKeep"), style: "cancel" },
                {
                  text: ts("seller.common.remove"),
                  style: "destructive",
                  onPress: () => remove.mutate(),
                },
              ])
            }
          />
        ) : null}
      </View>
    </Card>
  );
}

function NewVariant({ productId, onDone }: { productId: string; onDone: () => void }) {
  const { api } = useAuth();
  const queryClient = useQueryClient();
  const [value, setValue] = useState<VariantDraft>(emptyVariant);
  const [error, setError] = useState<string | null>(null);
  const add = useMutation({
    mutationFn: () => {
      const v = variantPayload(value, true);
      if (typeof v === "string") throw new Error(v);
      if (!v.size && !v.colour)
        throw new Error(ts("seller.products.newVariantNeedsLabel"));
      return api.seller.saveVariant({ productId, variant: v });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["seller"] });
      onDone();
    },
    onError: (e) => setError(message(e)),
  });
  return (
    <Card style={styles.card}>
      <Text variant="label">{ts("seller.products.newVariant")}</Text>
      <VariantFields value={value} onChange={(p) => setValue((v) => ({ ...v, ...p }))} />
      {error ? <Notice tone="danger">{error}</Notice> : null}
      <View style={styles.row}>
        <Button
          title={ts("seller.common.add")}
          onPress={() => add.mutate()}
          loading={add.isPending}
          style={styles.flex}
        />
        <Button title={ts("seller.common.cancel")} variant="ghost" onPress={onDone} disabled={add.isPending} />
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  body: { padding: gutter, gap: s(5), paddingBottom: s(10) },
  headRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  row: { flexDirection: "row", gap: 12, alignItems: "center" },
  card: { gap: s(3) },
});
