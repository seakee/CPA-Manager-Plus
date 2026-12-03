import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CODEX_RESET_CREDIT_LOCK_TTL_MS,
  acquireCodexResetCreditLock,
  acquireCodexResetLockWithWebLock,
  buildCodexResetCreditLockKey,
  clearCodexResetPendingIntent,
  createCodexResetTransactionId,
  getCodexResetPendingIntent,
  isCodexResetCreditLockActive,
  recordCodexResetPendingIntent,
  resetCodexResetCreditLocksForTests,
  updateCodexResetPendingIntent,
} from './resetCreditLock';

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
      return store.has(key) ? (store.get(key) ?? null) : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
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

  it('builds account-scoped keys when accountId exists and credential-scoped keys otherwise', () => {
    const credA = buildCodexResetCreditLockKey({
      connectionFingerprint: 'conn-1',
      accountId: 'acct-shared',
      storeKey: 'cred-a.json',
    });
    const credB = buildCodexResetCreditLockKey({
      connectionFingerprint: 'conn-1',
      accountId: 'acct-shared',
      storeKey: 'cred-b.json',
    });
    const otherAccount = buildCodexResetCreditLockKey({
      connectionFingerprint: 'conn-1',
      accountId: 'acct-other',
      storeKey: 'cred-c.json',
    });
    const fallbackCred = buildCodexResetCreditLockKey({
      connectionFingerprint: 'conn-1',
      accountId: null,
      storeKey: 'cred-d.json',
    });

    expect(credA).toBe('conn-1::codex-account::acct-shared');
    expect(credB).toBe(credA);
    expect(otherAccount).not.toBe(credA);
    expect(fallbackCred).toBe('conn-1::codex-cred::cred-d.json');
  });

  it('blocks duplicate in-memory acquisition for the same account while allowing unrelated accounts', () => {
    const keyA = buildCodexResetCreditLockKey({
      connectionFingerprint: 'conn-1',
      accountId: 'acct-1',
      storeKey: 'a.json',
    });
    const keyB = buildCodexResetCreditLockKey({
      connectionFingerprint: 'conn-1',
      accountId: 'acct-2',
      storeKey: 'b.json',
    });

    const first = acquireCodexResetCreditLock(keyA, { nowMs: 1_000 });
    expect(first.acquired).toBe(true);
    expect(isCodexResetCreditLockActive(keyA, 1_500)).toBe(true);

    const duplicate = acquireCodexResetCreditLock(keyA, { nowMs: 1_500 });
    expect(duplicate.acquired).toBe(false);
    if (!duplicate.acquired) {
      expect(duplicate.reason).toBe('in_memory_busy');
    }

    const otherAccount = acquireCodexResetCreditLock(keyB, { nowMs: 1_500 });
    expect(otherAccount.acquired).toBe(true);

    if (first.acquired) first.handle.release();
    if (otherAccount.acquired) otherAccount.handle.release();
    expect(isCodexResetCreditLockActive(keyA, 1_500)).toBe(false);
  });

  it('enforces cross-tab localStorage lease, TTL expiry, renewal, and owner-verified release', () => {
    const lockKey = 'conn-1::codex-account::acct-cross-tab';
    globalThis.localStorage.setItem(
      `cpamp:codex-reset-credit-lock:v1:${lockKey}`,
      JSON.stringify({
        lockKey,
        ownerId: 'other-tab-owner',
        acquiredAtMs: 1_000,
        expiresAtMs: 1_000 + CODEX_RESET_CREDIT_LOCK_TTL_MS,
      })
    );

    const blocked = acquireCodexResetCreditLock(lockKey, { nowMs: 10_000 });
    expect(blocked.acquired).toBe(false);
    if (!blocked.acquired) {
      expect(blocked.reason).toBe('cross_tab_busy');
    }

    // After TTL expires, new owner can take over.
    const takenOver = acquireCodexResetCreditLock(lockKey, {
      nowMs: 1_000 + CODEX_RESET_CREDIT_LOCK_TTL_MS + 1,
      ttlMs: 10_000,
      ownerId: 'owner-2',
    });
    expect(takenOver.acquired).toBe(true);
    if (!takenOver.acquired) return;

    expect(takenOver.handle.renew(1_000 + CODEX_RESET_CREDIT_LOCK_TTL_MS + 5_000, 20_000)).toBe(
      true
    );
    expect(takenOver.handle.lease.expiresAtMs).toBe(1_000 + CODEX_RESET_CREDIT_LOCK_TTL_MS + 25_000);

    // After owner-2 expires, owner-3 takes over; stale owner-2 release MUST NOT delete owner-3's lock!
    const takenOverAgain = acquireCodexResetCreditLock(lockKey, {
      nowMs: 1_000 + CODEX_RESET_CREDIT_LOCK_TTL_MS + 30_000,
      ttlMs: 20_000,
      ownerId: 'owner-3',
    });
    expect(takenOverAgain.acquired).toBe(true);
    takenOver.handle.release();
    expect(
      isCodexResetCreditLockActive(lockKey, 1_000 + CODEX_RESET_CREDIT_LOCK_TTL_MS + 31_000)
    ).toBe(true);

    if (takenOverAgain.acquired) {
      takenOverAgain.handle.release();
    }
    expect(
      isCodexResetCreditLockActive(lockKey, 1_000 + CODEX_RESET_CREDIT_LOCK_TTL_MS + 31_000)
    ).toBe(false);
  });

  it('persists write-ahead pending intents in localStorage without TTL auto-clearing and enforces transactionId ownership', () => {
    const lockKey = 'conn-1::codex-account::acct-pending';
    const tx1 = createCodexResetTransactionId();
    const tx2 = createCodexResetTransactionId();
    expect(tx1).not.toBe(tx2);

    vi.useFakeTimers();
    try {
      vi.setSystemTime(5_000);
      const recorded = recordCodexResetPendingIntent({
        lockKey,
        transactionId: tx1,
        ownerId: 'owner-1',
        creditId: 'cr_1',
        redeemRequestId: 'req-1',
        accountId: 'acct-pending',
        authIndex: 'auth-1',
        expiresAtMs: Date.parse('2026-06-30T00:00:00Z'),
        status: 'in_flight',
      });
      expect(recorded).toMatchObject({
        lockKey,
        transactionId: tx1,
        creditId: 'cr_1',
        redeemRequestId: 'req-1',
        status: 'in_flight',
      });

      // Survives long delays (zero TTL auto-clearing) and cross-tab reads from localStorage.
      vi.setSystemTime(5_000 + 24 * 60 * 60 * 1000);
      expect(getCodexResetPendingIntent(lockKey)).toMatchObject({
        transactionId: tx1,
        creditId: 'cr_1',
        redeemRequestId: 'req-1',
        status: 'in_flight',
      });
    } finally {
      vi.useRealTimers();
    }
    // Wrong transactionId cannot mutate or clear tx1's pending intent.
    expect(
      updateCodexResetPendingIntent(lockKey, tx2, {
        status: 'still_available_unverified',
        lastCheckedAtMs: 9_000,
        lastObservedCreditStatus: 'available',
      })
    ).toBeNull();
    expect(clearCodexResetPendingIntent(lockKey, tx2)).toBe(false);
    expect(getCodexResetPendingIntent(lockKey)?.status).toBe('in_flight');

    // Matching transactionId updates and clears cleanly.
    const updated = updateCodexResetPendingIntent(lockKey, tx1, {
      status: 'still_available_unverified',
      lastCheckedAtMs: 10_000,
      lastObservedCreditStatus: 'available',
    });
    expect(updated?.status).toBe('still_available_unverified');
    expect(updated?.lastObservedCreditStatus).toBe('available');

    expect(clearCodexResetPendingIntent(lockKey, tx1)).toBe(true);
    expect(getCodexResetPendingIntent(lockKey)).toBeNull();
  });

  it('supports Web Locks API atomic cross-tab locking, interleaved in-tab contention, and storage-error degradation', async () => {
    const lockKey = 'conn-1::codex-account::acct-weblock';
    const heldWebLocks = new Set<string>();
    let forceNextLockBusy = false;

    vi.stubGlobal('navigator', {
      locks: {
        request: vi.fn(
          (
            name: string,
            _options: { ifAvailable?: boolean },
            callback: (lock: { name: string } | null) => Promise<void> | undefined
          ) => {
            if (forceNextLockBusy || heldWebLocks.has(name)) {
              return Promise.resolve(callback(null));
            }
            heldWebLocks.add(name);
            return Promise.resolve(callback({ name })).finally(() => {
              heldWebLocks.delete(name);
            });
          }
        ),
      },
    });

    // Interleaved concurrent calls in the same tab: first acquires, second fails synchronously with in_memory_busy.
    const p1 = acquireCodexResetLockWithWebLock(lockKey, { ownerId: 'owner-wl-1', nowMs: 1_000 });
    const p2 = acquireCodexResetLockWithWebLock(lockKey, { ownerId: 'owner-wl-2', nowMs: 1_000 });
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1.acquired).toBe(true);
    expect(r2.acquired).toBe(false);
    if (!r2.acquired) {
      expect(r2.reason).toBe('in_memory_busy');
    }
    if (r1.acquired) {
      expect(r1.handle.renew(2_000)).toBe(true);
      r1.handle.release();
    }
    await Promise.resolve();

    // Another tab holds the Web Lock -> navigator.locks returns null -> web_lock_busy.
    forceNextLockBusy = true;
    const rBusy = await acquireCodexResetLockWithWebLock(lockKey, {
      ownerId: 'owner-wl-3',
      nowMs: 3_000,
    });
    expect(rBusy.acquired).toBe(false);
    if (!rBusy.acquired) {
      expect(rBusy.reason).toBe('web_lock_busy');
    }
    forceNextLockBusy = false;

    // localStorage throwing degrades gracefully when Web Lock succeeds + pending intents fall back to memory.
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
      removeItem: () => {
        throw new Error('SecurityError');
      },
      clear: () => {},
    });
    const degradedLock = await acquireCodexResetLockWithWebLock(lockKey, {
      ownerId: 'owner-degraded',
      nowMs: 4_000,
    });
    expect(degradedLock.acquired).toBe(true);
    if (degradedLock.acquired) {
      expect(degradedLock.handle.renew(5_000)).toBe(true);
      degradedLock.handle.release();
    }

    const memTx = createCodexResetTransactionId();
    recordCodexResetPendingIntent({
      lockKey,
      transactionId: memTx,
      ownerId: 'owner-degraded',
      creditId: 'cr_mem',
      redeemRequestId: 'req-mem',
      accountId: 'acct-weblock',
      authIndex: 'auth-mem',
      expiresAtMs: null,
      status: 'in_flight',
    });
    expect(getCodexResetPendingIntent(lockKey)?.creditId).toBe('cr_mem');
    expect(clearCodexResetPendingIntent(lockKey, memTx)).toBe(true);
    expect(getCodexResetPendingIntent(lockKey)).toBeNull();
  });

  it('returns false from renew() when localStorage write fails, lease is cleared, or another owner overwrites storage', () => {
    const lockKey = buildCodexResetCreditLockKey({
      connectionFingerprint: 'https://api.example.com::key',
      accountId: 'acct-renew-check',
      storeKey: 'a.json',
    });

    // 1. Storage cleared externally
    const first = acquireCodexResetCreditLock(lockKey, { ownerId: 'owner-1', nowMs: 1_000 });
    expect(first.acquired).toBe(true);
    if (!first.acquired) return;
    globalThis.localStorage.clear();
    expect(first.handle.renew(2_000)).toBe(false);
    first.handle.release();

    // 2. Storage setItem throws on renew
    const throwingStorage = createMemoryStorage();
    let throwOnSet = false;
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => throwingStorage.getItem(k),
      setItem: (k: string, v: string) => {
        if (throwOnSet) {
          throw new Error('QuotaExceededError');
        }
        throwingStorage.setItem(k, v);
      },
      removeItem: (k: string) => throwingStorage.removeItem(k),
      clear: () => throwingStorage.clear(),
    });
    const second = acquireCodexResetCreditLock(lockKey, { ownerId: 'owner-2', nowMs: 3_000 });
    expect(second.acquired).toBe(true);
    if (!second.acquired) return;
    throwOnSet = true;
    expect(second.handle.renew(4_000)).toBe(false);
    throwOnSet = false;
    second.handle.release();

    // 3. Another tab overwrites storage lease with a different owner before renew
    const third = acquireCodexResetCreditLock(lockKey, { ownerId: 'owner-3', nowMs: 5_000 });
    expect(third.acquired).toBe(true);
    if (!third.acquired) return;
    const storageKey = `cpamp:codex-reset-credit-lock:v1:${lockKey}`;
    throwingStorage.setItem(
      storageKey,
      JSON.stringify({
        lockKey,
        ownerId: 'other-tab-owner',
        acquiredAtMs: 5_500,
        expiresAtMs: 5_500 + CODEX_RESET_CREDIT_LOCK_TTL_MS,
      })
    );
    expect(third.handle.renew(6_000)).toBe(false);
    third.handle.release();
  });

  it('keeps Web Lock and in-memory leases paired across TTL expiry and releases orphaned Web Locks on renew() ownership loss', async () => {
    const lockKey = buildCodexResetCreditLockKey({
      connectionFingerprint: 'https://api.example.com::key',
      accountId: 'acct-weblock-expiry',
      storeKey: 'expiry.json',
    });
    const heldWebLocks = new Set<string>();

    vi.stubGlobal('navigator', {
      locks: {
        request: vi.fn(
          (
            name: string,
            _options: { ifAvailable?: boolean },
            callback: (lock: { name: string } | null) => Promise<void> | undefined
          ) => {
            if (heldWebLocks.has(name)) {
              return Promise.resolve(callback(null));
            }
            heldWebLocks.add(name);
            return Promise.resolve(callback({ name })).finally(() => {
              heldWebLocks.delete(name);
            });
          }
        ),
      },
    });

    // 1. Owner 1 acquires with a short 1s TTL at t=1_000.
    const first = await acquireCodexResetLockWithWebLock(lockKey, {
      ownerId: 'owner-exp-1',
      nowMs: 1_000,
      ttlMs: 1_000,
    });
    expect(first.acquired).toBe(true);
    expect(heldWebLocks.size).toBe(1);
    if (!first.acquired) return;

    // 2. After TTL expires (t=2_500), Owner 2 acquires via Web Lock without false web_lock_busy.
    const second = await acquireCodexResetLockWithWebLock(lockKey, {
      ownerId: 'owner-exp-2',
      nowMs: 2_500,
      ttlMs: 5_000,
    });
    await Promise.resolve();
    expect(second.acquired).toBe(true);
    expect(heldWebLocks.size).toBe(1);
    expect(first.handle.renew(2_600)).toBe(false);
    await Promise.resolve();
    if (!second.acquired) return;

    // 3. If in-memory ownership expires and is replaced by an in-process lock, second's renew()
    // releases its held Web Lock cleanly before returning false.
    const third = acquireCodexResetCreditLock(lockKey, {
      ownerId: 'owner-mem-3',
      nowMs: 10_000,
      ttlMs: 5_000,
    });
    expect(third.acquired).toBe(true);
    expect(second.handle.renew(10_100)).toBe(false);
    await Promise.resolve();
    await Promise.resolve();
    expect(heldWebLocks.size).toBe(0);
    if (third.acquired) {
      third.handle.release();
    }
  });

  it('prefers newer write-degraded in-memory pending intent over stale localStorage on mid-flow QuotaExceededError and cleans both on clear', () => {
    const lockKey = buildCodexResetCreditLockKey({
      connectionFingerprint: 'https://api.example.com::key',
      accountId: 'acct-quota-fallback',
      storeKey: 'fallback.json',
    });
    const backingStorage = createMemoryStorage();
    let throwOnSet = false;
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => backingStorage.getItem(k),
      setItem: (k: string, v: string) => {
        if (throwOnSet) {
          throw new Error('QuotaExceededError');
        }
        backingStorage.setItem(k, v);
      },
      removeItem: (k: string) => backingStorage.removeItem(k),
      clear: () => backingStorage.clear(),
      key: (i: number) => backingStorage.key(i),
      get length() {
        return backingStorage.length;
      },
    });

    const tx1 = createCodexResetTransactionId();
    recordCodexResetPendingIntent({
      lockKey,
      transactionId: tx1,
      ownerId: 'owner-1',
      creditId: 'cr_old',
      redeemRequestId: 'req-old',
      accountId: 'acct-quota-fallback',
      authIndex: 'auth-1',
      status: 'in_flight',
      createdAtMs: 1_000,
      updatedAtMs: 1_000,
    });
    expect(backingStorage.getItem(`cpamp:codex-reset-pending:v2:${lockKey}`)).not.toBeNull();

    // Mid-flow QuotaExceededError prevents localStorage update while tx2 writes to memory.
    throwOnSet = true;
    const tx2 = createCodexResetTransactionId();
    recordCodexResetPendingIntent({
      lockKey,
      transactionId: tx2,
      ownerId: 'owner-2',
      creditId: 'cr_new',
      redeemRequestId: 'req-new',
      accountId: 'acct-quota-fallback',
      authIndex: 'auth-1',
      status: 'in_flight',
      createdAtMs: 2_000,
      updatedAtMs: 2_000,
    });

    expect(getCodexResetPendingIntent(lockKey)).toMatchObject({
      transactionId: tx2,
      creditId: 'cr_new',
      redeemRequestId: 'req-new',
    });
    expect(clearCodexResetPendingIntent(lockKey, tx1)).toBe(false);
    expect(clearCodexResetPendingIntent(lockKey, tx2)).toBe(true);
    expect(getCodexResetPendingIntent(lockKey)).toBeNull();
    expect(backingStorage.getItem(`cpamp:codex-reset-pending:v2:${lockKey}`)).toBeNull();
  });
});
