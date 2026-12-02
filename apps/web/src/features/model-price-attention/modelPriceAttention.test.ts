import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ModelPriceRuntimeModelsResponse } from '@/services/api/usageService';
import { ATTENTION_CHECK_INTERVAL_MS, ModelPriceAttentionStore } from './modelPriceAttention';

const createMemoryStorage = (): Storage => {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, value);
    },
  };
};

describe('ModelPriceAttentionStore', () => {
  let storage: Storage;

  beforeEach(() => {
    storage = createMemoryStorage();
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-04-17T10:00:00.000Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('automatically acknowledges already priced runtime models and computes pending accurately', async () => {
    const mockApi = {
      getModelPriceRuntimeModels: vi.fn().mockResolvedValue({
        models: ['gpt-4o', 'gpt-5.5', 'custom-private'],
        unpricedModels: ['gpt-5.5', 'custom-private'],
        count: 3,
        unpricedCount: 2,
      }),
    };

    const store = new ModelPriceAttentionStore({
      base: 'http://localhost:18317',
      storage,
      api: mockApi,
    });

    await store.check();

    const state = store.getState();
    expect(state.runtimeModels).toEqual(['gpt-4o', 'gpt-5.5', 'custom-private']);
    expect(state.unpricedModels).toEqual(['gpt-5.5', 'custom-private']);
    expect(state.acknowledgedModels).toEqual(['gpt-4o']);
    expect(state.pendingModels).toEqual(['gpt-5.5', 'custom-private']);
  });

  it('clears pending on sync acknowledgment even if unmatched, and alerts when a newer unpriced model appears', async () => {
    let callCount = 0;
    const mockApi = {
      getModelPriceRuntimeModels: vi.fn().mockImplementation(async () => {
        callCount += 1;
        if (callCount === 1) {
          return {
            models: ['gpt-4o', 'custom-unmatched'],
            unpricedModels: ['custom-unmatched'],
            count: 2,
            unpricedCount: 1,
          };
        }
        if (callCount === 2) {
          return {
            models: ['gpt-4o', 'custom-unmatched'],
            unpricedModels: ['custom-unmatched'],
            count: 2,
            unpricedCount: 1,
          };
        }
        return {
          models: ['gpt-4o', 'custom-unmatched', 'brand-new-model'],
          unpricedModels: ['custom-unmatched', 'brand-new-model'],
          count: 3,
          unpricedCount: 2,
        };
      }),
    };

    const store = new ModelPriceAttentionStore({
      base: 'http://localhost:18317',
      storage,
      api: mockApi,
    });

    await store.check();
    expect(store.getState().pendingModels).toEqual(['custom-unmatched']);

    // Capture snapshot before sync and acknowledge after sync
    const snapshot = store.capturePendingSnapshot();
    await store.acknowledgeSnapshot(snapshot);

    // custom-unmatched is still unpriced, but acknowledged, so pending is empty!
    expect(store.getState().pendingModels).toEqual([]);
    expect(store.getState().acknowledgedModels).toContain('custom-unmatched');

    // Advance 31 minutes, brand-new-model arrives
    vi.advanceTimersByTime(ATTENTION_CHECK_INTERVAL_MS + 60_000);
    await store.check();

    // Only brand-new-model is pending, custom-unmatched stays silent
    expect(store.getState().pendingModels).toEqual(['brand-new-model']);
  });

  it('handles sync race condition: model arriving mid-sync stays pending', async () => {
    let callCount = 0;
    const mockApi = {
      getModelPriceRuntimeModels: vi.fn().mockImplementation(async () => {
        callCount += 1;
        if (callCount === 1) {
          return {
            models: ['model-a'],
            unpricedModels: ['model-a'],
            count: 1,
            unpricedCount: 1,
          };
        }
        // During sync, model-b appeared in CPA
        return {
          models: ['model-a', 'model-b'],
          unpricedModels: ['model-b'],
          count: 2,
          unpricedCount: 1,
        };
      }),
    };

    const store = new ModelPriceAttentionStore({
      base: 'http://localhost:18317',
      storage,
      api: mockApi,
    });

    await store.check();
    const snapshot = store.capturePendingSnapshot();
    expect(snapshot).toEqual({
      scope: 'http://localhost:18317',
      scopeGeneration: 0,
      models: ['model-a'],
    });

    // Only model-a is acknowledged; post-sync refresh sees model-b
    await store.acknowledgeSnapshot(snapshot);
    expect(store.getState().pendingModels).toEqual(['model-b']);
  });

  it('respects 30-minute cache window unless force is true', async () => {
    const mockApi = {
      getModelPriceRuntimeModels: vi.fn().mockResolvedValue({
        models: ['m1'],
        unpricedModels: ['m1'],
        count: 1,
        unpricedCount: 1,
      }),
    };

    const store = new ModelPriceAttentionStore({
      base: 'http://localhost:18317',
      storage,
      api: mockApi,
    });

    await store.check();
    expect(mockApi.getModelPriceRuntimeModels).toHaveBeenCalledTimes(1);

    // Within 30 minutes: skipped
    vi.advanceTimersByTime(10 * 60 * 1000);
    await store.check();
    expect(mockApi.getModelPriceRuntimeModels).toHaveBeenCalledTimes(1);

    // Force bypasses cache
    await store.check({ force: true });
    expect(mockApi.getModelPriceRuntimeModels).toHaveBeenCalledTimes(2);

    // After 30 minutes: runs again
    vi.advanceTimersByTime(ATTENTION_CHECK_INTERVAL_MS);
    await store.check();
    expect(mockApi.getModelPriceRuntimeModels).toHaveBeenCalledTimes(3);
  });

  it('prevents concurrent duplicate checks', async () => {
    let resolveApi!: (val: ModelPriceRuntimeModelsResponse) => void;
    const mockApi = {
      getModelPriceRuntimeModels: vi.fn().mockImplementation(
        () =>
          new Promise<ModelPriceRuntimeModelsResponse>((resolve) => {
            resolveApi = resolve;
          })
      ),
    };

    const store = new ModelPriceAttentionStore({
      base: 'http://localhost:18317',
      storage,
      api: mockApi,
    });

    const p1 = store.check();
    const p2 = store.check();
    expect(mockApi.getModelPriceRuntimeModels).toHaveBeenCalledTimes(1);

    resolveApi({ models: ['m1'], unpricedModels: ['m1'], count: 1, unpricedCount: 1 });
    await Promise.all([p1, p2]);
    expect(store.getState().pendingModels).toEqual(['m1']);
  });

  it('preserves previous pending state silently when check fails and throttles retry', async () => {
    const mockApi = {
      getModelPriceRuntimeModels: vi
        .fn()
        .mockResolvedValueOnce({
          models: ['m1'],
          unpricedModels: ['m1'],
          count: 1,
          unpricedCount: 1,
        })
        .mockRejectedValueOnce(new Error('network error')),
    };

    const store = new ModelPriceAttentionStore({
      base: 'http://localhost:18317',
      storage,
      api: mockApi,
    });

    await store.check();
    expect(store.getState().pendingModels).toEqual(['m1']);

    // Failed forced check should NOT clear previous pending state
    await store.check({ force: true });
    expect(store.getState().pendingModels).toEqual(['m1']);
    expect(store.getState().loading).toBe(false);

    // Should throttle subsequent non-forced checks until checkIntervalMs elapses
    await store.check();
    expect(mockApi.getModelPriceRuntimeModels).toHaveBeenCalledTimes(2);
  });

  it('discards stale responses when scope changes mid-request', async () => {
    let resolveServerA!: (val: ModelPriceRuntimeModelsResponse) => void;
    const mockApi = {
      getModelPriceRuntimeModels: vi.fn().mockImplementation((base: string) => {
        if (base === 'http://server-a') {
          return new Promise<ModelPriceRuntimeModelsResponse>((resolve) => {
            resolveServerA = resolve;
          });
        }
        return Promise.resolve({
          models: ['server-b-model'],
          unpricedModels: ['server-b-model'],
          count: 1,
          unpricedCount: 1,
        });
      }),
    };

    const store = new ModelPriceAttentionStore({
      base: 'http://server-a',
      storage,
      api: mockApi,
    });

    const pA = store.check();

    // Switch scope to server B while server A is still in-flight
    store.configure({ base: 'http://server-b', modelPricesAvailable: true });
    await store.check();
    expect(store.getState().pendingModels).toEqual(['server-b-model']);

    // Now server A resolves late — MUST be discarded!
    resolveServerA({
      models: ['server-a-stale-model'],
      unpricedModels: ['server-a-stale-model'],
      count: 1,
      unpricedCount: 1,
    });
    await pA;

    expect(store.getState().pendingModels).toEqual(['server-b-model']);
  });

  it('ignores acknowledgeSnapshot if scope switched mid-sync', async () => {
    const mockApi = {
      getModelPriceRuntimeModels: vi.fn().mockResolvedValue({
        models: ['server-a-model'],
        unpricedModels: ['server-a-model'],
        count: 1,
        unpricedCount: 1,
      }),
    };

    const store = new ModelPriceAttentionStore({
      base: 'http://server-a',
      storage,
      api: mockApi,
    });

    await store.check();
    const snapshotFromA = store.capturePendingSnapshot();
    expect(snapshotFromA).toEqual({
      scope: 'http://server-a',
      scopeGeneration: 0,
      models: ['server-a-model'],
    });
    // Switch to server-b before sync finishes
    store.configure({ base: 'http://server-b', modelPricesAvailable: true });

    // Attempting to acknowledge server-a's snapshot while on server-b MUST be ignored
    await store.acknowledgeSnapshot(snapshotFromA);

    expect(store.getState().acknowledgedModels).toEqual([]);
  });

  it('throttles initial failed check so re-renders or tab focus do not storm failed backend', async () => {
    const mockApi = {
      getModelPriceRuntimeModels: vi.fn().mockRejectedValue(new Error('503 Service Unavailable')),
    };

    const store = new ModelPriceAttentionStore({
      base: 'http://server-down',
      storage,
      api: mockApi,
    });

    await store.check();
    expect(mockApi.getModelPriceRuntimeModels).toHaveBeenCalledTimes(1);
    expect(store.isCacheExpired()).toBe(false);

    // Immediate retry without force must be skipped
    await store.check();
    expect(mockApi.getModelPriceRuntimeModels).toHaveBeenCalledTimes(1);

    // Advance 30 minutes -> retries once
    vi.advanceTimersByTime(ATTENTION_CHECK_INTERVAL_MS);
    expect(store.isCacheExpired()).toBe(true);
    await store.check();
    expect(mockApi.getModelPriceRuntimeModels).toHaveBeenCalledTimes(2);
  });

  it('does not coalesce forced post-mutation check onto a stale in-flight check', async () => {
    let resolveFirst!: (val: {
      models: string[];
      unpricedModels: string[];
      count: number;
      unpricedCount: number;
    }) => void;
    let callCount = 0;
    const mockApi = {
      getModelPriceRuntimeModels: vi.fn().mockImplementation(() => {
        callCount += 1;
        if (callCount === 1) {
          return new Promise((resolve) => {
            resolveFirst = resolve;
          });
        }
        return Promise.resolve({
          models: ['gpt-5'],
          unpricedModels: ['gpt-5'],
          count: 1,
          unpricedCount: 1,
        });
      }),
    };

    const store = new ModelPriceAttentionStore({
      base: 'http://server-a',
      storage,
      api: mockApi,
    });

    // Start initial pre-mutation check (still pending)
    const staleCheck = store.check();
    expect(mockApi.getModelPriceRuntimeModels).toHaveBeenCalledTimes(1);

    // Price was deleted -> forced refresh must issue a new request instead of returning staleCheck
    await store.check({ force: true });
    expect(mockApi.getModelPriceRuntimeModels).toHaveBeenCalledTimes(2);
    expect(store.getState().unpricedModels).toEqual(['gpt-5']);
    expect(store.getState().pendingModels).toEqual(['gpt-5']);

    // Earlier pre-mutation check resolves late claiming gpt-5 was already priced -> MUST be ignored!
    resolveFirst({
      models: ['gpt-5'],
      unpricedModels: [],
      count: 1,
      unpricedCount: 0,
    });
    await staleCheck;

    expect(store.getState().unpricedModels).toEqual(['gpt-5']);
    expect(store.getState().pendingModels).toEqual(['gpt-5']);
    expect(store.getState().acknowledgedModels).toEqual([]);
  });

  it('isolates snapshots across managementKey switches on the same base and clears state when unavailable', async () => {
    const mockApi = {
      getModelPriceRuntimeModels: vi.fn().mockResolvedValue({
        models: ['gpt-5'],
        unpricedModels: ['gpt-5'],
        count: 1,
        unpricedCount: 1,
      }),
    };

    const store = new ModelPriceAttentionStore({
      base: 'http://server-same',
      managementKey: 'key-one',
      storage,
      api: mockApi,
    });

    await store.check();
    const snapshotKeyOne = store.capturePendingSnapshot();

    // Switch managementKey on the exact same base URL
    store.configure({
      base: 'http://server-same',
      managementKey: 'key-two',
      modelPricesAvailable: true,
    });
    await store.check();

    // Snapshot captured under key-one must NOT acknowledge key-two
    await store.acknowledgeSnapshot(snapshotKeyOne);
    expect(store.getState().acknowledgedModels).toEqual([]);
    expect(store.getState().pendingModels).toEqual(['gpt-5']);

    // Flipping modelPricesAvailable to false on the same base clears state and blocks force check
    const callsBeforeDisable = mockApi.getModelPriceRuntimeModels.mock.calls.length;
    store.configure({
      base: 'http://server-same',
      managementKey: 'key-two',
      modelPricesAvailable: false,
    });
    expect(store.getState().runtimeModels).toEqual([]);
    expect(store.getState().pendingModels).toEqual([]);
    await store.check({ force: true });
    expect(mockApi.getModelPriceRuntimeModels).toHaveBeenCalledTimes(callsBeforeDisable);
  });
});
