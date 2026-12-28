import type { Metadata } from "next";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { MagnifyingGlass } from "@phosphor-icons/react/ssr";
import { safe } from "@toumun/api-client";
import {
  Avatar,
  Badge,
  Button,
  EmptyState,
  Field,
  Input,
  Price,
  Rating,
  SectionHeading,
  SelvedgeStripe,
  Skeleton,
  Spinner,
  Stars,
  type ButtonSize,
  type ButtonVariant,
  type Tone,
} from "@toumun/ui-web";
import { ProductCard } from "@/components/product-card";
import { RatingPill } from "@/components/rating-pill";
import { ShopCard } from "@/components/shop-card";
import { api } from "@/lib/api";

/**
 * Living design catalogue (phase1plan.md, W19). Development only: production returns 404, it is not linked
 * from anywhere, and robots are told not to index it.
 */
export const metadata: Metadata = {
  title: "Design catalogue",
  robots: { index: false, follow: false },
};

const COLORS: [string, string][] = [
  ["canvas", "bg-canvas"],
  ["surface", "bg-surface"],
  ["sunken", "bg-sunken"],
  ["line", "bg-line"],
  ["control", "bg-control"],
  ["ink", "bg-ink"],
  ["ink-2", "bg-ink-2"],
  ["ink-3", "bg-ink-3"],
  ["navy", "bg-navy"],
  ["navy-pressed", "bg-navy-pressed"],
  ["navy-subtle", "bg-navy-subtle"],
  ["success", "bg-success"],
  ["success-subtle", "bg-success-subtle"],
  ["warning", "bg-warning"],
  ["warning-subtle", "bg-warning-subtle"],
  ["danger", "bg-danger"],
  ["danger-subtle", "bg-danger-subtle"],
  ["info", "bg-info"],
  ["info-subtle", "bg-info-subtle"],
  ["thread", "bg-thread"],
  ["loom", "bg-loom"],
];

const TYPE: [string, string][] = [
  ["display", "text-display"],
  ["h1", "text-h1"],
  ["h2", "text-h2"],
  ["h3", "text-h3"],
  ["body", "text-body"],
  ["body-sm", "text-body-sm"],
  ["caption", "text-caption"],
];

const VARIANTS: ButtonVariant[] = ["primary", "secondary", "ghost", "danger"];
const SIZES: ButtonSize[] = ["sm", "md", "lg"];
const TONES: Tone[] = ["neutral", "navy", "success", "warning", "danger", "info"];

function Block({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section
      aria-labelledby={id}
      className="rounded-md bg-surface p-4 shadow-e1 ring-1 ring-line/70 sm:p-6"
    >
      <h2 id={id} className="mb-4 text-h2 font-semibold text-ink">
        {title}
      </h2>
      {children}
    </section>
  );
}

export default async function DesignCatalogue() {
  if (process.env.NODE_ENV !== "development") notFound();
  const [{ data: products }, { data: shops }] = await Promise.all([
    safe(api.catalog.search({ q: "", sort: "rating", limit: 4 })),
    safe(api.catalog.stores({})),
  ]);

  return (
    <div className="container-page flex flex-col gap-4 py-4 sm:py-6">
      <header>
        <p className="text-body-sm font-semibold text-navy">Development only</p>
        <h1 className="text-display font-semibold text-ink">Design catalogue</h1>
        <p className="max-w-2xl mt-1 text-body text-ink-2">
          Tokens from <code>@toumun/tokens</code> and components from <code>@toumun/ui-web</code>{" "}
          and the shop app, rendered with real data. Use what is here before building something new.
        </p>
      </header>

      <Block id="d-colour" title="Colour">
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
          {COLORS.map(([name, cls]) => (
            <li key={name} className="text-caption text-ink-2">
              <span className={`block h-14 rounded-sm ring-1 ring-line ${cls}`} />
              <span className="font-mono mt-1 block">{name}</span>
            </li>
          ))}
        </ul>
      </Block>

      <Block id="d-type" title="Type">
        <ul className="flex flex-col gap-3">
          {TYPE.map(([name, cls]) => (
            <li key={name} className="flex items-baseline gap-4">
              <span className="font-mono w-20 shrink-0 text-caption text-ink-3">{name}</span>
              <span className={`${cls} text-ink`}>Handwoven puan from Lamka</span>
            </li>
          ))}
        </ul>
      </Block>

      <Block id="d-elev" title="Elevation and the selvedge">
        <div className="grid gap-4 sm:grid-cols-3">
          {["shadow-e1", "shadow-e2", "shadow-e3"].map((s) => (
            <div
              key={s}
              className={`flex h-20 items-center justify-center rounded-md bg-surface ring-1 ring-line/70 ${s}`}
            >
              <span className="font-mono text-caption text-ink-2">{s}</span>
            </div>
          ))}
        </div>
        <div className="mt-4 overflow-hidden rounded-sm">
          <SelvedgeStripe />
        </div>
      </Block>

      <Block id="d-buttons" title="Buttons">
        <div className="flex flex-col gap-3">
          {VARIANTS.map((v) => (
            <div key={v} className="flex flex-wrap items-center gap-2">
              <span className="font-mono w-20 text-caption text-ink-3">{v}</span>
              {SIZES.map((s) => (
                <Button key={s} variant={v} size={s}>
                  {s === "sm" ? "Small" : s === "md" ? "Add to cart" : "Place order"}
                </Button>
              ))}
              <Button variant={v} loading>
                Saving
              </Button>
              <Button variant={v} disabled>
                Disabled
              </Button>
            </div>
          ))}
        </div>
      </Block>

      <Block id="d-badges" title="Badges, prices and ratings">
        <div className="flex flex-wrap gap-2">
          {TONES.map((t) => (
            <Badge key={t} tone={t}>
              {t}
            </Badge>
          ))}
        </div>
        <div className="mt-4 grid gap-4 sm:grid-cols-3">
          <Price price={34000} mrp={40000} size="lg" />
          <Price price={9900} size="md" />
          <Price price={4500} mrp={5000} size="sm" />
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-4">
          <Rating value={4.6} count={128} />
          <Stars value={3.5} />
          <RatingPill value={4.8} count={43} />
          <RatingPill value={0} />
        </div>
      </Block>

      <Block id="d-forms" title="Forms">
        <div className="max-w-3xl grid gap-4 sm:grid-cols-2">
          <Field id="d-name" label="Full name" hint="As on your ID, for the delivery person.">
            <Input id="d-name" placeholder="Lalremruata" aria-describedby="d-name-hint" />
          </Field>
          <Field id="d-pin" label="Pincode" error="Enter a 6-digit pincode.">
            <Input id="d-pin" defaultValue="7950" aria-invalid aria-describedby="d-pin-error" />
          </Field>
        </div>
      </Block>

      <Block id="d-misc" title="People, loading and empty states">
        <div className="flex flex-wrap items-center gap-4">
          <Avatar name="Hmangaihzuali" />
          <Avatar name="Thangboi" size={32} />
          <Spinner />
          <Skeleton className="h-6 w-40" />
        </div>
        <div className="mt-4">
          <SectionHeading
            title="Section heading"
            action={<span className="text-body-sm text-navy">See all</span>}
          />
        </div>
        <EmptyState
          className="mt-4"
          title="Nothing here yet"
          body="Try removing a filter, or look in a nearby category."
          action={
            <Button variant="secondary">
              <MagnifyingGlass size={18} aria-hidden /> Search
            </Button>
          }
        />
      </Block>

      <Block id="d-cards" title="Product and shop cards (live data)">
        {products?.page.items.length ? (
          <ul className="grid grid-cols-2 gap-3 md:grid-cols-4">
            {products.page.items.map((p) => (
              <li key={p.id} className="flex">
                <ProductCard p={p} />
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-body-sm text-ink-3">Start the API to see product cards.</p>
        )}
        {shops?.length ? (
          <ul className="mt-4 grid gap-3 md:grid-cols-2">
            {shops.slice(0, 2).map((s) => (
              <li key={s.id}>
                <ShopCard s={s} />
              </li>
            ))}
          </ul>
        ) : null}
      </Block>
    </div>
  );
}
