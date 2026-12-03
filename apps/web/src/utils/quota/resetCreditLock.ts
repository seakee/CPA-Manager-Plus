/**
 * Account-scoped concurrency lock and cross-tab lease for Codex reset credit consumption.
 *
 * Scope boundary: prevents concurrent double-clicks, same-account multi-credential
 * conflicts, and same-browser multi-tab overlaps. Cross-browser / multi-device
 * coordination relies on upstream idempotency (`redeem_request_id`) and live revalidation.
 */

export const CODEX_RESET_CREDIT_LOCK_TTL_MS = 60_000;
export const CODEX_RESET_UNKNOWN_GUARD_TTL_MS = 15 * 60 * 1000;

const LOCK_STORAGE_PREFIX = 'cpamp:codex-reset-credit-lock:v1:';
const UNKNOWN_GUARD_STORAGE_PREFIX = 'cpamp:codex-reset-credit-unknown:v1:';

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
  renew: (nowMs?: number, ttlMs?: number) => boolean;
  release: () => void;
}

export type CodexResetCreditLockAcquireResult =
  | {
      acquired: true;
      handle: CodexResetCreditLockHandle;
    }
  | {
      acquired: false;
      reason: 'in_memory_busy' | 'cross_tab_busy';
      existingLease: CodexResetCreditLockLease;
    };

export interface PendingCodexResetUnknownOutcome {
  lockKey: string;
  creditId: string;
  redeemRequestId: string;
  recordedAtMs: number;
  expiresAtMs: number;
  accountLabel?: string;
}

const inMemoryLocks = new Map<string, CodexResetCreditLockLease>();
const inMemoryUnknownGuards = new Map<string, PendingCodexResetUnknownOutcome>();
let lockOwnerSequence = 0;

const createOwnerId = (): string => {
  lockOwnerSequence += 1;
  const randomPart =
    typeof globalThis.crypto?.randomUUID === 'function'
      ? globalThis.crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return `tab-${lockOwnerSequence}-${randomPart}`;
};

const getSafeLocalStorage = (): Storage | null => {
  try {
    return typeof globalThis.localStorage !== 'undefined' ? globalThis.localStorage : null;
  } catch {
    return null;
  }
};

const getSafeSessionStorage = (): Storage | null => {
  try {
    return typeof globalThis.sessionStorage !== 'undefined' ? globalThis.sessionStorage : null;
  } catch {
    return null;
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

const readStoredLease = (lockKey: string): CodexResetCreditLockLease | null => {
  const storage = getSafeLocalStorage();
  if (!storage) return null;
  try {
    return parseStoredLease(storage.getItem(`${LOCK_STORAGE_PREFIX}${lockKey}`));
  } catch {
    return null;
  }
};

const writeStoredLease = (lease: CodexResetCreditLockLease): boolean => {
  const storage = getSafeLocalStorage();
  if (!storage) return true;
  try {
    storage.setItem(`${LOCK_STORAGE_PREFIX}${lease.lockKey}`, JSON.stringify(lease));
    return true;
  } catch {
    return false;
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
  const inMemory = inMemoryLocks.get(lockKey);
  if (inMemory) {
    if (inMemory.expiresAtMs > nowMs) {
      return true;
    }
    inMemoryLocks.delete(lockKey);
  }
  const stored = readStoredLease(lockKey);
  return Boolean(stored && stored.expiresAtMs > nowMs);
};

export const acquireCodexResetCreditLock = (
  lockKey: string,
  options?: { nowMs?: number; ttlMs?: number; ownerId?: string }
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
  }

  const ownerId = options?.ownerId?.trim() || createOwnerId();
  const existingStored = readStoredLease(lockKey);
  if (existingStored && existingStored.expiresAtMs > nowMs && existingStored.ownerId !== ownerId) {
    return {
      acquired: false,
      reason: 'cross_tab_busy',
      existingLease: existingStored,
    };
  }

  let currentLease: CodexResetCreditLockLease = {
    lockKey,
    ownerId,
    acquiredAtMs: nowMs,
    expiresAtMs: nowMs + ttlMs,
  };
  const storageAvailableAtAcquire = Boolean(getSafeLocalStorage());
  inMemoryLocks.set(lockKey, currentLease);
  const wroteInitialLease = writeStoredLease(currentLease);
  if (storageAvailableAtAcquire && !wroteInitialLease) {
    if (inMemoryLocks.get(lockKey)?.ownerId === ownerId) {
      inMemoryLocks.delete(lockKey);
    }
    return {
      acquired: false,
      reason: 'cross_tab_busy',
      existingLease: currentLease,
    };
  }

  // Best-effort verification that another tab did not overwrite our lease synchronously.
  const verifiedStored = readStoredLease(lockKey);
  if (verifiedStored && verifiedStored.ownerId !== ownerId && verifiedStored.expiresAtMs > nowMs) {
    if (inMemoryLocks.get(lockKey)?.ownerId === ownerId) {
      inMemoryLocks.delete(lockKey);
    }
    return {
      acquired: false,
      reason: 'cross_tab_busy',
      existingLease: verifiedStored,
    };
  }

  let released = false;

  const renew = (renewNowMs = Date.now(), renewTtlMs = ttlMs): boolean => {
    if (released) return false;
    const activeMemory = inMemoryLocks.get(lockKey);
    if (!activeMemory || activeMemory.ownerId !== ownerId) {
      return false;
    }
    const storage = getSafeLocalStorage();
    if (storage) {
      const stored = readStoredLease(lockKey);
      if (stored && stored.ownerId !== ownerId && stored.expiresAtMs > renewNowMs) {
        if (inMemoryLocks.get(lockKey)?.ownerId === ownerId) {
          inMemoryLocks.delete(lockKey);
        }
        return false;
      }
      if (storageAvailableAtAcquire && (!stored || stored.ownerId !== ownerId)) {
        if (inMemoryLocks.get(lockKey)?.ownerId === ownerId) {
          inMemoryLocks.delete(lockKey);
        }
        return false;
      }
    }
    const effectiveTtl =
      typeof renewTtlMs === 'number' && Number.isFinite(renewTtlMs) && renewTtlMs > 0
        ? renewTtlMs
        : ttlMs;
    const nextLease: CodexResetCreditLockLease = {
      ...currentLease,
      expiresAtMs: renewNowMs + effectiveTtl,
    };
    if (!writeStoredLease(nextLease)) {
      return false;
    }
    if (storage) {
      const verifiedAfterWrite = readStoredLease(lockKey);
      if (!verifiedAfterWrite || verifiedAfterWrite.ownerId !== ownerId) {
        if (inMemoryLocks.get(lockKey)?.ownerId === ownerId) {
          inMemoryLocks.delete(lockKey);
        }
        return false;
      }
    }
    currentLease = nextLease;
    inMemoryLocks.set(lockKey, currentLease);
    return true;
  };

  const release = (): void => {
    if (released) return;
    released = true;
    const activeMemory = inMemoryLocks.get(lockKey);
    if (activeMemory && activeMemory.ownerId === ownerId) {
      inMemoryLocks.delete(lockKey);
    }
    removeStoredLeaseIfOwned(lockKey, ownerId);
  };

  return {
    acquired: true,
    handle: {
      lockKey,
      ownerId,
      get lease() {
        return currentLease;
      },
      renew,
      release,
    },
  };
};

const parseStoredUnknownGuard = (raw: string | null): PendingCodexResetUnknownOutcome | null => {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<PendingCodexResetUnknownOutcome>;
    if (
      typeof parsed?.lockKey === 'string' &&
      typeof parsed?.creditId === 'string' &&
      typeof parsed?.redeemRequestId === 'string' &&
      typeof parsed?.recordedAtMs === 'number' &&
      Number.isFinite(parsed.recordedAtMs) &&
      typeof parsed?.expiresAtMs === 'number' &&
      Number.isFinite(parsed.expiresAtMs)
    ) {
      return {
        lockKey: parsed.lockKey,
        creditId: parsed.creditId,
        redeemRequestId: parsed.redeemRequestId,
        recordedAtMs: parsed.recordedAtMs,
        expiresAtMs: parsed.expiresAtMs,
        ...(typeof parsed.accountLabel === 'string' ? { accountLabel: parsed.accountLabel } : {}),
      };
    }
  } catch {
    // Ignore malformed entries.
  }
  return null;
};

export const recordCodexResetUnknownOutcomeGuard = (input: {
  lockKey: string;
  creditId: string;
  redeemRequestId: string;
  accountLabel?: string;
  recordedAtMs?: number;
  ttlMs?: number;
}): PendingCodexResetUnknownOutcome => {
  const recordedAtMs = input.recordedAtMs ?? Date.now();
  const ttlMs =
    typeof input.ttlMs === 'number' && Number.isFinite(input.ttlMs) && input.ttlMs > 0
      ? input.ttlMs
      : CODEX_RESET_UNKNOWN_GUARD_TTL_MS;
  const entry: PendingCodexResetUnknownOutcome = {
    lockKey: input.lockKey,
    creditId: input.creditId,
    redeemRequestId: input.redeemRequestId,
    recordedAtMs,
    expiresAtMs: recordedAtMs + ttlMs,
    ...(input.accountLabel ? { accountLabel: input.accountLabel } : {}),
  };
  inMemoryUnknownGuards.set(input.lockKey, entry);
  const storage = getSafeSessionStorage();
  if (storage) {
    try {
      storage.setItem(`${UNKNOWN_GUARD_STORAGE_PREFIX}${input.lockKey}`, JSON.stringify(entry));
    } catch {
      // Ignore storage quota errors.
    }
  }
  return entry;
};

export const getCodexResetUnknownOutcomeGuard = (
  lockKey: string,
  nowMs = Date.now()
): PendingCodexResetUnknownOutcome | null => {
  const inMemory = inMemoryUnknownGuards.get(lockKey);
  if (inMemory) {
    if (inMemory.expiresAtMs > nowMs) {
      return inMemory;
    }
    inMemoryUnknownGuards.delete(lockKey);
  }
  const storage = getSafeSessionStorage();
  if (!storage) return null;
  try {
    const storageKey = `${UNKNOWN_GUARD_STORAGE_PREFIX}${lockKey}`;
    const stored = parseStoredUnknownGuard(storage.getItem(storageKey));
    if (stored && stored.expiresAtMs > nowMs) {
      inMemoryUnknownGuards.set(lockKey, stored);
      return stored;
    }
    if (stored) {
      storage.removeItem(storageKey);
    }
  } catch {
    // Ignore storage read errors.
  }
  return null;
};

export const clearCodexResetUnknownOutcomeGuard = (lockKey: string): void => {
  inMemoryUnknownGuards.delete(lockKey);
  const storage = getSafeSessionStorage();
  if (!storage) return;
  try {
    storage.removeItem(`${UNKNOWN_GUARD_STORAGE_PREFIX}${lockKey}`);
  } catch {
    // Ignore storage cleanup errors.
  }
};

export const resetCodexResetCreditLocksForTests = (): void => {
  inMemoryLocks.clear();
  inMemoryUnknownGuards.clear();
  lockOwnerSequence = 0;

  const localStorage = getSafeLocalStorage();
  if (localStorage) {
    try {
      const keysToRemove: string[] = [];
      for (let i = 0; i < localStorage.length; i += 1) {
        const key = localStorage.key(i);
        if (key && key.startsWith(LOCK_STORAGE_PREFIX)) {
          keysToRemove.push(key);
        }
      }
      keysToRemove.forEach((key) => localStorage.removeItem(key));
    } catch {
      // Ignore storage cleanup errors in tests.
    }
  }

  const sessionStorage = getSafeSessionStorage();
  if (sessionStorage) {
    try {
      const keysToRemove: string[] = [];
      for (let i = 0; i < sessionStorage.length; i += 1) {
        const key = sessionStorage.key(i);
        if (key && key.startsWith(UNKNOWN_GUARD_STORAGE_PREFIX)) {
          keysToRemove.push(key);
        }
      }
      keysToRemove.forEach((key) => sessionStorage.removeItem(key));
    } catch {
      // Ignore storage cleanup errors in tests.
    }
  }
};
