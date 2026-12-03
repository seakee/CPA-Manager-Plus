import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CODEX_RESET_CREDIT_LOCK_TTL_MS,
  acquireCodexResetCreditLock,
  buildCodexResetCreditLockKey,
  clearCodexResetUnknownOutcomeGuard,
  getCodexResetUnknownOutcomeGuard,
  isCodexResetCreditLockActive,
  recordCodexResetUnknownOutcomeGuard,
  resetCodexResetCreditLocksForTests,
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

  it('tracks and clears pending unknown-outcome guards across memory and sessionStorage', () => {
    const lockKey = 'conn-1::codex-account::acct-unknown';
    recordCodexResetUnknownOutcomeGuard({
      lockKey,
      creditId: 'cr_1',
      redeemRequestId: 'req-1',
      accountLabel: 'codex@example.com',
      recordedAtMs: 5_000,
      ttlMs: 10_000,
    });

    const active = getCodexResetUnknownOutcomeGuard(lockKey, 8_000);
    expect(active).toMatchObject({
      lockKey,
      creditId: 'cr_1',
      redeemRequestId: 'req-1',
    });

    // Expires cleanly past TTL.
    expect(getCodexResetUnknownOutcomeGuard(lockKey, 20_000)).toBeNull();

    // Clear removes stored guard.
    recordCodexResetUnknownOutcomeGuard({
      lockKey,
      creditId: 'cr_2',
      redeemRequestId: 'req-2',
      recordedAtMs: 25_000,
      ttlMs: 10_000,
    });
    clearCodexResetUnknownOutcomeGuard(lockKey);
    expect(getCodexResetUnknownOutcomeGuard(lockKey, 26_000)).toBeNull();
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
});
