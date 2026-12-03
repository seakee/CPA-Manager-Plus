/**
 * Account-scoped concurrency lock, Web Locks coordination, and write-ahead cross-tab
 * pending intent journal for Codex reset credit consumption.
 *
 * Scope boundary:
 * - Same-origin cross-tab mutual exclusion uses the Web Locks API (`navigator.locks.request`
 *   with `{ ifAvailable: true }`) when supported, paired with a `localStorage` lease for
 *   cross-context visibility and non-Web-Locks fallback, and degrades cleanly to in-memory
 *   coordination if Web Storage is unavailable or throws (`SecurityError` / `QuotaExceededError`).
 * - Write-ahead pending intents are persisted in shared `localStorage` before dispatching
 *   `POST /consume` and are NEVER auto-cleared by TTL expiry — only explicit terminal `POST`
 *   responses or terminal live read-only reconciliation may clear them.
 * - Cross-browser / multi-device coordination relies on live pre-submit revalidation and
 *   upstream `redeem_request_id` idempotency (which only deduplicates identical request IDs,
 *   not distinct request IDs).
 */

export const CODEX_RESET_CREDIT_LOCK_TTL_MS = 60_000;

const LOCK_STORAGE_PREFIX = 'cpamp:codex-reset-credit-lock:v1:';
const PENDING_INTENT_STORAGE_PREFIX = 'cpamp:codex-reset-pending:v2:';
const WEB_LOCK_PREFIX = 'cpamp-codex-reset:';

export type CodexResetLockMechanism = 'web_locks' | 'local_storage' | 'memory';

export interface CodexResetCreditLockLease {
  lockKey: string;
  ownerId: string;
  acquiredAtMs: number;
  expiresAtMs: number;
}

export interface CodexResetCreditLockHandle {
  lockKey: string;
  ownerId: string;
  lease: CodexResetCreditLockLease;
  lockMechanism: CodexResetLockMechanism;
  degradedStorage: boolean;
  renew: (nowMs?: number, ttlMs?: number) => boolean;
  release: () => void;
}

export type CodexResetCreditLockAcquireResult =
  | {
      acquired: true;
      handle: CodexResetCreditLockHandle;
      lockMechanism: CodexResetLockMechanism;
      degradedStorage: boolean;
    }
  | {
      acquired: false;
      reason: 'in_memory_busy' | 'cross_tab_busy' | 'web_lock_busy';
      existingLease: CodexResetCreditLockLease | null;
    };

export interface CodexResetLockAcquireOptions {
  nowMs?: number;
  ttlMs?: number;
  ownerId?: string;
}

export type CodexResetPendingIntentStatus =
  | 'in_flight'
  | 'outcome_unknown'
  | 'still_available_unverified'
  | 'target_redeeming';

export type CodexResetObservedCreditStatus =
  | 'available'
  | 'redeeming'
  | 'redeemed'
  | 'missing'
  | 'unknown';

export interface CodexResetPendingIntent {
  lockKey: string;
  transactionId: string;
  ownerId: string;
  creditId: string;
  redeemRequestId: string;
  accountId: string | null;
  authIndex: string;
  expiresAtMs: number | null;
  status: CodexResetPendingIntentStatus;
  createdAtMs: number;
  updatedAtMs: number;
  lastCheckedAtMs: number | null;
  lastObservedCreditStatus: CodexResetObservedCreditStatus | null;
}

export interface RecordCodexResetPendingIntentInput {
  lockKey: string;
  transactionId: string;
  ownerId: string;
  creditId: string;
  redeemRequestId: string;
  accountId?: string | null;
  authIndex: string;
  expiresAtMs?: number | null;
  status?: CodexResetPendingIntentStatus;
  createdAtMs?: number;
  updatedAtMs?: number;
  lastCheckedAtMs?: number | null;
  lastObservedCreditStatus?: CodexResetObservedCreditStatus | null;
}

export type CodexResetPendingIntentPatch = Partial<
  Pick<
    CodexResetPendingIntent,
    'expiresAtMs' | 'status' | 'updatedAtMs' | 'lastCheckedAtMs' | 'lastObservedCreditStatus'
  >
>;

const VALID_PENDING_STATUSES: Record<CodexResetPendingIntentStatus, true> = {
  in_flight: true,
  outcome_unknown: true,
  still_available_unverified: true,
  target_redeeming: true,
};

const VALID_OBSERVED_CREDIT_STATUSES: Record<CodexResetObservedCreditStatus, true> = {
  available: true,
  redeeming: true,
  redeemed: true,
  missing: true,
  unknown: true,
};

interface InMemoryPendingIntentEntry {
  record: CodexResetPendingIntent;
  persistedToStorage: boolean;
}

interface ActiveWebLockEntry {
  ownerId: string;
  release: () => void;
}

const inMemoryLocks = new Map<string, CodexResetCreditLockLease>();
const pendingAcquireLeases = new Map<string, CodexResetCreditLockLease>();
const activeWebLockReleasers = new Set<() => void>();
const activeWebLocksByKey = new Map<string, ActiveWebLockEntry>();
const pendingWebLockReleases = new Map<string, Promise<void>>();
const inMemoryPendingIntents = new Map<string, InMemoryPendingIntentEntry>();
let lockOwnerSequence = 0;
let transactionSequence = 0;

const createOwnerId = (): string => {
  lockOwnerSequence += 1;
  const randomPart =
    typeof globalThis.crypto?.randomUUID === 'function'
      ? globalThis.crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return `tab-${lockOwnerSequence}-${randomPart}`;
};

export const createCodexResetTransactionId = (): string => {
  transactionSequence += 1;
  const randomPart =
    typeof globalThis.crypto?.randomUUID === 'function'
      ? globalThis.crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return `tx-${transactionSequence}-${randomPart}`;
};

const getSafeLocalStorage = (): Storage | null => {
  try {
    return typeof globalThis.localStorage !== 'undefined' ? globalThis.localStorage : null;
  } catch {
    return null;
  }
};

const hasWebLocksApi = (): boolean => {
  try {
    return (
      typeof globalThis.navigator !== 'undefined' &&
      Boolean(globalThis.navigator?.locks) &&
      typeof globalThis.navigator.locks.request === 'function'
    );
  } catch {
    return false;
  }
};

const parseStoredLease = (raw: string | null): CodexResetCreditLockLease | null => {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<CodexResetCreditLockLease>;
    if (
      typeof parsed?.lockKey === 'string' &&
      typeof parsed?.ownerId === 'string' &&
      typeof parsed?.acquiredAtMs === 'number' &&
      Number.isFinite(parsed.acquiredAtMs) &&
      typeof parsed?.expiresAtMs === 'number' &&
      Number.isFinite(parsed.expiresAtMs)
    ) {
      return {
        lockKey: parsed.lockKey,
        ownerId: parsed.ownerId,
        acquiredAtMs: parsed.acquiredAtMs,
        expiresAtMs: parsed.expiresAtMs,
      };
    }
  } catch {
    // Ignore malformed storage entries.
  }
  return null;
};

type StorageReadResult<T> =
  | { status: 'ok'; value: T | null }
  | { status: 'unavailable' }
  | { status: 'error' };

type StorageWriteResult = 'ok' | 'unavailable' | 'error';

const readStoredLeaseSafe = (lockKey: string): StorageReadResult<CodexResetCreditLockLease> => {
  const storage = getSafeLocalStorage();
  if (!storage) return { status: 'unavailable' };
  try {
    return {
      status: 'ok',
      value: parseStoredLease(storage.getItem(`${LOCK_STORAGE_PREFIX}${lockKey}`)),
    };
  } catch {
    return { status: 'error' };
  }
};

const writeStoredLeaseSafe = (lease: CodexResetCreditLockLease): StorageWriteResult => {
  const storage = getSafeLocalStorage();
  if (!storage) return 'unavailable';
  try {
    storage.setItem(`${LOCK_STORAGE_PREFIX}${lease.lockKey}`, JSON.stringify(lease));
    return 'ok';
  } catch {
    return 'error';
  }
};

const removeStoredLeaseIfOwned = (lockKey: string, ownerId: string): void => {
  const storage = getSafeLocalStorage();
  if (!storage) return;
  try {
    const storageKey = `${LOCK_STORAGE_PREFIX}${lockKey}`;
    const existing = parseStoredLease(storage.getItem(storageKey));
    if (existing && existing.ownerId === ownerId) {
      storage.removeItem(storageKey);
    }
  } catch {
    // Ignore storage cleanup errors.
  }
};

export const buildCodexResetCreditLockKey = (params: {
  connectionFingerprint?: string | null;
  accountId?: string | null;
  storeKey: string;
}): string => {
  const scope = (params.connectionFingerprint ?? '').trim() || 'default';
  const accountId = (params.accountId ?? '').trim();
  if (accountId) {
    return `${scope}::codex-account::${accountId}`;
  }
  return `${scope}::codex-cred::${params.storeKey.trim()}`;
};

export const isCodexResetCreditLockActive = (lockKey: string, nowMs = Date.now()): boolean => {
  const pending = pendingAcquireLeases.get(lockKey);
  if (pending && pending.expiresAtMs > nowMs) {
    return true;
  }
  const inMemory = inMemoryLocks.get(lockKey);
  if (inMemory) {
    if (inMemory.expiresAtMs > nowMs) {
      return true;
    }
    inMemoryLocks.delete(lockKey);
    const expiredWebLock = activeWebLocksByKey.get(lockKey);
    if (expiredWebLock && expiredWebLock.ownerId === inMemory.ownerId) {
      expiredWebLock.release();
    }
  }
  const stored = readStoredLeaseSafe(lockKey);
  return Boolean(stored.status === 'ok' && stored.value && stored.value.expiresAtMs > nowMs);
};

interface InternalLockFinalizationParams {
  lockKey: string;
  ownerId: string;
  nowMs: number;
  ttlMs: number;
  webLockAcquired: boolean;
  releaseWebLock: (() => void) | null;
  isWebLockReleased: () => boolean;
}

const finalizeCodexResetLockAcquisition = ({
  lockKey,
  ownerId,
  nowMs,
  ttlMs,
  webLockAcquired,
  releaseWebLock,
  isWebLockReleased,
}: InternalLockFinalizationParams): CodexResetCreditLockAcquireResult => {
  const releaseWebLockSafely = () => {
    if (releaseWebLock) {
      releaseWebLock();
    }
  };

  const existingStored = readStoredLeaseSafe(lockKey);
  if (
    existingStored.status === 'ok' &&
    existingStored.value &&
    existingStored.value.expiresAtMs > nowMs &&
    existingStored.value.ownerId !== ownerId
  ) {
    releaseWebLockSafely();
    return {
      acquired: false,
      reason: 'cross_tab_busy',
      existingLease: existingStored.value,
    };
  }

  let currentLease: CodexResetCreditLockLease = {
    lockKey,
    ownerId,
    acquiredAtMs: nowMs,
    expiresAtMs: nowMs + ttlMs,
  };
  inMemoryLocks.set(lockKey, currentLease);

  let degradedStorage = existingStored.status !== 'ok';
  if (!degradedStorage) {
    const writeResult = writeStoredLeaseSafe(currentLease);
    if (writeResult !== 'ok') {
      degradedStorage = true;
    } else {
      // Best-effort verification that another tab did not overwrite our lease synchronously.
      const verifiedStored = readStoredLeaseSafe(lockKey);
      if (verifiedStored.status !== 'ok') {
        degradedStorage = true;
      } else if (
        verifiedStored.value &&
        verifiedStored.value.ownerId !== ownerId &&
        verifiedStored.value.expiresAtMs > nowMs
      ) {
        if (inMemoryLocks.get(lockKey)?.ownerId === ownerId) {
          inMemoryLocks.delete(lockKey);
        }
        releaseWebLockSafely();
        return {
          acquired: false,
          reason: 'cross_tab_busy',
          existingLease: verifiedStored.value,
        };
      }
    }
  }

  const lockMechanism: CodexResetLockMechanism = webLockAcquired
    ? 'web_locks'
    : degradedStorage
      ? 'memory'
      : 'local_storage';

  let released = false;

  const renew = (renewNowMs = Date.now(), renewTtlMs = ttlMs): boolean => {
    if (released) return false;
    if (webLockAcquired && isWebLockReleased()) {
      if (inMemoryLocks.get(lockKey)?.ownerId === ownerId) {
        inMemoryLocks.delete(lockKey);
      }
      removeStoredLeaseIfOwned(lockKey, ownerId);
      return false;
    }
    const activeMemory = inMemoryLocks.get(lockKey);
    if (!activeMemory || activeMemory.ownerId !== ownerId) {
      releaseWebLockSafely();
      removeStoredLeaseIfOwned(lockKey, ownerId);
      return false;
    }
    const effectiveTtl =
      typeof renewTtlMs === 'number' && Number.isFinite(renewTtlMs) && renewTtlMs > 0
        ? renewTtlMs
        : ttlMs;
    const nextLease: CodexResetCreditLockLease = {
      ...currentLease,
      expiresAtMs: renewNowMs + effectiveTtl,
    };

    if (!degradedStorage) {
      const stored = readStoredLeaseSafe(lockKey);
      if (stored.status === 'ok') {
        if (!stored.value || stored.value.ownerId !== ownerId) {
          if (inMemoryLocks.get(lockKey)?.ownerId === ownerId) {
            inMemoryLocks.delete(lockKey);
          }
          releaseWebLockSafely();
          return false;
        }
      } else if (!webLockAcquired) {
        return false;
      }

      const writeResult = writeStoredLeaseSafe(nextLease);
      if (writeResult !== 'ok') {
        if (!webLockAcquired) {
          return false;
        }
        degradedStorage = true;
      } else {
        const verifiedAfterWrite = readStoredLeaseSafe(lockKey);
        if (
          verifiedAfterWrite.status === 'ok' &&
          (!verifiedAfterWrite.value || verifiedAfterWrite.value.ownerId !== ownerId)
        ) {
          if (inMemoryLocks.get(lockKey)?.ownerId === ownerId) {
            inMemoryLocks.delete(lockKey);
          }
          releaseWebLockSafely();
          return false;
        }
      }
    }

    currentLease = nextLease;
    inMemoryLocks.set(lockKey, currentLease);
    return true;
  };

  const release = (): void => {
    if (released) return;
    released = true;
    releaseWebLockSafely();
    const activeMemory = inMemoryLocks.get(lockKey);
    if (activeMemory && activeMemory.ownerId === ownerId) {
      inMemoryLocks.delete(lockKey);
    }
    removeStoredLeaseIfOwned(lockKey, ownerId);
  };

  const handle: CodexResetCreditLockHandle = {
    lockKey,
    ownerId,
    get lease() {
      return currentLease;
    },
    lockMechanism,
    get degradedStorage() {
      return degradedStorage;
    },
    renew,
    release,
  };

  return {
    acquired: true,
    handle,
    lockMechanism,
    degradedStorage,
  };
};

export const acquireCodexResetCreditLock = (
  lockKey: string,
  options?: CodexResetLockAcquireOptions
): CodexResetCreditLockAcquireResult => {
  const nowMs = options?.nowMs ?? Date.now();
  const ttlMs =
    typeof options?.ttlMs === 'number' && Number.isFinite(options.ttlMs) && options.ttlMs > 0
      ? options.ttlMs
      : CODEX_RESET_CREDIT_LOCK_TTL_MS;

  const existingMemory = inMemoryLocks.get(lockKey);
  if (existingMemory) {
    if (existingMemory.expiresAtMs > nowMs) {
      return {
        acquired: false,
        reason: 'in_memory_busy',
        existingLease: existingMemory,
      };
    }
    inMemoryLocks.delete(lockKey);
    const expiredWebLock = activeWebLocksByKey.get(lockKey);
    if (expiredWebLock && expiredWebLock.ownerId === existingMemory.ownerId) {
      expiredWebLock.release();
    }
  }
  const existingPending = pendingAcquireLeases.get(lockKey);
  if (existingPending && existingPending.expiresAtMs > nowMs) {
    return {
      acquired: false,
      reason: 'in_memory_busy',
      existingLease: existingPending,
    };
  }

  const ownerId = options?.ownerId?.trim() || createOwnerId();
  return finalizeCodexResetLockAcquisition({
    lockKey,
    ownerId,
    nowMs,
    ttlMs,
    webLockAcquired: false,
    releaseWebLock: null,
    isWebLockReleased: () => false,
  });
};

export const acquireCodexResetLockWithWebLock = async (
  lockKey: string,
  options?: CodexResetLockAcquireOptions,
  ttlMsOverride?: number
): Promise<CodexResetCreditLockAcquireResult> => {
  const nowMs = options?.nowMs ?? Date.now();
  const candidateTtl = ttlMsOverride ?? options?.ttlMs;
  const ttlMs =
    typeof candidateTtl === 'number' && Number.isFinite(candidateTtl) && candidateTtl > 0
      ? candidateTtl
      : CODEX_RESET_CREDIT_LOCK_TTL_MS;

  const existingMemory = inMemoryLocks.get(lockKey);
  if (existingMemory) {
    if (existingMemory.expiresAtMs > nowMs) {
      return {
        acquired: false,
        reason: 'in_memory_busy',
        existingLease: existingMemory,
      };
    }
    inMemoryLocks.delete(lockKey);
    const expiredWebLock = activeWebLocksByKey.get(lockKey);
    if (expiredWebLock && expiredWebLock.ownerId === existingMemory.ownerId) {
      expiredWebLock.release();
    }
  }
  const existingPending = pendingAcquireLeases.get(lockKey);
  if (existingPending && existingPending.expiresAtMs > nowMs) {
    return {
      acquired: false,
      reason: 'in_memory_busy',
      existingLease: existingPending,
    };
  }

  const ownerId = options?.ownerId?.trim() || createOwnerId();
  const tentativeLease: CodexResetCreditLockLease = {
    lockKey,
    ownerId,
    acquiredAtMs: nowMs,
    expiresAtMs: nowMs + ttlMs,
  };
  pendingAcquireLeases.set(lockKey, tentativeLease);

  let webLockAcquired = false;
  let webLockReleased = false;
  let releaseWebLock: (() => void) | null = null;

  try {
    if (hasWebLocksApi()) {
      const pendingRelease = pendingWebLockReleases.get(lockKey);
      if (pendingRelease) {
        await pendingRelease;
      }
      const webLockName = `${WEB_LOCK_PREFIX}${lockKey}`;
      const webLockResult = await new Promise<'acquired' | 'busy' | 'unsupported'>((resolve) => {
        let settled = false;
        const settle = (value: 'acquired' | 'busy' | 'unsupported') => {
          if (!settled) {
            settled = true;
            resolve(value);
          }
        };
        let resolveReleaseSettled: () => void = () => undefined;
        const releaseSettledPromise = new Promise<void>((res) => {
          resolveReleaseSettled = res;
        });

        try {
          const requestPromise = globalThis.navigator.locks.request(
            webLockName,
            { ifAvailable: true },
            (lock) => {
              if (!lock) {
                settle('busy');
                return undefined;
              }
              return new Promise<void>((resolveHold) => {
                const releaseFn = () => {
                  if (!webLockReleased) {
                    webLockReleased = true;
                    activeWebLockReleasers.delete(releaseFn);
                    const tracked = activeWebLocksByKey.get(lockKey);
                    if (tracked && tracked.ownerId === ownerId && tracked.release === releaseFn) {
                      activeWebLocksByKey.delete(lockKey);
                    }
                    pendingWebLockReleases.set(lockKey, releaseSettledPromise);
                    void releaseSettledPromise.finally(() => {
                      if (pendingWebLockReleases.get(lockKey) === releaseSettledPromise) {
                        pendingWebLockReleases.delete(lockKey);
                      }
                    });
                    resolveHold();
                  }
                };
                releaseWebLock = releaseFn;
                activeWebLockReleasers.add(releaseFn);
                activeWebLocksByKey.set(lockKey, { ownerId, release: releaseFn });
                settle('acquired');
              });
            }
          );
          Promise.resolve(requestPromise).then(
            () => {
              resolveReleaseSettled();
            },
            () => {
              resolveReleaseSettled();
              settle('unsupported');
            }
          );
        } catch {
          resolveReleaseSettled();
          settle('unsupported');
        }
      });
      if (webLockResult === 'busy') {
        const stored = readStoredLeaseSafe(lockKey);
        return {
          acquired: false,
          reason: 'web_lock_busy',
          existingLease: stored.status === 'ok' ? stored.value : null,
        };
      }
      if (webLockResult === 'acquired') {
        webLockAcquired = true;
      }
    }

    return finalizeCodexResetLockAcquisition({
      lockKey,
      ownerId,
      nowMs,
      ttlMs,
      webLockAcquired,
      releaseWebLock,
      isWebLockReleased: () => webLockReleased,
    });
  } finally {
    if (pendingAcquireLeases.get(lockKey) === tentativeLease) {
      pendingAcquireLeases.delete(lockKey);
    }
  }
};

const parseStoredPendingIntent = (raw: string | null): CodexResetPendingIntent | null => {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<CodexResetPendingIntent>;
    if (
      typeof parsed?.lockKey === 'string' &&
      parsed.lockKey.length > 0 &&
      typeof parsed?.transactionId === 'string' &&
      parsed.transactionId.length > 0 &&
      typeof parsed?.ownerId === 'string' &&
      parsed.ownerId.length > 0 &&
      typeof parsed?.creditId === 'string' &&
      parsed.creditId.length > 0 &&
      typeof parsed?.redeemRequestId === 'string' &&
      parsed.redeemRequestId.length > 0 &&
      typeof parsed?.authIndex === 'string' &&
      parsed.authIndex.length > 0 &&
      typeof parsed?.status === 'string' &&
      Object.prototype.hasOwnProperty.call(VALID_PENDING_STATUSES, parsed.status) &&
      typeof parsed?.createdAtMs === 'number' &&
      Number.isFinite(parsed.createdAtMs) &&
      typeof parsed?.updatedAtMs === 'number' &&
      Number.isFinite(parsed.updatedAtMs)
    ) {
      const accountId =
        typeof parsed.accountId === 'string' && parsed.accountId.trim()
          ? parsed.accountId.trim()
          : null;
      const expiresAtMs =
        typeof parsed.expiresAtMs === 'number' && Number.isFinite(parsed.expiresAtMs)
          ? parsed.expiresAtMs
          : null;
      const lastCheckedAtMs =
        typeof parsed.lastCheckedAtMs === 'number' && Number.isFinite(parsed.lastCheckedAtMs)
          ? parsed.lastCheckedAtMs
          : null;
      const lastObservedCreditStatus =
        typeof parsed.lastObservedCreditStatus === 'string' &&
        Object.prototype.hasOwnProperty.call(
          VALID_OBSERVED_CREDIT_STATUSES,
          parsed.lastObservedCreditStatus
        )
          ? (parsed.lastObservedCreditStatus as CodexResetObservedCreditStatus)
          : null;

      return {
        lockKey: parsed.lockKey,
        transactionId: parsed.transactionId,
        ownerId: parsed.ownerId,
        creditId: parsed.creditId,
        redeemRequestId: parsed.redeemRequestId,
        accountId,
        authIndex: parsed.authIndex,
        expiresAtMs,
        status: parsed.status as CodexResetPendingIntentStatus,
        createdAtMs: parsed.createdAtMs,
        updatedAtMs: parsed.updatedAtMs,
        lastCheckedAtMs,
        lastObservedCreditStatus,
      };
    }
  } catch {
    // Ignore malformed pending intent entries.
  }
  return null;
};

const writePendingIntent = (entry: CodexResetPendingIntent): void => {
  const storage = getSafeLocalStorage();
  if (!storage) {
    inMemoryPendingIntents.set(entry.lockKey, { record: entry, persistedToStorage: false });
    return;
  }
  try {
    storage.setItem(`${PENDING_INTENT_STORAGE_PREFIX}${entry.lockKey}`, JSON.stringify(entry));
    inMemoryPendingIntents.set(entry.lockKey, { record: entry, persistedToStorage: true });
  } catch {
    inMemoryPendingIntents.set(entry.lockKey, { record: entry, persistedToStorage: false });
  }
};
export const recordCodexResetPendingIntent = (
  input: RecordCodexResetPendingIntentInput
): CodexResetPendingIntent => {
  const nowMs = Date.now();
  const createdAtMs =
    typeof input.createdAtMs === 'number' && Number.isFinite(input.createdAtMs)
      ? input.createdAtMs
      : nowMs;
  const updatedAtMs =
    typeof input.updatedAtMs === 'number' && Number.isFinite(input.updatedAtMs)
      ? input.updatedAtMs
      : createdAtMs;
  const entry: CodexResetPendingIntent = {
    lockKey: input.lockKey,
    transactionId: input.transactionId,
    ownerId: input.ownerId,
    creditId: input.creditId,
    redeemRequestId: input.redeemRequestId,
    accountId:
      typeof input.accountId === 'string' && input.accountId.trim()
        ? input.accountId.trim()
        : null,
    authIndex: input.authIndex,
    expiresAtMs:
      typeof input.expiresAtMs === 'number' && Number.isFinite(input.expiresAtMs)
        ? input.expiresAtMs
        : null,
    status: input.status ?? 'in_flight',
    createdAtMs,
    updatedAtMs,
    lastCheckedAtMs:
      typeof input.lastCheckedAtMs === 'number' && Number.isFinite(input.lastCheckedAtMs)
        ? input.lastCheckedAtMs
        : null,
    lastObservedCreditStatus: input.lastObservedCreditStatus ?? null,
  };

  writePendingIntent(entry);
  return { ...entry };
};

/**
 * Reads the persisted pending intent live from shared `localStorage` (falling back to in-memory
 * storage only when `localStorage` is unavailable or threw). Never auto-clears by TTL expiry.
 */
export const getCodexResetPendingIntent = (lockKey: string): CodexResetPendingIntent | null => {
  const fallback = inMemoryPendingIntents.get(lockKey);
  const storage = getSafeLocalStorage();
  if (storage) {
    try {
      const raw = storage.getItem(`${PENDING_INTENT_STORAGE_PREFIX}${lockKey}`);
      if (raw !== null) {
        const parsed = parseStoredPendingIntent(raw);
        if (parsed) {
          if (
            fallback &&
            !fallback.persistedToStorage &&
            fallback.record.updatedAtMs >= parsed.updatedAtMs
          ) {
            return { ...fallback.record };
          }
          inMemoryPendingIntents.set(lockKey, { record: parsed, persistedToStorage: true });
          return { ...parsed };
        }
        return null;
      }
      if (fallback && !fallback.persistedToStorage) {
        return { ...fallback.record };
      }
      inMemoryPendingIntents.delete(lockKey);
      return null;
    } catch {
      return fallback ? { ...fallback.record } : null;
    }
  }

  return fallback ? { ...fallback.record } : null;
};
/**
 * Ownership-checked pending intent update: applies `patch` ONLY if the currently stored
 * intent for `lockKey` matches `transactionId`.
 */
export const updateCodexResetPendingIntent = (
  lockKey: string,
  transactionId: string,
  patch: CodexResetPendingIntentPatch
): CodexResetPendingIntent | null => {
  const current = getCodexResetPendingIntent(lockKey);
  if (!current || current.transactionId !== transactionId) {
    return null;
  }
  const next: CodexResetPendingIntent = {
    ...current,
    ...(patch.expiresAtMs !== undefined ? { expiresAtMs: patch.expiresAtMs } : {}),
    ...(patch.status !== undefined ? { status: patch.status } : {}),
    ...(patch.lastCheckedAtMs !== undefined ? { lastCheckedAtMs: patch.lastCheckedAtMs } : {}),
    ...(patch.lastObservedCreditStatus !== undefined
      ? { lastObservedCreditStatus: patch.lastObservedCreditStatus }
      : {}),
    updatedAtMs:
      typeof patch.updatedAtMs === 'number' && Number.isFinite(patch.updatedAtMs)
        ? patch.updatedAtMs
        : Date.now(),
  };
  writePendingIntent(next);
  return { ...next };
};

/**
 * Clears the persisted pending intent. When `expectedTransactionId` is provided, clears ONLY
 * if the stored record matches `expectedTransactionId`.
 */
export const clearCodexResetPendingIntent = (
  lockKey: string,
  expectedTransactionId?: string
): boolean => {
  if (expectedTransactionId !== undefined) {
    const current = getCodexResetPendingIntent(lockKey);
    if (!current || current.transactionId !== expectedTransactionId) {
      return false;
    }
  }

  const fallbackBeforeClear = inMemoryPendingIntents.get(lockKey);
  const storage = getSafeLocalStorage();
  if (storage) {
    try {
      const storageKey = `${PENDING_INTENT_STORAGE_PREFIX}${lockKey}`;
      if (expectedTransactionId !== undefined) {
        const stored = parseStoredPendingIntent(storage.getItem(storageKey));
        const canEvictStaleStoredFallback = Boolean(
          fallbackBeforeClear &&
            !fallbackBeforeClear.persistedToStorage &&
            stored &&
            fallbackBeforeClear.record.updatedAtMs >= stored.updatedAtMs
        );
        if (
          stored &&
          stored.transactionId !== expectedTransactionId &&
          !canEvictStaleStoredFallback
        ) {
          return false;
        }
      }
      inMemoryPendingIntents.delete(lockKey);
      storage.removeItem(storageKey);
      return true;
    } catch {
      inMemoryPendingIntents.delete(lockKey);
      return true;
    }
  }

  inMemoryPendingIntents.delete(lockKey);
  return true;
};

export const resetCodexResetCreditLocksForTests = (): void => {
  for (const releaseFn of Array.from(activeWebLockReleasers)) {
    releaseFn();
  }
  activeWebLockReleasers.clear();
  activeWebLocksByKey.clear();
  pendingWebLockReleases.clear();
  inMemoryLocks.clear();
  pendingAcquireLeases.clear();
  inMemoryPendingIntents.clear();

  const localStorage = getSafeLocalStorage();
  if (localStorage) {
    try {
      const keysToRemove: string[] = [];
      for (let i = 0; i < localStorage.length; i += 1) {
        const key = localStorage.key(i);
        if (
          key &&
          (key.startsWith(LOCK_STORAGE_PREFIX) || key.startsWith(PENDING_INTENT_STORAGE_PREFIX))
        ) {
          keysToRemove.push(key);
        }
      }
      keysToRemove.forEach((key) => localStorage.removeItem(key));
    } catch {
      // Ignore storage cleanup errors in tests.
    }
  }
};
