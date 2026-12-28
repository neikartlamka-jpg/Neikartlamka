"use client";

import {
  ChartBar,
  CurrencyInr,
  Megaphone,
  Package,
  Receipt,
  SquaresFour,
  Storefront,
  Users,
  type Icon,
  type IconWeight,
} from "@phosphor-icons/react";
import type { RouteIcon as Name } from "@/lib/routes";

const ICONS: Record<Name, Icon> = {
  dashboard: SquaresFour,
  orders: Receipt,
  products: Package,
  sellers: Storefront,
  customers: Users,
  money: CurrencyInr,
  marketing: Megaphone,
  reports: ChartBar,
};

export function RouteIcon({
  name,
  size = 18,
  weight = "regular",
  className,
}: {
  name: Name;
  size?: number;
  weight?: IconWeight;
  className?: string;
}) {
  const I = ICONS[name];
  return <I size={size} weight={weight} aria-hidden className={className} />;
}
