import { describe, expect, it } from 'vitest';
import { resolveAcknowledgedPendingModelsAfterSync } from './resolveAcknowledgedPendingModelsAfterSync';

describe('resolveAcknowledgedPendingModelsAfterSync', () => {
  it('acknowledges all pending models when runtime discovery succeeded (no error)', () => {
    const result = resolveAcknowledgedPendingModelsAfterSync({
      pendingSnapshot: {
        scope: 'http://localhost:18317',
        models: ['known-model-A', 'runtime-only-model-B'],
      },
      syncModels: ['known-model-A'],
      runtimeModelDiscoveryError: undefined,
    });

    expect(result).toEqual({
      scope: 'http://localhost:18317',
      models: ['known-model-A', 'runtime-only-model-B'],
    });
  });

  it('acknowledges only (pendingSnapshot ∩ syncModels) when runtime discovery failed with fallback', () => {
    const result = resolveAcknowledgedPendingModelsAfterSync({
      pendingSnapshot: {
        scope: 'http://localhost:18317',
        models: ['known-model-A', 'runtime-only-model-B', 'runtime-only-model-C'],
      },
      syncModels: ['known-model-A', 'other-known-model'],
      runtimeModelDiscoveryError: 'cpa timeout',
    });

    expect(result).toEqual({
      scope: 'http://localhost:18317',
      models: ['known-model-A'],
    });
  });

  it('acknowledges nothing when runtime discovery failed and syncModels is empty (Case C)', () => {
    const result = resolveAcknowledgedPendingModelsAfterSync({
      pendingSnapshot: {
        scope: 'http://localhost:18317',
        models: ['runtime-only-model-B'],
      },
      syncModels: [],
      runtimeModelDiscoveryError: 'cpa connection refused',
    });

    expect(result).toEqual({
      scope: 'http://localhost:18317',
      models: [],
    });
  });

  it('returns empty models when pendingSnapshot is empty', () => {
    const result = resolveAcknowledgedPendingModelsAfterSync({
      pendingSnapshot: {
        scope: 'http://localhost:18317',
        models: [],
      },
      syncModels: ['known-model-A'],
      runtimeModelDiscoveryError: undefined,
    });

    expect(result).toEqual({
      scope: 'http://localhost:18317',
      models: [],
    });
  });
});
