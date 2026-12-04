import { useEffect, useSyncExternalStore } from "react";
import {
  getGetMeQueryKey,
  getListStoresQueryKey,
  useGetMe,
  useListStores,
} from "@workspace/api-client-react";

const STORAGE_KEY = "selectedStoreId";
const listeners = new Set<() => void>();
let storageUnavailable = false;
let memorySelectedStoreId: number | null = null;

function readFromStorage(): number | null {
  try {
    const id = Number(window.localStorage.getItem(STORAGE_KEY));
    return Number.isSafeInteger(id) && id > 0 ? id : null;
  } catch {
    storageUnavailable = true;
    return memorySelectedStoreId;
  }
}

export function getSelectedStoreId(): number | null {
  if (typeof window === "undefined" || storageUnavailable) return memorySelectedStoreId;
  return readFromStorage();
}

function notifyStoreSelectionChanged() {
  for (const listener of listeners) listener();
}

function handleStorage(event: StorageEvent) {
  if (event.key === STORAGE_KEY || event.key === null) notifyStoreSelectionChanged();
}

function subscribeToStoreSelection(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1 && typeof window !== "undefined") {
    window.addEventListener("storage", handleStorage);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && typeof window !== "undefined") {
      window.removeEventListener("storage", handleStorage);
    }
  };
}

export function setSelectedStoreId(id: number | null) {
  const validId = Number.isSafeInteger(id) && (id ?? 0) > 0 ? id : null;
  memorySelectedStoreId = validId;
  if (typeof window !== "undefined") {
    try {
      if (validId == null) window.localStorage.removeItem(STORAGE_KEY);
      else window.localStorage.setItem(STORAGE_KEY, String(validId));
      storageUnavailable = false;
    } catch {
      storageUnavailable = true;
    }
  }
  notifyStoreSelectionChanged();
}

export function useSelectedStoreId() {
  return useSyncExternalStore(
    subscribeToStoreSelection,
    getSelectedStoreId,
    () => null,
  );
}

export function useActiveStore() {
  const selectedStoreId = useSelectedStoreId();
  const me = useGetMe({ query: { retry: false, queryKey: getGetMeQueryKey() } });
  const stores = useListStores({
    query: { enabled: !!me.data, queryKey: getListStoresQueryKey() },
  });
  const activeStore = stores.data?.find((store) => store.id === selectedStoreId)
    ?? stores.data?.[0]
    ?? null;

  useEffect(() => {
    if (!stores.data || stores.isFetching) return;
    if (!activeStore) {
      if (selectedStoreId !== null) setSelectedStoreId(null);
      return;
    }
    if (activeStore.id !== selectedStoreId) setSelectedStoreId(activeStore.id);
  }, [stores.data, stores.isFetching, activeStore, selectedStoreId]);

  return { activeStore, isLoading: me.isLoading || stores.isLoading };
}
