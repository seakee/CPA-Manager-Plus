export const CODEX_RESET_CREDIT_LOCK_TTL_MS = 60_000;
export const CODEX_RESET_UNKNOWN_OUTCOME_GUARD_TTL_MS = 5 * 60 * 1000;

const LOCK_STORAGE_PREFIX = 'cpamp:codex-reset-credit-lock:';
const UNKNOWN_GUARD_STORAGE_PREFIX = 'cpamp:codex-reset-credit-unknown:';

export interface CodexResetCreditLockRecord {
  ownerId: string;
  acquiredAtMs: number;
  expiresAtMs: number;
}

export interface CodexResetCreditLockHandle {
  acquired: boolean;
  lockKey: string;
  ownerId: string;
  expiresAtMs: number;
  existingOwnerId?: string;
  renew: (nowMs?: number) => boolean;
  release: () => void;
}

export interface CodexResetPendingUnknownOutcomeRecord {
  lockKey: string;
  creditId: string;
  redeemRequestId: string;
  targetExpiresAtMs?: number | null;
  recordedAtMs: number;
  expiresAtMs: number;
}

const inMemoryLocks = new Map<string, CodexResetCreditLockRecord>();
const inMemoryUnknownGuards = new Map<string, CodexResetPendingUnknownOutcomeRecord>();

let lockOwnerCounter = 0;

const createLockOwnerId = (): string => {
  lockOwnerCounter += 1;
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `lock-${Date.now().toString(36)}-${lockOwnerCounter}-${Math.random().toString(36).slice(2, 10)}`;
};

const getLocalStorageSafe = (): Storage | null => {
  try {
    return typeof globalThis !== 'undefined' && 'localStorage' in globalThis
      ? globalThis.localStorage
      : null;
  } catch {
    return null;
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
      return {
        ownerId: parsed.ownerId,
        acquiredAtMs: parsed.acquiredAtMs,
        expiresAtMs: parsed.expiresAtMs,
      };
    }
  } catch {
    return null;
  }
  return null;
};

const readStoredLock = (lockKey: string): CodexResetCreditLockRecord | null => {
  const storage = getLocalStorageSafe();
  if (!storage) return null;
  try {
    return parseLockRecord(storage.getItem(`${LOCK_STORAGE_PREFIX}${lockKey}`));
  } catch {
    return null;
  }
};

const writeStoredLock = (lockKey: string, record: CodexResetCreditLockRecord): boolean => {
  const storage = getLocalStorageSafe();
  if (!storage) return true;
  const storageKey = `${LOCK_STORAGE_PREFIX}${lockKey}`;
  try {
    storage.setItem(storageKey, JSON.stringify(record));
    const verified = parseLockRecord(storage.getItem(storageKey));
    return (
      verified !== null &&
      verified.ownerId === record.ownerId &&
      verified.expiresAtMs === record.expiresAtMs
    );
  } catch {
    return false;
  }
};

const removeStoredLockIfOwned = (lockKey: string, ownerId: string): void => {
  const storage = getLocalStorageSafe();
  if (!storage) return;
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

export const isCodexResetCreditLocked = (lockKey: string, nowMs = Date.now()): boolean => {
  const mem = inMemoryLocks.get(lockKey);
  if (mem) {
    if (mem.expiresAtMs > nowMs) return true;
    inMemoryLocks.delete(lockKey);
  }
  const stored = readStoredLock(lockKey);
  if (stored && stored.expiresAtMs > nowMs) {
    return true;
  }
  return false;
};

export const renewCodexResetCreditLock = (
  lockKey: string,
  ownerId: string,
  options?: { nowMs?: number; ttlMs?: number }
): boolean => {
  const nowMs = options?.nowMs ?? Date.now();
  const ttlMs = options?.ttlMs ?? CODEX_RESET_CREDIT_LOCK_TTL_MS;
  const mem = inMemoryLocks.get(lockKey);
  if (!mem || mem.ownerId !== ownerId) {
    return false;
  }
  const stored = readStoredLock(lockKey);
  if (stored && stored.ownerId !== ownerId && stored.expiresAtMs > nowMs) {
    inMemoryLocks.delete(lockKey);
    return false;
  }
  const updated: CodexResetCreditLockRecord = {
    ownerId,
    acquiredAtMs: mem.acquiredAtMs,
    expiresAtMs: nowMs + ttlMs,
  };
  if (!writeStoredLock(lockKey, updated)) {
    const competing = readStoredLock(lockKey);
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
  options?: { ownerId?: string; nowMs?: number; ttlMs?: number }
): CodexResetCreditLockHandle => {
  const nowMs = options?.nowMs ?? Date.now();
  const ttlMs = options?.ttlMs ?? CODEX_RESET_CREDIT_LOCK_TTL_MS;
  const ownerId = options?.ownerId?.trim() || createLockOwnerId();

  const mem = inMemoryLocks.get(lockKey);
  if (mem) {
    if (mem.expiresAtMs > nowMs) {
      return {
        acquired: false,
        lockKey,
        ownerId,
        expiresAtMs: mem.expiresAtMs,
        existingOwnerId: mem.ownerId,
        renew: () => false,
        release: () => undefined,
      };
    }
    inMemoryLocks.delete(lockKey);
  }

  const stored = readStoredLock(lockKey);
  if (stored && stored.expiresAtMs > nowMs && stored.ownerId !== ownerId) {
    return {
      acquired: false,
      lockKey,
      ownerId,
      expiresAtMs: stored.expiresAtMs,
      existingOwnerId: stored.ownerId,
      renew: () => false,
      release: () => undefined,
    };
  }

  const record: CodexResetCreditLockRecord = {
    ownerId,
    acquiredAtMs: nowMs,
    expiresAtMs: nowMs + ttlMs,
  };

  if (!writeStoredLock(lockKey, record)) {
    const competing = readStoredLock(lockKey);
    return {
      acquired: false,
      lockKey,
      ownerId,
      expiresAtMs: competing?.expiresAtMs ?? nowMs,
      existingOwnerId: competing?.ownerId,
      renew: () => false,
      release: () => undefined,
    };
  }

  inMemoryLocks.set(lockKey, record);

  return {
    acquired: true,
    lockKey,
    ownerId,
    expiresAtMs: record.expiresAtMs,
    renew: (renewNowMs = Date.now()) =>
      renewCodexResetCreditLock(lockKey, ownerId, { nowMs: renewNowMs, ttlMs }),
    release: () => releaseCodexResetCreditLock(lockKey, ownerId),
  };
};

const parseUnknownGuardRecord = (
  raw: string | null
): CodexResetPendingUnknownOutcomeRecord | null => {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<CodexResetPendingUnknownOutcomeRecord>;
    if (
      typeof parsed?.lockKey === 'string' &&
      typeof parsed.creditId === 'string' &&
      typeof parsed.redeemRequestId === 'string' &&
      typeof parsed.recordedAtMs === 'number' &&
      Number.isFinite(parsed.recordedAtMs) &&
      typeof parsed.expiresAtMs === 'number' &&
      Number.isFinite(parsed.expiresAtMs)
    ) {
      return {
        lockKey: parsed.lockKey,
        creditId: parsed.creditId,
        redeemRequestId: parsed.redeemRequestId,
        targetExpiresAtMs:
          typeof parsed.targetExpiresAtMs === 'number' && Number.isFinite(parsed.targetExpiresAtMs)
            ? parsed.targetExpiresAtMs
            : null,
        recordedAtMs: parsed.recordedAtMs,
        expiresAtMs: parsed.expiresAtMs,
      };
    }
  } catch {
    return null;
  }
  return null;
};

export const recordCodexResetPendingUnknownOutcome = (
  lockKey: string,
  params: {
    creditId: string;
    redeemRequestId: string;
    targetExpiresAtMs?: number | null;
    nowMs?: number;
    ttlMs?: number;
  }
): CodexResetPendingUnknownOutcomeRecord => {
  const nowMs = params.nowMs ?? Date.now();
  const ttlMs = params.ttlMs ?? CODEX_RESET_UNKNOWN_OUTCOME_GUARD_TTL_MS;
  const record: CodexResetPendingUnknownOutcomeRecord = {
    lockKey,
    creditId: params.creditId.trim(),
    redeemRequestId: params.redeemRequestId.trim(),
    targetExpiresAtMs:
      typeof params.targetExpiresAtMs === 'number' && Number.isFinite(params.targetExpiresAtMs)
        ? params.targetExpiresAtMs
        : null,
    recordedAtMs: nowMs,
    expiresAtMs: nowMs + ttlMs,
  };
  inMemoryUnknownGuards.set(lockKey, record);
  const storage = getSessionStorageSafe();
  if (storage) {
    try {
      storage.setItem(`${UNKNOWN_GUARD_STORAGE_PREFIX}${lockKey}`, JSON.stringify(record));
    } catch {
      // Ignore storage write errors.
    }
  }
  return record;
};

export const getCodexResetPendingUnknownOutcome = (
  lockKey: string,
  nowMs = Date.now()
): CodexResetPendingUnknownOutcomeRecord | null => {
  const mem = inMemoryUnknownGuards.get(lockKey);
  if (mem) {
    if (mem.expiresAtMs > nowMs) return mem;
    inMemoryUnknownGuards.delete(lockKey);
  }
  const storage = getSessionStorageSafe();
  if (!storage) return null;
  const storageKey = `${UNKNOWN_GUARD_STORAGE_PREFIX}${lockKey}`;
  try {
    const parsed = parseUnknownGuardRecord(storage.getItem(storageKey));
    if (!parsed) return null;
    if (parsed.expiresAtMs <= nowMs) {
      storage.removeItem(storageKey);
      return null;
    }
    inMemoryUnknownGuards.set(lockKey, parsed);
    return parsed;
  } catch {
    return null;
  }
};

export const clearCodexResetPendingUnknownOutcome = (lockKey: string): void => {
  inMemoryUnknownGuards.delete(lockKey);
  const storage = getSessionStorageSafe();
  if (!storage) return;
  try {
    storage.removeItem(`${UNKNOWN_GUARD_STORAGE_PREFIX}${lockKey}`);
  } catch {
    // Ignore storage removal errors.
  }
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
  inMemoryLocks.clear();
  inMemoryUnknownGuards.clear();
  clearPrefixedStorageKeys(getLocalStorageSafe(), LOCK_STORAGE_PREFIX);
  clearPrefixedStorageKeys(getSessionStorageSafe(), UNKNOWN_GUARD_STORAGE_PREFIX);
};
