import { usageServiceApi } from '@/services/api/usageService';
import type {
  ModelPriceAttentionSnapshot,
  ModelPriceAttentionState,
} from './modelPriceAttentionTypes';
import {
  loadAcknowledgedModels,
  normalizeModelPriceAttentionScope,
  saveAcknowledgedModels,
} from './modelPriceAttentionStorage';

export const ATTENTION_CHECK_INTERVAL_MS = 30 * 60 * 1000; // 30 minutes

export interface AttentionStoreOptions {
  base?: string;
  managementKey?: string;
  storage?: Storage;
  api?: Pick<typeof usageServiceApi, 'getModelPriceRuntimeModels'>;
  checkIntervalMs?: number;
}

export class ModelPriceAttentionStore {
  private base = '';
  private managementKey: string | undefined = undefined;
  private modelPricesAvailable = true;
  private storage?: Storage;
  private api: Pick<typeof usageServiceApi, 'getModelPriceRuntimeModels'>;
  private checkIntervalMs: number;

  private scopeGeneration = 0;
  private checkGeneration = 0;
  private lastAttemptAtMs: number | null = null;

  private state: ModelPriceAttentionState = {
    runtimeModels: [],
    unpricedModels: [],
    acknowledgedModels: [],
    pendingModels: [],
    loading: false,
    lastCheckedAtMs: null,
  };

  private listeners = new Set<() => void>();
  private activeCheckPromise: Promise<void> | null = null;
  private timerId: number | null = null;
  private focusHandlerAttached = false;
  private boundFocusHandler: (() => void) | null = null;

  constructor(options: AttentionStoreOptions = {}) {
    this.base = options.base ?? '';
    this.managementKey = options.managementKey;
    this.storage = options.storage;
    this.api = options.api ?? usageServiceApi;
    this.checkIntervalMs = options.checkIntervalMs ?? ATTENTION_CHECK_INTERVAL_MS;

    if (this.base) {
      this.initAcknowledgedFromStorage();
    }
  }

  public configure(options: {
    base: string;
    managementKey?: string;
    modelPricesAvailable: boolean;
  }): void {
    const scopeChanged = this.base !== options.base || this.managementKey !== options.managementKey;
    const availabilityChanged = this.modelPricesAvailable !== options.modelPricesAvailable;
    this.modelPricesAvailable = options.modelPricesAvailable;

    if (scopeChanged || availabilityChanged) {
      this.scopeGeneration += 1;
      this.checkGeneration += 1;
      this.base = options.base;
      this.managementKey = options.managementKey;
      this.lastAttemptAtMs = null;
      this.activeCheckPromise = null;
      this.state = {
        runtimeModels: [],
        unpricedModels: [],
        pendingModels: [],
        loading: false,
        lastCheckedAtMs: null,
        acknowledgedModels:
          this.modelPricesAvailable && this.base
            ? loadAcknowledgedModels(this.base, this.storage, this.managementKey)
            : [],
      };
      this.notify();
    }

    if (!this.modelPricesAvailable || !this.base) {
      this.stopAutoCheck();
      return;
    }

    this.ensureAutoCheck();
  }

  public getState(): ModelPriceAttentionState {
    return this.state;
  }

  public subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(): void {
    this.listeners.forEach((listener) => {
      try {
        listener();
      } catch {
        // Prevent listener errors from breaking store execution
      }
    });
  }

  private initAcknowledgedFromStorage(): void {
    const acknowledged = loadAcknowledgedModels(this.base, this.storage, this.managementKey);
    const pending = this.computePending(this.state.unpricedModels, acknowledged);
    this.state = {
      ...this.state,
      acknowledgedModels: acknowledged,
      pendingModels: pending,
    };
    this.notify();
  }

  private computePending(unpriced: string[], acknowledged: string[]): string[] {
    const ackSet = new Set(acknowledged);
    return unpriced.filter((model) => !ackSet.has(model));
  }

  public isCacheExpired(): boolean {
    if (this.lastAttemptAtMs === null) return true;
    return Date.now() - this.lastAttemptAtMs >= this.checkIntervalMs;
  }

  public check(options?: { force?: boolean }): Promise<void> {
    if (!this.modelPricesAvailable || !this.base) {
      return Promise.resolve();
    }

    if (!options?.force) {
      if (!this.isCacheExpired()) {
        return Promise.resolve();
      }
      // Deduplicate concurrent non-forced in-flight checks.
      // Forced post-mutation refreshes must always issue a new request and supersede stale ones.
      if (this.activeCheckPromise) {
        return this.activeCheckPromise;
      }
    }

    const requestScopeGeneration = this.scopeGeneration;
    const requestCheckGeneration = ++this.checkGeneration;
    const requestBase = this.base;
    const requestManagementKey = this.managementKey;

    this.lastAttemptAtMs = Date.now();
    this.state = { ...this.state, loading: true };
    this.notify();

    const runPromise = (async () => {
      try {
        const res = await this.api.getModelPriceRuntimeModels(
          requestBase,
          requestManagementKey
        );

        // Discard stale response if scope, availability, or a newer forced check superseded it
        if (
          !this.modelPricesAvailable ||
          requestScopeGeneration !== this.scopeGeneration ||
          requestCheckGeneration !== this.checkGeneration ||
          requestBase !== this.base ||
          requestManagementKey !== this.managementKey
        ) {
          return;
        }

        const runtimeModels = Array.isArray(res.models) ? res.models : [];
        const unpricedModels = Array.isArray(res.unpricedModels) ? res.unpricedModels : [];

        // Invariant: Already priced runtime models (runtimeModels \ unpricedModels)
        // are automatically treated as acknowledged.
        const currentAck = new Set(
          loadAcknowledgedModels(requestBase, this.storage, requestManagementKey)
        );
        const unpricedSet = new Set(unpricedModels);
        for (const model of runtimeModels) {
          if (!unpricedSet.has(model)) {
            currentAck.add(model);
          }
        }

        const nextAcknowledged = Array.from(currentAck).sort();
        saveAcknowledgedModels(requestBase, nextAcknowledged, this.storage, requestManagementKey);

        const pending = this.computePending(unpricedModels, nextAcknowledged);

        this.state = {
          runtimeModels,
          unpricedModels,
          acknowledgedModels: nextAcknowledged,
          pendingModels: pending,
          loading: false,
          lastCheckedAtMs: Date.now(),
        };
        this.notify();
      } catch {
        if (
          !this.modelPricesAvailable ||
          requestScopeGeneration !== this.scopeGeneration ||
          requestCheckGeneration !== this.checkGeneration ||
          requestBase !== this.base ||
          requestManagementKey !== this.managementKey
        ) {
          return;
        }
        // Discovery failure: do not toast, do not clear previous pending state
        this.state = {
          ...this.state,
          loading: false,
        };
        this.notify();
      } finally {
        if (
          requestScopeGeneration === this.scopeGeneration &&
          requestCheckGeneration === this.checkGeneration
        ) {
          this.activeCheckPromise = null;
        }
      }
    })();

    this.activeCheckPromise = runPromise;
    return runPromise;
  }

  public capturePendingSnapshot(): ModelPriceAttentionSnapshot {
    return {
      scope: normalizeModelPriceAttentionScope(this.base, this.managementKey),
      scopeGeneration: this.scopeGeneration,
      models: [...this.state.pendingModels],
    };
  }

  public async acknowledgeSnapshot(
    snapshot: ModelPriceAttentionSnapshot | string[]
  ): Promise<void> {
    if (!this.modelPricesAvailable || !this.base) {
      return;
    }

    const isArray = Array.isArray(snapshot);
    const currentScope = normalizeModelPriceAttentionScope(this.base, this.managementKey);
    const snapshotScope = isArray ? currentScope : snapshot?.scope;
    const modelsToAck = isArray ? snapshot : (snapshot?.models ?? []);

    if (!snapshotScope || snapshotScope !== currentScope) {
      return;
    }

    if (
      !isArray &&
      snapshot?.scopeGeneration !== undefined &&
      snapshot.scopeGeneration !== this.scopeGeneration
    ) {
      return;
    }

    if (!modelsToAck || modelsToAck.length === 0) {
      return;
    }

    const currentAck = new Set(
      loadAcknowledgedModels(this.base, this.storage, this.managementKey)
    );
    modelsToAck.forEach((model) => {
      if (model && model.trim()) {
        currentAck.add(model.trim());
      }
    });

    const nextAcknowledged = Array.from(currentAck).sort();
    saveAcknowledgedModels(this.base, nextAcknowledged, this.storage, this.managementKey);

    // Re-evaluate pending with current unpriced models
    const pending = this.computePending(this.state.unpricedModels, nextAcknowledged);

    this.state = {
      ...this.state,
      acknowledgedModels: nextAcknowledged,
      pendingModels: pending,
    };
    this.notify();

    // Immediately refresh runtime model status to reconcile latest state
    await this.check({ force: true });
  }

  public ensureAutoCheck(): void {
    if (typeof window === 'undefined') return;

    if (this.timerId === null) {
      this.timerId = window.setInterval(() => {
        if (typeof document !== 'undefined' && document.hidden) {
          return;
        }
        if (this.isCacheExpired()) {
          void this.check();
        }
      }, 60 * 1000); // Check every minute whether the 30-min window expired
    }

    if (!this.focusHandlerAttached) {
      this.boundFocusHandler = () => {
        if (this.isCacheExpired()) {
          void this.check();
        }
      };
      window.addEventListener('focus', this.boundFocusHandler);
      this.focusHandlerAttached = true;
    }
  }

  public stopAutoCheck(): void {
    if (this.timerId !== null && typeof window !== 'undefined') {
      window.clearInterval(this.timerId);
      this.timerId = null;
    }
    if (this.focusHandlerAttached && this.boundFocusHandler && typeof window !== 'undefined') {
      window.removeEventListener('focus', this.boundFocusHandler);
      this.focusHandlerAttached = false;
      this.boundFocusHandler = null;
    }
  }

  public reset(): void {
    this.stopAutoCheck();
    this.scopeGeneration += 1;
    this.base = '';
    this.managementKey = undefined;
    this.lastAttemptAtMs = null;
    this.state = {
      runtimeModels: [],
      unpricedModels: [],
      acknowledgedModels: [],
      pendingModels: [],
      loading: false,
      lastCheckedAtMs: null,
    };
    this.activeCheckPromise = null;
    this.listeners.clear();
  }
}

// Global shared store singleton for all pages
export const sharedModelPriceAttentionStore = new ModelPriceAttentionStore();
