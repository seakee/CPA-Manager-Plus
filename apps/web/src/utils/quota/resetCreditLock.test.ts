import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CODEX_RESET_CREDIT_LOCK_TTL_MS,
  CODEX_RESET_UNKNOWN_OUTCOME_GUARD_TTL_MS,
  acquireCodexResetCreditLock,
  buildCodexResetCreditLockKey,
  clearCodexResetPendingUnknownOutcome,
  getCodexResetPendingUnknownOutcome,
  isCodexResetCreditLocked,
  recordCodexResetPendingUnknownOutcome,
  releaseCodexResetCreditLock,
  renewCodexResetCreditLock,
  resetCodexResetCreditLocksForTests,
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

  it('records, reads, expires, and clears pending unknown-outcome guards per account', () => {
    const lockKey = buildCodexResetCreditLockKey({
      connectionFingerprint: 'conn-1',
      accountId: 'acct-unknown',
      storeKey: 'cred.json',
    });

    const guard = recordCodexResetPendingUnknownOutcome(lockKey, {
      creditId: 'cred-1',
      redeemRequestId: 'req-1',
      nowMs: 5_000,
    });
    expect(guard).toMatchObject({
      lockKey,
      creditId: 'cred-1',
      redeemRequestId: 'req-1',
    });

    expect(getCodexResetPendingUnknownOutcome(lockKey, 6_000)).toMatchObject({
      creditId: 'cred-1',
      redeemRequestId: 'req-1',
    });

    expect(
      getCodexResetPendingUnknownOutcome(
        lockKey,
        5_000 + CODEX_RESET_UNKNOWN_OUTCOME_GUARD_TTL_MS + 1
      )
    ).toBeNull();

    recordCodexResetPendingUnknownOutcome(lockKey, {
      creditId: 'cred-2',
      redeemRequestId: 'req-2',
      nowMs: 10_000,
    });
    clearCodexResetPendingUnknownOutcome(lockKey);
    expect(getCodexResetPendingUnknownOutcome(lockKey, 10_500)).toBeNull();
  });

  it('fails closed when localStorage writes fail and drops stale in-memory lease when ownership is lost', () => {
    const lockKey = buildCodexResetCreditLockKey({
      connectionFingerprint: 'conn-1',
      accountId: 'acct-storage-fail',
      storeKey: 'cred.json',
    });

    const throwingStorage: Storage = {
      length: 0,
      clear: () => undefined,
      getItem: () => null,
      key: () => null,
      removeItem: () => undefined,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    };
    vi.stubGlobal('localStorage', throwingStorage);
    const failedAcquire = acquireCodexResetCreditLock(lockKey, {
      ownerId: 'owner-fail',
      nowMs: 1_000,
      ttlMs: 5_000,
    });
    expect(failedAcquire.acquired).toBe(false);

    // Restore working storage, acquire lock, then simulate takeover by another tab.
    const sharedStorage = createMemoryStorage();
    vi.stubGlobal('localStorage', sharedStorage);
    const handle = acquireCodexResetCreditLock(lockKey, {
      ownerId: 'owner-1',
      nowMs: 1_000,
      ttlMs: 5_000,
    });
    expect(handle.acquired).toBe(true);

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

    // Storage write error during renewal must fail closed.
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
});
