import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CODEX_RESET_CREDIT_LOCK_TTL_MS,
  acquireCodexResetCreditLock,
  acquireCodexResetLockWithWebLock,
  buildCodexResetCreditLockKey,
  clearCodexResetPendingIntent,
  createCodexResetTransactionId,
  getCodexResetPendingIntent,
  isCodexResetCreditLocked,
  recordCodexResetPendingIntent,
  releaseCodexResetCreditLock,
  renewCodexResetCreditLock,
  resetCodexResetCreditLocksForTests,
  updateCodexResetPendingIntent,
} from './resetCreditLock';

const createMemoryStorage = (): Storage => {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (key: string) => map.get(key) ?? null,
    key: (index: number) => Array.from(map.keys())[index] ?? null,
    removeItem: (key: string) => {
      map.delete(key);
    },
    setItem: (key: string, value: string) => {
      map.set(key, String(value));
    },
  };
};

describe('resetCreditLock', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', createMemoryStorage());
    vi.stubGlobal('sessionStorage', createMemoryStorage());
    resetCodexResetCreditLocksForTests();
  });

  afterEach(() => {
    resetCodexResetCreditLocksForTests();
    vi.unstubAllGlobals();
  });
  it('builds account-scoped keys when accountId is available and falls back to storeKey otherwise', () => {
    expect(
      buildCodexResetCreditLockKey({
        connectionFingerprint: 'conn-1',
        accountId: 'acct-shared',
        storeKey: 'cred-a.json',
      })
    ).toBe('conn-1::codex-account::acct-shared');

    expect(
      buildCodexResetCreditLockKey({
        connectionFingerprint: 'conn-1',
        accountId: 'acct-shared',
        storeKey: 'cred-b.json',
      })
    ).toBe('conn-1::codex-account::acct-shared');

    expect(
      buildCodexResetCreditLockKey({
        connectionFingerprint: 'conn-1',
        accountId: null,
        storeKey: 'cred-a.json',
      })
    ).toBe('conn-1::codex-cred::cred-a.json');

    expect(
      buildCodexResetCreditLockKey({
        connectionFingerprint: 'conn-2',
        accountId: 'acct-shared',
        storeKey: 'cred-a.json',
      })
    ).toBe('conn-2::codex-account::acct-shared');
  });

  it('blocks duplicate acquires on the same account while allowing independent accounts concurrently', () => {
    const keyA = buildCodexResetCreditLockKey({
      connectionFingerprint: 'conn-1',
      accountId: 'acct-a',
      storeKey: 'cred-a.json',
    });
    const keyB = buildCodexResetCreditLockKey({
      connectionFingerprint: 'conn-1',
      accountId: 'acct-b',
      storeKey: 'cred-b.json',
    });

    const lockA = acquireCodexResetCreditLock(keyA, { nowMs: 1_000 });
    expect(lockA.acquired).toBe(true);
    expect(isCodexResetCreditLocked(keyA, 1_500)).toBe(true);

    const duplicateA = acquireCodexResetCreditLock(keyA, { nowMs: 1_500 });
    expect(duplicateA.acquired).toBe(false);
    expect(duplicateA.existingOwnerId).toBe(lockA.ownerId);

    const lockB = acquireCodexResetCreditLock(keyB, { nowMs: 1_500 });
    expect(lockB.acquired).toBe(true);

    lockA.release();
    expect(isCodexResetCreditLocked(keyA, 2_000)).toBe(false);
    expect(isCodexResetCreditLocked(keyB, 2_000)).toBe(true);

    lockB.release();
    expect(isCodexResetCreditLocked(keyB, 2_000)).toBe(false);
  });

  it('enforces cross-tab localStorage lease and refuses non-owner release or renewal', () => {
    const lockKey = buildCodexResetCreditLockKey({
      connectionFingerprint: 'conn-1',
      accountId: 'acct-cross-tab',
      storeKey: 'cred.json',
    });
    const storageKey = `cpamp:codex-reset-credit-lock:${lockKey}`;

    localStorage.setItem(
      storageKey,
      JSON.stringify({
        ownerId: 'other-tab-owner',
        acquiredAtMs: 10_000,
        expiresAtMs: 10_000 + CODEX_RESET_CREDIT_LOCK_TTL_MS,
      })
    );

    expect(isCodexResetCreditLocked(lockKey, 20_000)).toBe(true);

    const competing = acquireCodexResetCreditLock(lockKey, {
      ownerId: 'this-tab-owner',
      nowMs: 20_000,
    });
    expect(competing.acquired).toBe(false);
    // Releasing with wrong owner must NOT delete another tab's active lease.
    releaseCodexResetCreditLock(lockKey, 'this-tab-owner');
    expect(localStorage.getItem(storageKey)).not.toBeNull();
    expect(isCodexResetCreditLocked(lockKey, 20_000)).toBe(true);
  });

  it('allows takeover after TTL expiry and supports owner renewal', () => {
    const lockKey = buildCodexResetCreditLockKey({
      connectionFingerprint: 'conn-1',
      accountId: 'acct-ttl',
      storeKey: 'cred.json',
    });

    const first = acquireCodexResetCreditLock(lockKey, {
      ownerId: 'owner-1',
      nowMs: 1_000,
      ttlMs: 5_000,
    });
    expect(first.acquired).toBe(true);

    expect(renewCodexResetCreditLock(lockKey, 'wrong-owner', { nowMs: 2_000 })).toBe(false);
    expect(first.renew(4_000)).toBe(true);
    expect(isCodexResetCreditLocked(lockKey, 8_000)).toBe(true);

    // After renewed TTL expires (4_000 + 5_000 = 9_000), a new owner may acquire.
    const takeover = acquireCodexResetCreditLock(lockKey, {
      ownerId: 'owner-2',
      nowMs: 9_500,
      ttlMs: 5_000,
    });
    expect(takeover.acquired).toBe(true);

    // Stale owner release must not disturb owner-2.
    first.release();
    expect(isCodexResetCreditLocked(lockKey, 10_000)).toBe(true);

    takeover.release();
    expect(isCodexResetCreditLocked(lockKey, 10_000)).toBe(false);
  });

  it('persists cross-tab pending intents in localStorage without TTL expiry and enforces transactionId ownership', () => {
    const lockKey = buildCodexResetCreditLockKey({
      connectionFingerprint: 'conn-1',
      accountId: 'acct-pending',
      storeKey: 'cred.json',
    });
    const tx1 = createCodexResetTransactionId();
    const tx2 = createCodexResetTransactionId();

    const created = recordCodexResetPendingIntent(lockKey, {
      transactionId: tx1,
      ownerId: 'owner-1',
      creditId: 'cred-1',
      redeemRequestId: 'req-1',
      accountId: 'acct-pending',
      authIndex: 'auth-1',
      expiresAtMs: 99_000_000,
      status: 'in_flight',
      nowMs: 5_000,
    });
    expect(created).toMatchObject({
      lockKey,
      transactionId: tx1,
      creditId: 'cred-1',
      redeemRequestId: 'req-1',
      status: 'in_flight',
      createdAtMs: 5_000,
    });

    const rawStored = localStorage.getItem(`cpamp:codex-reset-pending:v2:${lockKey}`);
    expect(rawStored).not.toBeNull();

    // Pending intent never expires by TTL even after 30 days.
    vi.useFakeTimers();
    vi.setSystemTime(5_000 + 30 * 24 * 60 * 60 * 1000);
    try {
      expect(getCodexResetPendingIntent(lockKey)).toMatchObject({
        transactionId: tx1,
        creditId: 'cred-1',
        redeemRequestId: 'req-1',
        status: 'in_flight',
      });
    } finally {
      vi.useRealTimers();
    }

    // Non-owner update/clear must be rejected without touching tx1.
    expect(
      updateCodexResetPendingIntent(lockKey, tx2, {
        status: 'still_available_unverified',
      })
    ).toBeNull();
    expect(clearCodexResetPendingIntent(lockKey, tx2)).toBe(false);
    expect(getCodexResetPendingIntent(lockKey)?.status).toBe('in_flight');

    // Owner update and clear succeed.
    expect(
      updateCodexResetPendingIntent(lockKey, tx1, {
        status: 'still_available_unverified',
        lastCheckedAtMs: 12_000,
        lastObservedCreditStatus: 'available',
      })
    ).toMatchObject({
      transactionId: tx1,
      status: 'still_available_unverified',
      lastCheckedAtMs: 12_000,
      lastObservedCreditStatus: 'available',
    });
    expect(getCodexResetPendingIntent(lockKey)).toMatchObject({
      transactionId: tx1,
      status: 'still_available_unverified',
      lastCheckedAtMs: 12_000,
      lastObservedCreditStatus: 'available',
    });

    expect(clearCodexResetPendingIntent(lockKey, tx1)).toBe(true);
    expect(getCodexResetPendingIntent(lockKey)).toBeNull();
  });

  it('degrades gracefully when localStorage throws SecurityError or QuotaExceededError and drops stale in-memory lease when lost', async () => {
    const lockKey = buildCodexResetCreditLockKey({
      connectionFingerprint: 'conn-1',
      accountId: 'acct-storage-fail',
      storeKey: 'cred.json',
    });

    const throwingQuotaStorage: Storage = {
      length: 0,
      clear: () => undefined,
      getItem: () => {
        throw new DOMException('blocked', 'SecurityError');
      },
      key: () => null,
      removeItem: () => {
        throw new DOMException('blocked', 'SecurityError');
      },
      setItem: () => {
        throw new DOMException('quota exceeded', 'QuotaExceededError');
      },
    };
    vi.stubGlobal('localStorage', throwingQuotaStorage);

    const degradedAcquire = acquireCodexResetCreditLock(lockKey, {
      ownerId: 'owner-degraded',
      nowMs: 1_000,
      ttlMs: 5_000,
    });
    expect(degradedAcquire.acquired).toBe(true);
    expect(degradedAcquire.degradedStorage).toBe(true);
    expect(degradedAcquire.lockMechanism).toBe('memory');
    expect(degradedAcquire.renew(2_000)).toBe(true);
    degradedAcquire.release();

    // Pending intent also falls back cleanly to in-memory storage on SecurityError/QuotaExceededError.
    const txFallback = createCodexResetTransactionId();
    const fallbackIntent = recordCodexResetPendingIntent(lockKey, {
      transactionId: txFallback,
      ownerId: 'owner-degraded',
      creditId: 'cred-mem',
      redeemRequestId: 'req-mem',
      authIndex: 'auth-mem',
      status: 'in_flight',
      nowMs: 3_000,
    });
    expect(fallbackIntent.creditId).toBe('cred-mem');
    expect(getCodexResetPendingIntent(lockKey)).toMatchObject({
      transactionId: txFallback,
      creditId: 'cred-mem',
      redeemRequestId: 'req-mem',
    });
    expect(clearCodexResetPendingIntent(lockKey, txFallback)).toBe(true);
    expect(getCodexResetPendingIntent(lockKey)).toBeNull();

    // Restore working storage, acquire lock, then simulate takeover by another tab.
    const sharedStorage = createMemoryStorage();
    vi.stubGlobal('localStorage', sharedStorage);
    const handle = acquireCodexResetCreditLock(lockKey, {
      ownerId: 'owner-1',
      nowMs: 1_000,
      ttlMs: 5_000,
    });
    expect(handle.acquired).toBe(true);
    expect(handle.lockMechanism).toBe('local_storage');

    sharedStorage.setItem(
      `cpamp:codex-reset-credit-lock:${lockKey}`,
      JSON.stringify({
        ownerId: 'owner-other-tab',
        acquiredAtMs: 2_000,
        expiresAtMs: 10_000,
      })
    );
    expect(handle.renew(2_500)).toBe(false);
    // Stale in-memory entry must be evicted so even after clearing storage, lost owner cannot renew.
    sharedStorage.removeItem(`cpamp:codex-reset-credit-lock:${lockKey}`);
    expect(handle.renew(2_600)).toBe(false);

    // Storage write error during renewal of a local_storage lock must fail closed.
    const handle2 = acquireCodexResetCreditLock(lockKey, {
      ownerId: 'owner-2',
      nowMs: 3_000,
      ttlMs: 5_000,
    });
    expect(handle2.acquired).toBe(true);
    vi.spyOn(sharedStorage, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });
    expect(handle2.renew(3_500)).toBe(false);
    handle2.release();
  });

  it('keeps newer write-degraded pending intent authoritative on QuotaExceededError and clears stale localStorage entry', () => {
    const sharedStorage = createMemoryStorage();
    vi.stubGlobal('localStorage', sharedStorage);

    const lockKey = buildCodexResetCreditLockKey({
      connectionFingerprint: 'conn-1',
      accountId: 'acct-midflow-quota',
      storeKey: 'cred.json',
    });
    const tx1 = createCodexResetTransactionId();
    const tx2 = createCodexResetTransactionId();

    recordCodexResetPendingIntent(lockKey, {
      transactionId: tx1,
      ownerId: 'owner-1',
      creditId: 'cred-1',
      redeemRequestId: 'req-1',
      authIndex: 'auth-1',
      status: 'still_available_unverified',
      nowMs: 1_000,
    });
    expect(sharedStorage.getItem(`cpamp:codex-reset-pending:v2:${lockKey}`)).not.toBeNull();

    // Mid-flow localStorage.setItem starts throwing QuotaExceededError while getItem/removeItem still work.
    vi.spyOn(sharedStorage, 'setItem').mockImplementation(() => {
      throw new DOMException('quota exceeded', 'QuotaExceededError');
    });

    const degradedTx2 = recordCodexResetPendingIntent(lockKey, {
      transactionId: tx2,
      ownerId: 'owner-2',
      creditId: 'cred-1',
      redeemRequestId: 'req-1',
      authIndex: 'auth-1',
      status: 'in_flight',
      nowMs: 2_000,
    });
    expect(degradedTx2.transactionId).toBe(tx2);

    // Reading must return newer in-memory tx2 rather than overwriting with stale localStorage tx1.
    expect(getCodexResetPendingIntent(lockKey)).toMatchObject({
      transactionId: tx2,
      status: 'in_flight',
    });

    // Clearing by tx2 must succeed and remove BOTH in-memory fallback and stale localStorage key.
    expect(clearCodexResetPendingIntent(lockKey, tx2)).toBe(true);
    expect(sharedStorage.getItem(`cpamp:codex-reset-pending:v2:${lockKey}`)).toBeNull();
    expect(getCodexResetPendingIntent(lockKey)).toBeNull();
  });

  it('enforces atomic contention with Web Locks API and degrades storage errors while retaining exclusive lock', async () => {
    const heldWebLocks = new Set<string>();
    const requestMock = vi.fn(
      async (
        name: string,
        options: LockOptions,
        callback: (lock: Lock | null) => Promise<unknown>
      ) => {
        if (options.ifAvailable && heldWebLocks.has(name)) {
          return await callback(null);
        }
        heldWebLocks.add(name);
        try {
          return await callback({ name, mode: options.mode ?? 'exclusive' });
        } finally {
          heldWebLocks.delete(name);
        }
      }
    );
    vi.stubGlobal('navigator', {
      locks: {
        request: requestMock,
      },
    });

    const lockKey = buildCodexResetCreditLockKey({
      connectionFingerprint: 'conn-1',
      accountId: 'acct-weblock',
      storeKey: 'cred.json',
    });

    const [first, second] = await Promise.all([
      acquireCodexResetLockWithWebLock(lockKey, { ownerId: 'tab-1' }),
      acquireCodexResetLockWithWebLock(lockKey, { ownerId: 'tab-2' }),
    ]);

    expect(first.acquired).toBe(true);
    expect(first.lockMechanism).toBe('web_locks');
    expect(second.acquired).toBe(false);
    expect(second.reason).toBe('web_lock_busy');

    first.release();
    // Await the actual Web Lock holder promise instead of a timer.
    await requestMock.mock.results[0]?.value;

    // Unexpired localStorage lease from a non-Web-Locks tab still blocks acquisition.
    localStorage.setItem(
      `cpamp:codex-reset-credit-lock:${lockKey}`,
      JSON.stringify({
        ownerId: 'legacy-tab',
        acquiredAtMs: Date.now(),
        expiresAtMs: Date.now() + 30_000,
      })
    );
    const blockedByLegacyStorage = await acquireCodexResetLockWithWebLock(lockKey, {
      ownerId: 'tab-blocked',
    });
    expect(blockedByLegacyStorage.acquired).toBe(false);
    expect(blockedByLegacyStorage.reason).toBe('local_storage_busy');
    localStorage.removeItem(`cpamp:codex-reset-credit-lock:${lockKey}`);

    vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new DOMException('QuotaExceededError', 'QuotaExceededError');
    });
    const degradedWebLock = await acquireCodexResetLockWithWebLock(lockKey, {
      ownerId: 'tab-3',
    });
    expect(degradedWebLock.acquired).toBe(true);
    expect(degradedWebLock.lockMechanism).toBe('web_locks');
    expect(degradedWebLock.degradedStorage).toBe(true);
    expect(degradedWebLock.renew()).toBe(true);
    degradedWebLock.release();
  });

  it('handles interleaved localStorage fallback acquisition and shared pending intent visibility after lease expiry', async () => {
    // Simulate environment without navigator.locks (localStorage fallback).
    vi.stubGlobal('navigator', {});
    const lockKey = buildCodexResetCreditLockKey({
      connectionFingerprint: 'conn-1',
      accountId: 'acct-interleaved',
      storeKey: 'cred.json',
    });
    // Simulate Tab 1 (separate process/tab) having persisted an active lock lease and pending intent in shared localStorage.
    const txTab1 = createCodexResetTransactionId();
    localStorage.setItem(
      `cpamp:codex-reset-credit-lock:${lockKey}`,
      JSON.stringify({
        ownerId: 'tab-1',
        acquiredAtMs: 1_000,
        expiresAtMs: 6_000,
      })
    );
    localStorage.setItem(
      `cpamp:codex-reset-pending:v2:${lockKey}`,
      JSON.stringify({
        lockKey,
        transactionId: txTab1,
        ownerId: 'tab-1',
        creditId: 'cred-interleaved',
        redeemRequestId: 'req-interleaved',
        accountId: 'acct-interleaved',
        authIndex: 'auth-interleaved',
        expiresAtMs: null,
        status: 'in_flight',
        createdAtMs: 1_100,
        updatedAtMs: 1_100,
        lastCheckedAtMs: 1_100,
        lastObservedCreditStatus: 'available',
      })
    );

    // Interleaved acquisition from Tab 2 while Tab 1 lease is unexpired is blocked by localStorage.
    const tab2Blocked = await acquireCodexResetLockWithWebLock(lockKey, {
      ownerId: 'tab-2',
      nowMs: 3_000,
      ttlMs: 5_000,
    });
    expect(tab2Blocked.acquired).toBe(false);
    expect(tab2Blocked.reason).toBe('local_storage_busy');

    // After Tab 1 lease expires (6_000), Tab 2 can acquire the lock,
    // while Tab 1's pending intent remains visible in shared localStorage!
    const tab2Takeover = await acquireCodexResetLockWithWebLock(lockKey, {
      ownerId: 'tab-2',
      nowMs: 7_000,
      ttlMs: 5_000,
    });
    expect(tab2Takeover.acquired).toBe(true);
    expect(tab2Takeover.lockMechanism).toBe('local_storage');
    expect(getCodexResetPendingIntent(lockKey)).toMatchObject({
      transactionId: txTab1,
      creditId: 'cred-interleaved',
      redeemRequestId: 'req-interleaved',
      status: 'in_flight',
    });
    tab2Takeover.release();
  });

  it('keeps in-memory ownership paired with a live Web Lock past lease TTL until released', async () => {
    const heldNames = new Set<string>();
    vi.stubGlobal('navigator', {
      locks: {
        request: (
          name: string,
          options: { ifAvailable?: boolean; mode?: 'exclusive' | 'shared' },
          callback: (lock: { name: string; mode: string } | null) => Promise<void> | void
        ) => {
          if (heldNames.has(name)) {
            return options.ifAvailable ? Promise.resolve(callback(null)) : Promise.resolve();
          }
          heldNames.add(name);
          return Promise.resolve(callback({ name, mode: options.mode ?? 'exclusive' })).finally(
            () => {
              heldNames.delete(name);
            }
          );
        },
      },
    });

    const lockKey = buildCodexResetCreditLockKey({
      connectionFingerprint: 'conn-1',
      accountId: 'acct-weblock-ttl',
      storeKey: 'cred.json',
    });
    const first = await acquireCodexResetLockWithWebLock(lockKey, {
      ownerId: 'owner-1',
      nowMs: 1_000,
      ttlMs: 5_000,
    });
    expect(first.acquired).toBe(true);
    expect(first.lockMechanism).toBe('web_locks');

    // Past nominal lease TTL (6_000), the live Web Lock must still be recognized as active
    // and must not evict owner-1's in-memory record on contention checks.
    expect(isCodexResetCreditLocked(lockKey, 10_000)).toBe(true);
    const contended = await acquireCodexResetLockWithWebLock(lockKey, {
      ownerId: 'owner-2',
      nowMs: 10_000,
      ttlMs: 5_000,
    });
    expect(contended.acquired).toBe(false);
    expect(contended.reason).toBe('web_lock_busy');
    expect(first.renew(10_500)).toBe(true);

    first.release();
    await Promise.resolve();
    expect(heldNames.size).toBe(0);

    const afterRelease = await acquireCodexResetLockWithWebLock(lockKey, {
      ownerId: 'owner-2',
      nowMs: 11_000,
      ttlMs: 5_000,
    });
    expect(afterRelease.acquired).toBe(true);
    afterRelease.release();
  });
});
