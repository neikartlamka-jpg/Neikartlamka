import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { router } from "expo-router";
import { useApi } from "./api";
import { useAuth } from "./auth-context";

const IDS_KEY = ["engagement.wishlistIds"] as const;

/**
 * The signed-in customer's wishlist ids, with an optimistic toggle (rolled back if the call fails).
 * Guests are sent to sign in and brought back to `returnTo`.
 */
export function useWishlist() {
  const api = useApi();
  const { me, loading } = useAuth();
  const qc = useQueryClient();
  const ids = useQuery({
    queryKey: IDS_KEY,
    queryFn: () => api.engagement.wishlistIds({}),
    enabled: Boolean(me) && !loading,
    staleTime: 60_000,
  });
  const set = new Set(me ? (ids.data ?? []) : []);

  const mutation = useMutation({
    mutationFn: ({ productId, save }: { productId: string; save: boolean }) =>
      save
        ? api.engagement.addToWishlist({ productId })
        : api.engagement.removeFromWishlist({ productId }),
    onMutate: async ({ productId, save }) => {
      await qc.cancelQueries({ queryKey: IDS_KEY });
      const before = qc.getQueryData<string[]>(IDS_KEY);
      qc.setQueryData<string[]>(IDS_KEY, (old = []) =>
        save
          ? [productId, ...old.filter((x) => x !== productId)]
          : old.filter((x) => x !== productId),
      );
      return { before };
    },
    onError: (_e, _v, ctx) => qc.setQueryData(IDS_KEY, ctx?.before),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: IDS_KEY });
      void qc.invalidateQueries({ queryKey: ["engagement.wishlist"] });
    },
  });

  return {
    has: (productId: string) => set.has(productId),
    /** The id list has loaded (until then `has` is always false). */
    ready: ids.isSuccess,
    /** Returns false when the guest was sent to sign in instead. */
    toggle(productId: string, returnTo: string): boolean {
      if (!me) {
        router.push({ pathname: "/(auth)/sign-in", params: { next: returnTo } });
        return false;
      }
      mutation.mutate({ productId, save: !set.has(productId) });
      return true;
    },
    error: mutation.error,
  };
}
