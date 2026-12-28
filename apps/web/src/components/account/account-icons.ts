import {
  ArrowCounterClockwise,
  Bell,
  BellRinging,
  ChatCircleText,
  CreditCard,
  GearSix,
  Heart,
  Lifebuoy,
  MapPinLine,
  Package,
  Receipt,
  Star,
  Ticket,
} from "@phosphor-icons/react/ssr";
import type { Icon } from "@phosphor-icons/react";
import type { AccountLinkKey } from "@/lib/account-links";

/** Server-rendered icons for the account menu. */
export const ACCOUNT_ICONS: Record<AccountLinkKey | "help", Icon> = {
  orders: Package,
  notifications: Bell,
  returns: ArrowCounterClockwise,
  refunds: Receipt,
  payments: CreditCard,
  wishlist: Heart,
  alerts: BellRinging,
  coupons: Ticket,
  reviews: Star,
  addresses: MapPinLine,
  support: ChatCircleText,
  settings: GearSix,
  help: Lifebuoy,
};
