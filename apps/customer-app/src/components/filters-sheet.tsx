import type { ListingFiltersInput, SortOption } from "@toumun/contracts";
import type { AppMessageKey as MessageKey, AppTranslate as Translate } from "@toumun/i18n/app";
import { useAppT as useT } from "@toumun/i18n/app";
import { Button, Chip, Field, Sheet, Text, s } from "@toumun/ui-native";
import { parseRupees } from "@toumun/utils/money";
import { useState } from "react";
import { View } from "react-native";

export const SORT_OPTIONS: { value: SortOption; label: MessageKey }[] = [
  { value: "relevance", label: "app.filters.sortRelevance" },
  { value: "nearest", label: "app.filters.sortNearest" },
  { value: "price_asc", label: "app.filters.sortPriceAsc" },
  { value: "price_desc", label: "app.filters.sortPriceDesc" },
  { value: "popular", label: "app.filters.sortPopular" },
  { value: "rating", label: "app.filters.sortRating" },
  { value: "newest", label: "app.filters.sortNewest" },
];

export interface FilterState {
  sort: SortOption;
  minRating?: number;
  inStock: boolean;
  /** In stock at an open shop that can still deliver today. */
  deliveryToday?: boolean;
  /** Brand slugs (multi-select). */
  brands: string[];
  condition?: "new" | "second_hand";
  /** Price range in paise (either end may be open). */
  minPrice?: number;
  maxPrice?: number;
  /** Shop slugs (multi-select). */
  stores: string[];
  /** Countries of origin (multi-select; a Legal Metrology filter). */
  origins: string[];
}

export const DEFAULT_FILTER_STATE: FilterState = {
  sort: "relevance",
  inStock: false,
  brands: [],
  stores: [],
  origins: [],
};

/** The API's `filters` input for a sheet state (the same fields the website sends). */
export const toApiFilters = (f: FilterState): ListingFiltersInput => ({
  minPrice: f.minPrice,
  maxPrice: f.maxPrice,
  storeSlugs: f.stores.length ? f.stores : undefined,
  origin: f.origins.length ? f.origins : undefined,
  minRating: f.minRating,
  inStock: f.inStock || undefined,
  deliveryToday: f.deliveryToday || undefined,
  brands: f.brands.length ? f.brands : undefined,
  condition: f.condition,
});

/** How many filters are on (sort not counted), for the "Sort & filter" button. */
export const activeFilterCount = (f: FilterState): number =>
  (f.minPrice || f.maxPrice ? 1 : 0) +
  f.stores.length +
  f.origins.length +
  f.brands.length +
  (f.minRating ? 1 : 0) +
  (f.inStock ? 1 : 0) +
  (f.deliveryToday ? 1 : 0) +
  (f.condition ? 1 : 0);

/** "Sort & filter" with the number of filters on. */
export const filterButtonTitle = (f: FilterState, t: Translate): string => {
  const n = activeFilterCount(f);
  return n ? t("app.filters.titleCount", { count: n }) : t("app.filters.title");
};

export interface SheetFacets {
  brands: { slug: string; name: string; count: number }[];
  stores: { slug: string; name: string; count: number }[];
  origins: { value: string; count: number }[];
  price: { min: number; max: number };
  availability: { inStock: number; newCount: number; secondHandCount: number };
}

const toggle = (list: string[], v: string) =>
  list.includes(v) ? list.filter((x) => x !== v) : [...list, v];

/** Facet options plus anything chosen that the narrowed results no longer list, so it can be turned off. */
function withChosen<T>(
  options: T[],
  chosen: string[],
  key: (o: T) => string,
  make: (v: string) => T,
): T[] {
  const have = new Set(options.map(key));
  return [...options, ...chosen.filter((v) => !have.has(v)).map(make)];
}

const rupeesText = (paise?: number) => (paise ? String(Math.round(paise) / 100) : "");

/** Country lists longer than this get a search field. */
const SEARCH_ORIGINS_OVER = 5;

/** Shared sort/filter sheet for the category and search screens. */
export function FiltersSheet({
  visible,
  value,
  onChange,
  onClose,
  facets,
  count,
}: {
  visible: boolean;
  value: FilterState;
  onChange: (next: FilterState) => void;
  onClose: () => void;
  facets?: SheetFacets;
  /** Live count for the apply button: matching products for the current choices, null while counting. */
  count?: number | null;
}) {
  const t = useT();
  // Prices are typed, so they apply when the field is left (or the sheet closes), not on every keystroke.
  const [minText, setMinText] = useState(rupeesText(value.minPrice));
  const [maxText, setMaxText] = useState(rupeesText(value.maxPrice));
  const [seenPrice, setSeenPrice] = useState([value.minPrice, value.maxPrice]);
  if (seenPrice[0] !== value.minPrice || seenPrice[1] !== value.maxPrice) {
    setSeenPrice([value.minPrice, value.maxPrice]);
    setMinText(rupeesText(value.minPrice));
    setMaxText(rupeesText(value.maxPrice));
  }
  const [originQuery, setOriginQuery] = useState("");

  /** The state with the typed prices applied (low and high swapped if typed the wrong way round). */
  function withPrices(base: FilterState): FilterState {
    let min = parseRupees(minText);
    let max = parseRupees(maxText);
    if (min && max && min > max) [min, max] = [max, min];
    return min === base.minPrice && max === base.maxPrice
      ? base
      : { ...base, minPrice: min, maxPrice: max };
  }
  const commitPrices = () => {
    const next = withPrices(value);
    if (next !== value) onChange(next);
  };
  const close = () => {
    commitPrices();
    onClose();
  };
  /** Changes one filter, keeping any typed price. */
  const set = (patch: Partial<FilterState>) => onChange(withPrices({ ...value, ...patch }));

  const stores = withChosen(
    facets?.stores ?? [],
    value.stores,
    (o) => o.slug,
    (slug) => ({ slug, name: slug, count: -1 }),
  );
  const brands = withChosen(
    facets?.brands ?? [],
    value.brands,
    (o) => o.slug,
    (slug) => ({ slug, name: slug, count: -1 }),
  );
  const origins = withChosen(
    facets?.origins ?? [],
    value.origins,
    (o) => o.value,
    (v) => ({ value: v, count: -1 }),
  );
  const needle = originQuery.trim().toLowerCase();
  const shownOrigins = needle
    ? origins.filter(
        (o) => o.value.toLowerCase().includes(needle) || value.origins.includes(o.value),
      )
    : origins;
  const withCount = (label: string, n: number) => (n >= 0 ? `${label} (${n})` : label);
  const cleared = activeFilterCount(value) === 0 && !minText && !maxText;

  return (
    <Sheet
      visible={visible}
      title={t("app.filters.title")}
      onClose={close}
      footer={
        <View style={{ flexDirection: "row", gap: s(3) }}>
          <Button
            title={t("app.filters.clear")}
            variant="ghost"
            disabled={cleared}
            accessibilityLabel={t("app.filters.clearAll")}
            onPress={() => {
              setMinText("");
              setMaxText("");
              onChange({ ...DEFAULT_FILTER_STATE, sort: value.sort });
            }}
          />
          <View style={{ flex: 1 }}>
            <Button
              title={
                count == null
                  ? t("app.filters.showResults")
                  : count === 0
                    ? t("app.filters.noMatches")
                    : t("app.filters.showCount", { results: t("app.search.resultCount", { count }) })
              }
              accessibilityLabel={
                count == null
                  ? t("app.filters.showResults")
                  : t("app.filters.showCount", { results: t("app.search.resultCount", { count }) })
              }
              full
              onPress={close}
            />
          </View>
        </View>
      }
    >
      <View style={{ gap: s(2) }}>
        <Text variant="label" accessibilityRole="header">
          {t("app.filters.sortBy")}
        </Text>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: s(2) }}>
          {SORT_OPTIONS.map((o) => (
            <Chip
              key={o.value}
              label={t(o.label)}
              selected={value.sort === o.value}
              onPress={() => set({ sort: o.value })}
            />
          ))}
        </View>
      </View>

      <View style={{ gap: s(2) }}>
        <Text variant="label" accessibilityRole="header">
          {t("app.filters.price")}
        </Text>
        <View style={{ flexDirection: "row", gap: s(3) }}>
          <Field
            label={t("app.filters.from")}
            prefix="₹"
            value={minText}
            onChangeText={(t) => setMinText(t.replace(/[^0-9.]/g, ""))}
            onEndEditing={commitPrices}
            onSubmitEditing={commitPrices}
            placeholder={facets ? String(Math.floor(facets.price.min / 100)) : t("app.filters.min")}
            keyboardType="number-pad"
            inputMode="numeric"
            returnKeyType="done"
            accessibilityLabel={t("app.filters.minA11y")}
            containerStyle={{ flex: 1 }}
          />
          <Field
            label={t("app.filters.to")}
            prefix="₹"
            value={maxText}
            onChangeText={(t) => setMaxText(t.replace(/[^0-9.]/g, ""))}
            onEndEditing={commitPrices}
            onSubmitEditing={commitPrices}
            placeholder={facets ? String(Math.ceil(facets.price.max / 100)) : t("app.filters.max")}
            keyboardType="number-pad"
            inputMode="numeric"
            returnKeyType="done"
            accessibilityLabel={t("app.filters.maxA11y")}
            containerStyle={{ flex: 1 }}
          />
        </View>
      </View>

      <View style={{ gap: s(2) }}>
        <Text variant="label" accessibilityRole="header">
          {t("app.filters.availability")}
        </Text>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: s(2) }}>
          <Chip
            label={
              facets
                ? withCount(t("app.filters.inStockOnly"), facets.availability.inStock)
                : t("app.filters.inStockOnly")
            }
            selected={value.inStock}
            onPress={() => set({ inStock: !value.inStock })}
          />
          <Chip
            label={t("app.filters.deliveryToday")}
            selected={Boolean(value.deliveryToday)}
            onPress={() => set({ deliveryToday: !value.deliveryToday })}
          />
        </View>
      </View>

      {brands.length > 0 ? (
        <View style={{ gap: s(2) }}>
          <Text variant="label" accessibilityRole="header">
            {t("app.filters.brand")}
          </Text>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: s(2) }}>
            {brands.map((b) => (
              <Chip
                key={b.slug}
                label={withCount(b.name, b.count)}
                selected={value.brands.includes(b.slug)}
                onPress={() => set({ brands: toggle(value.brands, b.slug) })}
              />
            ))}
          </View>
        </View>
      ) : null}

      {facets && (facets.availability.secondHandCount > 0 || value.condition) ? (
        <View style={{ gap: s(2) }}>
          <Text variant="label" accessibilityRole="header">
            {t("app.filters.condition")}
          </Text>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: s(2) }}>
            <Chip
              label={withCount(t("app.filters.new"), facets.availability.newCount)}
              selected={value.condition === "new"}
              onPress={() => set({ condition: value.condition === "new" ? undefined : "new" })}
            />
            <Chip
              label={withCount(t("app.filters.secondHand"), facets.availability.secondHandCount)}
              selected={value.condition === "second_hand"}
              onPress={() =>
                set({ condition: value.condition === "second_hand" ? undefined : "second_hand" })
              }
            />
          </View>
        </View>
      ) : null}

      {stores.length > 1 || value.stores.length > 0 ? (
        <View style={{ gap: s(2) }}>
          <Text variant="label" accessibilityRole="header">
            {t("app.filters.shop")}
          </Text>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: s(2) }}>
            {stores.map((st) => (
              <Chip
                key={st.slug}
                label={withCount(st.name, st.count)}
                selected={value.stores.includes(st.slug)}
                onPress={() => set({ stores: toggle(value.stores, st.slug) })}
              />
            ))}
          </View>
        </View>
      ) : null}

      <View style={{ gap: s(2) }}>
        <Text variant="label" accessibilityRole="header">
          {t("app.filters.rating")}
        </Text>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: s(2) }}>
          {[4, 3, 2].map((r) => (
            <Chip
              key={r}
              label={t("app.filters.starsUp", { stars: r })}
              selected={value.minRating === r}
              onPress={() => set({ minRating: value.minRating === r ? undefined : r })}
            />
          ))}
        </View>
      </View>

      {origins.length > 1 || value.origins.length > 0 ? (
        <View style={{ gap: s(2) }}>
          <Text variant="label" accessibilityRole="header">
            {t("app.filters.origin")}
          </Text>
          {origins.length > SEARCH_ORIGINS_OVER ? (
            <Field
              label={t("app.filters.findCountry")}
              placeholder={t("app.filters.findCountryPlaceholder")}
              value={originQuery}
              onChangeText={setOriginQuery}
              autoCapitalize="words"
              autoCorrect={false}
              returnKeyType="search"
            />
          ) : null}
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: s(2) }}>
            {shownOrigins.map((o) => (
              <Chip
                key={o.value}
                label={withCount(o.value, o.count)}
                accessibilityLabel={withCount(t("app.filters.madeIn", { country: o.value }), o.count)}
                selected={value.origins.includes(o.value)}
                onPress={() => set({ origins: toggle(value.origins, o.value) })}
              />
            ))}
          </View>
          {shownOrigins.length === 0 ? (
            <Text variant="bodySm" tone="ink2">
              {t("app.filters.noCountry", { query: originQuery.trim() })}
            </Text>
          ) : null}
        </View>
      ) : null}
    </Sheet>
  );
}
