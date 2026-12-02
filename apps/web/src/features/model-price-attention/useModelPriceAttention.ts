import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { usePanelFeatureAvailability } from '@/hooks/usePanelFeatureAvailability';
import { useAuthStore } from '@/stores';
import {
  sharedModelPriceAttentionStore,
  type ModelPriceAttentionStore,
} from './modelPriceAttention';
import type {
  ModelPriceAttentionSnapshot,
  ModelPriceAttentionState,
} from './modelPriceAttentionTypes';

export interface UseModelPriceAttentionOptions {
  store?: ModelPriceAttentionStore;
}

export interface UseModelPriceAttentionResult extends ModelPriceAttentionState {
  pendingCount: number;
  hasAttention: boolean;
  modelPricesAvailable: boolean;
  check: (options?: { force?: boolean }) => Promise<void>;
  capturePendingSnapshot: () => ModelPriceAttentionSnapshot;
  acknowledgeSnapshot: (snapshot: ModelPriceAttentionSnapshot | string[]) => Promise<void>;
}

export function useModelPriceAttention(
  options: UseModelPriceAttentionOptions = {}
): UseModelPriceAttentionResult {
  const store = options.store ?? sharedModelPriceAttentionStore;
  const featureAvailability = usePanelFeatureAvailability();
  const managementKey = useAuthStore((state) => state.managementKey);

  const modelPricesAvailable = featureAvailability.modelPricesAvailable;
  const base = modelPricesAvailable ? featureAvailability.managerServiceBase : '';

  useEffect(() => {
    store.configure({
      base,
      managementKey,
      modelPricesAvailable,
    });
    if (modelPricesAvailable && base) {
      void store.check();
    }
  }, [base, managementKey, modelPricesAvailable, store]);

  const subscribe = useCallback(
    (onStoreChange: () => void) => store.subscribe(onStoreChange),
    [store]
  );
  const getSnapshot = useCallback(() => store.getState(), [store]);
  const state = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  const check = useCallback(
    (checkOptions?: { force?: boolean }) => store.check(checkOptions),
    [store]
  );
  const capturePendingSnapshot = useCallback(
    () => store.capturePendingSnapshot(),
    [store]
  );
  const acknowledgeSnapshot = useCallback(
    (snapshot: ModelPriceAttentionSnapshot | string[]) => store.acknowledgeSnapshot(snapshot),
    [store]
  );

  return {
    ...state,
    pendingCount: state.pendingModels.length,
    hasAttention: modelPricesAvailable && state.pendingModels.length > 0,
    modelPricesAvailable,
    check,
    capturePendingSnapshot,
    acknowledgeSnapshot,
  };
}
