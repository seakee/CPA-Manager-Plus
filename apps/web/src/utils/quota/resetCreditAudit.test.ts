import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearCodexResetCreditAuditLogForTests,
  getCodexResetCreditAuditLog,
  recordCodexResetCreditAudit,
  redactCodexResetAuditText,
} from './resetCreditAudit';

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

describe('resetCreditAudit', () => {
  const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => undefined);

  beforeEach(() => {
    vi.stubGlobal('sessionStorage', createMemoryStorage());
    clearCodexResetCreditAuditLogForTests();
    infoSpy.mockClear();
  });

  afterEach(() => {
    clearCodexResetCreditAuditLogForTests();
    vi.unstubAllGlobals();
  });

  it('redacts Bearer tokens, JWTs, API keys, and secret key-value fields', () => {
    const raw =
      'Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c2VyLTEyMyJ9.signature_segment_12345 ' +
      'api_key="sk-proj-secret1234567890" refresh_token=rt_abcdef1234567890 ' +
      'cookie=session_secret_value management_key=cmp_admin_1234567890ab';

    const sanitized = redactCodexResetAuditText(raw, 400);

    expect(sanitized).not.toContain('eyJhbGciOiJIUzI1NiJ9');
    expect(sanitized).not.toContain('sk-proj-secret1234567890');
    expect(sanitized).not.toContain('rt_abcdef1234567890');
    expect(sanitized).not.toContain('session_secret_value');
    expect(sanitized).not.toContain('cmp_admin_1234567890ab');
    expect(sanitized).toContain('[REDACTED');
  });

  it('records structured sanitized entries into bounded ring buffer and sessionStorage', () => {
    const entry = recordCodexResetCreditAudit({
      timestampIso: '2026-06-15T12:00:00.000Z',
      accountLabel: 'codex-user@example.com',
      accountId: 'acct-1',
      authIndex: 'auth-1',
      creditId: 'cr_early',
      consumedCreditId: 'cr_early',
      redeemRequestId: 'req-uuid-1',
      selectionMode: 'auto_fefo',
      selectedWasEarliest: true,
      outcome: 'reset',
      gatewayResetStatus: 'succeeded',
      managerCooldownStatus: 'not_attempted',
      detail: 'upstream err Bearer super_secret_token_value\nline2',
    });

    expect(entry.outcome).toBe('reset');
    expect(entry.detail).toBe('upstream err Bearer [REDACTED] line2');
    expect(infoSpy).toHaveBeenCalledWith('[CodexResetCreditAudit]', entry);

    const log = getCodexResetCreditAuditLog();
    expect(log).toHaveLength(1);
    expect(log[0]).toEqual(entry);

    // Exceed 50 entries and verify bounded ring buffer keeps only latest 50.
    for (let i = 0; i < 60; i += 1) {
      recordCodexResetCreditAudit({
        accountLabel: `acct-${i}`,
        outcome: 'cancelled',
      });
    }
    const capped = getCodexResetCreditAuditLog();
    expect(capped).toHaveLength(50);
    expect(capped[capped.length - 1]?.accountLabel).toBe('acct-59');
  });

  it('redacts JSON-quoted secret keys and full Basic/Bearer tokens including trailing base64 padding', () => {
    const redactedJson = redactCodexResetAuditText(
      '{"access_token": "secret", "management_key": "cmp_secret_123", "ok": true}'
    );
    expect(redactedJson).not.toContain('secret');
    expect(redactedJson).not.toContain('cmp_secret_123');
    expect(redactedJson).toContain('"ok": true');

    const redactedBasic = redactCodexResetAuditText('Authorization: Basic dXNlcjpwYXNz==');
    expect(redactedBasic).not.toContain('dXNlcjpwYXNz');
    expect(redactedBasic).not.toContain('==');

    const redactedStandaloneBasic = redactCodexResetAuditText('Basic dXNlcjpwYXNz==');
    expect(redactedStandaloneBasic).toBe('Basic [REDACTED]');
  });
});
