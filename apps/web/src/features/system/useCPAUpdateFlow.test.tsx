import axios, { AxiosError, type AxiosRequestConfig, type AxiosResponse } from 'axios';
import { useLayoutEffect } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CPA_UPDATE_MAX_UPLOAD_BYTES } from './cpaUpdateApi';
import { useCPAUpdateFlow, type CPAUpdateFlow, type CPAUpdateFlowStage } from './useCPAUpdateFlow';
import { cpaUpdateStorageKey, readCPAUpdateIntent } from './cpaUpdateIntentStorage';
import type {
  CPAUpdateIdentity,
  CPAUpdateMutationResult,
  CPAUpdateObservation,
  CPAUpdatePhase,
  CPAUpdateRequest,
  CPAUpdateStatus,
} from './cpaUpdateApi';
import {
  memoryLockManager,
  memoryStorage,
  mutationResult,
  observationResult,
  originalArtifact,
  replacementArtifact,
  updateIntent,
  updateStatus,
} from './cpaUpdateTestFixtures';

const mocks = vi.hoisted(() => ({
  auth: { isAuthenticated: true, managementKey: 'key-a' },
  base: 'https://manager.test',
  available: true,
}));
vi.mock('@/stores', () => ({
  useAuthStore: (select: (state: typeof mocks.auth) => unknown) => select(mocks.auth),
}));
vi.mock('@/hooks/usePanelFeatureAvailability', () => ({
  usePanelFeatureAvailability: () => ({
    managerServiceAvailable: mocks.available,
    managerServiceBase: mocks.base,
  }),
}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const request = vi.spyOn(axios, 'request');
let renderer: ReactTestRenderer | undefined;
let flow: CPAUpdateFlow;
let stages: CPAUpdateFlowStage[];
let storage: Storage;
let status: CPAUpdateStatus;
let readStatus: () => Promise<CPAUpdateStatus>;
let mutate: (
  phase: CPAUpdatePhase,
  body: CPAUpdateRequest,
  config: AxiosRequestConfig
) => Promise<CPAUpdateMutationResult>;
let observe: (phase: CPAUpdatePhase, body: CPAUpdateIdentity) => Promise<CPAUpdateObservation>;
let uploadMutate: (
  params: CPAUpdateRequest,
  file: Blob,
  config: AxiosRequestConfig
) => Promise<CPAUpdateMutationResult>;
let uuid: ReturnType<typeof vi.fn>;
const storageKey = () => cpaUpdateStorageKey(mocks.base, mocks.auth.managementKey);
const calls = (suffix: string) =>
  request.mock.calls.filter(
    ([config]) => config.url === mocks.base + '/usage-service/runtime/updates' + suffix
  );
const posts = () => request.mock.calls.filter(([config]) => config.method === 'POST');
const queries = () => request.mock.calls.filter(([config]) => config.url?.includes('/operations/'));
const httpError = (code: string, statusCode = 409) =>
  new AxiosError('private message', 'ERR_BAD_RESPONSE', undefined, undefined, {
    status: statusCode,
    data: { code, error: 'private message' },
  } as AxiosResponse);
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { resolve, reject, promise };
}
let activationBlocked = false;
function Harness() {
  const value = useCPAUpdateFlow({ isActivationBlocked: () => activationBlocked });
  useLayoutEffect(() => {
    flow = value;
    stages.push(value.stage);
  }, [value]);
  return null;
}
const mount = async () => {
  await act(async () => {
    if (renderer) renderer.update(<Harness />);
    else renderer = create(<Harness />);
  });
};
const unmount = async () => {
  await act(async () => {
    renderer?.unmount();
  });
  renderer = undefined;
};
const tick = async (ms: number) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};
const storeIntent = (intent = updateIntent()) =>
  storage.setItem(storageKey(), JSON.stringify(intent));

beforeEach(() => {
  vi.useFakeTimers();
  mocks.auth = { isAuthenticated: true, managementKey: 'key-a' };
  mocks.base = 'https://manager.test';
  activationBlocked = false;
  mocks.available = true;
  storage = memoryStorage();
  vi.stubGlobal('localStorage', storage);
  vi.stubGlobal('navigator', { locks: memoryLockManager() });
  vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible' }));
  vi.stubGlobal(
    'window',
    Object.assign(new EventTarget(), {
      setTimeout: globalThis.setTimeout,
      clearTimeout: globalThis.clearTimeout,
    })
  );
  let sequence = 0;
  uuid = vi.fn(() => '00000000-0000-4000-8000-' + String(++sequence).padStart(12, '0'));
  vi.stubGlobal('crypto', { randomUUID: uuid });
  status = updateStatus();
  stages = [];
  readStatus = async () => status;
  mutate = async (phase, body) => mutationResult(phase, body);
  observe = async (phase, body) => observationResult(updateIntent({ ...body, phase }), 'running');
  uploadMutate = async (params) => mutationResult('prepare', params);
  request.mockReset();
  request.mockImplementation(async (config: AxiosRequestConfig) => {
    const suffix = config.url!.split('/usage-service/runtime/updates')[1];
    let data: unknown;
    if (suffix === '' || suffix === '/check') data = await readStatus();
    else if (suffix.startsWith('/operations/')) {
      data = await observe(suffix.slice('/operations/'.length) as CPAUpdatePhase, config.params);
    } else if (suffix === '/prepare' || suffix === '/activate') {
      data = await mutate(
        suffix.slice(1) as CPAUpdatePhase,
        config.data as CPAUpdateRequest,
        config
      );
    } else if (suffix === '/prepare-upload') {
      data = await uploadMutate(config.params as CPAUpdateRequest, config.data as Blob, config);
    } else if (suffix === '/adopt-baseline') {
      data = {
        active_artifact_id: replacementArtifact,
        baseline: {
          pinned_version: '6.9.26',
          pinned_artifact_id: replacementArtifact,
          bundled_available: true,
          adopt_baseline_available: false,
          baseline_upgrade_available: false,
        },
      };
    } else throw new Error('Unexpected CPA request: ' + suffix);
    return { data } as AxiosResponse;
  });
});
afterEach(async () => {
  await unmount();
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('CPA page lifecycle and explicit commands', () => {
  it('adopts the winning claim when two mounted clients start preparing together', async () => {
    let otherFlow!: CPAUpdateFlow;
    function OtherHarness() {
      const value = useCPAUpdateFlow();
      useLayoutEffect(() => {
        otherFlow = value;
      }, [value]);
      return null;
    }
    await mount();
    let otherRenderer!: ReactTestRenderer;
    await act(async () => {
      otherRenderer = create(<OtherHarness />);
    });
    try {
      expect(flow.intent).toBeNull();
      expect(otherFlow.intent).toBeNull();
      const statusBarrier = deferred<CPAUpdateStatus>();
      const responseBarrier = deferred<CPAUpdateMutationResult>();
      readStatus = () => statusBarrier.promise;
      mutate = async () => responseBarrier.promise;
      await act(async () => {
        void flow.prepare();
        void otherFlow.prepare();
      });
      await act(async () => {
        statusBarrier.resolve(status);
      });
      expect(calls('/prepare')).toHaveLength(1);
      expect(uuid).toHaveBeenCalledOnce();
      const winner = readCPAUpdateIntent(storageKey())!;
      expect(flow.intent?.request_id).toBe(winner.request_id);
      expect(otherFlow.intent?.request_id).toBe(winner.request_id);
      expect(queries().length).toBeGreaterThan(0);
      await act(async () => {
        responseBarrier.resolve(mutationResult('prepare', winner));
      });
    } finally {
      await act(async () => {
        otherRenderer.unmount();
      });
    }
  });

  it('blocks check and prepare without cross-tab coordination and generates no request ID', async () => {
    vi.stubGlobal('navigator', {});
    vi.stubGlobal('indexedDB', undefined);
    await mount();
    await act(async () => {
      await flow.prepare();
    });
    expect(flow.storageError).toBe('coordination_unavailable');
    await act(async () => {
      await flow.check();
    });
    expect(posts()).toHaveLength(0);
    expect(uuid).not.toHaveBeenCalled();
    expect(storage.length).toBe(0);
  });

  it('makes zero mutation calls when HTTP fallback storage cannot be opened', async () => {
    vi.stubGlobal('navigator', {});
    vi.stubGlobal('indexedDB', {
      open: () => {
        throw new DOMException('Storage disabled', 'SecurityError');
      },
    });
    await mount();
    await act(async () => {
      await flow.prepare();
    });
    expect(flow.storageError).toBe('coordination_unavailable');
    expect(posts()).toHaveLength(0);
    expect(uuid).not.toHaveBeenCalled();
    expect(storage.length).toBe(0);
  });

  it('loads and refreshes using GET, with no implicit check or mutation', async () => {
    await mount();
    expect(flow.initialized).toBe(true);
    expect(calls('')).toHaveLength(1);
    await act(async () => {
      await flow.refresh();
    });
    expect(calls('')).toHaveLength(2);
    expect(posts()).toHaveLength(0);
    expect(queries()).toHaveLength(0);
  });

  it('checks exactly once for repeated clicks while a check is pending', async () => {
    await mount();
    const waiting = deferred<CPAUpdateStatus>();
    readStatus = () => waiting.promise;
    await act(async () => {
      void flow.check();
      void flow.check();
    });
    expect(calls('/check')).toHaveLength(1);
    await act(async () => {
      waiting.resolve(status);
    });
    expect(flow.canCheck).toBe(true);
  });

  it('keeps External at zero POSTs, including programmatic actions', async () => {
    status = updateStatus({ mode: 'external', state: 'managed_externally' });
    await mount();
    await act(async () => {
      await flow.check();
      await flow.prepare();
      await flow.activate(updateIntent());
      await flow.retry(updateIntent());
    });
    expect(flow.status?.state).toBe('managed_externally');
    expect(flow.canPrepare).toBe(false);
    expect(posts()).toHaveLength(0);
  });

  it.each([
    { stale: true },
    { last_error: 'failed' },
    { actionable: false },
    { prepare_supported: false },
    { activate_supported: false },
    { active_artifact_id: undefined },
    { state: 'unknown_version' as const },
  ])('withholds prepare when required status evidence is missing: %o', async (patch) => {
    status = updateStatus(patch);
    await mount();
    await act(async () => {
      await flow.prepare();
    });
    expect(posts()).toHaveLength(0);
  });

  it('persists and verifies the complete intent before prepare, then retains prepared evidence', async () => {
    await mount();
    mutate = async (phase, body) => {
      expect(phase).toBe('prepare');
      expect(readCPAUpdateIntent(storageKey())).toMatchObject({
        ...body,
        phase,
        schema_version: 1,
        client_stage: 'submitted',
      });
      expect(body.expected_active_artifact_id).toBe(originalArtifact);
      return mutationResult(phase, body);
    };
    await act(async () => {
      await flow.prepare();
    });
    expect(flow.stage).toBe('prepared');
    expect(readCPAUpdateIntent(storageKey())?.client_stage).toBe('prepared');
    expect(flow.canActivate).toBe(true);
    expect(flow.canCheck).toBe(false);
    await act(async () => {
      await flow.prepare();
      await flow.check();
    });
    expect(calls('/prepare')).toHaveLength(1);
    expect(calls('/check')).toHaveLength(0);
    expect(uuid).toHaveBeenCalledTimes(1);
  });

  it.each(['write', 'read_back', 'no_op'] as const)(
    'submits zero mutations if persistence fails at %s',
    async (failure) => {
      await mount();
      const originalGet = storage.getItem.bind(storage);
      let written = false;
      if (failure === 'write')
        storage.setItem = () => {
          throw new Error('storage blocked');
        };
      if (failure === 'no_op') storage.setItem = () => {};
      if (failure === 'read_back') {
        const originalSet = storage.setItem.bind(storage);
        storage.setItem = (key, value) => {
          written = true;
          originalSet(key, value);
        };
        storage.getItem = (key) => {
          if (written) throw new Error('read blocked');
          return originalGet(key);
        };
      }
      await act(async () => {
        await flow.prepare();
      });
      expect(flow.storageError).toBe('unavailable');
      expect(posts()).toHaveLength(0);
    }
  );

  it('does not change the displayed target/guard under a new flow when fresh status differs', async () => {
    await mount();
    status = updateStatus({ target_version: '7.3.0', active_artifact_id: replacementArtifact });
    await act(async () => {
      await flow.prepare();
    });
    expect(flow.stage).toBe('context_changed');
    expect(posts()).toHaveLength(0);
    expect(uuid).not.toHaveBeenCalled();
  });

  it('requires prepare success, then persists activate with the same ID and original guards', async () => {
    await mount();
    await act(async () => {
      await flow.activate(updateIntent());
    });
    expect(posts()).toHaveLength(0);
    await act(async () => {
      await flow.prepare();
    });
    const prepared = flow.intent!;
    mutate = async (phase, body) => {
      expect(phase).toBe('activate');
      expect(body).toEqual({
        request_id: prepared.request_id,
        target_version: prepared.target_version,
        expected_active_artifact_id: prepared.expected_active_artifact_id,
      });
      expect(readCPAUpdateIntent(storageKey())).toMatchObject({
        ...body,
        phase: 'activate',
        client_stage: 'submitted',
      });
      return mutationResult(phase, body);
    };
    await act(async () => {
      await flow.activate(prepared);
    });
    expect(flow.stage).toBe('succeeded');
    expect(readCPAUpdateIntent(storageKey())).toBeNull();
    expect(uuid).toHaveBeenCalledTimes(1);
  });

  it('does not activate when the phase transition cannot be persisted', async () => {
    await mount();
    await act(async () => {
      await flow.prepare();
    });
    storage.setItem = () => {
      throw new Error('quota');
    };
    await act(async () => {
      await flow.activate(flow.intent!);
    });
    expect(calls('/activate')).toHaveLength(0);
    expect(flow.storageError).toBe('unavailable');
  });
});

describe('CPA response loss and durable observation', () => {
  it('treats the 30 second timeout as unknown on activate without premature GET observation', async () => {
    const prepared = updateIntent({ phase: 'prepare', client_stage: 'prepared' });
    storeIntent(prepared);
    const prepObserved = deferred<CPAUpdateObservation>();
    observe = () => prepObserved.promise;
    await mount();
    await act(async () => {
      prepObserved.resolve(observationResult(prepared, 'succeeded'));
    });
    expect(flow.stage).toBe('prepared');

    const observed = deferred<CPAUpdateObservation>();
    observe = () => observed.promise;
    mutate = (_phase, _body, config) => {
      const d = deferred<CPAUpdateMutationResult>();
      setTimeout(() => d.reject(new AxiosError('timeout', 'ECONNABORTED')), config.timeout);
      return d.promise;
    };
    await act(async () => {
      void flow.activate(flow.intent!);
    });
    await tick(29_999);
    expect(flow.stage).toBe('submitting');
    expect(queries()).toHaveLength(1); // Only the initial mount prepare recovery GET
    await tick(1);
    expect(flow.stage).toBe('outcome_unknown');
    expect(stages).not.toContain('confirmed_failed');
    expect(queries()).toHaveLength(2);
    expect(queries()[1][0].method).toBe('GET');
    const intent = flow.intent!;
    await act(async () => {
      observed.resolve(observationResult(intent, 'running'));
    });
    expect(flow.stage).toBe('running');
    expect(posts()).toHaveLength(1);
  });

  it('streams live prepare progress via GET while POST is in flight and treats 30s timeout as unknown', async () => {
    await mount();
    const observed = deferred<CPAUpdateObservation>();
    let probeCount = 0;
    observe = async (phase, body) => {
      probeCount += 1;
      if (probeCount === 1) {
        return {
          ...observationResult(updateIntent(body), 'running'),
          phase,
          stage_phase: 'downloading',
          received_bytes: 512,
          total_bytes: 1024,
        };
      }
      return observed.promise;
    };
    mutate = (_phase, _body, config) => {
      const d = deferred<CPAUpdateMutationResult>();
      setTimeout(() => d.reject(new AxiosError('timeout', 'ECONNABORTED')), config.timeout);
      return d.promise;
    };
    await act(async () => {
      void flow.prepare();
    });
    await tick(700);
    expect(flow.stage).toBe('submitting');
    expect(flow.prepareProgress).toEqual({
      phase: 'downloading',
      receivedBytes: 512,
      totalBytes: 1024,
    });
    await tick(29_300);
    expect(flow.stage).toBe('outcome_unknown');
    expect(stages).not.toContain('confirmed_failed');
    const intent = flow.intent!;
    await act(async () => {
      observed.resolve(observationResult(intent, 'running'));
    });
    expect(flow.stage).toBe('running');
    expect(flow.recoveredSession).toBe(false);
    await tick(3_000);
    expect(flow.stage).toBe('running');
    expect(flow.recoveredSession).toBe(false);
    expect(posts()).toHaveLength(1);
  });
  it.each(['prepare', 'activate'] as const)(
    'recovers refresh during %s before enabling commands',
    async (phase) => {
      const intent = updateIntent({ phase });
      storeIntent(intent);
      const observed = deferred<CPAUpdateObservation>();
      observe = () => observed.promise;
      await mount();
      expect(flow.stage).toBe('recovering');
      expect(flow.canCheck).toBe(false);
      expect(flow.canPrepare).toBe(false);
      expect(calls('')).toHaveLength(0);
      await act(async () => {
        await flow.prepare();
        await flow.check();
      });
      expect(posts()).toHaveLength(0);
      expect(queries()[0][0].params).toEqual({
        request_id: intent.request_id,
        target_version: intent.target_version,
      });
      await act(async () => {
        observed.resolve(observationResult(intent, 'succeeded'));
      });
      expect(flow.stage).toBe(phase === 'prepare' ? 'prepared' : 'succeeded');
      expect(posts()).toHaveLength(0);
    }
  );

  it('reobserves persisted prepared claims rather than trusting client_stage alone', async () => {
    storeIntent(updateIntent({ client_stage: 'prepared' }));
    observe = async (phase, body) =>
      observationResult(updateIntent({ ...body, phase }), 'not_found');
    await mount();
    expect(flow.stage).toBe('not_found');
    expect(flow.canActivate).toBe(false);
    expect(posts()).toHaveLength(0);
  });

  it.each(['accepted', 'running'] as const)(
    'polls %s every three seconds using only GET until durable success',
    async (stage) => {
      const intent = updateIntent();
      storeIntent(intent);
      let observationStage: CPAUpdateObservation['state'] = stage;
      observe = async () => observationResult(intent, observationStage);
      await mount();
      expect(flow.stage).toBe(stage);
      await tick(2999);
      expect(queries()).toHaveLength(1);
      await tick(1);
      expect(queries()).toHaveLength(2);
      observationStage = 'succeeded';
      await tick(3000);
      expect(flow.stage).toBe('prepared');
      const count = queries().length;
      await tick(12_000);
      expect(queries()).toHaveLength(count);
      expect(posts()).toHaveLength(0);
    }
  );

  it('pauses polling when hidden and queries immediately when visible again', async () => {
    storeIntent();
    await mount();
    await act(async () => {
      Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await tick(30_000);
    expect(queries()).toHaveLength(1);
    await act(async () => {
      Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(queries()).toHaveLength(2);
    expect(posts()).toHaveLength(0);
  });

  it.each(['prepare', 'activate'] as const)(
    'never automatically retries not_found for %s; explicit retry preserves the original request',
    async (phase) => {
      const intent = updateIntent({ phase, source_mode: 'github' });
      storeIntent(intent);
      observe = async () => observationResult(intent, 'not_found');
      await mount();
      await tick(30_000);
      expect(flow.stage).toBe('not_found');
      expect(posts()).toHaveLength(0);
      await act(async () => {
        await flow.refresh();
      });
      expect(posts()).toHaveLength(0);
      await act(async () => {
        await flow.retry(flow.intent!);
      });
      expect(calls('/' + phase)[0][0].data).toEqual({
        request_id: intent.request_id,
        target_version: intent.target_version,
        expected_active_artifact_id: intent.expected_active_artifact_id,
      });
      expect(uuid).not.toHaveBeenCalled();
    }
  );

  it('does not replay a legacy prepare with an unknown original source', async () => {
    const intent = updateIntent();
    storeIntent(intent);
    observe = async () => observationResult(intent, 'not_found');
    await mount();
    expect(flow.stage).toBe('not_found');
    expect(flow.canRetry).toBe(false);
    await act(async () => {
      await flow.retry(flow.intent!);
    });
    expect(posts()).toHaveLength(0);
  });

  it('distinguishes already_applied replay and retains the original guard after the active artifact changed', async () => {
    const intent = updateIntent({ phase: 'activate' });
    storeIntent(intent);
    status = updateStatus({
      state: 'up_to_date',
      current_version: intent.target_version,
      active_artifact_id: replacementArtifact,
      actionable: false,
    });
    observe = async () => observationResult(intent, 'not_found');
    await mount();
    expect(flow.stage).toBe('not_found');
    expect(flow.canRetry).toBe(true);
    mutate = async (phase, body) => mutationResult(phase, body, { already_applied: true });
    await act(async () => {
      await flow.retry(flow.intent!);
    });
    expect(flow.stage).toBe('already_applied');
    expect(calls('/activate')[0][0].data).toMatchObject({
      expected_active_artifact_id: originalArtifact,
    });
  });

  it.each(['not_found', 'unavailable'] as const)(
    'does not infer success from a matching current version when observation is %s',
    async (outcome) => {
      const intent = updateIntent({ phase: 'activate' });
      storeIntent(intent);
      status = updateStatus({
        current_version: intent.target_version,
        state: 'up_to_date',
        active_artifact_id: replacementArtifact,
        actionable: false,
      });
      observe = async () => {
        if (outcome === 'unavailable') throw new AxiosError('offline', 'ERR_NETWORK');
        return observationResult(intent, 'not_found');
      };
      await mount();
      expect(flow.stage).toBe(outcome === 'not_found' ? 'not_found' : 'outcome_unknown');
      expect(flow.unresolved).toBe(true);
      expect(readCPAUpdateIntent(storageKey())).toEqual(intent);
      expect(posts()).toHaveLength(0);
    }
  );

  it('recovers after network loss and an online event without a new POST', async () => {
    await mount();
    mutate = async () => {
      throw new AxiosError('no response', 'ERR_NETWORK');
    };
    observe = async () => {
      throw new AxiosError('offline', 'ERR_NETWORK');
    };
    await act(async () => {
      await flow.prepare();
    });
    expect(flow.stage).toBe('outcome_unknown');
    const intent = flow.intent!;
    observe = async () => observationResult(intent, 'succeeded');
    await act(async () => {
      window.dispatchEvent(new Event('online'));
    });
    expect(flow.stage).toBe('prepared');
    expect(posts()).toHaveLength(1);
  });

  it('keeps uncertain operations across route leave/return and ignores the old response', async () => {
    await mount();
    const reply = deferred<CPAUpdateMutationResult>();
    mutate = () => reply.promise;
    await act(async () => {
      void flow.prepare();
    });
    const intent = flow.intent!;
    const signal = calls('/prepare')[0][0].signal;
    await unmount();
    expect(signal?.aborted).toBe(true);
    expect(readCPAUpdateIntent(storageKey())).toEqual(intent);
    await tick(30_000);
    expect(queries()).toHaveLength(0);
    await mount();
    expect(flow.stage).toBe('running');
    await act(async () => {
      reply.resolve(mutationResult('prepare', intent));
    });
    expect(flow.stage).toBe('running');
    expect(readCPAUpdateIntent(storageKey())?.client_stage).toBe('submitted');
    expect(posts()).toHaveLength(1);
  });

  it('clears confirmed failure and uses a fresh status plus new ID only after a new explicit attempt', async () => {
    await mount();
    mutate = async (phase, body) => {
      throw new AxiosError('execution failed', 'ERR_BAD_RESPONSE', undefined, undefined, {
        status: 502,
        data: mutationResult(phase, body, {
          state: 'failed',
          failure_code: 'target_stage_corrupt',
        }),
      } as AxiosResponse);
    };
    await act(async () => {
      await flow.prepare();
    });
    const first = flow.intent!;
    expect(flow.stage).toBe('confirmed_failed');
    expect(readCPAUpdateIntent(storageKey())).toBeNull();
    const reads = calls('').length;
    await tick(30_000);
    expect(calls('/prepare')).toHaveLength(1);
    mutate = async (phase, body) => mutationResult(phase, body);
    await act(async () => {
      await flow.prepare();
    });
    expect(flow.stage).toBe('prepared');
    expect(calls('')).toHaveLength(reads + 2);
    expect(flow.intent!.request_id).not.toBe(first.request_id);
    expect(uuid).toHaveBeenCalledTimes(2);
  });

  it('accepts confirmed failure from observation without submitting anything', async () => {
    const intent = updateIntent();
    storeIntent(intent);
    observe = async () => observationResult(intent, 'failed');
    await mount();
    expect(flow.stage).toBe('confirmed_failed');
    expect(flow.failureCode).toBe('target_stage_corrupt');
    expect(readCPAUpdateIntent(storageKey())).toBeNull();
    expect(posts()).toHaveLength(0);
  });
});

describe('CPA recovery context boundaries', () => {
  it.each([
    'runtime_identity_mismatch',
    'stale_runtime_generation',
    'operation_id_conflict',
    'active_artifact_mismatch',
    'target_version_mismatch',
    'recommendation_not_fresh',
  ])('fails closed on %s and never starts a new flow implicitly', async (code) => {
    await mount();
    mutate = async () => {
      throw httpError(code);
    };
    await act(async () => {
      await flow.prepare();
    });
    const intent = flow.intent!;
    expect(flow.stage).toBe('context_changed');
    expect(flow.canCheck).toBe(false);
    observe = async () => {
      throw httpError(code);
    };
    await act(async () => {
      await flow.refresh();
      await flow.prepare();
      await flow.check();
    });
    expect(readCPAUpdateIntent(storageKey())).toEqual(intent);
    expect(posts()).toHaveLength(1);
    expect(uuid).toHaveBeenCalledTimes(1);
  });

  it.each(['prepare', 'activate'] as const)(
    'skips observe and only refreshes status on refresh() after 409 context_changed on %s so stage never flips to not_found',
    async (phase) => {
      if (phase === 'activate') {
        const prepared = updateIntent({ phase: 'prepare', client_stage: 'prepared' });
        storeIntent(prepared);
        observe = async () => observationResult(prepared, 'succeeded');
        await mount();
        expect(flow.stage).toBe('prepared');
      } else {
        await mount();
      }

      const queriesBefore = queries().length;

      mutate = async () => {
        throw httpError('active_artifact_mismatch', 409);
      };
      observe = vi.fn(async (_obsPhase, body) =>
        observationResult(updateIntent({ ...body, phase }), 'not_found')
      );

      await act(async () => {
        if (phase === 'activate') {
          await flow.activate(flow.intent!);
        } else {
          await flow.prepare();
        }
      });
      expect(flow.stage).toBe('context_changed');
      expect(queries()).toHaveLength(queriesBefore);
      const statusCallsBeforeRefresh = calls('').length;

      status = updateStatus({
        active_artifact_id: replacementArtifact,
        target_version: '7.3.0',
      });
      await act(async () => {
        await flow.refresh();
      });

      expect(queries()).toHaveLength(queriesBefore);
      expect(calls('')).toHaveLength(statusCallsBeforeRefresh + 1);
      expect(flow.stage).toBe('context_changed');
      expect(flow.canRetry).toBe(false);
      expect(flow.status?.target_version).toBe('7.3.0');
    }
  );

  it.each([
    { target_version: '7.3.0' },
    { active_artifact_id: replacementArtifact },
    { stale: true },
    { mode: 'external' as const, state: 'managed_externally' as const },
  ])('blocks prepared activation when fresh context changes: %o', async (patch) => {
    await mount();
    await act(async () => {
      await flow.prepare();
    });
    const original = flow.intent!;
    status = updateStatus(patch);
    await act(async () => {
      await flow.activate(original);
    });
    expect(flow.stage).toBe('context_changed');
    expect(calls('/activate')).toHaveLength(0);
    expect(readCPAUpdateIntent(storageKey())?.expected_active_artifact_id).toBe(originalArtifact);
  });

  it('ignores stale callbacks after switching auth scope and recovers on return', async () => {
    await mount();
    await act(async () => {
      await flow.prepare();
    });
    const original = flow.intent!;
    const originalFlow = flow;
    const oldKey = storageKey();
    mocks.auth.managementKey = 'key-b';
    await mount();
    await act(async () => {
      await originalFlow.activate(original);
    });
    expect(calls('/activate')).toHaveLength(0);
    expect(flow.intent).toBeNull();
    expect(readCPAUpdateIntent(oldKey)).toEqual(original);
    mocks.auth.managementKey = 'key-a';
    observe = async () => observationResult(original, 'succeeded');
    await mount();
    expect(flow.stage).toBe('prepared');
    expect(flow.intent?.request_id).toBe(original.request_id);
  });

  it('abandons stale pre-submit status work after Manager service changes', async () => {
    await mount();
    const pendingStatus = deferred<CPAUpdateStatus>();
    readStatus = () => pendingStatus.promise;
    await act(async () => {
      void flow.prepare();
    });
    mocks.base = 'https://other-manager.test';
    readStatus = async () => status;
    await mount();
    await act(async () => {
      pendingStatus.resolve(status);
    });
    expect(posts()).toHaveLength(0);
    expect(uuid).not.toHaveBeenCalled();
  });

  it('does not adopt altered original guards from another tab', async () => {
    const intent = updateIntent();
    storeIntent(intent);
    await mount();
    storeIntent({ ...intent, expected_active_artifact_id: replacementArtifact });
    await act(async () => {
      window.dispatchEvent(Object.assign(new Event('storage'), { key: storageKey() }));
    });
    expect(flow.stage).toBe('context_changed');
    expect(flow.intent?.expected_active_artifact_id).toBe(originalArtifact);
    expect(posts()).toHaveLength(0);
  });

  it('preserves corruption and blocks commands until explicitly forgotten', async () => {
    storage.setItem(storageKey(), 'invalid record');
    await mount();
    await act(async () => {
      await flow.prepare();
      await flow.check();
    });
    expect(flow.storageError).toBe('corrupt');
    expect(storage.getItem(storageKey())).toBe('invalid record');
    expect(posts()).toHaveLength(0);
    await act(async () => {
      await flow.forget(flow.recoveryRecord!);
    });
    expect(flow.storageError).toBeNull();
    expect(storage.getItem(storageKey())).toBeNull();
  });

  it.each(['prepared', 'corrupt'] as const)(
    'keeps a later activation record when confirming an old %s record',
    async (kind) => {
      const original = updateIntent({ client_stage: 'prepared' });
      storage.setItem(
        storageKey(),
        kind === 'corrupt' ? 'invalid record' : JSON.stringify(original)
      );
      observe = async (phase, identity) =>
        observationResult(
          updateIntent({ ...identity, phase }),
          phase === 'prepare' ? 'succeeded' : 'running'
        );
      await mount();
      const confirmation = flow.recoveryRecord!;
      const activated = {
        ...original,
        phase: 'activate' as const,
        client_stage: 'submitted' as const,
        updated_at_ms: 2000,
      };
      storeIntent(activated);
      await act(async () => {
        window.dispatchEvent(Object.assign(new Event('storage'), { key: storageKey() }));
      });
      expect(flow.intent).toEqual(activated);
      const remove = vi.spyOn(storage, 'removeItem');
      await act(async () => {
        await flow.forget(confirmation);
      });
      expect(flow.storageError).toBe('changed');
      expect(flow.stage).toBe('context_changed');
      expect(remove).not.toHaveBeenCalled();
      expect(readCPAUpdateIntent(storageKey())).toEqual(activated);
      expect(posts()).toHaveLength(0);
      await act(async () => {
        await flow.refresh();
      });
      await act(async () => {
        await flow.forget(flow.recoveryRecord!);
      });
      expect(readCPAUpdateIntent(storageKey())).toBeNull();
    }
  );

  it('does not rewrite prepared revisions during observation or storage events', async () => {
    const prepared = updateIntent({ client_stage: 'prepared' });
    storeIntent(prepared);
    observe = async () => observationResult(prepared, 'succeeded');
    const set = vi.spyOn(storage, 'setItem');
    await mount();
    await act(async () => {
      await flow.refresh();
      window.dispatchEvent(Object.assign(new Event('storage'), { key: storageKey() }));
    });
    expect(flow.stage).toBe('prepared');
    expect(set).not.toHaveBeenCalled();
    expect(readCPAUpdateIntent(storageKey())).toEqual(prepared);
  });

  it('forgets only the local scope and never cancels or rolls back a Runtime operation', async () => {
    storeIntent();
    const otherKey = cpaUpdateStorageKey(mocks.base, 'other-key');
    storage.setItem(otherKey, JSON.stringify(updateIntent()));
    await mount();
    await act(async () => {
      await flow.forget(flow.recoveryRecord!);
    });
    expect(readCPAUpdateIntent(storageKey())).toBeNull();
    expect(readCPAUpdateIntent(otherKey)).not.toBeNull();
    const count = queries().length;
    await tick(30_000);
    expect(queries()).toHaveLength(count);
    expect(posts()).toHaveLength(0);
  });

  it('performs zero real CPA calls when Manager service is unavailable, even with a retained intent', async () => {
    mocks.available = false;
    storeIntent();
    await mount();
    await act(async () => {
      await flow.refresh();
      await flow.prepare();
      await flow.check();
    });
    expect(flow.available).toBe(false);
    expect(request).not.toHaveBeenCalled();
  });

  it('persists CDN source_mode/cdn_prefix and preserves them on explicit retry after reload', async () => {
    await mount();
    mutate = async () => {
      throw new AxiosError('timeout', 'ECONNABORTED');
    };
    observe = async (_phase, body) => observationResult(updateIntent({ ...body, phase: 'prepare' }), 'not_found');
    await act(async () => {
      await flow.prepare({ sourceMode: 'cdn', cdnPrefix: ' https://cdn.example.com/mirror/ ' });
    });
    const saved = readCPAUpdateIntent(storageKey())!;
    expect(saved.source_mode).toBe('cdn');
    expect(saved.cdn_prefix).toBe('https://cdn.example.com/mirror/');
    expect(flow.stage).toBe('not_found');
    expect(flow.canRetry).toBe(true);

    await unmount();
    await mount();
    expect(flow.stage).toBe('not_found');
    expect(flow.canRetry).toBe(true);
    expect(flow.intent).toEqual(saved);

    mutate = async (phase, body) => mutationResult(phase, body);
    await act(async () => {
      await flow.retry(flow.intent!);
    });
    expect(calls('/prepare')).toHaveLength(2);
    expect(calls('/prepare')[1][0].data).toEqual({
      request_id: saved.request_id,
      target_version: saved.target_version,
      expected_active_artifact_id: saved.expected_active_artifact_id,
      source_mode: 'cdn',
      cdn_prefix: 'https://cdn.example.com/mirror/',
    });
    expect(flow.stage).toBe('prepared');
  });

  it('disables retry and blocks replay for lost upload prepares across reload without falling back to GitHub', async () => {
    await mount();
    const pendingUpload = deferred<CPAUpdateMutationResult>();
    uploadMutate = () => pendingUpload.promise;
    const archive = new Blob(['gz']);
    await act(async () => {
      void flow.prepareUpload(archive);
    });
    const saved = readCPAUpdateIntent(storageKey())!;
    expect(saved.source_mode).toBe('upload');
    const signal = calls('/prepare-upload')[0][0].signal;
    await unmount();
    expect(signal?.aborted).toBe(true);

    observe = async () => observationResult(saved, 'not_found');
    await mount();
    expect(flow.stage).toBe('not_found');
    expect(flow.canRetry).toBe(false);
    await act(async () => {
      await flow.retry(flow.intent!);
    });
    expect(calls('/prepare')).toHaveLength(0);
    expect(calls('/prepare-upload')).toHaveLength(1);
  });

  it('allows explicit activate retry after a successful upload prepare', async () => {
    const preparedUpload = updateIntent({
      phase: 'activate',
      source_mode: 'upload',
    });
    storeIntent(preparedUpload);
    observe = async () => observationResult(preparedUpload, 'not_found');
    await mount();
    expect(flow.stage).toBe('not_found');
    expect(flow.canRetry).toBe(true);
    await act(async () => {
      await flow.retry(flow.intent!);
    });
    expect(calls('/activate')[0][0].data).toEqual({
      request_id: preparedUpload.request_id,
      target_version: preparedUpload.target_version,
      expected_active_artifact_id: preparedUpload.expected_active_artifact_id,
    });
    expect(flow.stage).toBe('succeeded');
  });

  it('blocks empty/oversize uploads and disallowed CDN prefixes before claiming or sending POST', async () => {
    await mount();
    await act(async () => {
      await flow.prepareUpload(new Blob([]));
      await flow.prepareUpload({ size: CPA_UPDATE_MAX_UPLOAD_BYTES + 1 } as Blob);
      await flow.prepare({ sourceMode: 'cdn', cdnPrefix: 'https://198.18.0.1/' });
      await flow.prepare({ sourceMode: 'cdn', cdnPrefix: 'https://cdn.example.com/../x' });
    });
    expect(flow.stage).toBe('idle');
    expect(readCPAUpdateIntent(storageKey())).toBeNull();
    expect(posts()).toHaveLength(0);
    expect(uuid).not.toHaveBeenCalled();
  });

  it.each([
    { statusCode: 413, code: 'archive_too_large', expectedCode: 'archive_too_large', upload: true },
    { statusCode: 413, code: '', expectedCode: 'archive_too_large', upload: true },
    { statusCode: 400, code: 'invalid_request', expectedCode: 'invalid_request', upload: true },
    { statusCode: 400, code: 'invalid_request', expectedCode: 'invalid_request', upload: false },
  ])(
    'maps HTTP $statusCode ($code) to deterministic confirmed_failed and clears local intent',
    async ({ statusCode, code, expectedCode, upload }) => {
      await mount();
      const err = new AxiosError('rejected', 'ERR_BAD_RESPONSE', undefined, undefined, {
        status: statusCode,
        data: code ? { code, error: 'raw detail' } : '<html>rejected</html>',
      } as AxiosResponse);
      if (upload) {
        uploadMutate = async () => {
          throw err;
        };
        await act(async () => {
          await flow.prepareUpload(new Blob(['gz']));
        });
      } else {
        mutate = async () => {
          throw err;
        };
        await act(async () => {
          await flow.prepare({ sourceMode: 'cdn', cdnPrefix: 'https://cdn.example.com/' });
        });
      }
      expect(flow.stage).toBe('confirmed_failed');
      expect(flow.failureCode).toBe(expectedCode);
      expect(readCPAUpdateIntent(storageKey())).toBeNull();
      expect(queries()).toHaveLength(0);
    }
  );

  it('maps chunked 502 terminal journal archive_too_large to confirmed_failed', async () => {
    await mount();
    uploadMutate = async (params) => {
      throw new AxiosError('archive too large', 'ERR_BAD_RESPONSE', undefined, undefined, {
        status: 502,
        data: mutationResult('prepare', params, {
          state: 'failed',
          failure_code: 'archive_too_large',
        }),
      } as AxiosResponse);
    };
    await act(async () => {
      await flow.prepareUpload(new Blob(['gz']));
    });
    expect(flow.stage).toBe('confirmed_failed');
    expect(flow.failureCode).toBe('archive_too_large');
    expect(readCPAUpdateIntent(storageKey())).toBeNull();
  });

  it('resets stage, failureCode, and prepareProgress when adopting a new request_id after initialization', async () => {
    const failedIntent = updateIntent({
      request_id: 'req-failed-prev',
      target_version: '7.2.0',
    });
    storeIntent(failedIntent);
    observe = async () => observationResult(failedIntent, 'failed', { failure_code: 'download_failed' });
    await mount();
    expect(flow.stage).toBe('confirmed_failed');
    expect(flow.failureCode).toBe('download_failed');

    const nextIntent = updateIntent({
      request_id: 'req-next-active',
      target_version: '7.2.1',
    });
    const pendingObserve = deferred<CPAUpdateObservation>();
    observe = () => pendingObserve.promise;
    storeIntent(nextIntent);

    await act(async () => {
      window.dispatchEvent(Object.assign(new Event('storage'), { key: storageKey() }));
      await Promise.resolve();
    });
    expect(flow.stage).toBe('recovering');
    expect(flow.failureCode).toBeUndefined();
    expect(flow.prepareProgress).toBeNull();
    expect(flow.intent).toEqual(nextIntent);

    await act(async () => {
      pendingObserve.resolve(observationResult(nextIntent, 'running'));
    });
    expect(flow.stage).toBe('running');
  });

  it('preserves upload progress bytes when verifying observation omits byte fields or reports zero', async () => {
    await mount();
    const uploadDeferred = deferred<CPAUpdateMutationResult>();
    let capturedProgress: ((loaded: number, total: number) => void) | undefined;
    uploadMutate = async (_params, _file, config) => {
      capturedProgress = (loaded: number, total: number) => {
        config.onUploadProgress?.({ loaded, total } as never);
      };
      return uploadDeferred.promise;
    };
    observe = async (phase, body) => ({
      ...observationResult(updateIntent({ ...body, phase }), 'running'),
      phase,
      stage_phase: 'verifying',
      received_bytes: 0,
      total_bytes: 0,
    });

    await act(async () => {
      void flow.prepareUpload(new Blob([new Uint8Array(1024)]));
    });
    await act(async () => {
      capturedProgress?.(1024, 1024);
    });
    expect(flow.prepareProgress).toEqual({
      phase: 'verifying',
      receivedBytes: 1024,
      totalBytes: 1024,
    });

    await tick(700);
    expect(flow.prepareProgress).toEqual({
      phase: 'verifying',
      receivedBytes: 1024,
      totalBytes: 1024,
    });

    await act(async () => {
      uploadDeferred.resolve(mutationResult('prepare', flow.intent!, { state: 'succeeded' }));
    });
    expect(flow.stage).toBe('prepared');
  });

  it('clears terminal intent when prepare() sees changed target_version and transitions to context_changed so refresh() does not throw changed', async () => {
    await mount();
    mutate = async (phase, body) =>
      mutationResult(phase, updateIntent({ ...body, phase }), {
        state: 'failed',
        failure_code: 'checksum_mismatch',
      });

    await act(async () => {
      await flow.prepare();
    });
    expect(flow.stage).toBe('confirmed_failed');
    expect(flow.intent).not.toBeNull();
    expect(readCPAUpdateIntent(storageKey())).toBeNull();

    status = updateStatus({
      state: 'update_available',
      target_version: '7.3.0',
      active_artifact_id: originalArtifact,
    });

    await act(async () => {
      await flow.prepare();
    });
    expect(flow.stage).toBe('context_changed');
    expect(flow.intent).toBeNull();

    await act(async () => {
      await flow.refresh();
    });
    expect(flow.storageError).toBeNull();
  });

  it('clears stale terminal intent in applyStatus when status changes to up_to_date or new target', async () => {
    await mount();
    mutate = async (phase, body) =>
      mutationResult(phase, updateIntent({ ...body, phase }), {
        state: 'failed',
        failure_code: 'invalid_archive',
      });

    await act(async () => {
      await flow.prepare();
    });
    expect(flow.stage).toBe('confirmed_failed');
    expect(flow.intent).not.toBeNull();

    status = updateStatus({ state: 'up_to_date', current_version: '7.2.0' });
    await act(async () => {
      await flow.check();
    });
    expect(flow.intent).toBeNull();
    expect(flow.storageError).toBeNull();
  });

  it.each(['prepare', 'activate'] as const)(
    'persists context_changed across unmount/remount on 409 from %s and skips observe() even when status remains compatible',
    async (phase) => {
      if (phase === 'activate') {
        const prepared = updateIntent({ phase: 'prepare', client_stage: 'prepared' });
        storeIntent(prepared);
        observe = async () => observationResult(prepared, 'succeeded');
        await mount();
        expect(flow.stage).toBe('prepared');
      } else {
        await mount();
      }

      const queriesBeforeMutate = queries().length;
      mutate = async () => {
        throw httpError('stale_runtime_generation', 409);
      };
      observe = vi.fn(async (_obsPhase, body) =>
        observationResult(updateIntent({ ...body, phase }), 'not_found')
      );

      await act(async () => {
        if (phase === 'activate') {
          await flow.activate(flow.intent!);
        } else {
          await flow.prepare();
        }
      });

      expect(flow.stage).toBe('context_changed');
      expect(flow.canRetry).toBe(false);
      expect(queries()).toHaveLength(queriesBeforeMutate);
      const saved = readCPAUpdateIntent(storageKey());
      expect(saved?.unrecorded_context_changed).toBe(true);
      expect(flow.intent?.unrecorded_context_changed).toBe(true);

      // Keep status compatible across remount and simulate refresh/re-entry.
      status = updateStatus({
        target_version: saved!.target_version,
        active_artifact_id: saved!.expected_active_artifact_id,
      });
      await unmount();
      await mount();

      expect(queries()).toHaveLength(queriesBeforeMutate);
      expect(flow.stage).toBe('context_changed');
      expect(flow.canRetry).toBe(false);
      expect(flow.canActivate).toBe(false);
      expect(flow.canPrepare).toBe(false);
      expect(flow.canCheck).toBe(false);
      expect(flow.recoveredSession).toBe(true);

      await act(async () => {
        await flow.forget(flow.recoveryRecord!);
      });
      expect(readCPAUpdateIntent(storageKey())).toBeNull();
      expect(flow.stage).toBe('idle');
    }
  );

  it('keeps storageError unavailable and stage context_changed without calling observe() when refresh() runs after 409 persistence fails with QuotaExceededError', async () => {
    await mount();
    const origSetItem = storage.setItem.bind(storage);
    let failQuotaOnSet = false;
    const setItemSpy = vi.spyOn(storage, 'setItem').mockImplementation((key, value) => {
      if (failQuotaOnSet) {
        throw new DOMException('Quota exceeded', 'QuotaExceededError');
      }
      origSetItem(key, value);
    });

    const queriesBeforeMutate = queries().length;
    mutate = async () => {
      failQuotaOnSet = true;
      throw httpError('stale_runtime_generation', 409);
    };
    observe = vi.fn(async (_obsPhase, body) =>
      observationResult(updateIntent({ ...body, phase: 'prepare' }), 'not_found')
    );

    await act(async () => {
      await flow.prepare();
    });

    expect(flow.stage).toBe('context_changed');
    expect(flow.storageError).toBe('unavailable');
    expect(readCPAUpdateIntent(storageKey())?.unrecorded_context_changed).toBeUndefined();
    expect(queries()).toHaveLength(queriesBeforeMutate);

    // Same-page refresh while localStorage.setItem still throws QuotaExceededError (reads still work)
    await act(async () => {
      await flow.refresh();
    });

    expect(flow.storageError).toBe('unavailable');
    expect(flow.stage).toBe('context_changed');
    expect(queries()).toHaveLength(queriesBeforeMutate);

    // Once storage quota recovers, refresh() backfills unrecorded_context_changed and clears storageError without observe()
    failQuotaOnSet = false;
    await act(async () => {
      await flow.refresh();
    });

    expect(flow.storageError).toBeNull();
    expect(flow.stage).toBe('context_changed');
    expect(readCPAUpdateIntent(storageKey())?.unrecorded_context_changed).toBe(true);
    expect(flow.intent?.unrecorded_context_changed).toBe(true);
    expect(queries()).toHaveLength(queriesBeforeMutate);
    setItemSpy.mockRestore();
  });

  it('adopts bundled CPA baseline via POST /adopt-baseline and refreshes status', async () => {
    status = updateStatus({
      baseline: {
        pinned_version: '6.9.26',
        pinned_artifact_id: replacementArtifact,
        bundled_available: true,
        adopt_baseline_available: true,
        baseline_upgrade_available: true,
      },
    });
    await mount();
    status = updateStatus({
      active_artifact_id: replacementArtifact,
      baseline: {
        pinned_version: '6.9.26',
        pinned_artifact_id: replacementArtifact,
        bundled_available: true,
        adopt_baseline_available: false,
        baseline_upgrade_available: false,
      },
    });

    await act(async () => {
      await flow.adoptBaseline();
    });

    expect(calls('/adopt-baseline')).toHaveLength(1);
    expect(flow.baselineErrorCode).toBeNull();
    expect(flow.baselineAdoptedVersion).toBe('6.9.26');
    expect(flow.status?.active_artifact_id).toBe(replacementArtifact);
  });
});

describe('CPA one-click autoActivate chaining', () => {
  it('chains POST /prepare -> GET /status -> POST /activate -> succeeded and clears stored intent with autoActivate', async () => {
    await mount();
    const callsAfterMount = request.mock.calls.length;
    mutate = async (phase, body) => {
      const raw = storage.getItem(storageKey());
      expect(raw).not.toBeNull();
      expect(JSON.parse(raw!)).not.toHaveProperty('autoActivate');
      if (phase === 'prepare') {
        expect(readCPAUpdateIntent(storageKey())).toMatchObject({
          ...body,
          schema_version: 1,
          phase: 'prepare',
          client_stage: 'submitted',
        });
        return mutationResult('prepare', body);
      }
      expect(phase).toBe('activate');
      expect(readCPAUpdateIntent(storageKey())).toMatchObject({
        ...body,
        schema_version: 1,
        phase: 'activate',
        client_stage: 'submitted',
      });
      status = updateStatus({
        state: 'up_to_date',
        current_version: body.target_version,
        active_artifact_id: replacementArtifact,
        actionable: false,
      });
      return mutationResult('activate', body);
    };

    await act(async () => {
      await flow.prepare({ autoActivate: true });
    });

    expect(flow.stage).toBe('succeeded');
    expect(flow.recoveredSession).toBe(false);
    expect(readCPAUpdateIntent(storageKey())).toBeNull();
    expect(uuid).toHaveBeenCalledTimes(1);
    expect(calls('/prepare')).toHaveLength(1);
    expect(calls('/activate')).toHaveLength(1);
    expect(calls('/activate')[0][0].data).toEqual(calls('/prepare')[0][0].data);
    expect(
      request.mock.calls.slice(callsAfterMount).map(([config]) => {
        const suffix = config.url!.split('/usage-service/runtime/updates')[1];
        return `${config.method} ${suffix || '/status'}`;
      })
    ).toEqual([
      'GET /status',
      'POST /prepare',
      'GET /status',
      'POST /activate',
      'GET /status',
    ]);
  });

  it('chains POST /prepare-upload -> GET /status -> POST /activate -> succeeded with prepareUpload autoActivate', async () => {
    await mount();
    const callsAfterMount = request.mock.calls.length;
    const archive = new Blob(['gz']);
    uploadMutate = async (params) => {
      const raw = storage.getItem(storageKey());
      expect(raw).not.toBeNull();
      expect(JSON.parse(raw!)).not.toHaveProperty('autoActivate');
      expect(readCPAUpdateIntent(storageKey())).toMatchObject({
        ...params,
        schema_version: 1,
        phase: 'prepare',
        client_stage: 'submitted',
        source_mode: 'upload',
      });
      return mutationResult('prepare', params);
    };
    mutate = async (phase, body) => {
      expect(phase).toBe('activate');
      expect(readCPAUpdateIntent(storageKey())).toMatchObject({
        ...body,
        schema_version: 1,
        phase: 'activate',
        client_stage: 'submitted',
        source_mode: 'upload',
      });
      status = updateStatus({
        state: 'up_to_date',
        current_version: body.target_version,
        active_artifact_id: replacementArtifact,
        actionable: false,
      });
      return mutationResult('activate', body);
    };

    await act(async () => {
      await flow.prepareUpload(archive, { autoActivate: true });
    });

    expect(flow.stage).toBe('succeeded');
    expect(flow.recoveredSession).toBe(false);
    expect(readCPAUpdateIntent(storageKey())).toBeNull();
    expect(uuid).toHaveBeenCalledTimes(1);
    expect(calls('/prepare-upload')).toHaveLength(1);
    expect(calls('/prepare')).toHaveLength(0);
    expect(calls('/activate')).toHaveLength(1);
    expect(calls('/activate')[0][0].data).toEqual(calls('/prepare-upload')[0][0].params);
    expect(
      request.mock.calls.slice(callsAfterMount).map(([config]) => {
        const suffix = config.url!.split('/usage-service/runtime/updates')[1];
        return `${config.method} ${suffix || '/status'}`;
      })
    ).toEqual([
      'GET /status',
      'POST /prepare-upload',
      'GET /status',
      'POST /activate',
      'GET /status',
    ]);
  });

  it.each([{ active_artifact_id: replacementArtifact }, { target_version: '7.3.0' }])(
    'halts at context_changed without POST /activate when status changes between prepare and activate: %o',
    async (patch) => {
      await mount();
      mutate = async (phase, body) => {
        expect(phase).toBe('prepare');
        status = updateStatus(patch);
        return mutationResult(phase, body);
      };

      await act(async () => {
        await flow.prepare({ autoActivate: true });
      });

      expect(flow.stage).toBe('context_changed');
      expect(calls('/prepare')).toHaveLength(1);
      expect(calls('/activate')).toHaveLength(0);
      expect(readCPAUpdateIntent(storageKey())).toMatchObject({
        phase: 'prepare',
        client_stage: 'prepared',
        expected_active_artifact_id: originalArtifact,
      });
    }
  );

  it('halts at prepared with statusError when pre-activate status check fails during autoActivate', async () => {
    await mount();
    let statusReads = 0;
    readStatus = async () => {
      statusReads += 1;
      if (statusReads === 2) throw new AxiosError('network error', 'ERR_NETWORK');
      return status;
    };

    await act(async () => {
      await flow.prepare({ autoActivate: true });
    });

    expect(statusReads).toBe(2);
    expect(flow.stage).toBe('prepared');
    expect(flow.statusError).toBe(true);
    expect(calls('/prepare')).toHaveLength(1);
    expect(calls('/activate')).toHaveLength(0);
    expect(readCPAUpdateIntent(storageKey())).toMatchObject({
      phase: 'prepare',
      client_stage: 'prepared',
    });
  });

  it('chains POST /activate after live-tab prepare timeout and polling observation of succeeded', async () => {
    await mount();
    let observedState: CPAUpdateObservation['state'] = 'running';
    observe = async (phase, body) =>
      observationResult(updateIntent({ ...body, phase }), observedState);
    mutate = (phase, body, config) => {
      if (phase === 'prepare') {
        const d = deferred<CPAUpdateMutationResult>();
        setTimeout(() => d.reject(new AxiosError('timeout', 'ECONNABORTED')), config.timeout);
        return d.promise;
      }
      return Promise.resolve(mutationResult(phase, body));
    };

    await act(async () => {
      void flow.prepare({ autoActivate: true });
    });
    await tick(30_000);

    expect(flow.stage).toBe('running');
    expect(flow.recoveredSession).toBe(false);
    expect(calls('/prepare')).toHaveLength(1);
    expect(calls('/activate')).toHaveLength(0);

    observedState = 'succeeded';
    await tick(3_000);

    expect(flow.stage).toBe('succeeded');
    expect(flow.recoveredSession).toBe(false);
    expect(calls('/prepare')).toHaveLength(1);
    expect(calls('/activate')).toHaveLength(1);
    expect(calls('/activate')[0][0].data).toEqual(calls('/prepare')[0][0].data);
    expect(readCPAUpdateIntent(storageKey())).toBeNull();
    expect(uuid).toHaveBeenCalledTimes(1);
  });

  it('stops at prepared without POST /activate when unmounted and remounted mid-prepare', async () => {
    await mount();
    const reply = deferred<CPAUpdateMutationResult>();
    mutate = () => reply.promise;

    await act(async () => {
      void flow.prepare({ autoActivate: true });
    });
    const intent = flow.intent!;
    const signal = calls('/prepare')[0][0].signal;
    expect(calls('/prepare')).toHaveLength(1);

    await unmount();
    expect(signal?.aborted).toBe(true);
    expect(readCPAUpdateIntent(storageKey())).toEqual(intent);

    await act(async () => {
      reply.resolve(mutationResult('prepare', intent));
    });

    let observedState: CPAUpdateObservation['state'] = 'running';
    observe = async () => observationResult(intent, observedState);
    await mount();

    expect(flow.stage).toBe('running');
    expect(flow.recoveredSession).toBe(true);

    observedState = 'succeeded';
    await tick(3_000);

    expect(flow.stage).toBe('prepared');
    expect(flow.recoveredSession).toBe(true);
    expect(flow.canActivate).toBe(true);
    expect(calls('/activate')).toHaveLength(0);
    expect(readCPAUpdateIntent(storageKey())).toMatchObject({
      request_id: intent.request_id,
      phase: 'prepare',
      client_stage: 'prepared',
    });
  });

  it('withholds POST /activate and stops cleanly at prepared when isActivationBlocked flips true mid-prepare', async () => {
    await mount();
    const reply = deferred<CPAUpdateMutationResult>();
    mutate = () => reply.promise;

    await act(async () => {
      void flow.prepare({ autoActivate: true });
    });
    expect(calls('/prepare')).toHaveLength(1);
    const intent = flow.intent!;

    // Simulate CPAMP entering switchSubmitting / recovery_required while CPA prepare is still in flight.
    activationBlocked = true;
    await act(async () => {
      reply.resolve(mutationResult('prepare', intent));
    });

    expect(flow.stage).toBe('prepared');
    expect(calls('/activate')).toHaveLength(0);

    // Direct activate(intent) is also blocked at dispatch while activationBlocked remains true.
    await act(async () => {
      await flow.activate(flow.intent!);
    });
    expect(calls('/activate')).toHaveLength(0);
  });

  it('withholds POST /activate and preserves prepared recovery record when isActivationBlocked flips true while persistence awaits cross-tab lock', async () => {
    await mount();
    await act(async () => {
      await flow.prepare();
    });
    expect(flow.stage).toBe('prepared');
    const preparedIntent = flow.intent!;
    expect(readCPAUpdateIntent(storageKey())).toMatchObject({
      request_id: preparedIntent.request_id,
      phase: 'prepare',
      client_stage: 'prepared',
    });

    // Hold the cross-tab lock so activate() passes /status checks and pauses at persistence coordination.
    const lockEntered = deferred<void>();
    const releaseLock = deferred<void>();
    const heldLock = navigator.locks.request(storageKey(), { mode: 'exclusive' }, async () => {
      lockEntered.resolve();
      await releaseLock.promise;
    });
    await lockEntered.promise;

    let activatePromise!: Promise<void>;
    await act(async () => {
      activatePromise = flow.activate(preparedIntent);
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    // CPAMP switch starts while CPA persistence is waiting for the exclusive lock.
    activationBlocked = true;
    releaseLock.resolve();
    await act(async () => {
      await heldLock;
      await activatePromise;
    });

    expect(calls('/activate')).toHaveLength(0);
    expect(flow.stage).toBe('prepared');
    expect(readCPAUpdateIntent(storageKey())).toMatchObject({
      request_id: preparedIntent.request_id,
      phase: 'prepare',
      client_stage: 'prepared',
    });
  });
});
