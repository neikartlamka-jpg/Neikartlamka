import { useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from "react-native";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { Copy } from "phosphor-react-native/src/icons/Copy";
import { Plus } from "phosphor-react-native/src/icons/Plus";
import {
  Button,
  Card,
  EmptyState,
  Loading,
  Notice,
  RadioRow,
  Sheet,
  Text,
  color,
  gutter,
  s,
} from "@toumun/ui-native";
import { useAuth } from "../../src/lib/auth-context";
import { useCategories, useSellerProducts } from "../../src/lib/queries";
import {
  CategorySheet,
  DetailsFields,
  PhotoPicker,
  VariantFields,
  checkDetails,
  detailsPayload,
  draftFromProduct,
  emptyDraft,
  emptyVariant,
  variantPayload,
  type DetailsDraft,
  type PhotoItem,
  type VariantDraft,
} from "../../src/components/product-form";
import { ts } from "@toumun/i18n/seller";

const message = (e: unknown) =>
  e instanceof Error && e.message ? e.message : ts("seller.products.checkDetails");

/** Add a product: camera first, then the facts. Saved as a draft or sent for approval. */
export default function NewProduct() {
  const router = useRouter();
  const { api, token } = useAuth();
  const queryClient = useQueryClient();
  const categories = useCategories();
  const [copyOpen, setCopyOpen] = useState(false);
  const own = useSellerProducts("", "all", copyOpen);

  const [photos, setPhotos] = useState<PhotoItem[]>([]);
  const [draft, setDraft] = useState<DetailsDraft>(emptyDraft);
  const [first, setFirst] = useState<VariantDraft>(emptyVariant);
  const [more, setMore] = useState<VariantDraft[]>([]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copying, setCopying] = useState(false);

  const category = categories.data?.find((c) => c.id === draft.categoryId);
  const patch = (p: Partial<DetailsDraft>) => setDraft((d) => ({ ...d, ...p }));

  async function copyFrom(id: string) {
    setCopyOpen(false);
    setCopying(true);
    setError(null);
    try {
      const p = await api.seller.product({ id });
      setDraft(draftFromProduct(p, true));
      const v = p.variants[0];
      if (v)
        setFirst({
          size: v.size,
          colour: v.colour,
          sku: "",
          price: String(v.pricePaise / 100),
          mrp: String(v.mrpPaise / 100),
          onHand: "1",
        });
      setMore([]);
    } catch {
      setError(ts("seller.products.copyFailed"));
    } finally {
      setCopying(false);
    }
  }

  const save = useMutation({
    mutationFn: (submit: boolean) => {
      const problem = checkDetails(draft, category, photos.length);
      if (problem) throw new Error(problem);
      const used = category!.isSecondHand;
      const v = variantPayload(used ? { ...first, mrp: "" } : first, true);
      if (typeof v === "string") throw new Error(v);
      const others = more.map((m) => variantPayload(m, true));
      const bad = others.find((o): o is string => typeof o === "string");
      if (bad) throw new Error(ts("seller.products.anotherVariantError", { problem: bad }));
      return api.seller.createProduct({
        ...detailsPayload(draft, category!),
        variantLabel: v.size,
        colour: v.colour,
        sku: v.sku,
        pricePaise: v.pricePaise,
        mrpPaise: v.mrpPaise,
        onHand: v.onHand,
        moreVariants: others.filter((o) => typeof o !== "string"),
        imageKeys: photos.map((p) => p.key),
        submit,
      });
    },
    onSuccess: () => {
      setError(null);
      void queryClient.invalidateQueries({ queryKey: ["seller"] });
      router.back();
    },
    onError: (e) => setError(message(e)),
  });

  const used = category?.isSecondHand ?? false;

  return (
    <KeyboardAvoidingView
      style={styles.flex}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        <PhotoPicker photos={photos} onChange={setPhotos} token={token} secondHand={used} />

        <Button
          title={ts("seller.products.copyFromSimilar")}
          variant="ghost"
          icon={<Copy size={20} color={color.navy} />}
          onPress={() => setCopyOpen(true)}
          loading={copying}
        />

        <DetailsFields
          draft={draft}
          onChange={patch}
          category={category}
          onPickCategory={() => setPickerOpen(true)}
        />

        <View style={styles.section}>
          <Text variant="h3">{ts("seller.products.priceAndStock")}</Text>
          <VariantFields
            value={first}
            onChange={(p) => setFirst((v) => ({ ...v, ...p }))}
            showMrp={!used}
          />
        </View>

        {more.map((m, i) => (
          <Card key={i} style={styles.section}>
            <View style={styles.headRow}>
              <Text variant="label" style={styles.flex}>{ts("seller.products.variantN", { n: i + 2 })}</Text>
              <Button
                title={ts("seller.common.remove")}
                variant="ghost"
                size="sm"
                onPress={() => setMore((list) => list.filter((_, j) => j !== i))}
              />
            </View>
            <VariantFields
              value={m}
              onChange={(p) =>
                setMore((list) => list.map((x, j) => (j === i ? { ...x, ...p } : x)))
              }
            />
          </Card>
        ))}
        {!used && more.length < 29 ? (
          <Button
            title={ts("seller.products.addAnotherVariant")}
            variant="secondary"
            icon={<Plus size={20} color={color.ink} />}
            onPress={() => setMore((list) => [...list, emptyVariant()])}
            full
          />
        ) : null}

        {error ? <Notice tone="danger">{error}</Notice> : null}
        <Text variant="bodySm" tone="ink2">
          {ts("seller.products.newNote")}
        </Text>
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
      </ScrollView>

      <CategorySheet
        visible={pickerOpen}
        categories={categories.data ?? []}
        selected={draft.categoryId}
        onSelect={(c) => patch({ categoryId: c.id })}
        onClose={() => setPickerOpen(false)}
      />

      <Sheet
        visible={copyOpen}
        title={ts("seller.products.copyFromSimilar")}
        caption={ts("seller.products.copySheetCaption")}
        onClose={() => setCopyOpen(false)}
      >
        {own.isPending ? (
          <Loading />
        ) : own.isError ? (
          <Notice tone="danger">{ts("seller.products.loadFailed")}</Notice>
        ) : own.data.length === 0 ? (
          <EmptyState
            title={ts("seller.products.emptyNone")}
            body={ts("seller.products.copyEmptyBody")}
          />
        ) : (
          own.data.map((p) => (
            <RadioRow
              key={p.id}
              label={p.title}
              note={p.category}
              selected={false}
              onPress={() => void copyFrom(p.id)}
            />
          ))
        )}
      </Sheet>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  body: { padding: gutter, gap: s(5), paddingBottom: s(10) },
  section: { gap: s(3) },
  headRow: { flexDirection: "row", alignItems: "center", gap: 12 },
});
