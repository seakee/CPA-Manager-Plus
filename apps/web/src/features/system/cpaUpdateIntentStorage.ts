import { normalizeUsageServiceBase } from '@/services/api/usageService';
import { sha256RawTextHex } from '@/utils/apiKeyHash';
import {
  isCPAUpdateRequest,
  isValidHttpsCDNPrefix,
  type CPAUpdateIntentSourceMode,
  type CPAUpdatePhase,
  type CPAUpdateRequest,
} from './cpaUpdateApi';

export interface CPAUpdateIntent extends Omit<CPAUpdateRequest, 'source_mode'> {
  schema_version: 1;
  phase: CPAUpdatePhase;
  client_stage: 'submitted' | 'prepared';
  unrecorded_context_changed?: boolean;
  source_mode?: CPAUpdateIntentSourceMode;
  created_at_ms: number;
  updated_at_ms: number;
}

// Kept only in memory to bind Forget to the exact record the user saw,
// including records which cannot be decoded as an intent.
export interface CPAUpdateRecordSnapshot {
  readonly raw: string | null;
}

export class CPAUpdateStorageError extends Error {
  constructor(
    readonly kind:
      | 'unavailable'
      | 'corrupt'
      | 'changed'
      | 'secure_random_unavailable'
      | 'coordination_unavailable'
  ) {
    super(kind);
  }
}

const requiredFields: (keyof CPAUpdateIntent)[] = [
  'schema_version',
  'request_id',
  'target_version',
  'expected_active_artifact_id',
  'phase',
  'client_stage',
  'created_at_ms',
  'updated_at_ms',
];
const optionalFields: (keyof CPAUpdateIntent)[] = [
  'source_mode',
  'cdn_prefix',
  'unrecorded_context_changed',
];
const allFields: (keyof CPAUpdateIntent)[] = [...requiredFields, ...optionalFields];
const allowedFieldSet = new Set<string>(allFields);

export function cpaUpdateStorageKey(base: string, managementKey: string): string {
  return (
    'cpamp:cpa-update-intent:v1:' +
    sha256RawTextHex(JSON.stringify([normalizeUsageServiceBase(base), managementKey]))
  );
}

function parseIntent(value: unknown): CPAUpdateIntent {
  if (
    !isCPAUpdateRequest(value) ||
    !requiredFields.every((field) => Object.prototype.hasOwnProperty.call(value, field)) ||
    !Object.keys(value).every((key) => allowedFieldSet.has(key))
  ) {
    throw new CPAUpdateStorageError('corrupt');
  }
  const intent = value as CPAUpdateIntent;
  if (
    intent.schema_version !== 1 ||
    !['prepare', 'activate'].includes(intent.phase) ||
    !['submitted', 'prepared'].includes(intent.client_stage) ||
    (intent.client_stage === 'prepared' && intent.phase !== 'prepare') ||
    (intent.unrecorded_context_changed !== undefined &&
      typeof intent.unrecorded_context_changed !== 'boolean') ||
    !Number.isSafeInteger(intent.created_at_ms) ||
    intent.created_at_ms <= 0 ||
    !Number.isSafeInteger(intent.updated_at_ms) ||
    intent.updated_at_ms < intent.created_at_ms
  ) {
    throw new CPAUpdateStorageError('corrupt');
  }
  const hasSourceMode = Object.prototype.hasOwnProperty.call(value, 'source_mode');
  const hasCDNPrefix = Object.prototype.hasOwnProperty.call(value, 'cdn_prefix');
  if (!hasSourceMode) {
    if (hasCDNPrefix) throw new CPAUpdateStorageError('corrupt');
  } else if (intent.source_mode === 'cdn') {
    if (
      !hasCDNPrefix ||
      typeof intent.cdn_prefix !== 'string' ||
      !isValidHttpsCDNPrefix(intent.cdn_prefix)
    ) {
      throw new CPAUpdateStorageError('corrupt');
    }
  } else if (intent.source_mode === 'github' || intent.source_mode === 'upload') {
    if (hasCDNPrefix) throw new CPAUpdateStorageError('corrupt');
  } else {
    throw new CPAUpdateStorageError('corrupt');
  }
  return intent;
}

function storage(): Storage {
  try {
    return localStorage;
  } catch {
    throw new CPAUpdateStorageError('unavailable');
  }
}

export function readCPAUpdateRecord(key: string): CPAUpdateRecordSnapshot {
  try {
    return { raw: storage().getItem(key) };
  } catch (error) {
    if (error instanceof CPAUpdateStorageError) throw error;
    throw new CPAUpdateStorageError('unavailable');
  }
}

export function parseCPAUpdateRecord({ raw }: CPAUpdateRecordSnapshot): CPAUpdateIntent | null {
  if (raw === null) return null;
  if (raw.length > 4096) throw new CPAUpdateStorageError('corrupt');
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new CPAUpdateStorageError('corrupt');
  }
  return parseIntent(value);
}

export function readCPAUpdateIntent(key: string): CPAUpdateIntent | null {
  return parseCPAUpdateRecord(readCPAUpdateRecord(key));
}

function withIntentTransaction<T>(key: string, work: () => T, signal?: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let database: IDBDatabase | undefined;
    let transaction: IDBTransaction | undefined;
    let finished = false;
    let ran = false;
    let result: T;
    const unavailable = () => new CPAUpdateStorageError('coordination_unavailable');
    const cleanup = () => {
      finished = true;
      signal?.removeEventListener('abort', abort);
      database?.close();
    };
    const fail = (error: unknown) => {
      if (finished) return;
      cleanup();
      reject(error);
    };
    const abort = () => {
      // Aborting a queued transaction prevents its callback from ever writing.
      try {
        transaction?.abort();
      } catch {
        // A transaction may have committed before its completion event arrives.
      }
      fail(signal?.reason ?? new DOMException('Aborted', 'AbortError'));
    };
    if (signal?.aborted) {
      abort();
      return;
    }
    signal?.addEventListener('abort', abort, { once: true });
    try {
      // A database per hashed auth/service scope keeps unrelated scopes from
      // blocking each other. The empty store is only a transaction gate: the
      // recovery record remains in localStorage, with no lease or expiring owner.
      const opening = indexedDB.open(key + ':coordination', 1);
      opening.onupgradeneeded = () => {
        if (finished) opening.transaction?.abort();
        else opening.result.createObjectStore('lock');
      };
      opening.onerror = opening.onblocked = () => fail(unavailable());
      opening.onsuccess = () => {
        database = opening.result;
        if (finished) {
          database.close();
          return;
        }
        database.onversionchange = () => database?.close();
        try {
          transaction = database.transaction('lock', 'readwrite');
          transaction.onabort = () => fail(unavailable());
          transaction.oncomplete = () => {
            if (finished) return;
            if (!ran) return fail(unavailable());
            cleanup();
            resolve(result);
          };
          // readwrite transactions on this store serialize across connections
          // and tabs. Run the *synchronous* critical section in a request event,
          // while the transaction is active; never await a network response here.
          const acquired = transaction.objectStore('lock').get(0);
          acquired.onsuccess = () => {
            if (finished) return;
            try {
              signal?.throwIfAborted();
              result = work();
              ran = true;
            } catch (error) {
              transaction?.abort();
              fail(error);
            }
          };
        } catch {
          fail(unavailable());
        }
      };
    } catch {
      fail(unavailable());
    }
  });
}

// Callbacks must be synchronous. A request may be dispatched while coordinated,
// but its response must be carried in an object and awaited after releasing the
// gate. IndexedDB would auto-commit during an asynchronous callback's first wait.
export async function withCPAUpdateIntentLock<T>(
  key: string,
  work: () => T & (T extends PromiseLike<unknown> ? never : unknown),
  signal?: AbortSignal
): Promise<T> {
  const locks = typeof navigator === 'undefined' ? undefined : navigator.locks;
  const coordinated = () => {
    if (typeof indexedDB !== 'undefined') return withIntentTransaction(key, work, signal);
    if (!locks?.request) throw new CPAUpdateStorageError('coordination_unavailable');
    signal?.throwIfAborted();
    return work();
  };
  // Web Locks are unavailable on ordinary remote HTTP origins. IndexedDB also
  // gates the native path when exposed, so mixed-capability tabs still exclude
  // each other. An exposed but failing database must not silently bypass that
  // shared gate. Browsers without IndexedDB can still use native Web Locks.
  return locks?.request
    ? locks.request(key, { mode: 'exclusive', signal }, coordinated)
    : coordinated();
}

export function sameCPAUpdateIntent(
  left: CPAUpdateIntent | null,
  right: CPAUpdateIntent | null
): boolean {
  return (
    left === right || (!!left && !!right && allFields.every((field) => left[field] === right[field]))
  );
}

function persistLockedIntent(
  key: string,
  intent: CPAUpdateIntent,
  previous: CPAUpdateIntent | null
): void {
  parseIntent(intent);
  if (
    !sameCPAUpdateIntent(readCPAUpdateIntent(key), previous) ||
    (previous &&
      (previous.request_id !== intent.request_id ||
        previous.target_version !== intent.target_version ||
        previous.expected_active_artifact_id !== intent.expected_active_artifact_id ||
        previous.source_mode !== intent.source_mode ||
        previous.cdn_prefix !== intent.cdn_prefix))
  ) {
    throw new CPAUpdateStorageError('changed');
  }
  try {
    const raw = JSON.stringify(intent);
    storage().setItem(key, raw);
    if (storage().getItem(key) !== raw || !sameCPAUpdateIntent(readCPAUpdateIntent(key), intent)) {
      throw new CPAUpdateStorageError('unavailable');
    }
  } catch (error) {
    if (error instanceof CPAUpdateStorageError) throw error;
    throw new CPAUpdateStorageError('unavailable');
  }
}

export function persistCPAUpdateIntent(
  key: string,
  intent: CPAUpdateIntent,
  previous: CPAUpdateIntent | null,
  signal?: AbortSignal
): Promise<void> {
  return withCPAUpdateIntentLock(key, () => persistLockedIntent(key, intent, previous), signal);
}

export function persistAndRunCPAUpdateIntent<T>(
  key: string,
  intent: CPAUpdateIntent,
  previous: CPAUpdateIntent | null,
  work: () => T & (T extends PromiseLike<unknown> ? never : unknown),
  signal?: AbortSignal,
  canProceed?: () => boolean
): Promise<{ persisted: true; value: T } | { persisted: false }> {
  return withCPAUpdateIntentLock(
    key,
    () => {
      if (canProceed && !canProceed()) return { persisted: false as const };
      persistLockedIntent(key, intent, previous);
      return { persisted: true as const, value: work() };
    },
    signal
  );
}

export function claimCPAUpdateIntent(
  key: string,
  create: () => CPAUpdateIntent,
  signal?: AbortSignal
): Promise<{ intent: CPAUpdateIntent; claimed: boolean }> {
  return withCPAUpdateIntentLock(
    key,
    () => {
      const existing = readCPAUpdateIntent(key);
      if (existing) return { intent: existing, claimed: false };
      // Generate the request ID only after winning the exclusive claim.
      const intent = create();
      persistLockedIntent(key, intent, null);
      return { intent, claimed: true };
    },
    signal
  );
}

export function clearCPAUpdateIntent(
  key: string,
  expected: CPAUpdateIntent | CPAUpdateRecordSnapshot,
  signal?: AbortSignal
): Promise<void> {
  return withCPAUpdateIntentLock(
    key,
    () => {
      const current = readCPAUpdateRecord(key);
      // Another observer may already have cleaned a confirmed terminal result.
      // Forget still requires its exact raw snapshot, even when now absent.
      if (!('raw' in expected) && current.raw === null) return;
      const matches =
        'raw' in expected
          ? current.raw === expected.raw
          : sameCPAUpdateIntent(parseCPAUpdateRecord(current), expected);
      if (!matches) throw new CPAUpdateStorageError('changed');
      try {
        storage().removeItem(key);
        if (storage().getItem(key) !== null) throw new CPAUpdateStorageError('unavailable');
      } catch (error) {
        if (error instanceof CPAUpdateStorageError) throw error;
        throw new CPAUpdateStorageError('unavailable');
      }
    },
    signal
  );
}

export function createCPAUpdateRequestID(): string {
  if (typeof crypto === 'undefined') throw new CPAUpdateStorageError('secure_random_unavailable');
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  if (typeof crypto.getRandomValues !== 'function') {
    throw new CPAUpdateStorageError('secure_random_unavailable');
  }
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (value) =>
    value.toString(16).padStart(2, '0')
  ).join('');
}
