import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import {
  normalizeAccountPinnedKeys,
  toggleAccountPinnedKey,
} from '@/features/accounts/model/accountPinnedRows';

/**
 * Browser-local pin order for the accounts workspace. Pins only reorder rows and
 * never leave the device, so nothing credential-bearing is stored here.
 */
const STORAGE_KEY = 'cpamp_accounts_pinned_v1';
const LEGACY_STORAGE_KEY = 'cpa_manager_accounts_pinned_v1';

const pinStorage = createJSONStorage<{ pinnedKeys: string[] }>(() => {
  const storage = window.localStorage;
  return {
    getItem: (key) => {
      const current = storage.getItem(key);
      if (current !== null) return current;

      // 1.x stored either a bare array or a Zustand envelope.
      const legacy = storage.getItem(LEGACY_STORAGE_KEY);
      if (legacy === null) return null;
      const parsed: unknown = JSON.parse(legacy);
      return Array.isArray(parsed)
        ? JSON.stringify({ state: { pinnedKeys: normalizeAccountPinnedKeys(parsed) }, version: 0 })
        : legacy;
    },
    setItem: (key, value) => storage.setItem(key, value),
    removeItem: (key) => {
      storage.removeItem(LEGACY_STORAGE_KEY);
      storage.removeItem(key);
    },
  };
});

interface PinnedAccountsState {
  pinnedKeys: string[];
  togglePinned: (selectionKey: string) => void;
  clearPinned: () => void;
}

export const usePinnedAccountsStore = create<PinnedAccountsState>()(
  persist(
    (set) => ({
      pinnedKeys: [],
      togglePinned: (selectionKey) =>
        set((state) => ({ pinnedKeys: toggleAccountPinnedKey(state.pinnedKeys, selectionKey) })),
      clearPinned: () => set({ pinnedKeys: [] }),
    }),
    {
      name: STORAGE_KEY,
      storage: pinStorage,
      partialize: (state) => ({ pinnedKeys: state.pinnedKeys }),
      merge: (persistedState, currentState) => ({
        ...currentState,
        pinnedKeys: normalizeAccountPinnedKeys(
          persistedState && typeof persistedState === 'object' && 'pinnedKeys' in persistedState
            ? persistedState.pinnedKeys
            : []
        ),
      }),
    }
  )
);
