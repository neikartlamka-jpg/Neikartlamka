"use client";

/**
 * Wishlist ids for the signed-in customer, loaded once per page and shared by every heart on it.
 * Changes are optimistic: the heart fills at once and rolls back if the API refuses.
 */
import { useEffect, useSyncExternalStore } from "react";
import { clientApi, errorMessage } from "./client-api";

let ids = new Set<string>();
let loaded = false;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();
const EMPTY = new Set<string>();

const emit = () => {
  for (const l of listeners) l();
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

function load() {
  if (loaded || loading) return;
  loading = clientApi.engagement
    .wishlistIds({})
    .then((r) => {
      // Keep any heart tapped while the list was loading.
      ids = new Set([...r, ...ids]);
      loaded = true;
      emit();
    })
    .catch(() => {
      /* Hearts stay empty; tapping one still works. */
    })
    .finally(() => {
      loading = null;
    });
}

/** The saved product ids. Empty for guests (they never call the API). */
export function useWishlistIds(signedIn: boolean): Set<string> {
  useEffect(() => {
    if (signedIn) load();
  }, [signedIn]);
  return useSyncExternalStore(
    subscribe,
    () => ids,
    () => EMPTY,
  );
}

/**
 * Saves or removes one product. Returns an error sentence when it failed (and the change was undone);
 * `failed` is the sentence to use when the API gives none (the caller's `t("web.wishlist.updateFailed")`).
 */
export async function setSaved(
  productId: string,
  saved: boolean,
  failed: string,
): Promise<string | null> {
  const next = new Set(ids);
  if (saved) next.add(productId);
  else next.delete(productId);
  ids = next;
  emit();
  try {
    if (saved) await clientApi.engagement.addToWishlist({ productId });
    else await clientApi.engagement.removeFromWishlist({ productId });
    return null;
  } catch (e) {
    // Undo just this change, leaving any other heart tapped meanwhile alone.
    const undo = new Set(ids);
    if (saved) undo.delete(productId);
    else undo.add(productId);
    ids = undo;
    emit();
    return errorMessage(e, failed);
  }
}
