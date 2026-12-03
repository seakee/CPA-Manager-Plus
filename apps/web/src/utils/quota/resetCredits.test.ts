import { describe, expect, it } from 'vitest';
import {
  compareConsumableCodexResetCredits,
  formatCodexResetCreditShortId,
  isTerminalCodexResetReconciliationStatus,
  normalizeCodexResetCreditsPayload,
  parseCodexResetCreditTimestampMs,
  reconcileCodexResetUnknownOutcome,
  resolveCodexResetCreditsObservationCount,
  resolveCodexResetCreditsCountEvidenceAtMs,
  resolveCodexResetCreditsDetailEvidenceAtMs,
  mergeCodexResetCreditsEvidence,
  selectCodexResetCreditForConsumption,
  shouldAutoFetchCodexResetCreditDetails,
  buildCodexResetCreditAutoFetchSignature,
} from './resetCredits';

describe('normalizeCodexResetCreditsPayload', () => {
  it('normalizes available Codex rate limit reset credits', () => {
    const result = normalizeCodexResetCreditsPayload({
      available_count: '2',
      credits: [
        {
          id: 123,
          reset_type: 'codex_rate_limits',
          status: 'available',
          granted_at: '2026-06-01T00:00:00Z',
          expires_at: '2026-06-30T00:00:00Z',
        },
        {
          id: 'used-credit',
          reset_type: 'codex_rate_limits',
          status: 'used',
          expires_at: '2026-06-30T00:00:00Z',
        },
        {
          id: 'other-credit',
          reset_type: 'other',
          status: 'available',
          expires_at: '2026-06-30T00:00:00Z',
        },
      ],
    });

    expect(result).toMatchObject({
      availableCount: 2,
      creditsObserved: true,
      invalidPayload: false,
      payloadAccountId: null,
      credits: [
        {
          id: '123',
          status: 'available',
          resetType: 'codex_rate_limits',
          grantedAt: '2026-06-01T00:00:00Z',
          expiresAt: '2026-06-30T00:00:00Z',
        },
      ],
    });
    expect(result.rawCredits).toHaveLength(3);
    expect(result.rawCredits?.[1]).toMatchObject({ id: 'used-credit', status: 'used' });
  });

  it('parses JSON string payloads and supports camelCase fields', () => {
    const result = normalizeCodexResetCreditsPayload(
      JSON.stringify({
        availableCount: 1,
        credits: [
          {
            id: 'credit-1',
            resetType: 'codex_rate_limits',
            status: 'available',
            grantedAt: '2026-06-01T00:00:00Z',
            expiresAt: '2026-06-30T00:00:00Z',
          },
        ],
      })
    );

    expect(result.availableCount).toBe(1);
    expect(result.credits[0]?.id).toBe('credit-1');
    expect(result.creditsObserved).toBe(true);
    expect(result.invalidPayload).toBe(false);
  });

  it('marks invalid payloads', () => {
    expect(normalizeCodexResetCreditsPayload('not-json')).toMatchObject({
      availableCount: null,
      credits: [],
      rawCredits: [],
      payloadAccountId: null,
      creditsObserved: false,
      invalidPayload: true,
    });

    expect(normalizeCodexResetCreditsPayload({ unknown: true })).toMatchObject({
      availableCount: null,
      credits: [],
      rawCredits: [],
      payloadAccountId: null,
      creditsObserved: false,
      invalidPayload: true,
    });
  });

  it('rejects credits with empty id, invalid expiresAt, or invalid grantedAt while preserving metadata', () => {
    const result = normalizeCodexResetCreditsPayload({
      available_count: 3,
      account_id: 'acct-1',
      credits: [
        {
          id: '   ',
          reset_type: 'codex_rate_limits',
          status: 'available',
          expires_at: '2026-12-20T00:00:00Z',
        },
        {
          id: 'bad-expiry',
          reset_type: 'codex_rate_limits',
          status: 'available',
          expires_at: 'not-a-date',
        },
        {
          id: 'bad-granted',
          reset_type: 'codex_rate_limits',
          status: 'available',
          granted_at: 'garbage-date',
          expires_at: '2026-12-20T00:00:00Z',
        },
        {
          id: 'valid-credit',
          reset_type: 'CODEX_RATE_LIMITS',
          status: 'AVAILABLE',
          granted_at: '2026-12-01T00:00:00Z',
          expires_at: '2026-12-25T00:00:00Z',
          title: 'Monthly reset',
          description: 'Resets Codex windows',
          account_id: 'acct-1',
        },
      ],
    });

    expect(result.payloadAccountId).toBe('acct-1');
    expect(result.rawCredits).toHaveLength(4);
    expect(result.credits).toEqual([
      {
        id: 'valid-credit',
        resetType: 'codex_rate_limits',
        status: 'available',
        grantedAt: '2026-12-01T00:00:00Z',
        expiresAt: '2026-12-25T00:00:00Z',
        title: 'Monthly reset',
        description: 'Resets Codex windows',
        accountId: 'acct-1',
      },
    ]);
  });

  it('Test 1: handles explicit empty credits array as observed detail', () => {
    const result = normalizeCodexResetCreditsPayload({ credits: [] });
    expect(result).toMatchObject({
      availableCount: null,
      credits: [],
      rawCredits: [],
      creditsObserved: true,
      invalidPayload: false,
    });
  });

  it('Test 2: handles count-only payload without credits array as unobserved detail', () => {
    const result = normalizeCodexResetCreditsPayload({ available_count: 2 });
    expect(result).toMatchObject({
      availableCount: 2,
      credits: [],
      rawCredits: [],
      creditsObserved: false,
      invalidPayload: false,
    });
  });

  it('Test 3: marks payload with invalid credits type and missing available_count as invalid', () => {
    const result = normalizeCodexResetCreditsPayload({ credits: 'invalid' });
    expect(result).toMatchObject({
      availableCount: null,
      credits: [],
      rawCredits: [],
      creditsObserved: false,
      invalidPayload: true,
    });
  });

  it('Test 4: marks payload with invalid available_count and missing credits as invalid', () => {
    const result = normalizeCodexResetCreditsPayload({ available_count: 'invalid' });
    expect(result).toMatchObject({
      availableCount: null,
      credits: [],
      rawCredits: [],
      creditsObserved: false,
      invalidPayload: true,
    });
  });

  it('Test 5: preserves valid available_count even when credits field is malformed', () => {
    const result = normalizeCodexResetCreditsPayload({
      available_count: 2,
      credits: 'invalid',
    });
    expect(result).toMatchObject({
      availableCount: 2,
      credits: [],
      rawCredits: [],
      creditsObserved: false,
      invalidPayload: false,
    });
  });

  it('Test 6: preserves valid available_count and explicit empty credits array independently', () => {
    const result = normalizeCodexResetCreditsPayload({
      available_count: 2,
      credits: [],
    });
    expect(result).toMatchObject({
      availableCount: 2,
      credits: [],
      rawCredits: [],
      creditsObserved: true,
      invalidPayload: false,
    });
  });
});

describe('parseCodexResetCreditTimestampMs & formatCodexResetCreditShortId', () => {
  it('parses strict ISO-8601 timestamps and rejects rollovers, missing timezone, numeric-only, epoch-zero, or malformed dates', () => {
    expect(parseCodexResetCreditTimestampMs('2026-12-20T00:00:00Z')).toBe(
      Date.parse('2026-12-20T00:00:00Z')
    );
    expect(parseCodexResetCreditTimestampMs('2026-12-20T08:00:00+08:00')).toBe(
      Date.parse('2026-12-20T00:00:00Z')
    );
    expect(parseCodexResetCreditTimestampMs('2026-12-20T00:00:00.123456Z')).toBe(
      Date.parse('2026-12-20T00:00:00.123Z')
    );
    expect(parseCodexResetCreditTimestampMs('2026-12-20')).toBe(Date.parse('2026-12-20'));
    expect(parseCodexResetCreditTimestampMs('')).toBeNull();
    expect(parseCodexResetCreditTimestampMs('   ')).toBeNull();
    expect(parseCodexResetCreditTimestampMs('12345')).toBeNull();
    expect(parseCodexResetCreditTimestampMs('not-a-date')).toBeNull();
    expect(parseCodexResetCreditTimestampMs('2026-02-30T00:00:00Z')).toBeNull();
    expect(parseCodexResetCreditTimestampMs('2026-04-31')).toBeNull();
    expect(parseCodexResetCreditTimestampMs('2026-12-20T00:00:00')).toBeNull();
    expect(parseCodexResetCreditTimestampMs('2026-12-20 bogus')).toBeNull();
    expect(parseCodexResetCreditTimestampMs('2026-12-20T25:00:00Z')).toBeNull();
    expect(parseCodexResetCreditTimestampMs('1970-01-01T00:00:00Z')).toBeNull();
    expect(parseCodexResetCreditTimestampMs('1969-12-31T23:59:59Z')).toBeNull();
    expect(parseCodexResetCreditTimestampMs(1234567890000)).toBeNull();
    expect(parseCodexResetCreditTimestampMs(null)).toBeNull();
  });

  it('formats short ids deterministically without truncation for short ids', () => {
    expect(formatCodexResetCreditShortId('')).toBe('-');
    expect(formatCodexResetCreditShortId('cred_12345')).toBe('cred_12345');
    expect(formatCodexResetCreditShortId('cred_1234567890abcdef')).toBe('cred_123…cdef');
  });
});

describe('compareConsumableCodexResetCredits & selectCodexResetCreditForConsumption', () => {
  const nowMs = Date.parse('2026-12-03T12:00:00Z');

  it('sorts deterministically by expiresAtMs -> grantedAtMs (null last) -> code-point id', () => {
    const items = [
      {
        id: 'a-late-expiry',
        expiresAtMs: Date.parse('2026-12-10T00:00:00Z'),
        grantedAtMs: Date.parse('2026-11-01T00:00:00Z'),
      },
      {
        id: 'missing-granted',
        expiresAtMs: Date.parse('2026-12-05T00:00:00Z'),
        grantedAtMs: null,
      },
      {
        id: 'a-lower-id',
        expiresAtMs: Date.parse('2026-12-05T00:00:00Z'),
        grantedAtMs: Date.parse('2026-12-01T00:00:00Z'),
      },
      {
        id: 'B-upper-id',
        expiresAtMs: Date.parse('2026-12-05T00:00:00Z'),
        grantedAtMs: Date.parse('2026-12-01T00:00:00Z'),
      },
      {
        id: 'earlier-granted',
        expiresAtMs: Date.parse('2026-12-05T00:00:00Z'),
        grantedAtMs: Date.parse('2026-11-20T00:00:00Z'),
      },
    ];

    const sorted = [...items].sort(compareConsumableCodexResetCredits);
    // Code-point order places uppercase 'B' (66) before lowercase 'a' (97), locale-independently.
    expect(sorted.map((item) => item.id)).toEqual([
      'earlier-granted',
      'B-upper-id',
      'a-lower-id',
      'missing-granted',
      'a-late-expiry',
    ]);
  });

  it('fails closed on non-realtime, invalid payload, count-only, account mismatch, duplicate conflicting id, expired, and missing preferred id', () => {
    const validRaw = [
      {
        id: 'cred-1',
        resetType: 'codex_rate_limits',
        status: 'available',
        grantedAt: '2026-12-01T00:00:00Z',
        expiresAt: '2026-12-05T00:00:00Z',
        accountId: 'acct-1',
      },
    ];

    expect(
      selectCodexResetCreditForConsumption({
        isRealtime: false,
        creditsObserved: true,
        rawCredits: validRaw,
        expectedAccountId: 'acct-1',
        nowMs,
      })
    ).toMatchObject({ ok: false, reason: 'not_realtime', selectedCredit: null });

    expect(
      selectCodexResetCreditForConsumption({
        isRealtime: true,
        creditsObserved: false,
        availableCount: 2,
        rawCredits: [],
        expectedAccountId: 'acct-1',
        nowMs,
      })
    ).toMatchObject({ ok: false, reason: 'count_only_no_details', selectedCredit: null });

    expect(
      selectCodexResetCreditForConsumption({
        isRealtime: true,
        creditsObserved: true,
        payloadAccountId: 'acct-other',
        rawCredits: validRaw,
        expectedAccountId: 'acct-1',
        nowMs,
      })
    ).toMatchObject({ ok: false, reason: 'account_mismatch', selectedCredit: null });

    expect(
      selectCodexResetCreditForConsumption({
        isRealtime: true,
        creditsObserved: true,
        rawCredits: [
          ...validRaw,
          {
            id: 'cred-1',
            resetType: 'codex_rate_limits',
            status: 'available',
            grantedAt: '2026-12-01T00:00:00Z',
            expiresAt: '2026-12-06T00:00:00Z',
            accountId: 'acct-1',
          },
        ],
        expectedAccountId: 'acct-1',
        nowMs,
      })
    ).toMatchObject({ ok: false, reason: 'duplicate_conflicting_id', selectedCredit: null });

    expect(
      selectCodexResetCreditForConsumption({
        isRealtime: true,
        creditsObserved: true,
        rawCredits: [
          {
            id: 'expired-1',
            resetType: 'codex_rate_limits',
            status: 'available',
            grantedAt: '2026-11-01T00:00:00Z',
            expiresAt: '2026-12-03T12:00:00Z',
          },
        ],
        nowMs,
      })
    ).toMatchObject({ ok: false, reason: 'all_credits_expired', selectedCredit: null });

    expect(
      selectCodexResetCreditForConsumption({
        isRealtime: true,
        creditsObserved: true,
        rawCredits: [
          {
            id: '',
            resetType: 'codex_rate_limits',
            status: 'available',
            grantedAt: '2026-12-01T00:00:00Z',
            expiresAt: '2026-12-10T00:00:00Z',
          },
        ],
        nowMs,
      })
    ).toMatchObject({ ok: false, reason: 'invalid_credit_payload', selectedCredit: null });

    expect(
      selectCodexResetCreditForConsumption({
        isRealtime: true,
        creditsObserved: true,
        rawCredits: validRaw,
        expectedAccountId: 'acct-1',
        nowMs,
        preferredCreditId: 'cred-missing',
      })
    ).toMatchObject({ ok: false, reason: 'selected_credit_unavailable', selectedCredit: null });
  });

  it('deduplicates identical duplicate ids and selects exact FEFO winner', () => {
    const result = selectCodexResetCreditForConsumption({
      isRealtime: true,
      creditsObserved: true,
      availableCount: 2,
      rawCredits: [
        {
          id: 'cred-late',
          resetType: 'codex_rate_limits',
          status: 'available',
          grantedAt: '2026-12-01T00:00:00Z',
          expiresAt: '2026-12-15T00:00:00Z',
        },
        {
          id: 'cred-early',
          resetType: 'codex_rate_limits',
          status: 'available',
          grantedAt: '2026-12-02T00:00:00Z',
          expiresAt: '2026-12-04T00:00:00Z',
        },
        {
          id: 'cred-early',
          resetType: 'codex_rate_limits',
          status: 'available',
          grantedAt: '2026-12-02T00:00:00Z',
          expiresAt: '2026-12-04T00:00:00Z',
        },
      ],
      nowMs,
    });

    expect(result.ok).toBe(true);
    expect(result.selectedCredit?.id).toBe('cred-early');
    expect(result.selectedWasEarliest).toBe(true);
    expect(result.candidates.map((c) => c.id)).toEqual(['cred-early', 'cred-late']);
  });

  it('fails closed with invalid_credit_payload when a valid available card coexists with a malformed available card', () => {
    const result = selectCodexResetCreditForConsumption({
      isRealtime: true,
      creditsObserved: true,
      availableCount: 2,
      rawCredits: [
        {
          id: 'cred-valid',
          resetType: 'codex_rate_limits',
          status: 'available',
          grantedAt: '2026-12-01T00:00:00Z',
          expiresAt: '2026-12-05T00:00:00Z',
        },
        {
          id: 'cred-bad-expiry',
          resetType: 'codex_rate_limits',
          status: 'available',
          grantedAt: '2026-12-01T00:00:00Z',
          expiresAt: 'not-a-timestamp',
        },
      ],
      nowMs,
    });

    expect(result.ok).toBe(false);
    expect(result.reason).toBe('invalid_credit_payload');
    expect(result.selectedCredit).toBeNull();
  });

  it('fails closed with incomplete_credit_details in auto_fefo when allowIncompleteList is false and availableCount exceeds returned candidates', () => {
    const res = selectCodexResetCreditForConsumption({
      isRealtime: true,
      creditsObserved: true,
      availableCount: 5,
      rawCredits: [
        {
          id: 'c1',
          resetType: 'codex_rate_limits',
          status: 'available',
          grantedAt: '',
          expiresAt: '2026-12-10T00:00:00Z',
        },
        {
          id: 'c2',
          resetType: 'codex_rate_limits',
          status: 'available',
          grantedAt: '',
          expiresAt: '2026-12-20T00:00:00Z',
        },
      ],
      nowMs: Date.parse('2026-12-03T12:00:00Z'),
      mode: 'auto_fefo',
      allowIncompleteList: false,
    });
    expect(res.ok).toBe(false);
    expect(res.reason).toBe('incomplete_credit_details');
    expect(res.isListTruncated).toBe(true);
    expect(res.observedCount).toBe(5);
    expect(res.candidates).toHaveLength(2);
    expect(res.selectedCredit).toBeNull();
  });

  it('allows truncated list when allowIncompleteList is true (manual selection) and marks selectedWasEarliest false', () => {
    const res = selectCodexResetCreditForConsumption({
      isRealtime: true,
      creditsObserved: true,
      availableCount: 5,
      rawCredits: [
        {
          id: 'c1',
          resetType: 'codex_rate_limits',
          status: 'available',
          grantedAt: '',
          expiresAt: '2026-12-10T00:00:00Z',
        },
        {
          id: 'c2',
          resetType: 'codex_rate_limits',
          status: 'available',
          grantedAt: '',
          expiresAt: '2026-12-20T00:00:00Z',
        },
      ],
      nowMs: Date.parse('2026-12-03T12:00:00Z'),
      mode: 'manual',
      preferredCreditId: 'c1',
      allowIncompleteList: true,
    });
    expect(res.ok).toBe(true);
    expect(res.isListTruncated).toBe(true);
    expect(res.selectedWasEarliest).toBe(false);
    expect(res.selectedCredit?.id).toBe('c1');
  });
});

describe('reconcileCodexResetUnknownOutcome', () => {
  const nowMs = Date.parse('2026-12-03T12:00:00Z');

  it('returns non-terminal still_available_unverified when target credit remains available and unexpired', () => {
    const res = reconcileCodexResetUnknownOutcome({
      targetCreditId: 'cred-1',
      verification: {
        isRealtime: true,
        creditsObserved: true,
        availableCount: 1,
        rawCredits: [
          {
            id: 'cred-1',
            resetType: 'codex_rate_limits',
            status: 'available',
            grantedAt: '2026-12-01T00:00:00Z',
            expiresAt: '2026-12-10T00:00:00Z',
          },
        ],
      },
      nowMs,
    });
    expect(res.status).toBe('still_available_unverified');
    expect(isTerminalCodexResetReconciliationStatus(res.status)).toBe(false);
    expect(res.remainingCandidates.map((c) => c.id)).toEqual(['cred-1']);
  });

  it('splits terminal target_redeemed from non-terminal target_redeeming', () => {
    const redeemed = reconcileCodexResetUnknownOutcome({
      targetCreditId: 'cred-1',
      verification: {
        isRealtime: true,
        creditsObserved: true,
        availableCount: 1,
        rawCredits: [
          {
            id: 'cred-1',
            resetType: 'codex_rate_limits',
            status: 'redeemed',
            grantedAt: '2026-12-01T00:00:00Z',
            expiresAt: '2026-12-10T00:00:00Z',
            redeemedAt: '2026-12-03T11:59:59Z',
          },
          {
            id: 'cred-2',
            resetType: 'codex_rate_limits',
            status: 'available',
            grantedAt: '2026-12-02T00:00:00Z',
            expiresAt: '2026-12-20T00:00:00Z',
          },
        ],
      },
      nowMs,
    });
    expect(redeemed.status).toBe('target_redeemed');
    expect(isTerminalCodexResetReconciliationStatus(redeemed.status)).toBe(true);
    expect(redeemed.remainingCandidates.map((c) => c.id)).toEqual(['cred-2']);

    const redeeming = reconcileCodexResetUnknownOutcome({
      targetCreditId: 'cred-1',
      verification: {
        isRealtime: true,
        creditsObserved: true,
        availableCount: 1,
        rawCredits: [
          {
            id: 'cred-1',
            resetType: 'codex_rate_limits',
            status: 'redeeming',
            grantedAt: '2026-12-01T00:00:00Z',
            expiresAt: '2026-12-10T00:00:00Z',
            redeemStartedAt: '2026-12-03T11:59:55Z',
          },
        ],
      },
      nowMs,
    });
    expect(redeeming.status).toBe('target_redeeming');
    expect(isTerminalCodexResetReconciliationStatus(redeeming.status)).toBe(false);

    const redeemStartedOnly = reconcileCodexResetUnknownOutcome({
      targetCreditId: 'cred-1',
      verification: {
        isRealtime: true,
        creditsObserved: true,
        availableCount: 1,
        rawCredits: [
          {
            id: 'cred-1',
            resetType: 'codex_rate_limits',
            status: 'available',
            grantedAt: '2026-12-01T00:00:00Z',
            expiresAt: '2026-12-10T00:00:00Z',
            redeemStartedAt: '2026-12-03T11:59:55Z',
          },
        ],
      },
      nowMs,
    });
    expect(redeemStartedOnly.status).toBe('target_redeeming');
    expect(isTerminalCodexResetReconciliationStatus(redeemStartedOnly.status)).toBe(false);
  });

  it('returns target_expired when target credit expired in rawCredits', () => {
    const res = reconcileCodexResetUnknownOutcome({
      targetCreditId: 'cred-1',
      verification: {
        isRealtime: true,
        creditsObserved: true,
        availableCount: 0,
        rawCredits: [
          {
            id: 'cred-1',
            resetType: 'codex_rate_limits',
            status: 'available',
            grantedAt: '2026-11-01T00:00:00Z',
            expiresAt: '2026-12-03T11:00:00Z',
          },
        ],
      },
      nowMs,
    });
    expect(res.status).toBe('target_expired');
    expect(isTerminalCodexResetReconciliationStatus(res.status)).toBe(true);
  });

  it('returns target_no_longer_available when target credit is omitted from live credits list', () => {
    const res = reconcileCodexResetUnknownOutcome({
      targetCreditId: 'cred-1',
      verification: {
        isRealtime: true,
        creditsObserved: true,
        availableCount: 0,
        rawCredits: [],
      },
      nowMs,
    });
    expect(res.status).toBe('target_no_longer_available');
    expect(isTerminalCodexResetReconciliationStatus(res.status)).toBe(true);
  });

  it('returns unresolved_unknown when verification failed, is non-realtime, count-only, or mismatched account', () => {
    expect(
      reconcileCodexResetUnknownOutcome({
        targetCreditId: 'cred-1',
        verification: null,
        nowMs,
      }).status
    ).toBe('unresolved_unknown');

    expect(
      reconcileCodexResetUnknownOutcome({
        targetCreditId: 'cred-1',
        verification: {
          error: '503 upstream unavailable',
          isRealtime: false,
          creditsObserved: false,
        },
        nowMs,
      }).status
    ).toBe('unresolved_unknown');

    expect(
      reconcileCodexResetUnknownOutcome({
        targetCreditId: 'cred-1',
        verification: {
          isRealtime: true,
          creditsObserved: true,
          payloadAccountId: 'acct-other',
          rawCredits: [],
        },
        expectedAccountId: 'acct-1',
        nowMs,
      }).status
    ).toBe('unresolved_unknown');
  });

  it('returns unresolved_unknown when available_count=0 contradicts an available unexpired target credit', () => {
    const res = reconcileCodexResetUnknownOutcome({
      targetCreditId: 'cred-1',
      verification: {
        isRealtime: true,
        creditsObserved: true,
        availableCount: 0,
        rawCredits: [
          {
            id: 'cred-1',
            resetType: 'codex_rate_limits',
            status: 'available',
            grantedAt: '2026-12-01T00:00:00Z',
            expiresAt: '2026-12-10T00:00:00Z',
          },
        ],
      },
      nowMs,
    });
    expect(res.status).toBe('unresolved_unknown');
  });

  it('distinguishes target_expired from target_no_longer_available when omitted credit expired', () => {
    const expiredOmitted = reconcileCodexResetUnknownOutcome({
      targetCreditId: 'cred-1',
      targetExpiresAtMs: nowMs - 1_000,
      verification: {
        isRealtime: true,
        creditsObserved: true,
        availableCount: 0,
        rawCredits: [],
      },
      nowMs,
    });
    expect(expiredOmitted.status).toBe('target_expired');

    const unexpiredOmitted = reconcileCodexResetUnknownOutcome({
      targetCreditId: 'cred-1',
      targetExpiresAtMs: nowMs + 60_000,
      verification: {
        isRealtime: true,
        creditsObserved: true,
        availableCount: 0,
        rawCredits: [],
      },
      nowMs,
    });
    expect(unexpiredOmitted.status).toBe('target_no_longer_available');
  });

  it('fails closed as unresolved_unknown when target is omitted from a truncated available list or payload has malformed available cards', () => {
    const truncated = reconcileCodexResetUnknownOutcome({
      targetCreditId: 'cred-target',
      targetExpiresAtMs: nowMs + 60_000,
      verification: {
        isRealtime: true,
        creditsObserved: true,
        availableCount: 3,
        rawCredits: [
          {
            id: 'cred-other-available',
            resetType: 'codex_rate_limits',
            status: 'available',
            grantedAt: '2026-12-01T00:00:00Z',
            expiresAt: '2026-12-06T00:00:00Z',
          },
          {
            id: 'cred-old-redeemed-1',
            resetType: 'codex_rate_limits',
            status: 'redeemed',
            grantedAt: '2026-11-01T00:00:00Z',
            expiresAt: '2026-12-10T00:00:00Z',
          },
          {
            id: 'cred-old-redeemed-2',
            resetType: 'codex_rate_limits',
            status: 'redeemed',
            grantedAt: '2026-11-02T00:00:00Z',
            expiresAt: '2026-12-11T00:00:00Z',
          },
        ],
      },
      nowMs,
    });
    expect(truncated.status).toBe('unresolved_unknown');

    const malformed = reconcileCodexResetUnknownOutcome({
      targetCreditId: 'cred-target',
      targetExpiresAtMs: nowMs + 60_000,
      verification: {
        isRealtime: true,
        creditsObserved: true,
        availableCount: 2,
        rawCredits: [
          {
            id: 'cred-other-available',
            resetType: 'codex_rate_limits',
            status: 'available',
            grantedAt: '2026-12-01T00:00:00Z',
            expiresAt: '2026-12-06T00:00:00Z',
          },
          {
            id: 'cred-corrupt',
            resetType: 'codex_rate_limits',
            status: 'available',
            grantedAt: '2026-12-01T00:00:00Z',
            expiresAt: 'invalid-date',
          },
        ],
      },
      nowMs,
    });
    expect(malformed.status).toBe('unresolved_unknown');
  });

  it('fails closed as unresolved_unknown when availableCount is 0 and a non-available row lacks an id', () => {
    const result = reconcileCodexResetUnknownOutcome({
      targetCreditId: 'cred-target',
      targetExpiresAtMs: nowMs + 60_000,
      verification: {
        isRealtime: true,
        creditsObserved: true,
        availableCount: 0,
        rawCredits: [
          {
            id: null,
            resetType: 'codex_rate_limits',
            status: 'redeeming',
            grantedAt: '2026-12-01T00:00:00Z',
            expiresAt: '2026-12-06T00:00:00Z',
          },
        ],
      },
      nowMs,
    });
    expect(result.status).toBe('unresolved_unknown');
    expect(isTerminalCodexResetReconciliationStatus(result.status)).toBe(false);
  });
});

describe('resolveCodexResetCreditsObservationCount', () => {
  const creditA = { id: 'A', status: 'available', grantedAt: '', expiresAt: '2026-10-04' };

  it('verifies count resolver matrix with creditsObserved presence', () => {
    // availableCount=2, creditsObserved=false -> count=2
    expect(resolveCodexResetCreditsObservationCount(2, [], false)).toBe(2);

    // availableCount=null, creditsObserved=true, credits=[] -> count=0
    expect(resolveCodexResetCreditsObservationCount(null, [], true)).toBe(0);

    // availableCount=null, creditsObserved=true, credits=[A] -> count=1
    expect(resolveCodexResetCreditsObservationCount(null, [creditA], true)).toBe(1);

    // availableCount=null, creditsObserved=false, normalized credits=[] -> count=null
    expect(resolveCodexResetCreditsObservationCount(null, [], false)).toBeNull();
  });
});

describe('resolveCodexResetCreditsCountEvidenceAtMs and resolveCodexResetCreditsDetailEvidenceAtMs', () => {
  it('prefers resetCreditsCountEvidenceAtMs and falls back to resetCreditsEvidenceAtMs or fetchedAtMs only when count is a finite number', () => {
    // count=2 + resetCreditsCountEvidenceAtMs=100 -> 100
    expect(
      resolveCodexResetCreditsCountEvidenceAtMs({
        rateLimitResetCreditsAvailableCount: 2,
        resetCreditsCountEvidenceAtMs: 100,
        resetCreditsEvidenceAtMs: 50,
      })
    ).toBe(100);

    // count=2 + legacy resetCreditsEvidenceAtMs=90 -> 90
    expect(
      resolveCodexResetCreditsCountEvidenceAtMs({
        rateLimitResetCreditsAvailableCount: 2,
        resetCreditsEvidenceAtMs: 90,
      })
    ).toBe(90);

    // count=2 + fetchedAtMs=80 -> 80
    expect(
      resolveCodexResetCreditsCountEvidenceAtMs({
        rateLimitResetCreditsAvailableCount: 2,
        fetchedAtMs: 80,
      })
    ).toBe(80);

    // count=null + fetchedAtMs=80 -> null
    expect(
      resolveCodexResetCreditsCountEvidenceAtMs({
        rateLimitResetCreditsAvailableCount: null,
        fetchedAtMs: 80,
      })
    ).toBeNull();

    // count=undefined + observedAtMs=80 -> null
    expect(
      resolveCodexResetCreditsCountEvidenceAtMs({
        rateLimitResetCreditsAvailableCount: undefined,
        observedAtMs: 80,
      })
    ).toBeNull();
  });

  it('resolves detail evidence when resetCreditsDetailEvidenceAtMs is present', () => {
    expect(
      resolveCodexResetCreditsDetailEvidenceAtMs({
        resetCreditsDetailEvidenceAtMs: 200,
        rateLimitResetCredits: [{ id: '1', status: 'available', grantedAt: '', expiresAt: '2026-10-01' }],
      })
    ).toBe(200);
  });

  it('falls back to legacy resetCreditsEvidenceAtMs only if credits array has non-empty records (Test 10)', () => {
    // Non-empty credits: fallback allowed
    expect(
      resolveCodexResetCreditsDetailEvidenceAtMs({
        resetCreditsEvidenceAtMs: 150,
        rateLimitResetCredits: [{ id: '1', status: 'available', grantedAt: '', expiresAt: '2026-10-01' }],
      })
    ).toBe(150);

    // Empty credits with count > 0: do NOT treat as fresh detail evidence
    expect(
      resolveCodexResetCreditsDetailEvidenceAtMs({
        rateLimitResetCreditsAvailableCount: 2,
        resetCreditsEvidenceAtMs: 150,
        rateLimitResetCredits: [],
      })
    ).toBeNull();
  });
});

describe('mergeCodexResetCreditsEvidence', () => {
  const creditA = { id: 'A', status: 'available', grantedAt: '', expiresAt: '2026-10-04' };
  const creditB = { id: 'B', status: 'available', grantedAt: '', expiresAt: '2026-10-05' };

  it('Test 2: preserves previous detail when summary count is unchanged', () => {
    const previous = {
      rateLimitResetCreditsAvailableCount: 2,
      rateLimitResetCredits: [creditA, creditB],
      resetCreditsDetailEvidenceAtMs: 1000,
      resetCreditsCountEvidenceAtMs: 1000,
      resetCreditsDetailStale: false,
    };

    const summaryIncoming = {
      rateLimitResetCreditsAvailableCount: 2,
      resetCreditsCountEvidenceAtMs: 2000,
      observedAtMs: 2000,
    };

    const merged = mergeCodexResetCreditsEvidence(previous, summaryIncoming, {
      isFullDetailObservation: false,
    });

    expect(merged.rateLimitResetCreditsAvailableCount).toBe(2);
    expect(merged.resetCreditsCountEvidenceAtMs).toBe(2000);
    expect(merged.rateLimitResetCredits).toEqual([creditA, creditB]);
    expect(merged.resetCreditsDetailEvidenceAtMs).toBe(1000);
    expect(merged.resetCreditsDetailStale).toBe(false);
  });

  it('Test 3: marks detail stale and clears display credits when summary count changes', () => {
    const previous = {
      rateLimitResetCreditsAvailableCount: 2,
      rateLimitResetCredits: [creditA, creditB],
      resetCreditsDetailEvidenceAtMs: 1000,
      resetCreditsCountEvidenceAtMs: 1000,
    };

    const summaryIncoming = {
      rateLimitResetCreditsAvailableCount: 1,
      resetCreditsCountEvidenceAtMs: 2000,
      observedAtMs: 2000,
    };

    const merged = mergeCodexResetCreditsEvidence(previous, summaryIncoming, {
      isFullDetailObservation: false,
    });

    expect(merged.rateLimitResetCreditsAvailableCount).toBe(1);
    expect(merged.resetCreditsCountEvidenceAtMs).toBe(2000);
    expect(merged.rateLimitResetCredits).toEqual([]);
    expect(merged.resetCreditsDetailStale).toBe(true);
    // Detail evidence timestamp is retained as historical metadata without being advanced
    expect(merged.resetCreditsDetailEvidenceAtMs).toBe(1000);
  });

  it('Test 4: preserves verified detail when a summary-only refresh reports zero', () => {
    const previous = {
      rateLimitResetCreditsAvailableCount: 2,
      rateLimitResetCredits: [creditA, creditB],
      resetCreditsDetailEvidenceAtMs: 1000,
      resetCreditsCountEvidenceAtMs: 1000,
      resetCreditsEvidenceAtMs: 1000,
    };

    const summaryIncoming = {
      rateLimitResetCreditsAvailableCount: 0,
      resetCreditsCountEvidenceAtMs: 2000,
      observedAtMs: 2000,
    };

    const merged = mergeCodexResetCreditsEvidence(previous, summaryIncoming, {
      isFullDetailObservation: false,
    });

    expect(merged.rateLimitResetCreditsAvailableCount).toBe(2);
    expect(merged.resetCreditsCountEvidenceAtMs).toBe(1000);
    expect(merged.rateLimitResetCredits).toEqual([creditA, creditB]);
    expect(merged.resetCreditsDetailEvidenceAtMs).toBe(1000);
    expect(merged.resetCreditsDetailStale).toBe(true);
    expect(merged.resetCreditsEvidenceAtMs).toBe(2000);
  });

  it('Test 5: updates both count and detail timestamps on successful full detail observation', () => {
    const incoming = {
      rateLimitResetCreditsAvailableCount: 2,
      rateLimitResetCredits: [creditA, creditB],
      resetCreditsCountEvidenceAtMs: 3000,
      resetCreditsDetailEvidenceAtMs: 3000,
      observedAtMs: 3000,
    };

    const merged = mergeCodexResetCreditsEvidence(undefined, incoming, {
      isFullDetailObservation: true,
    });

    expect(merged.rateLimitResetCreditsAvailableCount).toBe(2);
    expect(merged.rateLimitResetCredits).toEqual([creditA, creditB]);
    expect(merged.resetCreditsCountEvidenceAtMs).toBe(3000);
    expect(merged.resetCreditsDetailEvidenceAtMs).toBe(3000);
    expect(merged.resetCreditsDetailStale).toBe(false);
  });

  it('resolves count from credits length when availableCount is missing in full detail observation', () => {
    const previous = {
      rateLimitResetCreditsAvailableCount: 2,
      rateLimitResetCredits: [creditA, creditB],
      resetCreditsDetailEvidenceAtMs: 1000,
      resetCreditsCountEvidenceAtMs: 1000,
      resetCreditsDetailStale: false,
    };

    const detailIncoming = {
      rateLimitResetCreditsAvailableCount: null,
      rateLimitResetCredits: [creditA],
      resetCreditsDetailEvidenceAtMs: 2500,
      observedAtMs: 2500,
    };

    const merged = mergeCodexResetCreditsEvidence(previous, detailIncoming, {
      isFullDetailObservation: true,
    });

    expect(merged.rateLimitResetCreditsAvailableCount).toBe(1);
    expect(merged.rateLimitResetCredits).toEqual([creditA]);
    expect(merged.resetCreditsCountEvidenceAtMs).toBe(2500);
    expect(merged.resetCreditsDetailEvidenceAtMs).toBe(2500);
    expect(merged.resetCreditsDetailStale).toBe(false);
  });

  it('Test A: full detail explicit zero dominates conflicting records and clears credits to empty', () => {
    const incoming = {
      rateLimitResetCreditsAvailableCount: 0,
      rateLimitResetCredits: [creditA],
      resetCreditsCountEvidenceAtMs: 2000,
      resetCreditsDetailEvidenceAtMs: 2000,
      observedAtMs: 2000,
    };

    const merged = mergeCodexResetCreditsEvidence(undefined, incoming, {
      isFullDetailObservation: true,
    });

    expect(merged.rateLimitResetCreditsAvailableCount).toBe(0);
    expect(merged.rateLimitResetCredits).toEqual([]);
    expect(merged.rateLimitResetCreditsError).toBeNull();
    expect(merged.resetCreditsCountEvidenceAtMs).toBe(2000);
    expect(merged.resetCreditsDetailEvidenceAtMs).toBe(2000);
    expect(merged.resetCreditsDetailStale).toBe(false);
  });

  it('Test B: positive mismatch between available count and credits length remains allowed', () => {
    const incoming = {
      rateLimitResetCreditsAvailableCount: 5,
      rateLimitResetCredits: [creditA],
      resetCreditsCountEvidenceAtMs: 2000,
      resetCreditsDetailEvidenceAtMs: 2000,
      observedAtMs: 2000,
    };

    const merged = mergeCodexResetCreditsEvidence(undefined, incoming, {
      isFullDetailObservation: true,
    });

    expect(merged.rateLimitResetCreditsAvailableCount).toBe(5);
    expect(merged.rateLimitResetCredits).toEqual([creditA]);
    expect(merged.resetCreditsCountEvidenceAtMs).toBe(2000);
    expect(merged.resetCreditsDetailEvidenceAtMs).toBe(2000);
    expect(merged.resetCreditsDetailStale).toBe(false);
  });

  it('Test C: inferred zero from explicit empty credits preserves fresh detail evidence and count 0', () => {
    const incoming = {
      rateLimitResetCreditsAvailableCount: null,
      rateLimitResetCredits: [],
      resetCreditsCountEvidenceAtMs: 2000,
      resetCreditsDetailEvidenceAtMs: 2000,
      observedAtMs: 2000,
    };

    const merged = mergeCodexResetCreditsEvidence(undefined, incoming, {
      isFullDetailObservation: true,
    });

    expect(merged.rateLimitResetCreditsAvailableCount).toBe(0);
    expect(merged.rateLimitResetCredits).toEqual([]);
    expect(merged.resetCreditsCountEvidenceAtMs).toBe(2000);
    expect(merged.resetCreditsDetailEvidenceAtMs).toBe(2000);
    expect(merged.resetCreditsDetailStale).toBe(false);
  });

  it('Test 6: preserves trusted detail and records error when detail fetch fails and count is unchanged', () => {
    const previous = {
      rateLimitResetCreditsAvailableCount: 2,
      rateLimitResetCredits: [creditA, creditB],
      resetCreditsDetailEvidenceAtMs: 1000,
      resetCreditsCountEvidenceAtMs: 1000,
      resetCreditsDetailStale: false,
    };

    const incoming = {
      rateLimitResetCreditsAvailableCount: 2,
      rateLimitResetCredits: [],
      rateLimitResetCreditsError: 'Rate limit endpoint timeout',
      resetCreditsCountEvidenceAtMs: 2000,
      observedAtMs: 2000,
    };

    const merged = mergeCodexResetCreditsEvidence(previous, incoming, {
      isFullDetailObservation: false,
    });

    expect(merged.rateLimitResetCreditsAvailableCount).toBe(2);
    expect(merged.rateLimitResetCredits).toEqual([creditA, creditB]);
    expect(merged.resetCreditsDetailEvidenceAtMs).toBe(1000);
    expect(merged.rateLimitResetCreditsError).toBe('Rate limit endpoint timeout');
    expect(merged.resetCreditsDetailStale).toBe(true);
  });

  it('preserves a previous positive count when a summary-only refresh reports zero', () => {
    const previous = {
      rateLimitResetCreditsAvailableCount: 2,
      rateLimitResetCredits: [],
      resetCreditsCountEvidenceAtMs: 1000,
      resetCreditsDetailEvidenceAtMs: null,
      resetCreditsDetailStale: true,
    };
    const incoming = {
      rateLimitResetCreditsAvailableCount: 0,
      resetCreditsCountEvidenceAtMs: 2000,
      observedAtMs: 2000,
    };
    const merged = mergeCodexResetCreditsEvidence(previous, incoming, {
      isFullDetailObservation: false,
    });
    expect(merged.rateLimitResetCreditsAvailableCount).toBe(2);
    expect(merged.resetCreditsCountEvidenceAtMs).toBe(1000);
    expect(merged.rateLimitResetCredits).toEqual([]);
    expect(merged.resetCreditsDetailStale).toBe(true);
  });

  it('keeps a previous positive count when the dedicated detail request fails and summary reports zero', () => {
    const previous = {
      rateLimitResetCreditsAvailableCount: 2,
      rateLimitResetCredits: [],
      resetCreditsCountEvidenceAtMs: 1000,
      resetCreditsDetailEvidenceAtMs: null,
      resetCreditsDetailStale: true,
    };
    const incoming = {
      rateLimitResetCreditsAvailableCount: 0,
      rateLimitResetCredits: [],
      rateLimitResetCreditsError: 'Rate limit endpoint timeout',
      resetCreditsCountEvidenceAtMs: 2000,
      observedAtMs: 2000,
    };
    const merged = mergeCodexResetCreditsEvidence(previous, incoming, {
      isFullDetailObservation: false,
    });
    expect(merged.rateLimitResetCreditsAvailableCount).toBe(2);
    expect(merged.resetCreditsCountEvidenceAtMs).toBe(1000);
    expect(merged.rateLimitResetCredits).toEqual([]);
    expect(merged.rateLimitResetCreditsError).toBe('Rate limit endpoint timeout');
    expect(merged.resetCreditsDetailStale).toBe(true);
  });

  it('allows an unverified count-only zero to settle when there is no trusted positive evidence', () => {
    const merged = mergeCodexResetCreditsEvidence(
      { rateLimitResetCreditsAvailableCount: null, rateLimitResetCredits: [] },
      {
        rateLimitResetCreditsAvailableCount: 0,
        resetCreditsCountEvidenceAtMs: 2000,
        observedAtMs: 2000,
      },
      { isFullDetailObservation: false }
    );
    expect(merged.rateLimitResetCreditsAvailableCount).toBe(0);
    expect(merged.rateLimitResetCredits).toEqual([]);
    expect(merged.resetCreditsCountEvidenceAtMs).toBe(2000);
    expect(merged.resetCreditsDetailEvidenceAtMs).toBeNull();
    expect(merged.resetCreditsDetailStale).toBe(false);
  });
});

describe('shouldAutoFetchCodexResetCreditDetails (Test 12)', () => {
  const now = 10_000_000;
  const fourMinutesAgo = now - 4 * 60 * 1000;
  const sixMinutesAgo = now - 6 * 60 * 1000;

  it('returns false when count is unknown or null', () => {
    expect(shouldAutoFetchCodexResetCreditDetails(undefined, now)).toBe(false);
    expect(shouldAutoFetchCodexResetCreditDetails({ rateLimitResetCreditsAvailableCount: null }, now)).toBe(false);
  });

  it('returns false when count is 0', () => {
    expect(shouldAutoFetchCodexResetCreditDetails({ rateLimitResetCreditsAvailableCount: 0 }, now)).toBe(false);
  });

  it('returns true when count > 0 and no detail evidence exists', () => {
    expect(
      shouldAutoFetchCodexResetCreditDetails(
        {
          rateLimitResetCreditsAvailableCount: 2,
          rateLimitResetCredits: [],
          resetCreditsDetailEvidenceAtMs: null,
        },
        now
      )
    ).toBe(true);
  });

  it('returns true when count > 0 and detail is marked stale', () => {
    expect(
      shouldAutoFetchCodexResetCreditDetails(
        {
          rateLimitResetCreditsAvailableCount: 2,
          resetCreditsDetailStale: true,
          resetCreditsDetailEvidenceAtMs: fourMinutesAgo,
        },
        now
      )
    ).toBe(true);
  });

  it('returns false when count > 0 and detail evidence is within 5 minutes TTL', () => {
    expect(
      shouldAutoFetchCodexResetCreditDetails(
        {
          rateLimitResetCreditsAvailableCount: 2,
          resetCreditsDetailStale: false,
          resetCreditsDetailEvidenceAtMs: fourMinutesAgo,
        },
        now
      )
    ).toBe(false);
  });

  it('returns true when count > 0 and detail evidence exceeds 5 minutes TTL', () => {
    expect(
      shouldAutoFetchCodexResetCreditDetails(
        {
          rateLimitResetCreditsAvailableCount: 2,
          resetCreditsDetailStale: false,
          resetCreditsDetailEvidenceAtMs: sixMinutesAgo,
        },
        now
      )
    ).toBe(true);
  });
});

describe('buildCodexResetCreditAutoFetchSignature', () => {
  it('generates consistent signature based on selectionKey, count, timestamps, and stale flag', () => {
    const sig1 = buildCodexResetCreditAutoFetchSignature('key-1', {
      rateLimitResetCreditsAvailableCount: 2,
      resetCreditsCountEvidenceAtMs: 1000,
      resetCreditsDetailEvidenceAtMs: 1000,
      resetCreditsDetailStale: false,
    });
    const sig2 = buildCodexResetCreditAutoFetchSignature('key-1', {
      rateLimitResetCreditsAvailableCount: 2,
      resetCreditsCountEvidenceAtMs: 1000,
      resetCreditsDetailEvidenceAtMs: 1000,
      resetCreditsDetailStale: false,
    });
    const sig3 = buildCodexResetCreditAutoFetchSignature('key-1', {
      rateLimitResetCreditsAvailableCount: 1,
      resetCreditsCountEvidenceAtMs: 2000,
      resetCreditsDetailEvidenceAtMs: 1000,
      resetCreditsDetailStale: true,
    });

    expect(sig1).toBe(sig2);
    expect(sig1).not.toBe(sig3);
  });
});
