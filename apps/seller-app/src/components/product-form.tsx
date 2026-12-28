import { useMemo, useState } from "react";
import { Alert, Pressable, StyleSheet, Switch, View } from "react-native";
import { Image } from "expo-image";
import { Camera } from "phosphor-react-native/src/icons/Camera";
import { ImageSquare } from "phosphor-react-native/src/icons/ImageSquare";
import { X } from "phosphor-react-native/src/icons/X";
import {
  CONDITION_LABEL,
  LEGAL_FIELDS,
  PRODUCT_CONDITIONS,
  SPEC_SUGGESTIONS,
  isValidImei,
  type LegalInput,
  type ProductCondition,
  type ProductForEdit,
  type SpecInput,
} from "@toumun/contracts";
import { madeToOrderDaysError } from "@toumun/domain";
import {
  Button,
  Chip,
  Field,
  IconButton,
  Loading,
  Notice,
  RadioRow,
  Sheet,
  Text,
  color,
  radius,
  s,
} from "@toumun/ui-native";
import { UploadError, pickImages, takePhoto, uploadProductImage } from "../lib/upload";
import { ts } from "@toumun/i18n/seller";

export const MAX_PHOTOS = 6;

export interface PhotoItem {
  key: string;
  uri: string;
}

export interface CategoryOption {
  id: string;
  name: string;
  parent: string;
  isSecondHand: boolean;
  requiresLegalMetrology?: boolean;
  isPhone?: boolean;
  lastUsedAt?: string | null;
}

export const EMPTY_LEGAL: LegalInput = {
  manufacturer: "",
  packer: "",
  importer: "",
  netQuantity: "",
  mfgMonthYear: "",
  bestBefore: "",
  consumerCare: "",
};

/** The parts of a listing that are the same whether adding or editing. */
export interface DetailsDraft {
  title: string;
  brand: string;
  categoryId: string | null;
  description: string;
  specs: SpecInput[];
  legal: LegalInput;
  countryOfOrigin: string;
  /** Made to order: customers see "Ready in N days, then delivered" instead of a same-day time. */
  madeToOrder: boolean;
  leadDays: string;
  condition: ProductCondition | null;
  conditionNote: string;
  usedAge: string;
  warrantyLeft: string;
  priceWhenNew: string;
  hasBillAndBox: boolean;
  ownership: boolean;
  imei: string;
}

export const emptyDraft = (): DetailsDraft => ({
  title: "",
  brand: "",
  categoryId: null,
  description: "",
  specs: [],
  legal: { ...EMPTY_LEGAL },
  countryOfOrigin: "India",
  madeToOrder: false,
  leadDays: "",
  condition: null,
  conditionNote: "",
  usedAge: "",
  warrantyLeft: "",
  priceWhenNew: "",
  hasBillAndBox: false,
  ownership: false,
  imei: "",
});

/** A product's details as a draft. `copy` leaves out what belongs to the one item (IMEI, ownership). */
export function draftFromProduct(p: ProductForEdit, copy = false): DetailsDraft {
  const sh = p.secondHand;
  return {
    title: p.title,
    brand: p.brand,
    categoryId: p.categoryId,
    description: p.description,
    specs: p.specs.map((x) => ({ ...x })),
    legal: { ...EMPTY_LEGAL, ...p.legal },
    countryOfOrigin: p.countryOfOrigin || "India",
    madeToOrder: p.madeToOrderDays != null,
    leadDays: p.madeToOrderDays != null ? String(p.madeToOrderDays) : "",
    condition: sh?.condition ?? null,
    conditionNote: sh?.conditionNote ?? "",
    usedAge: sh?.usedAge ?? "",
    warrantyLeft: sh?.warrantyLeft ?? "",
    priceWhenNew: sh?.priceWhenNewPaise ? String(sh.priceWhenNewPaise / 100) : "",
    hasBillAndBox: sh?.hasBillAndBox ?? false,
    ownership: copy ? false : Boolean(sh),
    imei: copy ? "" : (sh?.imei ?? ""),
  };
}

export const toPaise = (v: string) => Math.round(Number(v.replace(/[^\d.]/g, "")) * 100);

/** Checks the details; returns the first problem in plain words, or null. */
export function checkDetails(
  d: DetailsDraft,
  category: CategoryOption | undefined,
  photoCount: number,
): string | null {
  if (photoCount === 0) return ts("seller.products.errPhoto");
  if (d.title.trim().length < 3) return ts("seller.products.errTitleApp");
  if (!category) return ts("seller.products.errCategory");
  if (d.specs.some((x) => !x.key.trim() || !x.value.trim()))
    return ts("seller.products.errSpecEmptyRows");
  if (category.requiresLegalMetrology) {
    const l = d.legal;
    if (!l.manufacturer.trim() && !l.packer.trim() && !l.importer.trim())
      return ts("seller.products.errManufacturerApp");
    if (!l.netQuantity.trim()) return ts("seller.products.errNetQuantityApp");
    if (!l.consumerCare.trim()) return ts("seller.products.errConsumerCareApp");
  }
  if (d.countryOfOrigin.trim().length < 2) return ts("seller.products.errCountryApp");
  if (!category.isSecondHand && d.madeToOrder) {
    const leadError = madeToOrderDaysError(d.leadDays);
    if (leadError) return leadError;
  }
  if (category.isSecondHand) {
    if (photoCount < 3)
      return ts("seller.products.errUsedPhotos");
    if (!d.condition) return ts("seller.products.errCondition");
    if (d.conditionNote.trim().length < 10)
      return ts("seller.products.errConditionNote");
    if (category.isPhone && !isValidImei(d.imei.trim()))
      return ts("seller.products.errImeiApp");
    if (!d.ownership) return ts("seller.products.errOwnership");
  }
  return null;
}

/** The API fields shared by createProduct and updateProduct. */
export function detailsPayload(d: DetailsDraft, category: CategoryOption) {
  const secondHand =
    category.isSecondHand && d.condition
      ? {
          condition: d.condition,
          conditionNote: d.conditionNote.trim(),
          priceWhenNewPaise: d.priceWhenNew.trim() ? toPaise(d.priceWhenNew) : null,
          hasBillAndBox: d.hasBillAndBox,
          ownershipDeclared: true as const,
          usedAge: d.usedAge.trim(),
          warrantyLeft: d.warrantyLeft.trim(),
          imei: category.isPhone ? d.imei.trim() : "",
        }
      : undefined;
  const legal = Object.fromEntries(
    Object.entries(d.legal).map(([k, v]) => [k, v.trim()]),
  ) as LegalInput;
  return {
    title: d.title.trim(),
    categoryId: category.id,
    description: d.description.trim(),
    brand: d.brand.trim().replace(/\s+/g, " ").slice(0, 60),
    secondHand,
    specs: d.specs.map((x) => ({ key: x.key.trim(), value: x.value.trim() })),
    legal,
    countryOfOrigin: d.countryOfOrigin.trim(),
    madeToOrderDays: !category.isSecondHand && d.madeToOrder ? Number(d.leadDays.trim()) : null,
  };
}

/** Camera first: a big "Take photo" button, the gallery second. Uploads as it goes. */
export function PhotoPicker({
  photos,
  onChange,
  token,
  secondHand,
}: {
  photos: PhotoItem[];
  onChange: (next: PhotoItem[]) => void;
  token: string | null;
  secondHand: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const room = MAX_PHOTOS - photos.length;

  async function shoot(list: PhotoItem[]) {
    if (!token || list.length >= MAX_PHOTOS) return;
    setError(null);
    setBusy(true);
    let next = list;
    try {
      const asset = await takePhoto();
      if (!asset) return;
      const key = await uploadProductImage(asset, token);
      next = [...list, { key, uri: asset.uri }];
      onChange(next);
    } catch (e) {
      setError(e instanceof UploadError ? e.message : ts("seller.products.photoUploadFailed"));
      return;
    } finally {
      setBusy(false);
    }
    // Multi-shot: offer the next angle straight away.
    if (next.length < MAX_PHOTOS) {
      Alert.alert(
        ts("seller.products.photoAdded"),
        secondHand && next.length < 3
          ? ts("seller.products.takeMoreUsed", { count: 3 - next.length })
          : ts("seller.products.takeAnotherSide"),
        [
          { text: ts("seller.common.done"), style: "cancel" },
          { text: ts("seller.products.takeAnother"), onPress: () => void shoot(next) },
        ],
      );
    }
  }

  async function gallery() {
    if (!token || room <= 0) return;
    setError(null);
    setBusy(true);
    try {
      const picked = await pickImages(room);
      if (!picked) return;
      let next = photos;
      for (const asset of picked) {
        const key = await uploadProductImage(asset, token);
        next = [...next, { key, uri: asset.uri }];
        onChange(next);
      }
    } catch (e) {
      setError(e instanceof UploadError ? e.message : ts("seller.products.photoUploadFailed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={styles.section}>
      <Text variant="label">{ts("seller.products.photos")}</Text>
      <Text variant="caption" tone="ink3">
        {secondHand ? ts("seller.products.photosHintAppUsed") : ts("seller.products.photosHintApp")}
      </Text>
      {photos.length > 0 ? (
        <View style={styles.photoRow}>
          {photos.map((p, i) => (
            <View key={p.key} style={styles.photo}>
              <Image
                source={{ uri: p.uri }}
                style={styles.photoImg}
                contentFit="cover"
                accessibilityLabel={ts("seller.products.photoN", { n: i + 1 })}
              />
              <IconButton
                label={ts("seller.products.removePhotoN", { n: i + 1 })}
                style={styles.remove}
                onPress={() => onChange(photos.filter((x) => x.key !== p.key))}
              >
                <X size={14} color={color.white} weight="bold" />
              </IconButton>
            </View>
          ))}
        </View>
      ) : null}
      {busy ? <Loading label={ts("seller.products.uploadingPhoto")} /> : null}
      {room > 0 ? (
        <View style={styles.row}>
          <Button
            title={photos.length ? ts("seller.products.takeAnother") : ts("seller.products.takePhoto")}
            icon={<Camera size={20} color={color.white} />}
            onPress={() => void shoot(photos)}
            disabled={busy}
            style={styles.flex}
          />
          <Button
            title={ts("seller.products.gallery")}
            variant="secondary"
            icon={<ImageSquare size={20} color={color.ink} />}
            onPress={() => void gallery()}
            disabled={busy}
          />
        </View>
      ) : (
        <Text variant="caption" tone="ink3">
          {ts("seller.products.maxPhotos", { max: MAX_PHOTOS })}
        </Text>
      )}
      {error ? <Notice tone="danger">{error}</Notice> : null}
    </View>
  );
}

/** Category list with the shop's recently used categories first. */
export function CategorySheet({
  visible,
  categories,
  selected,
  onSelect,
  onClose,
}: {
  visible: boolean;
  categories: CategoryOption[];
  selected: string | null;
  onSelect: (c: CategoryOption) => void;
  onClose: () => void;
}) {
  const recent = useMemo(
    () =>
      categories
        .filter((c) => c.lastUsedAt)
        .sort((a, b) => (b.lastUsedAt ?? "").localeCompare(a.lastUsedAt ?? ""))
        .slice(0, 5),
    [categories],
  );
  const row = (c: CategoryOption, prefix: string) => (
    <RadioRow
      key={`${prefix}-${c.id}`}
      label={c.name}
      note={c.parent && c.parent !== c.name ? c.parent : undefined}
      selected={selected === c.id}
      onPress={() => {
        onSelect(c);
        onClose();
      }}
    />
  );
  return (
    <Sheet visible={visible} title={ts("seller.products.chooseCategoryApp")} onClose={onClose}>
      {recent.length ? (
        <>
          <Text variant="caption" tone="ink3">
            {ts("seller.products.recentlyUsedCaps")}
          </Text>
          {recent.map((c) => row(c, "r"))}
          <Text variant="caption" tone="ink3">
            {ts("seller.products.allCategoriesCaps")}
          </Text>
        </>
      ) : null}
      {categories.map((c) => row(c, "a"))}
    </Sheet>
  );
}

function Toggle({
  label,
  value,
  onChange,
}: {
  label: string;
  value: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <Pressable
      style={styles.toggle}
      onPress={() => onChange(!value)}
      accessibilityRole="switch"
      accessibilityState={{ checked: value }}
      accessibilityLabel={label}
    >
      <Text variant="bodySm" style={styles.flex}>
        {label}
      </Text>
      <Switch
        value={value}
        onValueChange={onChange}
        trackColor={{ true: color.navy, false: color.control }}
        importantForAccessibility="no"
      />
    </Pressable>
  );
}

/** Brand, category, description, specifications, Legal Metrology and second-hand details. */
export function DetailsFields({
  draft,
  onChange,
  category,
  onPickCategory,
}: {
  draft: DetailsDraft;
  onChange: (patch: Partial<DetailsDraft>) => void;
  category: CategoryOption | undefined;
  onPickCategory: () => void;
}) {
  const setSpec = (i: number, patch: Partial<SpecInput>) =>
    onChange({ specs: draft.specs.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
  const unused = SPEC_SUGGESTIONS.filter(
    (sug) =>
      !draft.specs.some(
        (x) =>
          x.key.toLowerCase() === sug.key.toLowerCase() ||
          x.key.toLowerCase() === sug.label.toLowerCase(),
      ),
  );
  const legalRequired = category?.requiresLegalMetrology ?? false;
  const used = category?.isSecondHand ?? false;

  return (
    <>
      <Field
        label={ts("seller.products.nameLabel")}
        value={draft.title}
        onChangeText={(title) => onChange({ title })}
        autoCapitalize="sentences"
        maxLength={120}
        help={ts("seller.products.nameHint")}
      />
      <Field
        label={ts("seller.products.brandLabel")}
        value={draft.brand}
        onChangeText={(brand) => onChange({ brand })}
        maxLength={60}
        help={ts("seller.products.brandHintApp")}
      />
      <View>
        <Text variant="label" style={styles.label}>
          {ts("seller.products.category")}
        </Text>
        <Button
          title={category ? category.name : ts("seller.products.chooseCategoryApp")}
          variant="secondary"
          onPress={onPickCategory}
          full
        />
      </View>
      <Field
        label={ts("seller.products.descriptionOptional")}
        value={draft.description}
        onChangeText={(description) => onChange({ description })}
        multiline
        maxLength={4000}
        help={ts("seller.products.descriptionHintApp")}
      />

      {used ? null : (
        <View style={styles.box}>
          <Text variant="h3">{ts("seller.products.madeToOrder")}</Text>
          <Toggle
            label={ts("seller.products.madeToOrderCheck")}
            value={draft.madeToOrder}
            onChange={(madeToOrder) => onChange({ madeToOrder })}
          />
          {draft.madeToOrder ? (
            <Field
              label={ts("seller.products.leadDaysLabel")}
              value={draft.leadDays}
              onChangeText={(t) => onChange({ leadDays: t.replace(/\D/g, "").slice(0, 2) })}
              keyboardType="number-pad"
              maxLength={2}
              help={ts("seller.products.leadDaysHintApp")}
              error={draft.leadDays ? madeToOrderDaysError(draft.leadDays) : null}
            />
          ) : (
            <Text variant="caption" tone="ink3">
              {ts("seller.products.madeToOrderOffHint")}
            </Text>
          )}
        </View>
      )}

      {used ? (
        <View style={styles.box}>
          <Text variant="h3">{ts("seller.products.usedTitle")}</Text>
          <Text variant="bodySm" tone="ink2">
            {ts("seller.products.usedNoteApp")}
          </Text>
          <Text variant="label">{ts("seller.products.condition")}</Text>
          {PRODUCT_CONDITIONS.map((c) => (
            <RadioRow
              key={c}
              label={CONDITION_LABEL[c]}
              selected={draft.condition === c}
              onPress={() => onChange({ condition: c })}
            />
          ))}
          <Field
            label={ts("seller.products.conditionNoteLabel")}
            value={draft.conditionNote}
            onChangeText={(conditionNote) => onChange({ conditionNote })}
            multiline
            maxLength={1000}
            help={ts("seller.products.conditionNoteHintApp")}
          />
          <Field
            label={ts("seller.products.usedAgeLabel")}
            value={draft.usedAge}
            onChangeText={(usedAge) => onChange({ usedAge })}
            maxLength={60}
            placeholder={ts("seller.products.usedAgePlaceholder")}
          />
          <Field
            label={ts("seller.products.warrantyLabel")}
            value={draft.warrantyLeft}
            onChangeText={(warrantyLeft) => onChange({ warrantyLeft })}
            maxLength={80}
            placeholder={ts("seller.products.warrantyPlaceholder")}
          />
          <Field
            label={ts("seller.products.priceWhenNewLabelApp")}
            value={draft.priceWhenNew}
            onChangeText={(priceWhenNew) => onChange({ priceWhenNew })}
            keyboardType="decimal-pad"
            help={ts("seller.products.priceWhenNewHintApp")}
          />
          {category?.isPhone ? (
            <Field
              label={ts("seller.products.imei")}
              value={draft.imei}
              onChangeText={(t) => onChange({ imei: t.replace(/\D/g, "").slice(0, 15) })}
              keyboardType="number-pad"
              maxLength={15}
              help={ts("seller.products.imeiHintApp")}
              error={
                draft.imei.length === 15 && !isValidImei(draft.imei)
                  ? ts("seller.products.errImeiInvalidApp")
                  : null
              }
            />
          ) : null}
          <Toggle
            label={ts("seller.products.billBox")}
            value={draft.hasBillAndBox}
            onChange={(hasBillAndBox) => onChange({ hasBillAndBox })}
          />
          <Toggle
            label={ts("seller.products.ownershipApp")}
            value={draft.ownership}
            onChange={(ownership) => onChange({ ownership })}
          />
        </View>
      ) : null}

      <View style={styles.section}>
        <Text variant="h3">{ts("seller.products.specsTitleApp")}</Text>
        <Text variant="caption" tone="ink3">
          {ts("seller.products.specsHintApp")}
        </Text>
        {draft.specs.map((x, i) => (
          <View key={i} style={styles.specRow}>
            <Field
              label={ts("seller.products.specNameLabel")}
              value={x.key}
              onChangeText={(key) => setSpec(i, { key })}
              maxLength={40}
              containerStyle={styles.flex}
            />
            <Field
              label={ts("seller.products.specValueLabel")}
              value={x.value}
              onChangeText={(value) => setSpec(i, { value })}
              maxLength={200}
              containerStyle={styles.flex2}
            />
            <IconButton
              label={ts("seller.products.removeNamed", { name: x.key || ts("seller.products.specification") })}
              onPress={() => onChange({ specs: draft.specs.filter((_, j) => j !== i) })}
              style={styles.specRemove}
            >
              <X size={18} color={color.ink2} />
            </IconButton>
          </View>
        ))}
        {draft.specs.length < 30 ? (
          <View style={styles.chips}>
            {unused.slice(0, 8).map((sug) => (
              <Chip
                key={sug.key}
                label={`+ ${sug.label}`}
                onPress={() => onChange({ specs: [...draft.specs, { key: sug.label, value: "" }] })}
              />
            ))}
            <Chip
              label={ts("seller.products.addOtherSpec")}
              onPress={() => onChange({ specs: [...draft.specs, { key: "", value: "" }] })}
            />
          </View>
        ) : null}
      </View>

      <View style={styles.section}>
        <Text variant="h3">
          {legalRequired ? ts("seller.products.packDetailsRequired") : ts("seller.products.packDetails")}
        </Text>
        <Text variant="caption" tone="ink3">
          {legalRequired
            ? ts("seller.products.packRequiredNoteApp")
            : ts("seller.products.packOptionalNoteApp")}
        </Text>
        {LEGAL_FIELDS.map((f) => (
          <Field
            key={f.key}
            label={f.label}
            value={draft.legal[f.key]}
            onChangeText={(v) => onChange({ legal: { ...draft.legal, [f.key]: v } })}
            help={f.hint}
            maxLength={f.key === "netQuantity" || f.key === "mfgMonthYear" ? 40 : 200}
          />
        ))}
        <Field
          label={ts("seller.products.countryLabel")}
          value={draft.countryOfOrigin}
          onChangeText={(countryOfOrigin) => onChange({ countryOfOrigin })}
          maxLength={60}
        />
      </View>
    </>
  );
}

/** A size/colour row's editable values. */
export interface VariantDraft {
  size: string;
  colour: string;
  sku: string;
  price: string;
  mrp: string;
  onHand: string;
}
export const emptyVariant = (): VariantDraft => ({
  size: "",
  colour: "",
  sku: "",
  price: "",
  mrp: "",
  onHand: "1",
});

/** Returns the API variant or an error message. MRP may be left empty for "same as price". */
export interface VariantPayload {
  size: string;
  colour: string;
  sku: string;
  pricePaise: number;
  mrpPaise: number;
  onHand: number;
}
export function variantPayload(v: VariantDraft, mrpOptional: boolean): string | VariantPayload {
  const pricePaise = toPaise(v.price);
  const mrpPaise = v.mrp.trim() ? toPaise(v.mrp) : mrpOptional ? pricePaise : NaN;
  const onHand = Math.round(Number(v.onHand));
  if (!Number.isFinite(pricePaise) || pricePaise < 100) return ts("seller.products.errPrice");
  if (!Number.isFinite(mrpPaise) || mrpPaise < 100) return ts("seller.products.errMrpRupees");
  if (pricePaise > mrpPaise) return ts("seller.products.priceAboveMrp");
  if (!Number.isInteger(onHand) || onHand < 0) return ts("seller.products.errStock");
  if (v.sku.trim() && !/^[A-Za-z0-9._/-]+$/.test(v.sku.trim()))
    return ts("seller.products.errSkuChars");
  return {
    size: v.size.trim(),
    colour: v.colour.trim(),
    sku: v.sku.trim(),
    pricePaise,
    mrpPaise,
    onHand,
  };
}

export function VariantFields({
  value,
  onChange,
  showMrp = true,
}: {
  value: VariantDraft;
  onChange: (patch: Partial<VariantDraft>) => void;
  showMrp?: boolean;
}) {
  return (
    <>
      <View style={styles.row}>
        <Field
          label={ts("seller.products.sizeOrPack")}
          value={value.size}
          onChangeText={(size) => onChange({ size })}
          maxLength={40}
          placeholder={ts("seller.products.sizePlaceholder")}
          containerStyle={styles.flex}
        />
        <Field
          label={ts("seller.products.colour")}
          value={value.colour}
          onChangeText={(colour) => onChange({ colour })}
          maxLength={40}
          placeholder={ts("seller.products.optional")}
          containerStyle={styles.flex}
        />
      </View>
      <View style={styles.row}>
        <Field
          label={ts("seller.products.priceRupee")}
          value={value.price}
          onChangeText={(price) => onChange({ price })}
          keyboardType="decimal-pad"
          containerStyle={styles.flex}
        />
        {showMrp ? (
          <Field
            label={ts("seller.products.mrpRupee")}
            value={value.mrp}
            onChangeText={(mrp) => onChange({ mrp })}
            keyboardType="decimal-pad"
            placeholder={ts("seller.products.sameAsPrice")}
            containerStyle={styles.flex}
          />
        ) : null}
      </View>
      <View style={styles.row}>
        <Field
          label={ts("seller.stock.inStock")}
          value={value.onHand}
          onChangeText={(t) => onChange({ onHand: t.replace(/\D/g, "") })}
          keyboardType="number-pad"
          containerStyle={styles.flex}
        />
        <Field
          label={ts("seller.products.skuLabel")}
          value={value.sku}
          onChangeText={(sku) => onChange({ sku })}
          maxLength={40}
          autoCapitalize="characters"
          autoCorrect={false}
          containerStyle={styles.flex}
        />
      </View>
    </>
  );
}

/** Status words the seller sees on the product list and editor (phase1plan.md, My products). */
export function statusBadge(status: string): {
  label: string;
  tone: "neutral" | "navy" | "success" | "warning" | "danger" | "info";
} {
  switch (status) {
    case "draft":
      return { label: ts("seller.products.statusDraft"), tone: "neutral" };
    case "pending_review":
      return { label: ts("seller.products.pendingApproval"), tone: "info" };
    case "active":
      return { label: ts("seller.products.approved"), tone: "success" };
    case "rejected":
      return { label: ts("seller.products.statusRejected"), tone: "danger" };
    case "archived":
      return { label: ts("seller.products.inactive"), tone: "neutral" };
    default:
      return { label: status, tone: "neutral" };
  }
}

export const formStyles = StyleSheet.create({
  flex: { flex: 1 },
  row: { flexDirection: "row", gap: 12 },
  card: { gap: s(3) },
});

const styles = StyleSheet.create({
  flex: { flex: 1 },
  flex2: { flex: 1.4 },
  row: { flexDirection: "row", gap: 12 },
  label: { marginBottom: 6 },
  section: { gap: s(3) },
  box: {
    gap: s(3),
    padding: 16,
    borderWidth: 1,
    borderColor: color.line,
    borderRadius: radius.md,
    backgroundColor: color.surface,
  },
  photoRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  photo: {
    width: 88,
    height: 88,
    borderRadius: radius.sm,
    overflow: "hidden",
    backgroundColor: color.sunken,
  },
  photoImg: { width: "100%", height: "100%" },
  remove: {
    position: "absolute",
    top: 2,
    right: 2,
    width: 28,
    height: 28,
    backgroundColor: "rgba(0,0,0,0.55)",
  },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  specRow: { flexDirection: "row", gap: 8, alignItems: "flex-end" },
  specRemove: { width: 44, height: 48 },
  toggle: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 48 },
});
