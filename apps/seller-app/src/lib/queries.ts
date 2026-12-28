import { useQuery } from "@tanstack/react-query";
import type { SELLER_TABS } from "@toumun/contracts";
import { useAuth } from "./auth-context";

export function useOnboardingState(enabled = true) {
  const { api } = useAuth();
  return useQuery({ queryKey: ["onboarding", "state"], queryFn: () => api.onboarding.state({}), enabled });
}

export function useShopSettings(enabled = true) {
  const { api } = useAuth();
  return useQuery({ queryKey: ["onboarding", "settings"], queryFn: () => api.onboarding.settings({}), enabled });
}

export function useStore(enabled = true) {
  const { api } = useAuth();
  return useQuery({ queryKey: ["store", "get"], queryFn: () => api.store.get({}), enabled });
}

export function useSellerHome(enabled = true) {
  const { api } = useAuth();
  return useQuery({ queryKey: ["seller", "home"], queryFn: () => api.seller.home({}), enabled, refetchInterval: enabled ? 25_000 : false });
}

export function useSellerOrders(tab: (typeof SELLER_TABS)[number], enabled = true) {
  const { api } = useAuth();
  return useQuery({ queryKey: ["seller", "orders", tab], queryFn: () => api.seller.orders({ tab }), enabled, refetchInterval: enabled ? 20_000 : false });
}

export function useSellerProducts(q: string, filter: "all" | "low" | "out" | "hidden", enabled = true) {
  const { api } = useAuth();
  return useQuery({ queryKey: ["seller", "products", q, filter], queryFn: () => api.seller.products({ q, filter }), enabled });
}

export function useCategories(enabled = true) {
  const { api } = useAuth();
  return useQuery({ queryKey: ["seller", "categories"], queryFn: () => api.seller.categories({}), enabled, staleTime: 5 * 60_000 });
}

export function usePayouts(enabled = true) {
  const { api } = useAuth();
  return useQuery({ queryKey: ["seller", "payouts"], queryFn: () => api.seller.payouts({}), enabled });
}

export function useLocalities(enabled = true) {
  const { api } = useAuth();
  return useQuery({ queryKey: ["location", "localities"], queryFn: () => api.location.localities({}), enabled, staleTime: 5 * 60_000 });
}

export function useRiderJobs(enabled = true) {
  const { api } = useAuth();
  return useQuery({ queryKey: ["rider", "jobs"], queryFn: () => api.rider.jobs({}), enabled, refetchInterval: enabled ? 15_000 : false });
}

/**
 * The signed-in person's place in a live shop: role and permissions (owner or staff). Also links an invited
 * staff member to the shop on their first call. Fails with 403 for people who aren't in a live shop.
 */
export function useStaffMe(enabled = true) {
  const { api } = useAuth();
  return useQuery({ queryKey: ["staff", "me"], queryFn: () => api.staff.me({}), enabled, retry: false, staleTime: 60_000 });
}

export function useStaffList(enabled = true) {
  const { api } = useAuth();
  return useQuery({ queryKey: ["staff", "list"], queryFn: () => api.staff.list({}), enabled });
}

/** Disputes and the member's own questions (seller.disputes.list), one tab and filter at a time. */
export function useDisputes(tab: "disputes" | "mine", show: "open" | "done" | "all", enabled = true) {
  const { api } = useAuth();
  return useQuery({
    queryKey: ["seller", "disputes", "list", tab, show],
    queryFn: () => api.seller.disputes.list({ tab, show }),
    enabled,
    refetchInterval: enabled ? 60_000 : false,
  });
}

/** Disputes waiting for the shop's reply (menu badge, Account tab badge and the Today list). Roles with orders only. */
export function useDisputesWaiting(enabled = true): number {
  return useDisputes("disputes", "open", enabled).data?.counts.needsReply ?? 0;
}
