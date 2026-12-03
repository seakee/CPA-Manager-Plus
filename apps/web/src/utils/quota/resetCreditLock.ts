export const CODEX_RESET_CREDIT_LOCK_TTL_MS = 60_000;

const LOCK_STORAGE_PREFIX = 'cpamp:codex-reset-credit-lock:';
const WEB_LOCK_NAME_PREFIX = 'cpamp-codex-reset:';
const PENDING_INTENT_STORAGE_PREFIX = 'cpamp:codex-reset-pending:v2:';
const LEGACY_UNKNOWN_GUARD_STORAGE_PREFIX = 'cpamp:codex-reset-credit-unknown:';

export type CodexResetLockMechanism = 'web_locks' | 'local_storage' | 'memory';

export type CodexResetLockFailureReason =
  | 'in_memory_busy'
  | 'local_storage_busy'
  | 'web_lock_busy'
  | 'storage_write_failed';

export interface CodexResetCreditLockRecord {
  ownerId: string;
  acquiredAtMs: number;
  expiresAtMs: number;
  transactionId?: string;
}

export interface CodexResetCreditLockHandle {
  acquired: boolean;
  lockKey: string;
  ownerId: string;
  expiresAtMs: number;
  existingOwnerId?: string;
  reason?: CodexResetLockFailureReason;
  lockMechanism: CodexResetLockMechanism;
  degradedStorage: boolean;
  renew: (nowMs?: number) => boolean;
  release: () => void;
}

export interface AcquireCodexResetLockOptions {
  ownerId?: string;
  transactionId?: string;
  nowMs?: number;
  ttlMs?: number;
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

export interface RecordCodexResetPendingIntentParams {
  transactionId: string;
  ownerId: string;
  creditId: string;
  redeemRequestId: string;
  accountId?: string | null;
  authIndex: string;
  expiresAtMs?: number | null;
  status: CodexResetPendingIntentStatus;
  nowMs?: number;
  createdAtMs?: number;
  lastCheckedAtMs?: number | null;
  lastObservedCreditStatus?: CodexResetObservedCreditStatus | null;
}

export interface UpdateCodexResetPendingIntentPatch {
  status?: CodexResetPendingIntentStatus;
  updatedAtMs?: number;
  lastCheckedAtMs?: number | null;
  lastObservedCreditStatus?: CodexResetObservedCreditStatus | null;
  expiresAtMs?: number | null;
}

interface PendingIntentFallbackEntry {
  record: CodexResetPendingIntent;
  persistedToStorage: boolean;
}

interface WebLockLike {
  name?: string;
}

interface WebLocksApiLike {
  request: (
    name: string,
    options: { ifAvailable?: boolean; mode?: 'exclusive' | 'shared' },
    callback: (lock: WebLockLike | null) => Promise<void> | void
  ) => Promise<unknown>;
}

const VALID_PENDING_STATUSES = new Set<CodexResetPendingIntentStatus>([
  'in_flight',
  'outcome_unknown',
  'still_available_unverified',
  'target_redeeming',
]);

const VALID_OBSERVED_CREDIT_STATUSES = new Set<CodexResetObservedCreditStatus>([
  'available',
  'redeeming',
  'redeemed',
  'missing',
  'unknown',
]);

const inMemoryLocks = new Map<string, CodexResetCreditLockRecord>();
const inMemoryPendingIntents = new Map<string, PendingIntentFallbackEntry>();
const activeWebLockReleasers = new Set<() => void>();
const activeWebLockOwnersByKey = new Map<string, string>();

const hasLiveInProcessWebLock = (lockKey: string, ownerId: string): boolean =>
  activeWebLockOwnersByKey.get(lockKey) === ownerId;

let lockOwnerCounter = 0;
let transactionCounter = 0;

const createLockOwnerId = (): string => {
  lockOwnerCounter += 1;
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `lock-${Date.now().toString(36)}-${lockOwnerCounter}-${Math.random().toString(36).slice(2, 10)}`;
};

export const createCodexResetTransactionId = (): string => {
  transactionCounter += 1;
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `tx-${Date.now().toString(36)}-${transactionCounter}-${Math.random().toString(36).slice(2, 10)}`;
};

const getLocalStorageSafe = (): { storage: Storage | null; error: boolean } => {
  try {
    const storage =
      typeof globalThis !== 'undefined' && 'localStorage' in globalThis
        ? globalThis.localStorage
        : null;
    return { storage: storage ?? null, error: false };
  } catch {
    return { storage: null, error: true };
  }
};

const getSessionStorageSafe = (): Storage | null => {
  try {
    return typeof globalThis !== 'undefined' && 'sessionStorage' in globalThis
      ? globalThis.sessionStorage
      : null;
  } catch {
    return null;
  }
};

const getWebLocksApiSafe = (): WebLocksApiLike | null => {
  try {
    if (typeof globalThis === 'undefined' || !('navigator' in globalThis)) {
      return null;
    }
    const nav = globalThis.navigator as { locks?: unknown } | undefined;
    const locks = nav?.locks as Partial<WebLocksApiLike> | undefined;
    if (locks && typeof locks.request === 'function') {
      return locks as WebLocksApiLike;
    }
    return null;
  } catch {
    return null;
  }
};

const parseLockRecord = (raw: string | null): CodexResetCreditLockRecord | null => {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<CodexResetCreditLockRecord>;
    if (
      typeof parsed?.ownerId === 'string' &&
      parsed.ownerId.trim() !== '' &&
      typeof parsed.acquiredAtMs === 'number' &&
      Number.isFinite(parsed.acquiredAtMs) &&
      typeof parsed.expiresAtMs === 'number' &&
      Number.isFinite(parsed.expiresAtMs)
    ) {
      const record: CodexResetCreditLockRecord = {
        ownerId: parsed.ownerId,
        acquiredAtMs: parsed.acquiredAtMs,
        expiresAtMs: parsed.expiresAtMs,
      };
      if (typeof parsed.transactionId === 'string' && parsed.transactionId.trim() !== '') {
        record.transactionId = parsed.transactionId.trim();
      }
      return record;
    }
  } catch {
    return null;
  }
  return null;
};

const readStoredLockWithStatus = (
  lockKey: string
): { record: CodexResetCreditLockRecord | null; available: boolean; error: boolean } => {
  const { storage, error } = getLocalStorageSafe();
  if (error || !storage) {
    return { record: null, available: false, error };
  }
  try {
    return {
      record: parseLockRecord(storage.getItem(`${LOCK_STORAGE_PREFIX}${lockKey}`)),
      available: true,
      error: false,
    };
  } catch {
    return { record: null, available: false, error: true };
  }
};

const writeStoredLockWithStatus = (
  lockKey: string,
  record: CodexResetCreditLockRecord
): {
  ok: boolean;
  competing: CodexResetCreditLockRecord | null;
  storageUnavailable: boolean;
  storageError: boolean;
} => {
  const { storage, error } = getLocalStorageSafe();
  if (error) {
    return { ok: false, competing: null, storageUnavailable: true, storageError: true };
  }
  if (!storage) {
    return { ok: false, competing: null, storageUnavailable: true, storageError: false };
  }
  const storageKey = `${LOCK_STORAGE_PREFIX}${lockKey}`;
  try {
    storage.setItem(storageKey, JSON.stringify(record));
    const verified = parseLockRecord(storage.getItem(storageKey));
    if (
      verified !== null &&
      verified.ownerId === record.ownerId &&
      verified.expiresAtMs === record.expiresAtMs
    ) {
      return { ok: true, competing: null, storageUnavailable: false, storageError: false };
    }
    return {
      ok: false,
      competing: verified && verified.ownerId !== record.ownerId ? verified : null,
      storageUnavailable: false,
      storageError: verified === null,
    };
  } catch {
    return { ok: false, competing: null, storageUnavailable: false, storageError: true };
  }
};

const removeStoredLockIfOwned = (lockKey: string, ownerId: string): void => {
  const { storage, error } = getLocalStorageSafe();
  if (error || !storage) return;
  const storageKey = `${LOCK_STORAGE_PREFIX}${lockKey}`;
  try {
    const existing = parseLockRecord(storage.getItem(storageKey));
    if (!existing || existing.ownerId === ownerId) {
      storage.removeItem(storageKey);
    }
  } catch {
    // Ignore storage removal failures in restricted environments.
  }
};

const createFailedHandle = (params: {
  lockKey: string;
  ownerId: string;
  expiresAtMs: number;
  existingOwnerId?: string;
  reason: CodexResetLockFailureReason;
  lockMechanism: CodexResetLockMechanism;
  degradedStorage: boolean;
}): CodexResetCreditLockHandle => ({
  acquired: false,
  lockKey: params.lockKey,
  ownerId: params.ownerId,
  expiresAtMs: params.expiresAtMs,
  existingOwnerId: params.existingOwnerId,
  reason: params.reason,
  lockMechanism: params.lockMechanism,
  degradedStorage: params.degradedStorage,
  renew: () => false,
  release: () => undefined,
});

export const buildCodexResetCreditLockKey = (params: {
  connectionFingerprint?: string | null;
  accountId?: string | null;
  storeKey: string;
}): string => {
  const scope = (params.connectionFingerprint ?? '').trim() || 'default';
  const accountId = (params.accountId ?? '').trim();
  const storeKey = params.storeKey.trim();
  return accountId
    ? `${scope}::codex-account::${accountId}`
    : `${scope}::codex-cred::${storeKey}`;
};

// Keep the account key primary for persisted intents/audit. The credential key
// also coordinates callers whose inventory is missing or has changed account ID.
export const buildCodexResetCreditLockKeys = (
  params: Parameters<typeof buildCodexResetCreditLockKey>[0]
): string[] => [...new Set([
  buildCodexResetCreditLockKey(params),
  buildCodexResetCreditLockKey({ ...params, accountId: null }),
])];

export const isCodexResetCreditLocked = (lockKey: string, nowMs = Date.now()): boolean => {
  const mem = inMemoryLocks.get(lockKey);
  if (mem) {
    if (mem.expiresAtMs > nowMs || hasLiveInProcessWebLock(lockKey, mem.ownerId)) return true;
    inMemoryLocks.delete(lockKey);
  }
  const stored = readStoredLockWithStatus(lockKey);
  if (stored.available && stored.record && stored.record.expiresAtMs > nowMs) {
    return true;
  }
  return false;
};

export const renewCodexResetCreditLock = (
  lockKey: string,
  ownerId: string,
  options?: { nowMs?: number; ttlMs?: number; allowDegradedStorage?: boolean }
): boolean => {
  const nowMs = options?.nowMs ?? Date.now();
  const ttlMs = options?.ttlMs ?? CODEX_RESET_CREDIT_LOCK_TTL_MS;
  const allowDegradedStorage = options?.allowDegradedStorage === true;
  const mem = inMemoryLocks.get(lockKey);
  if (!mem || mem.ownerId !== ownerId) {
    return false;
  }
  const stored = readStoredLockWithStatus(lockKey);
  if (
    stored.available &&
    stored.record &&
    stored.record.ownerId !== ownerId &&
    stored.record.expiresAtMs > nowMs
  ) {
    inMemoryLocks.delete(lockKey);
    return false;
  }
  const updated: CodexResetCreditLockRecord = {
    ownerId,
    acquiredAtMs: mem.acquiredAtMs,
    expiresAtMs: nowMs + ttlMs,
    ...(mem.transactionId ? { transactionId: mem.transactionId } : {}),
  };
  const writeResult = writeStoredLockWithStatus(lockKey, updated);
  if (!writeResult.ok) {
    if (writeResult.competing && writeResult.competing.expiresAtMs > nowMs) {
      inMemoryLocks.delete(lockKey);
      return false;
    }
    if (allowDegradedStorage && (writeResult.storageError || writeResult.storageUnavailable)) {
      inMemoryLocks.set(lockKey, updated);
      return true;
    }
    const competing = readStoredLockWithStatus(lockKey).record;
    if (
      mem.expiresAtMs <= nowMs ||
      (competing && competing.ownerId !== ownerId && competing.expiresAtMs > nowMs)
    ) {
      inMemoryLocks.delete(lockKey);
    }
    return false;
  }
  inMemoryLocks.set(lockKey, updated);
  return true;
};

export const releaseCodexResetCreditLock = (lockKey: string, ownerId: string): void => {
  const mem = inMemoryLocks.get(lockKey);
  if (mem && mem.ownerId === ownerId) {
    inMemoryLocks.delete(lockKey);
  }
  removeStoredLockIfOwned(lockKey, ownerId);
};

export const acquireCodexResetCreditLock = (
  lockKey: string,
  options?: AcquireCodexResetLockOptions
): CodexResetCreditLockHandle => {
  const nowMs = options?.nowMs ?? Date.now();
  const ttlMs = options?.ttlMs ?? CODEX_RESET_CREDIT_LOCK_TTL_MS;
  const ownerId = options?.ownerId?.trim() || createLockOwnerId();
  const transactionId = options?.transactionId?.trim() || undefined;

  const mem = inMemoryLocks.get(lockKey);
  if (mem) {
    const liveWebLock = hasLiveInProcessWebLock(lockKey, mem.ownerId);
    if (mem.expiresAtMs > nowMs || liveWebLock) {
      return createFailedHandle({
        lockKey,
        ownerId,
        expiresAtMs: mem.expiresAtMs,
        existingOwnerId: mem.ownerId,
        reason: liveWebLock ? 'web_lock_busy' : 'in_memory_busy',
        lockMechanism: liveWebLock ? 'web_locks' : 'memory',
        degradedStorage: false,
      });
    }
    inMemoryLocks.delete(lockKey);
  }

  const readResult = readStoredLockWithStatus(lockKey);
  if (
    readResult.available &&
    readResult.record &&
    readResult.record.expiresAtMs > nowMs &&
    readResult.record.ownerId !== ownerId
  ) {
    return createFailedHandle({
      lockKey,
      ownerId,
      expiresAtMs: readResult.record.expiresAtMs,
      existingOwnerId: readResult.record.ownerId,
      reason: 'local_storage_busy',
      lockMechanism: 'local_storage',
      degradedStorage: false,
    });
  }

  const record: CodexResetCreditLockRecord = {
    ownerId,
    acquiredAtMs: nowMs,
    expiresAtMs: nowMs + ttlMs,
    ...(transactionId ? { transactionId } : {}),
  };

  let lockMechanism: CodexResetLockMechanism = 'local_storage';
  let degradedStorage = readResult.error || !readResult.available;

  if (!degradedStorage) {
    const writeResult = writeStoredLockWithStatus(lockKey, record);
    if (!writeResult.ok) {
      if (writeResult.competing) {
        return createFailedHandle({
          lockKey,
          ownerId,
          expiresAtMs: writeResult.competing.expiresAtMs,
          existingOwnerId: writeResult.competing.ownerId,
          reason: 'local_storage_busy',
          lockMechanism: 'local_storage',
          degradedStorage: false,
        });
      }
      // localStorage threw SecurityError / QuotaExceededError or became unavailable:
      // degrade gracefully to in-memory lock without throwing.
      degradedStorage = true;
      lockMechanism = 'memory';
    }
  } else {
    lockMechanism = 'memory';
  }

  inMemoryLocks.set(lockKey, record);

  let released = false;
  const handle: CodexResetCreditLockHandle = {
    acquired: true,
    lockKey,
    ownerId,
    expiresAtMs: record.expiresAtMs,
    lockMechanism,
    degradedStorage,
    renew: (renewNowMs = Date.now()) => {
      if (released) return false;
      const renewed = renewCodexResetCreditLock(lockKey, ownerId, {
        nowMs: renewNowMs,
        ttlMs,
        allowDegradedStorage: lockMechanism === 'memory',
      });
      if (renewed) {
        handle.expiresAtMs = renewNowMs + ttlMs;
      }
      return renewed;
    },
    release: () => {
      if (released) return;
      released = true;
      releaseCodexResetCreditLock(lockKey, ownerId);
    },
  };
  return handle;
};

const requestWebLock = (
  webLockName: string
): Promise<{
  supported: boolean;
  acquired: boolean;
  releaseWebLock: () => void;
  isWebLockHeld: () => boolean;
}> => {
  const locksApi = getWebLocksApiSafe();
  if (!locksApi) {
    return Promise.resolve({
      supported: false,
      acquired: false,
      releaseWebLock: () => undefined,
      isWebLockHeld: () => false,
    });
  }

  return new Promise((resolveOuter) => {
    let settledOuter = false;
    let webLockHeld = false;
    let releaseDeferred: (() => void) | null = null;
    const releaseWebLock = () => {
      if (!webLockHeld) return;
      webLockHeld = false;
      activeWebLockReleasers.delete(releaseWebLock);
      const fn = releaseDeferred;
      releaseDeferred = null;
      fn?.();
    };

    try {
      const requestPromise = locksApi.request(
        webLockName,
        { ifAvailable: true, mode: 'exclusive' },
        (lock) => {
          if (!lock) {
            if (!settledOuter) {
              settledOuter = true;
              resolveOuter({
                supported: true,
                acquired: false,
                releaseWebLock: () => undefined,
                isWebLockHeld: () => false,
              });
            }
            return Promise.resolve();
          }
          webLockHeld = true;
          activeWebLockReleasers.add(releaseWebLock);
          const holdPromise = new Promise<void>((resolveHold) => {
            releaseDeferred = resolveHold;
          });
          if (!settledOuter) {
            settledOuter = true;
            resolveOuter({
              supported: true,
              acquired: true,
              releaseWebLock,
              isWebLockHeld: () => webLockHeld,
            });
          }
          return holdPromise;
        }
      );

      Promise.resolve(requestPromise).catch(() => {
        webLockHeld = false;
        activeWebLockReleasers.delete(releaseWebLock);
        releaseDeferred = null;
        if (!settledOuter) {
          settledOuter = true;
          resolveOuter({
            supported: false,
            acquired: false,
            releaseWebLock: () => undefined,
            isWebLockHeld: () => false,
          });
        }
      });
    } catch {
      webLockHeld = false;
      activeWebLockReleasers.delete(releaseWebLock);
      releaseDeferred = null;
      if (!settledOuter) {
        settledOuter = true;
        resolveOuter({
          supported: false,
          acquired: false,
          releaseWebLock: () => undefined,
          isWebLockHeld: () => false,
        });
      }
    }
  });
};

export const acquireCodexResetLockWithWebLock = async (
  lockKey: string,
  options?: AcquireCodexResetLockOptions,
  ttlMsOverride?: number
): Promise<CodexResetCreditLockHandle> => {
  const ttlMs = ttlMsOverride ?? options?.ttlMs ?? CODEX_RESET_CREDIT_LOCK_TTL_MS;
  const nowMs = options?.nowMs ?? Date.now();
  const ownerId = options?.ownerId?.trim() || createLockOwnerId();
  const transactionId = options?.transactionId?.trim() || undefined;

  const existingMem = inMemoryLocks.get(lockKey);
  if (existingMem) {
    const liveWebLock = hasLiveInProcessWebLock(lockKey, existingMem.ownerId);
    if (existingMem.expiresAtMs > nowMs || liveWebLock) {
      return createFailedHandle({
        lockKey,
        ownerId,
        expiresAtMs: existingMem.expiresAtMs,
        existingOwnerId: existingMem.ownerId,
        reason: liveWebLock ? 'web_lock_busy' : 'in_memory_busy',
        lockMechanism: liveWebLock ? 'web_locks' : 'memory',
        degradedStorage: false,
      });
    }
    inMemoryLocks.delete(lockKey);
  }

  if (!getWebLocksApiSafe()) {
    return acquireCodexResetCreditLock(lockKey, {
      ownerId,
      transactionId,
      nowMs,
      ttlMs,
    });
  }

  const webLock = await requestWebLock(`${WEB_LOCK_NAME_PREFIX}${lockKey}`);
  if (!webLock.supported) {
    return acquireCodexResetCreditLock(lockKey, {
      ownerId,
      transactionId,
      nowMs: options?.nowMs ?? Date.now(),
      ttlMs,
    });
  }

  if (!webLock.acquired) {
    const readExisting = readStoredLockWithStatus(lockKey);
    const memAfter = inMemoryLocks.get(lockKey);
    return createFailedHandle({
      lockKey,
      ownerId,
      expiresAtMs: readExisting.record?.expiresAtMs ?? memAfter?.expiresAtMs ?? nowMs,
      existingOwnerId: readExisting.record?.ownerId ?? memAfter?.ownerId,
      reason: 'web_lock_busy',
      lockMechanism: 'web_locks',
      degradedStorage: readExisting.error || !readExisting.available,
    });
  }

  const acquiredNowMs = options?.nowMs ?? Date.now();
  const memAfterAwait = inMemoryLocks.get(lockKey);
  if (memAfterAwait && memAfterAwait.expiresAtMs > acquiredNowMs) {
    webLock.releaseWebLock();
    return createFailedHandle({
      lockKey,
      ownerId,
      expiresAtMs: memAfterAwait.expiresAtMs,
      existingOwnerId: memAfterAwait.ownerId,
      reason: 'in_memory_busy',
      lockMechanism: 'web_locks',
      degradedStorage: false,
    });
  }

  const readResult = readStoredLockWithStatus(lockKey);
  if (
    readResult.available &&
    readResult.record &&
    readResult.record.expiresAtMs > acquiredNowMs &&
    readResult.record.ownerId !== ownerId
  ) {
    webLock.releaseWebLock();
    return createFailedHandle({
      lockKey,
      ownerId,
      expiresAtMs: readResult.record.expiresAtMs,
      existingOwnerId: readResult.record.ownerId,
      reason: 'local_storage_busy',
      lockMechanism: 'web_locks',
      degradedStorage: false,
    });
  }

  const record: CodexResetCreditLockRecord = {
    ownerId,
    acquiredAtMs: acquiredNowMs,
    expiresAtMs: acquiredNowMs + ttlMs,
    ...(transactionId ? { transactionId } : {}),
  };

  let degradedStorage = readResult.error || !readResult.available;
  if (!degradedStorage) {
    const writeResult = writeStoredLockWithStatus(lockKey, record);
    if (!writeResult.ok) {
      if (writeResult.competing) {
        webLock.releaseWebLock();
        return createFailedHandle({
          lockKey,
          ownerId,
          expiresAtMs: writeResult.competing.expiresAtMs,
          existingOwnerId: writeResult.competing.ownerId,
          reason: 'local_storage_busy',
          lockMechanism: 'web_locks',
          degradedStorage: false,
        });
      }
      degradedStorage = true;
    }
  }

  inMemoryLocks.set(lockKey, record);
  activeWebLockOwnersByKey.set(lockKey, ownerId);

  let released = false;
  const releaseAll = () => {
    if (released) return;
    released = true;
    if (activeWebLockOwnersByKey.get(lockKey) === ownerId) {
      activeWebLockOwnersByKey.delete(lockKey);
    }
    webLock.releaseWebLock();
    releaseCodexResetCreditLock(lockKey, ownerId);
  };

  const handle: CodexResetCreditLockHandle = {
    acquired: true,
    lockKey,
    ownerId,
    expiresAtMs: record.expiresAtMs,
    lockMechanism: 'web_locks',
    degradedStorage,
    renew: (renewNowMs = Date.now()) => {
      if (released || !webLock.isWebLockHeld()) {
        releaseAll();
        return false;
      }
      const mem = inMemoryLocks.get(lockKey);
      if (!mem || mem.ownerId !== ownerId) {
        releaseAll();
        return false;
      }
      const stored = readStoredLockWithStatus(lockKey);
      if (
        stored.available &&
        stored.record &&
        stored.record.ownerId !== ownerId &&
        stored.record.expiresAtMs > renewNowMs
      ) {
        releaseAll();
        return false;
      }
      const updated: CodexResetCreditLockRecord = {
        ownerId,
        acquiredAtMs: mem.acquiredAtMs,
        expiresAtMs: renewNowMs + ttlMs,
        ...(mem.transactionId ? { transactionId: mem.transactionId } : {}),
      };
      const writeResult = writeStoredLockWithStatus(lockKey, updated);
      if (!writeResult.ok) {
        if (writeResult.competing && writeResult.competing.expiresAtMs > renewNowMs) {
          releaseAll();
          return false;
        }
        // Web Lock remains exclusively held even when localStorage is unavailable or full.
        handle.degradedStorage = true;
      } else {
        handle.degradedStorage = false;
      }
      inMemoryLocks.set(lockKey, updated);
      handle.expiresAtMs = updated.expiresAtMs;
      return true;
    },
    release: releaseAll,
  };

  return handle;
};

const parsePendingIntent = (raw: string | null): CodexResetPendingIntent | null => {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<CodexResetPendingIntent>;
    if (
      typeof parsed?.lockKey === 'string' &&
      parsed.lockKey.trim() !== '' &&
      typeof parsed.transactionId === 'string' &&
      parsed.transactionId.trim() !== '' &&
      typeof parsed.ownerId === 'string' &&
      parsed.ownerId.trim() !== '' &&
      typeof parsed.creditId === 'string' &&
      parsed.creditId.trim() !== '' &&
      typeof parsed.redeemRequestId === 'string' &&
      parsed.redeemRequestId.trim() !== '' &&
      typeof parsed.authIndex === 'string' &&
      typeof parsed.status === 'string' &&
      VALID_PENDING_STATUSES.has(parsed.status as CodexResetPendingIntentStatus) &&
      typeof parsed.createdAtMs === 'number' &&
      Number.isFinite(parsed.createdAtMs) &&
      typeof parsed.updatedAtMs === 'number' &&
      Number.isFinite(parsed.updatedAtMs)
    ) {
      const accountId =
        typeof parsed.accountId === 'string' && parsed.accountId.trim() !== ''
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
        VALID_OBSERVED_CREDIT_STATUSES.has(
          parsed.lastObservedCreditStatus as CodexResetObservedCreditStatus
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
    return null;
  }
  return null;
};

const persistPendingIntent = (
  lockKey: string,
  record: CodexResetPendingIntent
): CodexResetPendingIntent => {
  const { storage, error } = getLocalStorageSafe();
  let persistedToStorage = false;
  if (!error && storage) {
    try {
      storage.setItem(`${PENDING_INTENT_STORAGE_PREFIX}${lockKey}`, JSON.stringify(record));
      persistedToStorage = true;
    } catch {
      persistedToStorage = false;
    }
  }
  inMemoryPendingIntents.set(lockKey, { record, persistedToStorage });
  return { ...record };
};

export const recordCodexResetPendingIntent = (
  lockKey: string,
  params: RecordCodexResetPendingIntentParams
): CodexResetPendingIntent => {
  const nowMs = params.nowMs ?? Date.now();
  const createdAtMs = params.createdAtMs ?? nowMs;
  const record: CodexResetPendingIntent = {
    lockKey,
    transactionId: params.transactionId.trim(),
    ownerId: params.ownerId.trim(),
    creditId: params.creditId.trim(),
    redeemRequestId: params.redeemRequestId.trim(),
    accountId:
      typeof params.accountId === 'string' && params.accountId.trim() !== ''
        ? params.accountId.trim()
        : null,
    authIndex: params.authIndex.trim(),
    expiresAtMs:
      typeof params.expiresAtMs === 'number' && Number.isFinite(params.expiresAtMs)
        ? params.expiresAtMs
        : null,
    status: params.status,
    createdAtMs,
    updatedAtMs: nowMs,
    lastCheckedAtMs:
      typeof params.lastCheckedAtMs === 'number' && Number.isFinite(params.lastCheckedAtMs)
        ? params.lastCheckedAtMs
        : null,
    lastObservedCreditStatus: params.lastObservedCreditStatus ?? null,
  };
  return persistPendingIntent(lockKey, record);
};

/**
 * Reads the persisted pending reset intent live from shared `localStorage` (with in-memory
 * fallback when storage is unavailable or write-degraded). Never auto-clears by TTL.
 */
export const getCodexResetPendingIntent = (lockKey: string): CodexResetPendingIntent | null => {
  const { storage, error } = getLocalStorageSafe();
  if (!error && storage) {
    const storageKey = `${PENDING_INTENT_STORAGE_PREFIX}${lockKey}`;
    try {
      const raw = storage.getItem(storageKey);
      if (raw !== null) {
        const parsed = parsePendingIntent(raw);
        if (parsed) {
          const fallback = inMemoryPendingIntents.get(lockKey);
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
      const fallback = inMemoryPendingIntents.get(lockKey);
      if (fallback) {
        if (!fallback.persistedToStorage) {
          return { ...fallback.record };
        }
        // Previously persisted to storage and now absent: cleared by another tab/context.
        inMemoryPendingIntents.delete(lockKey);
      }
      return null;
    } catch {
      const fallback = inMemoryPendingIntents.get(lockKey);
      return fallback ? { ...fallback.record } : null;
    }
  }
  const fallback = inMemoryPendingIntents.get(lockKey);
  return fallback ? { ...fallback.record } : null;
};

// On credential replacement an unresolved intent can still live under the
// previous account key. Do not reinterpret it as belonging to the new account.
export const hasCodexResetPendingIntentForCredential = (
  connectionFingerprint: string,
  authIndex: string,
  lockKeys: readonly string[]
): boolean => {
  if (lockKeys.some((key) => getCodexResetPendingIntent(key))) return true;
  const scopePrefix = `${connectionFingerprint.trim() || 'default'}::codex-`;
  const keys = new Set(inMemoryPendingIntents.keys());
  const { storage } = getLocalStorageSafe();
  try {
    for (let index = 0; storage && index < storage.length; index += 1) {
      const key = storage.key(index);
      if (key?.startsWith(`${PENDING_INTENT_STORAGE_PREFIX}${scopePrefix}`)) {
        keys.add(key.slice(PENDING_INTENT_STORAGE_PREFIX.length));
      }
    }
  } catch {
    // The lock's degraded-storage handling also applies to persisted intents.
  }
  return [...keys].some((key) =>
    key.startsWith(scopePrefix) && getCodexResetPendingIntent(key)?.authIndex === authIndex
  );
};

export const acquireCodexResetCreditLocks = async (
  keys: readonly string[],
  options?: AcquireCodexResetLockOptions
): Promise<CodexResetCreditLockHandle> => {
  const primary = await acquireCodexResetLockWithWebLock(keys[0], options);
  if (!primary.acquired || keys.length === 1) return primary;
  const credential = await acquireCodexResetLockWithWebLock(keys[1], options);
  if (!credential.acquired) {
    primary.release();
    return credential;
  }
  return {
    ...primary,
    degradedStorage: primary.degradedStorage || credential.degradedStorage,
    renew: (nowMs) => primary.renew(nowMs) && credential.renew(nowMs),
    release: () => {
      credential.release();
      primary.release();
    },
  };
};

/**
 * Updates an existing pending intent only when `stored.transactionId === transactionId`.
 * When `fallbackCreate` is provided and no intent is currently stored (e.g., storage was
 * cleared externally while a request was in flight), creates the owned record cleanly.
 */
export const updateCodexResetPendingIntent = (
  lockKey: string,
  transactionId: string,
  patch: UpdateCodexResetPendingIntentPatch,
  fallbackCreate?: Omit<RecordCodexResetPendingIntentParams, 'transactionId' | 'status'> & {
    status?: CodexResetPendingIntentStatus;
  }
): CodexResetPendingIntent | null => {
  const normalizedTxId = transactionId.trim();
  if (!normalizedTxId) return null;

  const current = getCodexResetPendingIntent(lockKey);
  const nowMs = patch.updatedAtMs ?? Date.now();

  if (current) {
    if (current.transactionId !== normalizedTxId) {
      return null;
    }
    const updated: CodexResetPendingIntent = {
      ...current,
      status: patch.status ?? current.status,
      updatedAtMs: nowMs,
      lastCheckedAtMs:
        patch.lastCheckedAtMs !== undefined ? patch.lastCheckedAtMs : current.lastCheckedAtMs,
      lastObservedCreditStatus:
        patch.lastObservedCreditStatus !== undefined
          ? patch.lastObservedCreditStatus
          : current.lastObservedCreditStatus,
      expiresAtMs: patch.expiresAtMs !== undefined ? patch.expiresAtMs : current.expiresAtMs,
    };
    return persistPendingIntent(lockKey, updated);
  }

  if (!fallbackCreate) {
    return null;
  }

  return recordCodexResetPendingIntent(lockKey, {
    ...fallbackCreate,
    transactionId: normalizedTxId,
    status: patch.status ?? fallbackCreate.status ?? 'outcome_unknown',
    nowMs,
    lastCheckedAtMs:
      patch.lastCheckedAtMs !== undefined
        ? patch.lastCheckedAtMs
        : (fallbackCreate.lastCheckedAtMs ?? null),
    lastObservedCreditStatus:
      patch.lastObservedCreditStatus !== undefined
        ? patch.lastObservedCreditStatus
        : (fallbackCreate.lastObservedCreditStatus ?? null),
    expiresAtMs:
      patch.expiresAtMs !== undefined ? patch.expiresAtMs : (fallbackCreate.expiresAtMs ?? null),
  });
};

/**
 * Clears the persisted pending intent for `lockKey`. When `expectedTransactionId` is
 * provided, clears only if the stored intent's `transactionId` matches.
 */
export const clearCodexResetPendingIntent = (
  lockKey: string,
  expectedTransactionId?: string
): boolean => {
  const normalizedExpected = expectedTransactionId?.trim();
  const current = getCodexResetPendingIntent(lockKey);
  if (!current) {
    if (!normalizedExpected) {
      inMemoryPendingIntents.delete(lockKey);
      const { storage, error } = getLocalStorageSafe();
      if (!error && storage) {
        try {
          storage.removeItem(`${PENDING_INTENT_STORAGE_PREFIX}${lockKey}`);
        } catch {
          // Ignore storage removal errors.
        }
      }
    }
    return false;
  }
  if (normalizedExpected && current.transactionId !== normalizedExpected) {
    return false;
  }

  inMemoryPendingIntents.delete(lockKey);
  const { storage, error } = getLocalStorageSafe();
  if (!error && storage) {
    try {
      storage.removeItem(`${PENDING_INTENT_STORAGE_PREFIX}${lockKey}`);
    } catch {
      // Ignore storage removal errors.
    }
  }
  return true;
};

const clearPrefixedStorageKeys = (storage: Storage | null, prefix: string): void => {
  if (!storage) return;
  try {
    const keysToRemove: string[] = [];
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index);
      if (key && key.startsWith(prefix)) {
        keysToRemove.push(key);
      }
    }
    for (const key of keysToRemove) {
      storage.removeItem(key);
    }
  } catch {
    // Ignore storage cleanup errors.
  }
};

export const resetCodexResetCreditLocksForTests = (): void => {
  for (const release of Array.from(activeWebLockReleasers)) {
    release();
  }
  activeWebLockReleasers.clear();
  activeWebLockOwnersByKey.clear();
  inMemoryLocks.clear();
  inMemoryPendingIntents.clear();
  const { storage: local } = getLocalStorageSafe();
  clearPrefixedStorageKeys(local, LOCK_STORAGE_PREFIX);
  clearPrefixedStorageKeys(local, PENDING_INTENT_STORAGE_PREFIX);
  clearPrefixedStorageKeys(getSessionStorageSafe(), LEGACY_UNKNOWN_GUARD_STORAGE_PREFIX);
};
