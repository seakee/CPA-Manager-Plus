import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import {
  CODEX_RESET_CREDIT_AUDIT_MAX_ENTRIES,
  clearCodexResetCreditAuditEntriesForTests,
  getCodexResetCreditAuditEntries,
  recordCodexResetCreditAudit,
  sanitizeCodexResetAuditText,
} from './resetCreditAudit';

describe('resetCreditAudit', () => {
  let consoleInfoSpy: MockInstance;
  beforeEach(() => {
    clearCodexResetCreditAuditEntriesForTests();
    consoleInfoSpy = vi.spyOn(console, 'info').mockImplementation(() => undefined);
  });

  afterEach(() => {
    consoleInfoSpy.mockRestore();
    clearCodexResetCreditAuditEntriesForTests();
  });

  it('redacts Bearer tokens, JWTs, API keys, and secret key-value fields', () => {
    const jwt =
      'eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ1c2VyLTEyMyJ9.signatureSegment123456';
    const raw =
      `header=Bearer secretToken12345 jwt=${jwt} key=sk-projAbCdEfGhIjKlMn ` +
      `admin=cmp_admin_987654321 refresh_token="rt_supersecret999" password=mysecretpass`;

    const sanitized = sanitizeCodexResetAuditText(raw);

    expect(sanitized).not.toContain('secretToken12345');
    expect(sanitized).not.toContain('eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9');
    expect(sanitized).not.toContain('sk-projAbCdEfGhIjKlMn');
    expect(sanitized).not.toContain('cmp_admin_987654321');
    expect(sanitized).not.toContain('rt_supersecret999');
    expect(sanitized).not.toContain('mysecretpass');
    expect(sanitized).toContain('Bearer [REDACTED]');
    expect(sanitized).toContain('[REDACTED_JWT]');
    expect(sanitized).toContain('[REDACTED_SECRET]');
    expect(sanitizeCodexResetAuditText('Authorization: Bearer topSecret999')).toBe(
      'Authorization: Bearer [REDACTED]'
    );
    expect(sanitizeCodexResetAuditText('Basic dXNlcjpwYXNzMTIz')).toBe('Basic [REDACTED]');
    expect(sanitizeCodexResetAuditText('x-api-key: secretKey987654')).toBe(
      'x-api-key: [REDACTED]'
    );
  });

  it('does not over-redact benign labels or prose containing Basic or token words', () => {
    expect(sanitizeCodexResetAuditText('Basic auth failed')).toBe('Basic auth failed');
    expect(sanitizeCodexResetAuditText('Invalid token expired')).toBe('Invalid token expired');
    expect(sanitizeCodexResetAuditText('user.token@example.com')).toBe('user.token@example.com');
  });

  it('completely redacts Base64 padding (= / ==) in standalone Basic and Bearer tokens', () => {
    expect(sanitizeCodexResetAuditText('Basic dXNlcjpwYXNz==')).toBe('Basic [REDACTED]');
    expect(sanitizeCodexResetAuditText('Basic dXNlcjoxMjM=')).toBe('Basic [REDACTED]');
    expect(sanitizeCodexResetAuditText('Bearer secretToken123==')).toBe('Bearer [REDACTED]');
    expect(sanitizeCodexResetAuditText('failed: Basic dXNlcjpwYXNz==, retry')).toBe(
      'failed: Basic [REDACTED], retry'
    );
    expect(sanitizeCodexResetAuditText('Basic auth failed')).toBe('Basic auth failed');
  });

  it('records sanitized entries in a bounded ring buffer and logs via console.info', () => {
    const recorded = recordCodexResetCreditAudit({
      timestampIso: '2026-12-03T10:00:00.000Z',
      accountLabel: 'codex@example.com',
      accountId: 'acct-1',
      authIndex: 'auth-1',
      creditId: 'cred-earliest',
      consumedCreditId: 'cred-earliest',
      redeemRequestId: 'req-uuid-1',
      selectionMode: 'auto_fefo',
      selectedWasEarliest: true,
      outcome: 'reset',
      reconciliationStatus: 'not_needed',
      gatewayResetStatus: 'success',
      managerCooldownStatus: 'skipped',
      reason: 'Bearer leakToken123456',
    });

    expect(recorded.reason).toBe('Bearer [REDACTED]');
    expect(consoleInfoSpy).toHaveBeenCalledWith('[CodexResetCreditAudit]', recorded);

    const stored = getCodexResetCreditAuditEntries();
    expect(stored).toHaveLength(1);
    expect(stored[0]).toEqual(recorded);

    for (let index = 0; index < CODEX_RESET_CREDIT_AUDIT_MAX_ENTRIES + 12; index += 1) {
      recordCodexResetCreditAudit({
        timestampIso: `2026-12-03T10:00:${String(index % 60).padStart(2, '0')}.000Z`,
        accountLabel: `acct-${index}@example.com`,
        accountId: `acct-${index}`,
        authIndex: `auth-${index}`,
        creditId: `cred-${index}`,
        consumedCreditId: `cred-${index}`,
        redeemRequestId: `req-${index}`,
        selectionMode: 'auto_fefo',
        selectedWasEarliest: true,
        outcome: 'reset',
        reconciliationStatus: 'not_needed',
        gatewayResetStatus: 'success',
        managerCooldownStatus: 'skipped',
      });
    }

    const bounded = getCodexResetCreditAuditEntries();
    expect(bounded).toHaveLength(CODEX_RESET_CREDIT_AUDIT_MAX_ENTRIES);
    expect(bounded[bounded.length - 1]?.creditId).toBe(
      `cred-${CODEX_RESET_CREDIT_AUDIT_MAX_ENTRIES + 11}`
    );
  });
});
