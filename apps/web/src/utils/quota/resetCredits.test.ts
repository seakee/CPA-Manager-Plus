import { describe, expect, it } from 'vitest';
import {
  compareConsumableCodexResetCredits,
  formatCodexResetCreditShortId,
  hasCodexResetCreditsAccountMismatch,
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

    expect(result).toEqual({
      availableCount: 2,
      creditsObserved: true,
      invalidPayload: false,
      payloadAccountId: null,
      credits: [
        {
          id: '123',
          resetType: 'codex_rate_limits',
          status: 'available',
          grantedAt: '2026-06-01T00:00:00Z',
          expiresAt: '2026-06-30T00:00:00Z',
        },
      ],
      rawCredits: [
        {
          id: '123',
          resetType: 'codex_rate_limits',
          status: 'available',
          grantedAt: '2026-06-01T00:00:00Z',
          expiresAt: '2026-06-30T00:00:00Z',
          redeemStartedAt: null,
          redeemedAt: null,
          title: null,
          description: null,
          accountId: null,
        },
        {
          id: 'used-credit',
          resetType: 'codex_rate_limits',
          status: 'used',
          grantedAt: null,
          expiresAt: '2026-06-30T00:00:00Z',
          redeemStartedAt: null,
          redeemedAt: null,
          title: null,
          description: null,
          accountId: null,
        },
        {
          id: 'other-credit',
          resetType: 'other',
          status: 'available',
          grantedAt: null,
          expiresAt: '2026-06-30T00:00:00Z',
          redeemStartedAt: null,
          redeemedAt: null,
          title: null,
          description: null,
          accountId: null,
        },
      ],
    });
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

  it('rejects empty id, invalid expires_at, invalid granted_at while preserving metadata & payloadAccountId', () => {
    const result = normalizeCodexResetCreditsPayload({
      account_id: 'acct-1',
      available_count: 3,
      total_earned_count: 5,
      credits: [
        {
          id: '  ',
          reset_type: 'codex_rate_limits',
          status: 'available',
          expires_at: '2026-06-30T00:00:00Z',
        },
        {
          id: 'bad-exp',
          reset_type: 'codex_rate_limits',
          status: 'available',
          expires_at: 'not-a-date',
        },
        {
          id: 'bad-grant',
          reset_type: 'codex_rate_limits',
          status: 'available',
          granted_at: 'garbage',
          expires_at: '2026-06-30T00:00:00Z',
        },
        {
          id: 'cr_ok',
          reset_type: 'codex_rate_limits',
          status: 'available',
          granted_at: '2026-06-01T00:00:00Z',
          expires_at: '2026-06-30T00:00:00Z',
          title: 'Bonus Card',
          description: 'Granted after outage',
          account_id: 'acct-1',
        },
      ],
    });

    expect(result.payloadAccountId).toBe('acct-1');
    expect(result.totalEarnedCount).toBe(5);
    expect(result.rawCredits).toHaveLength(4);
    expect(result.credits).toEqual([
      {
        id: 'cr_ok',
        resetType: 'codex_rate_limits',
        status: 'available',
        grantedAt: '2026-06-01T00:00:00Z',
        expiresAt: '2026-06-30T00:00:00Z',
        title: 'Bonus Card',
        description: 'Granted after outage',
        accountId: 'acct-1',
      },
    ]);
  });

  it('marks invalid payloads', () => {
    expect(normalizeCodexResetCreditsPayload('not-json')).toEqual({
      availableCount: null,
      credits: [],
      rawCredits: [],
      payloadAccountId: null,
      creditsObserved: false,
      invalidPayload: true,
    });

    expect(normalizeCodexResetCreditsPayload({ unknown: true })).toEqual({
      availableCount: null,
      credits: [],
      rawCredits: [],
      payloadAccountId: null,
      creditsObserved: false,
      invalidPayload: true,
    });
  });

  it('Test 1: handles explicit empty credits array as observed detail', () => {
    const result = normalizeCodexResetCreditsPayload({ credits: [] });
    expect(result).toEqual({
      availableCount: null,
      credits: [],
      rawCredits: [],
      payloadAccountId: null,
      creditsObserved: true,
      invalidPayload: false,
    });
  });

  it('Test 2: handles count-only payload without credits array as unobserved detail', () => {
    const result = normalizeCodexResetCreditsPayload({ available_count: 2 });
    expect(result).toEqual({
      availableCount: 2,
      credits: [],
      rawCredits: [],
      payloadAccountId: null,
      creditsObserved: false,
      invalidPayload: false,
    });
  });

  it('Test 3: marks payload with invalid credits type and missing available_count as invalid', () => {
    const result = normalizeCodexResetCreditsPayload({ credits: 'invalid' });
    expect(result).toEqual({
      availableCount: null,
      credits: [],
      rawCredits: [],
      payloadAccountId: null,
      creditsObserved: false,
      invalidPayload: true,
    });
  });

  it('Test 4: marks payload with invalid available_count and missing credits as invalid', () => {
    const result = normalizeCodexResetCreditsPayload({ available_count: 'invalid' });
    expect(result).toEqual({
      availableCount: null,
      credits: [],
      rawCredits: [],
      payloadAccountId: null,
      creditsObserved: false,
      invalidPayload: true,
    });
  });

  it('Test 5: preserves valid available_count even when credits field is malformed', () => {
    const result = normalizeCodexResetCreditsPayload({
      available_count: 2,
      credits: 'invalid',
    });
    expect(result).toEqual({
      availableCount: 2,
      credits: [],
      rawCredits: [],
      payloadAccountId: null,
      creditsObserved: false,
      invalidPayload: false,
    });
  });

  it('Test 6: preserves valid available_count and explicit empty credits array independently', () => {
    const result = normalizeCodexResetCreditsPayload({
      available_count: 2,
      credits: [],
    });
    expect(result).toEqual({
      availableCount: 2,
      credits: [],
      rawCredits: [],
      payloadAccountId: null,
      creditsObserved: true,
      invalidPayload: false,
    });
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

  it('merges intermediate full detail without rolling back newer count evidence', () => {
    const merged = mergeCodexResetCreditsEvidence(
      {
        rateLimitResetCreditsAvailableCount: 2,
        resetCreditsCountSource: 'summary',
        resetCreditsCountEvidenceAtMs: 3000,
        rateLimitResetCredits: [creditA, creditB],
        resetCreditsDetailEvidenceAtMs: 1000,
      },
      {
        rateLimitResetCreditsAvailableCount: 1,
        rateLimitResetCredits: [creditA],
        resetCreditsCountEvidenceAtMs: 2000,
        resetCreditsDetailEvidenceAtMs: 2000,
      }
    );
    expect(merged).toMatchObject({
      rateLimitResetCreditsAvailableCount: 2,
      resetCreditsCountSource: 'summary',
      resetCreditsCountEvidenceAtMs: 3000,
      rateLimitResetCredits: [creditA],
      resetCreditsDetailEvidenceAtMs: 2000,
      resetCreditsDetailStale: true,
    });
  });

  it.each(['summary', 'dedicated'] as const)('rejects older %s count-only zero', (source) => {
    const merged = mergeCodexResetCreditsEvidence(
      {
        rateLimitResetCreditsAvailableCount: 2,
        resetCreditsCountEvidenceAtMs: 3000,
        rateLimitResetCredits: [creditA, creditB],
        resetCreditsDetailEvidenceAtMs: 1000,
      },
      {
        resetCreditsCountSource: source,
        rateLimitResetCreditsAvailableCount: 0,
        resetCreditsCountEvidenceAtMs: 2000,
      },
      { isFullDetailObservation: false }
    );
    expect(merged.rateLimitResetCreditsAvailableCount).toBe(2);
    expect(merged.resetCreditsCountEvidenceAtMs).toBe(3000);
    expect(merged.rateLimitResetCredits).toEqual([creditA, creditB]);
    expect(merged.resetCreditsDetailEvidenceAtMs).toBe(1000);
  });

  it('updates newer count while preserving newer independent detail', () => {
    const merged = mergeCodexResetCreditsEvidence(
      {
        rateLimitResetCreditsAvailableCount: 2,
        resetCreditsCountEvidenceAtMs: 1000,
        rateLimitResetCredits: [creditA, creditB],
        resetCreditsDetailEvidenceAtMs: 3000,
      },
      {
        rateLimitResetCreditsAvailableCount: 1,
        rateLimitResetCredits: [creditA],
        resetCreditsCountEvidenceAtMs: 2000,
        resetCreditsDetailEvidenceAtMs: 2000,
      }
    );
    expect(merged.rateLimitResetCreditsAvailableCount).toBe(1);
    expect(merged.resetCreditsCountEvidenceAtMs).toBe(2000);
    expect(merged.rateLimitResetCredits).toEqual([creditA, creditB]);
    expect(merged.resetCreditsDetailEvidenceAtMs).toBe(3000);
    expect(merged.resetCreditsDetailStale).toBe(true);
  });

  it('keeps an older positive detail observation independent of a newer zero count', () => {
    const merged = mergeCodexResetCreditsEvidence({
      rateLimitResetCreditsAvailableCount: 0,
      resetCreditsCountSource: 'dedicated',
      resetCreditsCountEvidenceAtMs: 3000,
      rateLimitResetCredits: [],
      resetCreditsDetailEvidenceAtMs: 1000,
    }, {
      rateLimitResetCreditsAvailableCount: 1,
      rateLimitResetCredits: [creditA],
      resetCreditsCountEvidenceAtMs: 2000,
      resetCreditsDetailEvidenceAtMs: 2000,
    });
    expect(merged.rateLimitResetCreditsAvailableCount).toBe(0);
    expect(merged.resetCreditsCountEvidenceAtMs).toBe(3000);
    expect(merged.rateLimitResetCredits).toEqual([creditA]);
    expect(merged.resetCreditsDetailEvidenceAtMs).toBe(2000);
    expect(merged.resetCreditsDetailStale).toBe(true);
  });

  it.each([false, true])(
    'uses explicit count authority at equal time regardless of detail=%s',
    (full) => {
      const merged = mergeCodexResetCreditsEvidence(
        {
          rateLimitResetCreditsAvailableCount: 2,
          resetCreditsCountSource: 'dedicated',
          resetCreditsCountEvidenceAtMs: 3000,
          rateLimitResetCredits: [creditA, creditB],
          resetCreditsDetailEvidenceAtMs: 1000,
        },
        {
          resetCreditsCountSource: 'summary',
          rateLimitResetCreditsAvailableCount: 1,
          rateLimitResetCredits: [creditA],
          resetCreditsCountEvidenceAtMs: 3000,
          resetCreditsDetailEvidenceAtMs: full ? 2000 : null,
        },
        { isFullDetailObservation: full }
      );
      expect(merged.rateLimitResetCreditsAvailableCount).toBe(2);
      expect(merged.resetCreditsCountSource).toBe('dedicated');
      expect(merged.resetCreditsCountEvidenceAtMs).toBe(3000);
    }
  );

  it('allows dedicated count authority to win a summary tie without inventing detail', () => {
    const merged = mergeCodexResetCreditsEvidence(
      {
        rateLimitResetCreditsAvailableCount: 2,
        resetCreditsCountSource: 'summary',
        resetCreditsCountEvidenceAtMs: 3000,
      },
      {
        rateLimitResetCreditsAvailableCount: 0,
        resetCreditsCountSource: 'dedicated',
        resetCreditsCountEvidenceAtMs: 3000,
      },
      { isFullDetailObservation: false }
    );
    expect(merged.rateLimitResetCreditsAvailableCount).toBe(0);
    expect(merged.resetCreditsCountSource).toBe('dedicated');
    expect(merged.resetCreditsDetailEvidenceAtMs).toBeNull();
  });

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

describe('parseCodexResetCreditTimestampMs & formatCodexResetCreditShortId', () => {
  it('parses strict ISO-8601/RFC3339 strings including nanosecond precision and rejects invalid dates', () => {
    expect(parseCodexResetCreditTimestampMs('2026-06-30T12:30:45.123456789Z')).toBe(
      Date.parse('2026-06-30T12:30:45.123Z')
    );
    expect(parseCodexResetCreditTimestampMs('2026-10-04')).toBe(Date.parse('2026-10-04'));
    expect(parseCodexResetCreditTimestampMs('2026-02-30T00:00:00Z')).toBeNull();
    expect(parseCodexResetCreditTimestampMs('not-a-date')).toBeNull();
    expect(parseCodexResetCreditTimestampMs('12345')).toBeNull();
    expect(parseCodexResetCreditTimestampMs('')).toBeNull();
    expect(parseCodexResetCreditTimestampMs(null)).toBeNull();
    expect(parseCodexResetCreditTimestampMs('2026-06-30T12:00:00')).toBeNull();
    expect(parseCodexResetCreditTimestampMs('2026-06-30 12:00:00')).toBeNull();
    expect(parseCodexResetCreditTimestampMs('2026-06-30T12:00:00+25:00')).toBeNull();
    expect(parseCodexResetCreditTimestampMs('+1700000000')).toBeNull();
    expect(parseCodexResetCreditTimestampMs('-1700000000')).toBeNull();
    expect(parseCodexResetCreditTimestampMs('1700000000.5')).toBeNull();
    expect(parseCodexResetCreditTimestampMs('2026-10-04')).toBe(Date.UTC(2026, 9, 4));
    expect(parseCodexResetCreditTimestampMs('2026-06-30 12:00:00+0800')).toBe(
      Date.parse('2026-06-30T12:00:00+08:00')
    );
  });

  it('formats short IDs cleanly', () => {
    expect(formatCodexResetCreditShortId('')).toBe('-');
    expect(formatCodexResetCreditShortId('cr_short_123')).toBe('cr_short_123');
    expect(formatCodexResetCreditShortId('cr_abcdef1234567890')).toBe('cr_abc…7890');
  });
});

describe('compareConsumableCodexResetCredits & selectCodexResetCreditForConsumption', () => {
  const nowMs = Date.parse('2026-06-15T00:00:00Z');

  it('sorts deterministically by expiresAt ASC -> grantedAt ASC (missing last) -> code-point id ASC', () => {
    const sorted = [
      { id: 'cr_b', expiresAtMs: 2000, grantedAtMs: 100 },
      { id: 'cr_A', expiresAtMs: 2000, grantedAtMs: 100 },
      { id: 'cr_missing_grant', expiresAtMs: 2000, grantedAtMs: null },
      { id: 'cr_early_grant', expiresAtMs: 2000, grantedAtMs: 50 },
      { id: 'cr_soonest', expiresAtMs: 1000, grantedAtMs: 999 },
    ].sort(compareConsumableCodexResetCredits);

    // Uppercase 'A' (65) precedes lowercase 'b' (98) in strict code-point order.
    expect(sorted.map((item) => item.id)).toEqual([
      'cr_soonest',
      'cr_early_grant',
      'cr_A',
      'cr_b',
      'cr_missing_grant',
    ]);
  });

  it('fails closed when observation is not realtime or count-only without details', () => {
    const nonRealtime = selectCodexResetCreditForConsumption({
      isRealtime: false,
      creditsObserved: true,
      availableCount: 1,
      credits: [
        {
          id: 'cr_1',
          resetType: 'codex_rate_limits',
          status: 'available',
          grantedAt: '2026-06-01T00:00:00Z',
          expiresAt: '2026-06-30T00:00:00Z',
        },
      ],
      nowMs,
    });
    expect(nonRealtime.ok).toBe(false);
    expect(nonRealtime.reason).toBe('not_realtime');

    const countOnly = selectCodexResetCreditForConsumption({
      isRealtime: true,
      creditsObserved: false,
      availableCount: 2,
      credits: [],
      nowMs,
    });
    expect(countOnly.ok).toBe(false);
    expect(countOnly.reason).toBe('count_only_no_details');
  });

  it('fails closed on payload or credit account mismatch', () => {
    const payloadMismatch = selectCodexResetCreditForConsumption({
      isRealtime: true,
      creditsObserved: true,
      availableCount: 1,
      payloadAccountId: 'acct-other',
      expectedAccountId: 'acct-target',
      credits: [
        {
          id: 'cr_1',
          resetType: 'codex_rate_limits',
          status: 'available',
          grantedAt: '2026-06-01T00:00:00Z',
          expiresAt: '2026-06-30T00:00:00Z',
        },
      ],
      nowMs,
    });
    expect(payloadMismatch.ok).toBe(false);
    expect(payloadMismatch.reason).toBe('account_mismatch');

    const creditMismatch = selectCodexResetCreditForConsumption({
      isRealtime: true,
      creditsObserved: true,
      availableCount: 1,
      expectedAccountId: 'acct-target',
      rawCredits: [
        {
          id: 'cr_foreign',
          resetType: 'codex_rate_limits',
          status: 'available',
          grantedAt: '2026-06-01T00:00:00Z',
          expiresAt: '2026-06-30T00:00:00Z',
          redeemStartedAt: null,
          redeemedAt: null,
          title: null,
          description: null,
          accountId: 'acct-other',
        },
      ],
      nowMs,
    });
    expect(creditMismatch.ok).toBe(false);
    expect(creditMismatch.reason).toBe('account_mismatch');
  });

  it('fails closed on all expired credits, empty ids, invalid timestamps, or conflicting duplicate ids', () => {
    const allExpired = selectCodexResetCreditForConsumption({
      isRealtime: true,
      creditsObserved: true,
      availableCount: 1,
      rawCredits: [
        {
          id: 'cr_expired',
          resetType: 'codex_rate_limits',
          status: 'available',
          grantedAt: '2026-05-01T00:00:00Z',
          expiresAt: '2026-06-14T23:59:59Z',
          redeemStartedAt: null,
          redeemedAt: null,
          title: null,
          description: null,
          accountId: null,
        },
      ],
      nowMs,
    });
    expect(allExpired.ok).toBe(false);
    expect(allExpired.reason).toBe('all_credits_expired');

    const conflictingDuplicate = selectCodexResetCreditForConsumption({
      isRealtime: true,
      creditsObserved: true,
      availableCount: 2,
      rawCredits: [
        {
          id: 'cr_dup',
          resetType: 'codex_rate_limits',
          status: 'available',
          grantedAt: '2026-06-01T00:00:00Z',
          expiresAt: '2026-06-20T00:00:00Z',
          redeemStartedAt: null,
          redeemedAt: null,
          title: null,
          description: null,
          accountId: null,
        },
        {
          id: 'cr_dup',
          resetType: 'codex_rate_limits',
          status: 'available',
          grantedAt: '2026-06-01T00:00:00Z',
          expiresAt: '2026-06-25T00:00:00Z',
          redeemStartedAt: null,
          redeemedAt: null,
          title: null,
          description: null,
          accountId: null,
        },
      ],
      nowMs,
    });
    expect(conflictingDuplicate.ok).toBe(false);
    expect(conflictingDuplicate.reason).toBe('invalid_credit_payload');
  });

  it('supports preferredCreditId pre-selection, fallback notice flag, and strict requiredCreditId fail-closed', () => {
    const rawCredits = [
      {
        id: 'cr_late',
        resetType: 'codex_rate_limits',
        status: 'available',
        grantedAt: '2026-06-02T00:00:00Z',
        expiresAt: '2026-07-10T00:00:00Z',
        redeemStartedAt: null,
        redeemedAt: null,
        title: 'Later',
        description: null,
        accountId: 'acct-1',
      },
      {
        id: 'cr_early',
        resetType: 'codex_rate_limits',
        status: 'available',
        grantedAt: '2026-06-01T00:00:00Z',
        expiresAt: '2026-06-20T00:00:00Z',
        redeemStartedAt: null,
        redeemedAt: null,
        title: 'Earliest',
        description: null,
        accountId: 'acct-1',
      },
    ];

    const preferredHit = selectCodexResetCreditForConsumption({
      isRealtime: true,
      creditsObserved: true,
      availableCount: 3,
      rawCredits,
      expectedAccountId: 'acct-1',
      preferredCreditId: 'cr_late',
      nowMs,
    });
    expect(preferredHit.ok).toBe(true);
    expect(preferredHit.selectedCredit?.id).toBe('cr_late');
    expect(preferredHit.selectionMode).toBe('manual');
    expect(preferredHit.selectedWasEarliest).toBe(false);
    expect(preferredHit.requestedCreditFound).toBe(true);
    expect(preferredHit.isListTruncated).toBe(true);

    // v1 automatic FEFO (allowIncompleteList: false) fails closed on truncated list.
    const automaticTruncated = selectCodexResetCreditForConsumption({
      isRealtime: true,
      creditsObserved: true,
      availableCount: 3,
      rawCredits,
      expectedAccountId: 'acct-1',
      allowIncompleteList: false,
      nowMs,
    });
    expect(automaticTruncated.ok).toBe(false);
    expect(automaticTruncated.reason).toBe('incomplete_credit_details');
    expect(automaticTruncated.isListTruncated).toBe(true);

    // v2 manual selection (allowIncompleteList: true) permits observed-only selection and discloses truncation.
    const manualTruncated = selectCodexResetCreditForConsumption({
      isRealtime: true,
      creditsObserved: true,
      availableCount: 3,
      rawCredits,
      expectedAccountId: 'acct-1',
      allowIncompleteList: true,
      nowMs,
    });
    expect(manualTruncated.ok).toBe(true);
    expect(manualTruncated.isListTruncated).toBe(true);
    expect(manualTruncated.selectedCredit?.id).toBe('cr_early');
    const preferredMissing = selectCodexResetCreditForConsumption({
      isRealtime: true,
      creditsObserved: true,
      availableCount: 2,
      rawCredits,
      expectedAccountId: 'acct-1',
      preferredCreditId: 'cr_gone',
      nowMs,
    });
    expect(preferredMissing.ok).toBe(true);
    expect(preferredMissing.selectedCredit?.id).toBe('cr_early');
    expect(preferredMissing.requestedCreditFound).toBe(false);

    const requiredMissing = selectCodexResetCreditForConsumption({
      isRealtime: true,
      creditsObserved: true,
      availableCount: 2,
      rawCredits,
      expectedAccountId: 'acct-1',
      requiredCreditId: 'cr_gone',
      nowMs,
    });
    expect(requiredMissing.ok).toBe(false);
    expect(requiredMissing.reason).toBe('selected_credit_unavailable');
    expect(requiredMissing.selectedCredit).toBeNull();
    expect(requiredMissing.candidates.map((c) => c.id)).toEqual(['cr_early', 'cr_late']);
  });
});

describe('reconcileCodexResetUnknownOutcome', () => {
  const nowMs = Date.parse('2026-06-15T00:00:00Z');

  it('classifies still_available_unverified, target_redeeming, target_redeemed, target_expired, target_no_longer_available, and unresolved_unknown', () => {
    const stillAvailable = reconcileCodexResetUnknownOutcome({
      targetCreditId: 'cr_1',
      expectedAccountId: 'acct-1',
      nowMs,
      liveResult: {
        availableCount: 1,
        creditsObserved: true,
        isRealtime: true,
        error: null,
        payloadAccountId: 'acct-1',
        credits: [
          {
            id: 'cr_1',
            resetType: 'codex_rate_limits',
            status: 'available',
            grantedAt: '2026-06-01T00:00:00Z',
            expiresAt: '2026-06-30T00:00:00Z',
          },
        ],
        rawCredits: [
          {
            id: 'cr_1',
            resetType: 'codex_rate_limits',
            status: 'available',
            grantedAt: '2026-06-01T00:00:00Z',
            expiresAt: '2026-06-30T00:00:00Z',
            redeemStartedAt: null,
            redeemedAt: null,
            title: null,
            description: null,
            accountId: 'acct-1',
          },
        ],
      },
    });
    expect(stillAvailable.status).toBe('still_available_unverified');
    expect(stillAvailable.isTerminal).toBe(false);

    const redeeming = reconcileCodexResetUnknownOutcome({
      targetCreditId: 'cr_1',
      expectedAccountId: 'acct-1',
      nowMs,
      liveResult: {
        availableCount: 0,
        creditsObserved: true,
        isRealtime: true,
        error: null,
        credits: [],
        rawCredits: [
          {
            id: 'cr_1',
            resetType: 'codex_rate_limits',
            status: 'redeeming',
            grantedAt: '2026-06-01T00:00:00Z',
            expiresAt: '2026-06-30T00:00:00Z',
            redeemStartedAt: '2026-06-15T00:00:00Z',
            redeemedAt: null,
            title: null,
            description: null,
            accountId: 'acct-1',
          },
        ],
      },
    });
    expect(redeeming.status).toBe('target_redeeming');
    expect(redeeming.isTerminal).toBe(false);

    const redeemed = reconcileCodexResetUnknownOutcome({
      targetCreditId: 'cr_1',
      expectedAccountId: 'acct-1',
      nowMs,
      liveResult: {
        availableCount: 0,
        creditsObserved: true,
        isRealtime: true,
        error: null,
        credits: [],
        rawCredits: [
          {
            id: 'cr_1',
            resetType: 'codex_rate_limits',
            status: 'redeemed',
            grantedAt: '2026-06-01T00:00:00Z',
            expiresAt: '2026-06-30T00:00:00Z',
            redeemStartedAt: '2026-06-15T00:00:00Z',
            redeemedAt: '2026-06-15T00:00:01Z',
            title: null,
            description: null,
            accountId: 'acct-1',
          },
        ],
      },
    });
    expect(redeemed.status).toBe('target_redeemed');
    expect(redeemed.isTerminal).toBe(true);

    const expired = reconcileCodexResetUnknownOutcome({
      targetCreditId: 'cr_1',
      nowMs,
      liveResult: {
        availableCount: 0,
        creditsObserved: true,
        isRealtime: true,
        error: null,
        credits: [],
        rawCredits: [
          {
            id: 'cr_1',
            resetType: 'codex_rate_limits',
            status: 'available',
            grantedAt: '2026-05-01T00:00:00Z',
            expiresAt: '2026-06-14T00:00:00Z',
            redeemStartedAt: null,
            redeemedAt: null,
            title: null,
            description: null,
            accountId: null,
          },
        ],
      },
    });
    expect(expired.status).toBe('target_expired');
    expect(expired.isTerminal).toBe(true);

    const gone = reconcileCodexResetUnknownOutcome({
      targetCreditId: 'cr_1',
      nowMs,
      liveResult: {
        availableCount: 0,
        creditsObserved: true,
        isRealtime: true,
        error: null,
        credits: [],
        rawCredits: [],
      },
    });
    expect(gone.status).toBe('target_no_longer_available');
    expect(gone.isTerminal).toBe(true);

    // Truncated list where target is absent stays unresolved_unknown (fail closed).
    expect(
      reconcileCodexResetUnknownOutcome({
        targetCreditId: 'cr_1',
        nowMs,
        liveResult: {
          availableCount: 2,
          creditsObserved: true,
          isRealtime: true,
          error: null,
          credits: [],
          rawCredits: [],
        },
      }).status
    ).toBe('unresolved_unknown');

    // Fetch error stays unresolved_unknown.
    expect(
      reconcileCodexResetUnknownOutcome({
        targetCreditId: 'cr_1',
        nowMs,
        liveResult: {
          availableCount: null,
          creditsObserved: false,
          isRealtime: false,
          error: 'network down',
          credits: [],
          rawCredits: [],
        },
      }).status
    ).toBe('unresolved_unknown');
  });

  const makeObs = (
    overrides: Partial<{
      id: string | null;
      resetType: string | null;
      status: string | null;
      grantedAt: string | null;
      expiresAt: string | null;
      redeemStartedAt: string | null;
      redeemedAt: string | null;
      title: string | null;
      description: string | null;
      accountId: string | null;
    }> = {}
  ) => ({
    id: 'cr_default',
    resetType: 'codex_rate_limits',
    status: 'available',
    grantedAt: '2026-05-01T00:00:00Z',
    expiresAt: '2026-06-15T00:00:00Z',
    redeemStartedAt: null,
    redeemedAt: null,
    title: null,
    description: null,
    accountId: null,
    ...overrides,
  });

  it('fails closed on cross-status conflicting duplicate IDs, foreign-account items, or malformed available rows even when valid cards also exist', () => {
    const nowMs = Date.parse('2026-06-01T00:00:00Z');

    const crossStatusConflict = selectCodexResetCreditForConsumption({
      isRealtime: true,
      creditsObserved: true,
      availableCount: 2,
      expectedAccountId: 'acct-1',
      nowMs,
      rawCredits: [
        makeObs({
          id: 'cr_dup',
          status: 'redeemed',
          expiresAt: '2026-06-10T00:00:00Z',
        }),
        makeObs({
          id: 'cr_dup',
          status: 'available',
          expiresAt: '2026-06-10T00:00:00Z',
        }),
        makeObs({
          id: 'cr_clean',
          status: 'available',
          expiresAt: '2026-06-15T00:00:00Z',
        }),
      ],
    });
    expect(crossStatusConflict.ok).toBe(false);
    expect(crossStatusConflict.reason).toBe('invalid_credit_payload');

    const mixedAccountMismatch = selectCodexResetCreditForConsumption({
      isRealtime: true,
      creditsObserved: true,
      availableCount: 2,
      expectedAccountId: 'acct-1',
      nowMs,
      rawCredits: [
        makeObs({
          id: 'cr_foreign',
          status: 'redeemed',
          expiresAt: '2026-06-10T00:00:00Z',
          accountId: 'acct-other',
        }),
        makeObs({
          id: 'cr_clean',
          status: 'available',
          expiresAt: '2026-06-15T00:00:00Z',
          accountId: 'acct-1',
        }),
      ],
    });
    expect(mixedAccountMismatch.ok).toBe(false);
    expect(mixedAccountMismatch.reason).toBe('account_mismatch');

    const mixedMalformedRow = selectCodexResetCreditForConsumption({
      isRealtime: true,
      creditsObserved: true,
      availableCount: 2,
      expectedAccountId: 'acct-1',
      nowMs,
      rawCredits: [
        makeObs({
          id: null,
          status: 'available',
          expiresAt: '2026-06-10T00:00:00Z',
        }),
        makeObs({
          id: 'cr_clean',
          status: 'available',
          expiresAt: '2026-06-15T00:00:00Z',
        }),
      ],
    });
    expect(mixedMalformedRow.ok).toBe(false);
    expect(mixedMalformedRow.reason).toBe('invalid_credit_payload');
  });

  it('reconciles malformed/conflicting/mismatched target observations and redeemed-padded truncated lists as unresolved_unknown', () => {
    const nowMs = Date.parse('2026-06-01T00:00:00Z');

    const malformedTarget = reconcileCodexResetUnknownOutcome({
      targetCreditId: 'cr_target',
      expectedAccountId: 'acct-1',
      nowMs,
      liveResult: {
        availableCount: 1,
        creditsObserved: true,
        isRealtime: true,
        payloadAccountId: 'acct-1',
        error: null,
        credits: [],
        rawCredits: [
          makeObs({
            id: 'cr_target',
            status: 'available',
            expiresAt: '2026-06-10T12:00:00',
          }),
        ],
      },
    });
    expect(malformedTarget.status).toBe('unresolved_unknown');

    const conflictingTarget = reconcileCodexResetUnknownOutcome({
      targetCreditId: 'cr_target',
      expectedAccountId: 'acct-1',
      nowMs,
      liveResult: {
        availableCount: 1,
        creditsObserved: true,
        isRealtime: true,
        payloadAccountId: 'acct-1',
        error: null,
        credits: [],
        rawCredits: [
          makeObs({
            id: 'cr_target',
            status: 'available',
            expiresAt: '2026-06-10T00:00:00Z',
          }),
          makeObs({
            id: 'cr_target',
            status: 'redeemed',
            expiresAt: '2026-06-10T00:00:00Z',
          }),
        ],
      },
    });
    expect(conflictingTarget.status).toBe('unresolved_unknown');

    const mismatchedTarget = reconcileCodexResetUnknownOutcome({
      targetCreditId: 'cr_target',
      expectedAccountId: 'acct-1',
      nowMs,
      liveResult: {
        availableCount: 0,
        creditsObserved: true,
        isRealtime: true,
        payloadAccountId: 'acct-1',
        error: null,
        credits: [],
        rawCredits: [
          makeObs({
            id: 'cr_target',
            status: 'redeemed',
            accountId: 'acct-foreign',
          }),
        ],
      },
    });
    expect(mismatchedTarget.status).toBe('unresolved_unknown');

    // availableCount=2 while only 1 valid available card is shown (+2 historical redeemed rows):
    // rawCredits.length === 3 >= 2, yet observed available count is 1 < 2 -> truncated -> unresolved_unknown!
    const redeemedPaddedTruncated = reconcileCodexResetUnknownOutcome({
      targetCreditId: 'cr_target',
      expectedAccountId: 'acct-1',
      nowMs,
      liveResult: {
        availableCount: 2,
        creditsObserved: true,
        isRealtime: true,
        payloadAccountId: 'acct-1',
        error: null,
        credits: [
          {
            id: 'cr_other_avail',
            resetType: 'codex_rate_limits',
            status: 'available',
            grantedAt: '2026-05-01T00:00:00Z',
            expiresAt: '2026-06-20T00:00:00Z',
          },
        ],
        rawCredits: [
          makeObs({
            id: 'cr_other_avail',
            status: 'available',
            expiresAt: '2026-06-20T00:00:00Z',
          }),
          makeObs({
            id: 'cr_hist_1',
            status: 'redeemed',
            redeemedAt: '2026-05-01T00:00:00Z',
          }),
          makeObs({
            id: 'cr_hist_2',
            status: 'redeemed',
            redeemedAt: '2026-05-02T00:00:00Z',
          }),
        ],
      },
    });
    expect(redeemedPaddedTruncated.status).toBe('unresolved_unknown');
  });

  it('scans raw rows directly when target is absent and returns unresolved_unknown for malformed redeeming row even at availableCount 0', () => {
    const nowMs = Date.parse('2026-06-01T00:00:00Z');
    const result = reconcileCodexResetUnknownOutcome({
      targetCreditId: 'cr_target',
      expectedAccountId: 'acct-1',
      nowMs,
      liveResult: {
        availableCount: 0,
        creditsObserved: true,
        isRealtime: true,
        payloadAccountId: 'acct-1',
        error: null,
        credits: [],
        rawCredits: [
          makeObs({
            id: null,
            resetType: 'codex_rate_limits',
            status: 'redeeming',
            redeemStartedAt: '2026-06-01T00:00:00Z',
            expiresAt: '2026-06-10T00:00:00Z',
          }),
        ],
      },
    });
    expect(result.status).toBe('unresolved_unknown');
    expect(result.isTerminal).toBe(false);
  });

  it('detects both top-level payloadAccountId and per-credit accountId mismatches via hasCodexResetCreditsAccountMismatch', () => {
    expect(
      hasCodexResetCreditsAccountMismatch(
        { payloadAccountId: 'acct-other', credits: [], rawCredits: [] },
        'acct-1'
      )
    ).toBe(true);
    expect(
      hasCodexResetCreditsAccountMismatch(
        {
          payloadAccountId: 'acct-1',
          rawCredits: [makeObs({ id: 'cr_1', accountId: 'acct-other' })],
        },
        'acct-1'
      )
    ).toBe(true);
    expect(
      hasCodexResetCreditsAccountMismatch(
        {
          payloadAccountId: 'acct-1',
          rawCredits: [makeObs({ id: 'cr_1', accountId: 'acct-1' })],
        },
        'acct-1'
      )
    ).toBe(false);
  });
});
