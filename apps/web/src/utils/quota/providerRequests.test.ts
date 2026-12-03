import type { TFunction } from 'i18next';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mocks } = vi.hoisted(() => ({
  mocks: {
    getSubscription: vi.fn(),
    request: vi.fn(),
  },
}));

vi.mock('@/services/api/apiCall', () => ({
  apiCallApi: {
    request: mocks.request,
  },
  getApiCallErrorMessage: (result: { statusCode: number; bodyText?: string }) =>
    `${result.statusCode} ${result.bodyText ?? ''}`.trim(),
}));

vi.mock('@/services/api/antigravitySubscription', () => ({
  antigravitySubscriptionApi: {
    get: mocks.getSubscription,
  },
}));

import {
  ANTIGRAVITY_AVAILABLE_MODELS_URLS,
  ANTIGRAVITY_QUOTA_SUMMARY_URLS,
  ANTIGRAVITY_USER_AGENT,
  CLAUDE_PROFILE_URL,
  CLAUDE_USAGE_URL,
  CODEX_RATE_LIMIT_RESET_CREDITS_URL,
  CODEX_REQUEST_HEADERS,
  CODEX_USAGE_URL,
  XAI_BILLING_MONTHLY_URL,
  XAI_BILLING_WEEKLY_URL,
  XAI_CLI_CHAT_PROXY_BASE_URL,
  XAI_GROK_CLIENT_VERSION,
  DEFAULT_XAI_INSPECTION_MODEL,
  DEFAULT_XAI_INSPECTION_PROMPT,
  XAI_INFERENCE_USER_AGENT,
  XAI_OFFICIAL_API_BASE_URL,
  XAI_OFFICIAL_API_ME_URL,
} from './constants';
import { formatQuotaResetTime } from './formatters';
import {
  buildXaiBillingSummary,
  buildCodexQuotaWindows,
  fetchXaiQuota,
  fetchAntigravityQuota,
  fetchClaudeQuota,
  fetchCodexQuota,
  fetchCodexQuotaSummary,
  fetchCodexResetCredits,
  fetchDevinQuota,
  fetchKimiQuota,
  mergeXaiBillingSummaries,
  probeXaiBilling,
  probeXaiInference,
  probeXaiQuota,
} from './providerRequests';
import { XaiProbeError } from './xaiErrors';
import { resolveCodexResetCreditsObservationCount } from './resetCredits';

const t = ((key: string) => key) as TFunction;

const completedXaiInferenceResponse = () => ({
  object: 'response',
  status: 'completed',
  error: null,
  output: [
    {
      type: 'message',
      content: [{ type: 'output_text', text: 'OK' }],
    },
  ],
});

beforeEach(() => {
  mocks.getSubscription.mockReset();
  mocks.getSubscription.mockResolvedValue(null);
  mocks.request.mockReset();
});

describe('buildCodexQuotaWindows', () => {
  it('records progress provenance only for windows with observed usage', () => {
    const windows = buildCodexQuotaWindows(
      {
        rate_limit: {
          primary_window: { used_percent: 50, limit_window_seconds: 18_000 },
          secondary_window: { limit_window_seconds: 604_800 },
        },
      },
      t,
      'plus',
      1_000
    );

    expect(windows.find((window) => window.id === 'five-hour')).toMatchObject({
      usedPercent: 50,
      observedAtMs: 1_000,
      quotaProgressObservedAtMs: 1_000,
    });
    expect(windows.find((window) => window.id === 'weekly')).toMatchObject({
      usedPercent: null,
      observedAtMs: 1_000,
      quotaProgressObservedAtMs: null,
    });
  });
});

describe('fetchCodexQuotaSummary', () => {
  it('fetches only usage summary and does not call rate limit reset credits endpoint', async () => {
    mocks.request.mockResolvedValueOnce({
      statusCode: 200,
      hasStatusCode: true,
      header: {},
      bodyText: '',
      body: {
        plan_type: 'team',
        rate_limit: {
          primary_window: { used_percent: 45, limit_window_seconds: 18_000 },
        },
      },
    });

    const result = await fetchCodexQuotaSummary(
      {
        name: 'codex.json',
        type: 'codex',
        authIndex: 'auth-1',
      },
      t
    );

    expect(mocks.request).toHaveBeenCalledTimes(1);
    expect(mocks.request.mock.calls[0][0].url).toBe(CODEX_USAGE_URL);
    expect(result.planType).toBe('team');
    expect(result.rateLimitResetCreditsAvailableCount).toBeNull();
    expect(result.rateLimitResetCredits).toEqual([]);
    expect(result.rateLimitResetCreditsError).toBeNull();
    expect(result.resetCreditsEvidenceAtMs).toBeNull();
    expect(result.resetCreditsCountEvidenceAtMs).toBeNull();
    expect(result.resetCreditsDetailEvidenceAtMs).toBeNull();
    expect(result.windows).toHaveLength(1);
    expect(result.windows[0].usedPercent).toBe(45);
    expect(result.mainRateLimitHealthy).toBe(true);
    expect(result.mainRateLimitExhausted).toBe(false);
  });

  it.each([
    ['flagged limit', { rate_limit: { limit_reached: true, primary_window: { used_percent: 0 } } }, true],
    ['disallowed', { rateLimit: { allowed: false, primaryWindow: { usedPercent: 0 } } }, true],
    ['exhausted weekly', { rate_limit: { primary_window: { used_percent: 0 }, secondary_window: { used_percent: 100 } } }, true],
    ['missing primary progress', { rate_limit: { allowed: true, secondary_window: { used_percent: 0 } } }, false],
    ['model only', { code_review_rate_limit: { allowed: true, primary_window: { used_percent: 0 } } }, false],
  ] as const)('distinguishes exhausted from unknown main quota for %s', async (_case, body, exhausted) => {
    mocks.request.mockResolvedValueOnce({ statusCode: 200, hasStatusCode: true, header: {}, bodyText: '', body });
    const result = await fetchCodexQuotaSummary({ name: 'codex.json', type: 'codex', authIndex: 'auth-1' }, t);
    expect(result.mainRateLimitHealthy).toBe(false);
    expect(result.mainRateLimitExhausted).toBe(exhausted);
  });

  it('Test 1: records resetCreditsCountEvidenceAtMs from summary and keeps resetCreditsDetailEvidenceAtMs null', async () => {
    mocks.request.mockResolvedValueOnce({
      statusCode: 200,
      hasStatusCode: true,
      header: {},
      bodyText: '',
      body: {
        plan_type: 'plus',
        rate_limit_reset_credits: { available_count: 3 },
        rate_limit: {
          primary_window: { used_percent: 20, limit_window_seconds: 18_000 },
        },
      },
    });

    const result = await fetchCodexQuotaSummary(
      {
        name: 'codex.json',
        type: 'codex',
        authIndex: 'auth-1',
      },
      t
    );

    expect(result.rateLimitResetCreditsAvailableCount).toBe(3);
    expect(result.rateLimitResetCredits).toEqual([]);
    expect(result.resetCreditsCountEvidenceAtMs).toBe(result.observedAtMs);
    expect(result.resetCreditsDetailEvidenceAtMs).toBeNull();
  });
});

describe('fetchCodexResetCredits', () => {
  it('fetches rate limit reset credits successfully and records evidence timestamp', async () => {
    mocks.request.mockResolvedValueOnce({
      statusCode: 200,
      hasStatusCode: true,
      header: {},
      bodyText: '',
      body: {
        available_count: 2,
        credits: [
          {
            id: 'credit-1',
            reset_type: 'codex_rate_limits',
            status: 'available',
            granted_at: '2026-06-01T00:00:00Z',
            expires_at: '2026-06-30T00:00:00Z',
          },
        ],
      },
    });

    const result = await fetchCodexResetCredits(
      {
        name: 'codex.json',
        type: 'codex',
        authIndex: 'auth-1',
        id_token: { account_id: 'acct-1' },
      },
      t
    );

    expect(mocks.request).toHaveBeenCalledTimes(1);
    expect(mocks.request.mock.calls[0][0]).toMatchObject({
      authIndex: 'auth-1',
      method: 'GET',
      url: CODEX_RATE_LIMIT_RESET_CREDITS_URL,
    });
    expect(result.availableCount).toBe(2);
    expect(result.credits).toHaveLength(1);
    expect(result.error).toBeNull();
    expect(result.observedAtMs).toBeTypeOf('number');
    expect(result.resetCreditsEvidenceAtMs).toBeTypeOf('number');
    expect(result.resetCreditsCountEvidenceAtMs).toBeTypeOf('number');
    expect(result.resetCreditsDetailEvidenceAtMs).toBeTypeOf('number');
  });

  it('returns graceful error when reset credit endpoint returns 502', async () => {
    mocks.request.mockResolvedValueOnce({
      statusCode: 502,
      hasStatusCode: true,
      header: {},
      bodyText: 'Bad Gateway',
      body: null,
    });

    const result = await fetchCodexResetCredits(
      {
        name: 'codex.json',
        type: 'codex',
        authIndex: 'auth-1',
      },
      t
    );

    expect(result.availableCount).toBeNull();
    expect(result.credits).toEqual([]);
    expect(result.creditsObserved).toBe(false);
    expect(result.error).toBe('502 Bad Gateway');
    expect(result.resetCreditsEvidenceAtMs).toBeUndefined();
  });

  it('throws error when auth index is missing', async () => {
    await expect(
      fetchCodexResetCredits({ name: 'codex.json', type: 'codex' }, t)
    ).rejects.toThrow('codex_quota.missing_auth_index');
  });

  it('Test 7: count-only detail endpoint returns error=null, creditsObserved=false, count evidence timestamp, detail evidence null', async () => {
    mocks.request.mockResolvedValueOnce({
      statusCode: 200,
      hasStatusCode: true,
      header: {},
      bodyText: '',
      body: {
        available_count: 2,
      },
    });

    const result = await fetchCodexResetCredits(
      {
        name: 'codex.json',
        type: 'codex',
        authIndex: 'auth-1',
      },
      t
    );

    expect(result.error).toBeNull();
    expect(result.availableCount).toBe(2);
    expect(result.creditsObserved).toBe(false);
    expect(result.credits).toEqual([]);
    expect(result.resetCreditsCountEvidenceAtMs).toBeTypeOf('number');
    expect(result.resetCreditsDetailEvidenceAtMs).toBeNull();
    expect(result.resetCreditsEvidenceAtMs).toBeTypeOf('number');
  });

  it('Test 8: malformed credits with valid count is accepted as count-only observation', async () => {
    mocks.request.mockResolvedValueOnce({
      statusCode: 200,
      hasStatusCode: true,
      header: {},
      bodyText: '',
      body: {
        available_count: 2,
        credits: 'bad',
      },
    });

    const result = await fetchCodexResetCredits(
      {
        name: 'codex.json',
        type: 'codex',
        authIndex: 'auth-1',
      },
      t
    );

    expect(result.error).toBeNull();
    expect(result.availableCount).toBe(2);
    expect(result.creditsObserved).toBe(false);
    expect(result.credits).toEqual([]);
    expect(result.resetCreditsCountEvidenceAtMs).toBeTypeOf('number');
    expect(result.resetCreditsDetailEvidenceAtMs).toBeNull();
  });

  it('Test 9: malformed credits without valid count returns invalid payload error and no evidence', async () => {
    mocks.request.mockResolvedValueOnce({
      statusCode: 200,
      hasStatusCode: true,
      header: {},
      bodyText: '',
      body: {
        credits: 'bad',
      },
    });

    const result = await fetchCodexResetCredits(
      {
        name: 'codex.json',
        type: 'codex',
        authIndex: 'auth-1',
      },
      t
    );

    expect(result.error).toBe('codex_quota.reset_credits_invalid_payload');
    expect(result.creditsObserved).toBe(false);
    expect(result.availableCount).toBeNull();
    expect(result.credits).toEqual([]);
    expect(result.resetCreditsCountEvidenceAtMs).toBeUndefined();
    expect(result.resetCreditsDetailEvidenceAtMs).toBeUndefined();
    expect(result.resetCreditsEvidenceAtMs).toBeUndefined();
  });

  it('Test 10: explicit empty credits array provides valid detail evidence and resolves count to 0', async () => {
    mocks.request.mockResolvedValueOnce({
      statusCode: 200,
      hasStatusCode: true,
      header: {},
      bodyText: '',
      body: {
        credits: [],
      },
    });

    const result = await fetchCodexResetCredits(
      {
        name: 'codex.json',
        type: 'codex',
        authIndex: 'auth-1',
      },
      t
    );

    expect(result.error).toBeNull();
    expect(result.creditsObserved).toBe(true);
    expect(result.credits).toEqual([]);
    expect(result.resetCreditsDetailEvidenceAtMs).toBeTypeOf('number');
    expect(result.resetCreditsCountEvidenceAtMs).toBeTypeOf('number');
    const resolvedCount = resolveCodexResetCreditsObservationCount(
      result.availableCount,
      result.credits,
      result.creditsObserved
    );
    expect(resolvedCount).toBe(0);
  });

  it('returns isRealtime, payloadAccountId, and pre-filter rawCredits on live detail response', async () => {
    mocks.request.mockResolvedValueOnce({
      statusCode: 200,
      hasStatusCode: true,
      header: {},
      bodyText: '',
      body: {
        available_count: 1,
        account_id: 'acct-1',
        credits: [
          {
            id: 'cred-1',
            reset_type: 'codex_rate_limits',
            status: 'available',
            granted_at: '2026-12-01T00:00:00Z',
            expires_at: '2026-12-20T00:00:00Z',
          },
          {
            id: 'cred-2',
            reset_type: 'codex_rate_limits',
            status: 'redeemed',
            granted_at: '2026-11-01T00:00:00Z',
            expires_at: '2026-12-10T00:00:00Z',
            redeemed_at: '2026-12-02T00:00:00Z',
          },
        ],
      },
    });

    const result = await fetchCodexResetCredits(
      {
        name: 'codex.json',
        type: 'codex',
        authIndex: 'auth-1',
        id_token: { account_id: 'acct-1' },
      },
      t
    );

    expect(result.error).toBeNull();
    expect(result.isRealtime).toBe(true);
    expect(result.payloadAccountId).toBe('acct-1');
    expect(result.credits).toHaveLength(1);
    expect(result.credits[0]?.id).toBe('cred-1');
    expect(result.rawCredits).toHaveLength(2);
    expect(result.rawCredits?.[1]).toMatchObject({
      id: 'cred-2',
      status: 'redeemed',
      redeemedAt: '2026-12-02T00:00:00Z',
    });
  });

  it('fails closed without issuing HTTP requests when credential has invalid ChatGPT account ID', async () => {
    const result = await fetchCodexResetCredits(
      {
        name: 'codex-conflict.json',
        type: 'codex',
        authIndex: 'auth-1',
        account_id: 'acct-a',
        chatgpt_account_id: 'acct-b',
      },
      t
    );

    expect(mocks.request).not.toHaveBeenCalled();
    expect(result.isRealtime).toBe(false);
    expect(result.creditsObserved).toBe(false);
    expect(result.error).toBe('codex_quota.invalid_account_id');
  });
});

describe('fetchCodexQuota', () => {
  it('fetches reset credit details after usage and prefers detail counts', async () => {
    mocks.request
      .mockResolvedValueOnce({
        statusCode: 200,
        hasStatusCode: true,
        header: {},
        bodyText: '',
        body: {
          plan_type: 'plus',
          subscription_active_until: 1_788_220_799,
          rate_limit_reset_credits: {
            available_count: 1,
          },
          credits: {
            has_credits: true,
            unlimited: false,
            balance: '120',
            overage_limit_reached: false,
            approx_local_messages: 24,
            approx_cloud_messages: 12,
          },
          spend_control: {
            reached: false,
            individual_limit: 200,
          },
        },
      })
      .mockResolvedValueOnce({
        statusCode: 200,
        hasStatusCode: true,
        header: {},
        bodyText: '',
        body: {
          available_count: 2,
          credits: [
            {
              id: 'credit-1',
              reset_type: 'codex_rate_limits',
              status: 'available',
              granted_at: '2026-06-01T00:00:00Z',
              expires_at: '2026-06-30T00:00:00Z',
            },
          ],
        },
      });

    const result = await fetchCodexQuota(
      {
        name: 'codex.json',
        type: 'codex',
        authIndex: ' auth-1 ',
        id_token: { account_id: 'acct-1' },
      },
      t
    );

    expect(mocks.request).toHaveBeenCalledTimes(2);
    expect(mocks.request.mock.calls[0][0]).toMatchObject({
      authIndex: 'auth-1',
      method: 'GET',
      url: CODEX_USAGE_URL,
      header: expect.objectContaining({
        Authorization: 'Bearer $TOKEN$',
        'Chatgpt-Account-Id': 'acct-1',
      }),
    });
    expect(mocks.request.mock.calls[1][0]).toMatchObject({
      authIndex: 'auth-1',
      method: 'GET',
      url: CODEX_RATE_LIMIT_RESET_CREDITS_URL,
      header: expect.objectContaining({
        Accept: 'application/json',
        'OpenAI-Beta': 'codex-1',
        Originator: 'Codex Desktop',
        'Chatgpt-Account-Id': 'acct-1',
      }),
    });
    expect(mocks.request.mock.calls[1][1]).toMatchObject({ timeout: 8000 });
    expect(result.rateLimitResetCreditsAvailableCount).toBe(2);
    expect(result.rateLimitResetCredits).toHaveLength(1);
    expect(result.rateLimitResetCreditsError).toBeNull();
    expect(result.resetCreditsEvidenceAtMs).toBeTypeOf('number');
    expect(result.resetCreditsCountEvidenceAtMs).toBeTypeOf('number');
    expect(result.resetCreditsDetailEvidenceAtMs).toBeTypeOf('number');
    expect(result.quotaInventoryObserved).toBe(false);
    expect(result.subscriptionActiveUntil).toBe(1_788_220_799);
    expect(result).toMatchObject({
      creditsHasCredits: true,
      creditsUnlimited: false,
      creditsBalance: '120',
      creditsOverageLimitReached: false,
      creditsApproxLocalMessages: 24,
      creditsApproxCloudMessages: 12,
      spendControlReached: false,
      spendControlIndividualLimit: {
        source: null,
        unit: null,
        limit: '200',
        used: null,
        remaining: null,
        usedPercent: null,
        remainingPercent: null,
        resetAfterSeconds: null,
        resetAtMs: null,
      },
    });
  });

  it('normalizes structured Codex spend-control details including a zero budget', async () => {
    mocks.request.mockResolvedValueOnce({
      statusCode: 200,
      hasStatusCode: true,
      header: {},
      bodyText: '',
      body: {
        rate_limit: {
          allowed: true,
          limit_reached: false,
          primary_window: { used_percent: 55, limit_window_seconds: 18_000 },
          secondary_window: { used_percent: 9, limit_window_seconds: 604_800 },
        },
        spend_control: {
          reached: true,
          individual_limit: {
            source: 'workspace_spend_controls',
            unit: 'credit',
            limit: '0',
            used: '0.0',
            remaining: '0.0',
            used_percent: 100,
            remaining_percent: 0,
            reset_after_seconds: 3600,
            reset_at: 1_793_491_200,
          },
        },
      },
    });

    const result = await fetchCodexQuotaSummary(
      { name: 'codex-team.json', type: 'codex', authIndex: 'auth-team' },
      t
    );

    expect(result.spendControlReached).toBe(true);
    expect(result.spendControlIndividualLimit).toEqual({
      source: 'workspace_spend_controls',
      unit: 'credit',
      limit: '0',
      used: '0.0',
      remaining: '0.0',
      usedPercent: 100,
      remainingPercent: 0,
      resetAfterSeconds: 3600,
      resetAtMs: 1_793_491_200_000,
    });
  });

  it('rejects malformed legacy scalar spend-control limits', async () => {
    mocks.request.mockResolvedValueOnce({
      statusCode: 200,
      hasStatusCode: true,
      header: {},
      bodyText: '',
      body: {
        spend_control: {
          reached: true,
          individual_limit: 'not-a-number',
        },
      },
    });

    const result = await fetchCodexQuotaSummary(
      { name: 'codex-team.json', type: 'codex', authIndex: 'auth-team' },
      t
    );

    expect(result.spendControlReached).toBe(true);
    expect(result.spendControlIndividualLimit).toBeNull();
  });

  it('keeps structured spend-control metadata but rejects malformed amount fields', async () => {
    mocks.request.mockResolvedValueOnce({
      statusCode: 200,
      hasStatusCode: true,
      header: {},
      bodyText: '',
      body: {
        spend_control: {
          reached: true,
          individual_limit: {
            source: 'workspace_spend_controls',
            unit: 'credit',
            limit: 'not-a-number',
            used: 'bad',
            remaining: 'unknown',
            used_percent: 100,
            remaining_percent: 0,
          },
        },
      },
    });

    const result = await fetchCodexQuotaSummary(
      { name: 'codex-team.json', type: 'codex', authIndex: 'auth-team' },
      t
    );

    expect(result.spendControlReached).toBe(true);
    expect(result.spendControlIndividualLimit).toEqual({
      source: 'workspace_spend_controls',
      unit: 'credit',
      limit: null,
      used: null,
      remaining: null,
      usedPercent: 100,
      remainingPercent: 0,
      resetAfterSeconds: null,
      resetAtMs: null,
    });
  });

  it('fails soft when Codex spend-control individual_limit has an unknown object shape', async () => {
    mocks.request.mockResolvedValueOnce({
      statusCode: 200,
      hasStatusCode: true,
      header: {},
      bodyText: '',
      body: { spend_control: { reached: true, individual_limit: { unexpected: true } } },
    });

    const result = await fetchCodexQuotaSummary(
      { name: 'codex-team.json', type: 'codex', authIndex: 'auth-team' },
      t
    );

    expect(result.spendControlReached).toBe(true);
    expect(result.spendControlIndividualLimit).toBeNull();
  });

  it('marks an explicit rate-limit object as a complete quota inventory', async () => {
    mocks.request
      .mockResolvedValueOnce({
        statusCode: 200,
        hasStatusCode: true,
        header: {},
        bodyText: '',
        body: { rate_limit: {} },
      })
      .mockResolvedValueOnce({
        statusCode: 200,
        hasStatusCode: true,
        header: {},
        bodyText: '',
        body: { available_count: 0, credits: [] },
      });

    const result = await fetchCodexQuota(
      {
        name: 'codex.json',
        type: 'codex',
        authIndex: 'auth-1',
      },
      t
    );

    expect(result.quotaInventoryObserved).toBe(true);
    expect(result.windows).toEqual([]);
  });

  it('keeps every Codex quota request on the captured CPA scope', async () => {
    mocks.request
      .mockResolvedValueOnce({
        statusCode: 200,
        hasStatusCode: true,
        header: {},
        bodyText: '',
        body: { rate_limit: {} },
      })
      .mockResolvedValueOnce({
        statusCode: 200,
        hasStatusCode: true,
        header: {},
        bodyText: '',
        body: { available_count: 0, credits: [] },
      });

    await fetchCodexQuota({ name: 'codex.json', type: 'codex', authIndex: 'auth-1' }, t, {
      apiBase: 'https://captured-cpa.example.test',
      managementKey: 'captured-key',
    });

    expect(mocks.request).toHaveBeenCalledTimes(2);
    for (const call of mocks.request.mock.calls) {
      expect(call[1]).toMatchObject({
        baseURL: 'https://captured-cpa.example.test/v0/management',
        headers: { Authorization: 'Bearer captured-key' },
        cpampScopedRequest: true,
      });
    }
    expect(mocks.request.mock.calls[1]?.[1]).toMatchObject({ timeout: 8000 });
  });

  it.each([
    ['code-review family', { code_review_rate_limit: {} }],
    ['additional families', { additional_rate_limits: [] }],
  ])('marks an explicit empty %s as a complete quota inventory', async (_name, body) => {
    mocks.request
      .mockResolvedValueOnce({
        statusCode: 200,
        hasStatusCode: true,
        header: {},
        bodyText: '',
        body,
      })
      .mockResolvedValueOnce({
        statusCode: 200,
        hasStatusCode: true,
        header: {},
        bodyText: '',
        body: { available_count: 0, credits: [] },
      });

    const result = await fetchCodexQuota(
      {
        name: 'codex.json',
        type: 'codex',
        authIndex: 'auth-1',
      },
      t
    );

    expect(result.quotaInventoryObserved).toBe(true);
    expect(result.windows).toEqual([]);
  });

  it('keeps usage quota data when reset credit details fail', async () => {
    mocks.request
      .mockResolvedValueOnce({
        statusCode: 200,
        hasStatusCode: true,
        header: {},
        bodyText: '',
        body: {
          plan_type: 'plus',
          rate_limit_reset_credits: {
            available_count: 1,
          },
        },
      })
      .mockResolvedValueOnce({
        statusCode: 502,
        hasStatusCode: true,
        header: {},
        bodyText: 'bad gateway',
        body: null,
      });

    const result = await fetchCodexQuota(
      {
        name: 'codex.json',
        type: 'codex',
        authIndex: 'auth-1',
      },
      t
    );

    expect(result.rateLimitResetCreditsAvailableCount).toBe(1);
    expect(result.rateLimitResetCredits).toEqual([]);
    expect(result.rateLimitResetCreditsError).toBe('502 bad gateway');
  });

  it('uses localized reset credit errors for invalid detail payloads', async () => {
    mocks.request
      .mockResolvedValueOnce({
        statusCode: 200,
        hasStatusCode: true,
        header: {},
        bodyText: '',
        body: {
          plan_type: 'plus',
          rate_limit_reset_credits: {
            available_count: 1,
          },
        },
      })
      .mockResolvedValueOnce({
        statusCode: 200,
        hasStatusCode: true,
        header: {},
        bodyText: '',
        body: {
          unexpected: true,
        },
      });

    const result = await fetchCodexQuota(
      {
        name: 'codex.json',
        type: 'codex',
        authIndex: 'auth-1',
      },
      t
    );

    expect(result.rateLimitResetCreditsAvailableCount).toBe(1);
    expect(result.rateLimitResetCredits).toEqual([]);
    expect(result.rateLimitResetCreditsError).toBe('codex_quota.reset_credits_invalid_payload');
  });

  it('Test F: resolves count to 0 when detail endpoint omits available_count but has empty credits array', async () => {
    mocks.request
      .mockResolvedValueOnce({
        statusCode: 200,
        hasStatusCode: true,
        header: {},
        bodyText: '',
        body: {
          rate_limit: {
            reset_credits: {
              available_count: 2,
            },
          },
        },
      })
      .mockResolvedValueOnce({
        statusCode: 200,
        hasStatusCode: true,
        header: {},
        bodyText: '',
        body: {
          credits: [],
        },
      });

    const result = await fetchCodexQuota(
      {
        name: 'codex.json',
        type: 'codex',
        authIndex: 'auth-1',
      },
      t
    );

    expect(result.rateLimitResetCreditsAvailableCount).toBe(0);
    expect(result.rateLimitResetCredits).toEqual([]);
    expect(result.rateLimitResetCreditsError).toBeNull();
  });

  it('Test G: standalone detail endpoint resolves count to 0 when available_count is omitted with empty credits', async () => {
    mocks.request.mockResolvedValueOnce({
      statusCode: 200,
      hasStatusCode: true,
      header: {},
      bodyText: '',
      body: {
        credits: [],
      },
    });

    const result = await fetchCodexResetCredits(
      {
        name: 'codex.json',
        type: 'codex',
        authIndex: 'auth-1',
      },
      t
    );

    const count = resolveCodexResetCreditsObservationCount(
      result.availableCount,
      result.credits
    );
    expect(count).toBe(0);
    expect(result.credits).toEqual([]);
    expect(result.error).toBeNull();
  });

  it('Test H: resolves count to credits.length when detail endpoint omits available_count with non-empty credits', async () => {
    const creditA = {
      id: 'c-1',
      status: 'available',
      reset_type: 'codex_rate_limits',
      expires_at: '2026-08-01T00:00:00Z',
    };
    const creditB = {
      id: 'c-2',
      status: 'available',
      reset_type: 'codex_rate_limits',
      expires_at: '2026-08-02T00:00:00Z',
    };
    mocks.request
      .mockResolvedValueOnce({
        statusCode: 200,
        hasStatusCode: true,
        header: {},
        bodyText: '',
        body: {
          rate_limit: {
            reset_credits: {
              available_count: 1,
            },
          },
        },
      })
      .mockResolvedValueOnce({
        statusCode: 200,
        hasStatusCode: true,
        header: {},
        bodyText: '',
        body: {
          credits: [creditA, creditB],
        },
      });

    const result = await fetchCodexQuota(
      {
        name: 'codex.json',
        type: 'codex',
        authIndex: 'auth-1',
      },
      t
    );

    expect(result.rateLimitResetCreditsAvailableCount).toBe(2);
    expect(result.rateLimitResetCredits).toHaveLength(2);
    expect(result.rateLimitResetCreditsError).toBeNull();
  });

  it('Test I: gives precedence to explicit available_count even if different from credits array length', async () => {
    const creditA = {
      id: 'c-1',
      status: 'available',
      reset_type: 'codex_rate_limits',
      expires_at: '2026-08-01T00:00:00Z',
    };
    mocks.request
      .mockResolvedValueOnce({
        statusCode: 200,
        hasStatusCode: true,
        header: {},
        bodyText: '',
        body: {
          rate_limit: {
            reset_credits: {
              available_count: 1,
            },
          },
        },
      })
      .mockResolvedValueOnce({
        statusCode: 200,
        hasStatusCode: true,
        header: {},
        bodyText: '',
        body: {
          available_count: 5,
          credits: [creditA],
        },
      });

    const result = await fetchCodexQuota(
      {
        name: 'codex.json',
        type: 'codex',
        authIndex: 'auth-1',
      },
      t
    );

    expect(result.rateLimitResetCreditsAvailableCount).toBe(5);
    expect(result.rateLimitResetCredits).toHaveLength(1);
    expect(result.rateLimitResetCreditsError).toBeNull();
  });
});

describe('fetchClaudeQuota', () => {
  it('adds model-scoped weekly limits from the existing usage request', async () => {
    const resetAt = '2026-07-08T21:00:00+00:00';
    mocks.request
      .mockResolvedValueOnce({
        statusCode: 200,
        hasStatusCode: true,
        header: {},
        bodyText: '',
        body: {
          five_hour: {
            utilization: 12,
            resets_at: '2026-07-01T10:00:00Z',
          },
          seven_day: {
            utilization: 34,
            resets_at: '2026-07-07T10:00:00Z',
          },
          iguana_necktie: {
            utilization: 56,
            resets_at: '2026-07-09T10:00:00Z',
          },
          limits: [
            {
              kind: 'weekly_scoped',
              group: 'weekly',
              percent: 100,
              resets_at: resetAt,
              scope: {
                model: {
                  id: null,
                  display_name: 'Fable 5 Max',
                },
              },
              is_active: true,
            },
          ],
        },
      })
      .mockResolvedValueOnce({
        statusCode: 200,
        hasStatusCode: true,
        header: {},
        bodyText: '',
        body: {},
      });

    const result = await fetchClaudeQuota(
      {
        name: 'claude.json',
        type: 'claude',
        authIndex: 'claude-1',
      },
      t
    );

    expect(mocks.request).toHaveBeenCalledTimes(2);
    expect(mocks.request.mock.calls.map(([request]) => request.url)).toEqual([
      CLAUDE_USAGE_URL,
      CLAUDE_PROFILE_URL,
    ]);
    expect(result.windows.map((window) => window.id)).toEqual([
      'five-hour',
      'seven-day',
      'weekly-scoped-fable%205%20max',
      'iguana-necktie',
    ]);
    expect(result.windows[2]).toMatchObject({
      id: 'weekly-scoped-fable%205%20max',
      label: 'Fable 5 Max',
      usedPercent: 100,
      resetLabel: formatQuotaResetTime(resetAt),
      resetAtMs: Date.parse(resetAt),
      resetAccuracy: 'exact',
    });
    expect(result.windows[3]).toMatchObject({
      id: 'iguana-necktie',
      labelKey: 'claude_quota.iguana_necktie',
    });
  });

  it('preserves usage windows and marks rateLimited when profile returns 429', async () => {
    mocks.request
      .mockResolvedValueOnce({
        statusCode: 200,
        hasStatusCode: true,
        header: {},
        bodyText: '',
        body: {
          five_hour: {
            utilization: 25,
            resets_at: '2026-07-01T10:00:00Z',
          },
        },
      })
      .mockResolvedValueOnce({
        statusCode: 429,
        hasStatusCode: true,
        header: {},
        bodyText: 'Too Many Requests',
        body: null,
      });

    const result = await fetchClaudeQuota(
      {
        name: 'claude-429.json',
        type: 'claude',
        authIndex: 'claude-429',
      },
      t
    );

    expect(result.windows).toHaveLength(1);
    expect(result.windows[0].id).toBe('five-hour');
    expect(result.planType).toBeNull();
    expect(result.rateLimited).toBe(true);
  });

  it('restores base windows from a limits-only response before scoped weekly rows', async () => {
    const sessionResetAt = '2026-07-01T10:00:00Z';
    const weeklyResetAt = '2026-07-07T10:00:00Z';
    const scopedResetAt = '2026-07-08T21:00:00+00:00';
    mocks.request
      .mockResolvedValueOnce({
        statusCode: 200,
        hasStatusCode: true,
        header: {},
        bodyText: '',
        body: {
          limits: [
            {
              kind: 'session',
              group: 'session',
              percent: '18',
              resets_at: sessionResetAt,
              is_active: true,
            },
            {
              kind: 'weekly_all',
              group: 'weekly',
              percent: 125,
              resetsAt: weeklyResetAt,
              scope: null,
              isActive: true,
            },
            {
              kind: 'weekly_scoped',
              group: 'weekly',
              percent: 42,
              reset_at: scopedResetAt,
              scope: { model: { display_name: 'Fable 5 Max' } },
              is_active: true,
            },
          ],
        },
      })
      .mockRejectedValueOnce(new Error('profile unavailable'));

    const result = await fetchClaudeQuota(
      {
        name: 'claude.json',
        type: 'claude',
        authIndex: 'claude-1',
      },
      t
    );

    expect(result.windows).toMatchObject([
      {
        id: 'five-hour',
        label: 'claude_quota.five_hour',
        labelKey: 'claude_quota.five_hour',
        usedPercent: 18,
        resetLabel: formatQuotaResetTime(sessionResetAt),
      },
      {
        id: 'seven-day',
        label: 'claude_quota.seven_day',
        labelKey: 'claude_quota.seven_day',
        usedPercent: 125,
        resetLabel: formatQuotaResetTime(weeklyResetAt),
      },
      {
        id: 'weekly-scoped-fable%205%20max',
        label: 'Fable 5 Max',
        usedPercent: 42,
        resetLabel: formatQuotaResetTime(scopedResetAt),
      },
    ]);
  });

  it('normalizes Unix seconds and milliseconds from structured Claude limits', async () => {
    const sessionResetAtMs = Date.parse('2026-07-01T10:00:00Z');
    const weeklyResetAtMs = Date.parse('2026-07-07T10:00:00Z');
    mocks.request
      .mockResolvedValueOnce({
        statusCode: 200,
        hasStatusCode: true,
        header: {},
        bodyText: '',
        body: {
          limits: [
            {
              kind: 'session',
              group: 'session',
              percent: 18,
              resets_at: sessionResetAtMs / 1000,
              is_active: true,
            },
            {
              kind: 'weekly_all',
              group: 'weekly',
              percent: 42,
              resetsAt: weeklyResetAtMs,
              isActive: true,
            },
          ],
        },
      })
      .mockResolvedValueOnce({
        statusCode: 200,
        hasStatusCode: true,
        header: {},
        bodyText: '',
        body: {},
      });

    const result = await fetchClaudeQuota(
      {
        name: 'claude.json',
        type: 'claude',
        authIndex: 'claude-1',
      },
      t
    );

    expect(result.windows).toMatchObject([
      {
        id: 'five-hour',
        resetAtMs: sessionResetAtMs,
        resetAccuracy: 'exact',
      },
      {
        id: 'seven-day',
        resetAtMs: weeklyResetAtMs,
        resetAccuracy: 'exact',
      },
    ]);
  });

  it('fills only a missing base window and keeps top-level values authoritative', async () => {
    const topLevelResetAt = '2026-07-01T10:00:00Z';
    const fallbackResetAt = '2026-07-07T10:00:00Z';
    mocks.request
      .mockResolvedValueOnce({
        statusCode: 200,
        hasStatusCode: true,
        header: {},
        bodyText: '',
        body: {
          five_hour: {
            utilization: 9,
            resets_at: topLevelResetAt,
          },
          limits: [
            {
              kind: 'session',
              group: 'session',
              percent: 99,
              resets_at: '2026-07-02T10:00:00Z',
              scope: null,
            },
            {
              kind: 'weekly',
              group: 'weekly',
              percent: 41,
              resets_at: fallbackResetAt,
            },
            {
              kind: 'weekly_all',
              group: 'weekly',
              percent: 88,
              resets_at: '2026-07-08T10:00:00Z',
              scope: null,
            },
          ],
        },
      })
      .mockResolvedValueOnce({
        statusCode: 200,
        hasStatusCode: true,
        header: {},
        bodyText: '',
        body: {},
      });

    const result = await fetchClaudeQuota(
      {
        name: 'claude.json',
        type: 'claude',
        authIndex: 'claude-1',
      },
      t
    );

    expect(result.windows).toMatchObject([
      {
        id: 'five-hour',
        label: 'claude_quota.five_hour',
        labelKey: 'claude_quota.five_hour',
        usedPercent: 9,
        resetLabel: formatQuotaResetTime(topLevelResetAt),
      },
      {
        id: 'seven-day',
        label: 'claude_quota.seven_day',
        labelKey: 'claude_quota.seven_day',
        usedPercent: 88,
        resetLabel: formatQuotaResetTime('2026-07-08T10:00:00Z'),
      },
    ]);
  });

  it('uses valid limits fallbacks when top-level windows contain no displayable data', async () => {
    const sessionResetAt = '2026-07-01T10:00:00Z';
    const weeklyResetAt = '2026-07-07T10:00:00Z';
    mocks.request
      .mockResolvedValueOnce({
        statusCode: 200,
        hasStatusCode: true,
        header: {},
        bodyText: '',
        body: {
          five_hour: {
            utilization: 'bad',
            resets_at: 'not-a-date',
          },
          seven_day: {
            utilization: null,
            resets_at: '',
          },
          limits: [
            {
              kind: 'session',
              group: 'session',
              percent: 17,
              resets_at: sessionResetAt,
              scope: null,
            },
            {
              kind: 'weekly_all',
              group: 'weekly',
              percent: 29,
              resets_at: weeklyResetAt,
              scope: null,
            },
          ],
        },
      })
      .mockRejectedValueOnce(new Error('profile unavailable'));

    const result = await fetchClaudeQuota(
      {
        name: 'claude.json',
        type: 'claude',
        authIndex: 'claude-1',
      },
      t
    );

    expect(result.windows).toMatchObject([
      {
        id: 'five-hour',
        label: 'claude_quota.five_hour',
        labelKey: 'claude_quota.five_hour',
        usedPercent: 17,
        resetLabel: formatQuotaResetTime(sessionResetAt),
      },
      {
        id: 'seven-day',
        label: 'claude_quota.seven_day',
        labelKey: 'claude_quota.seven_day',
        usedPercent: 29,
        resetLabel: formatQuotaResetTime(weeklyResetAt),
      },
    ]);
  });

  it('selects complete current base candidates and prefers weekly_all independent of order', async () => {
    const sessionResetAt = '2026-07-02T10:00:00Z';
    const weeklyResetAt = '2026-07-08T10:00:00Z';
    const createUsageBody = (weeklyLimits: Array<Record<string, unknown>>) => ({
      limits: [
        {
          kind: 'session',
          group: 'session',
          percent: null,
          resets_at: sessionResetAt,
          scope: null,
          is_active: true,
        },
        {
          kind: 'session',
          group: 'session',
          percent: 90,
          resets_at: '2026-07-01T12:00:00Z',
          scope: null,
          is_active: true,
        },
        {
          kind: 'session',
          group: 'session',
          percent: 20,
          resets_at: sessionResetAt,
          scope: null,
          is_active: true,
        },
        ...weeklyLimits,
      ],
    });
    const weekly = {
      kind: 'weekly',
      group: 'weekly',
      percent: 30,
      resets_at: weeklyResetAt,
      scope: null,
      is_active: true,
    };
    const weeklyAll = {
      kind: 'weekly_all',
      group: 'weekly',
      percent: 40,
      resets_at: weeklyResetAt,
      scope: null,
      is_active: true,
    };

    mocks.request
      .mockResolvedValueOnce({
        statusCode: 200,
        hasStatusCode: true,
        header: {},
        bodyText: '',
        body: createUsageBody([weekly, weeklyAll]),
      })
      .mockRejectedValueOnce(new Error('profile unavailable'))
      .mockResolvedValueOnce({
        statusCode: 200,
        hasStatusCode: true,
        header: {},
        bodyText: '',
        body: createUsageBody([weeklyAll, weekly]),
      })
      .mockRejectedValueOnce(new Error('profile unavailable'));

    const first = await fetchClaudeQuota(
      { name: 'claude-a.json', type: 'claude', authIndex: 'claude-a' },
      t
    );
    const reversed = await fetchClaudeQuota(
      { name: 'claude-b.json', type: 'claude', authIndex: 'claude-b' },
      t
    );

    const expectedWindows = [
      {
        id: 'five-hour',
        label: 'claude_quota.five_hour',
        labelKey: 'claude_quota.five_hour',
        usedPercent: 20,
        resetLabel: formatQuotaResetTime(sessionResetAt),
      },
      {
        id: 'seven-day',
        label: 'claude_quota.seven_day',
        labelKey: 'claude_quota.seven_day',
        usedPercent: 40,
        resetLabel: formatQuotaResetTime(weeklyResetAt),
      },
    ];
    expect(first.windows).toMatchObject(expectedWindows);
    expect(reversed.windows).toMatchObject(expectedWindows);
  });

  it('orders base candidates by freshness, completeness, then kind precedence', async () => {
    const currentSessionResetAt = '2026-07-02T10:00:00Z';
    const weeklyResetAt = '2026-07-08T10:00:00Z';
    mocks.request
      .mockResolvedValueOnce({
        statusCode: 200,
        hasStatusCode: true,
        header: {},
        bodyText: '',
        body: {
          limits: [
            {
              kind: 'session',
              group: 'session',
              percent: 90,
              resets_at: '2026-07-01T10:00:00Z',
              scope: null,
              is_active: true,
            },
            {
              kind: 'session',
              group: 'session',
              percent: null,
              resets_at: currentSessionResetAt,
              scope: null,
              is_active: true,
            },
            {
              kind: 'weekly_all',
              group: 'weekly',
              percent: null,
              resets_at: weeklyResetAt,
              scope: null,
              is_active: true,
            },
            {
              kind: 'weekly',
              group: 'weekly',
              percent: 30,
              resets_at: weeklyResetAt,
              scope: null,
              is_active: true,
            },
          ],
        },
      })
      .mockRejectedValueOnce(new Error('profile unavailable'));

    const result = await fetchClaudeQuota(
      { name: 'claude.json', type: 'claude', authIndex: 'claude-1' },
      t
    );

    expect(result.windows).toMatchObject([
      {
        id: 'five-hour',
        label: 'claude_quota.five_hour',
        labelKey: 'claude_quota.five_hour',
        usedPercent: null,
        resetLabel: formatQuotaResetTime(currentSessionResetAt),
      },
      {
        id: 'seven-day',
        label: 'claude_quota.seven_day',
        labelKey: 'claude_quota.seven_day',
        usedPercent: 30,
        resetLabel: formatQuotaResetTime(weeklyResetAt),
      },
    ]);
  });

  it('skips unsafe base fallback candidates without losing valid scoped limits', async () => {
    const scopedResetAt = '2026-07-08T21:00:00+00:00';
    mocks.request
      .mockResolvedValueOnce({
        statusCode: 200,
        hasStatusCode: true,
        header: {},
        bodyText: '',
        body: {
          limits: [
            {
              kind: 'session',
              group: 'session',
              percent: 10,
              resets_at: '2026-07-01T10:00:00Z',
              scope: { model: { display_name: 'Scoped session' } },
            },
            {
              kind: 'session',
              group: 'session',
              percent: 20,
              resets_at: '2026-07-01T10:00:00Z',
              is_active: false,
            },
            {
              kind: 'weekly_all',
              group: 'weekly',
              percent: null,
              resets_at: 'not-a-date',
              scope: null,
            },
            {
              kind: 'monthly',
              group: 'monthly',
              percent: 30,
              resets_at: '2026-08-01T10:00:00Z',
              scope: null,
            },
            {
              kind: 'weekly_scoped',
              group: 'weekly',
              percent: 42,
              resets_at: scopedResetAt,
              scope: { model: { display_name: 'Healthy scoped model' } },
            },
          ],
        },
      })
      .mockRejectedValueOnce(new Error('profile unavailable'));

    const result = await fetchClaudeQuota(
      {
        name: 'claude.json',
        type: 'claude',
        authIndex: 'claude-1',
      },
      t
    );

    expect(result.windows).toMatchObject([
      {
        id: 'weekly-scoped-healthy%20scoped%20model',
        label: 'Healthy scoped model',
        usedPercent: 42,
        resetLabel: formatQuotaResetTime(scopedResetAt),
      },
    ]);
  });

  it('preserves over-limit scoped percentages for the renderer to clamp', async () => {
    mocks.request
      .mockResolvedValueOnce({
        statusCode: 200,
        hasStatusCode: true,
        header: {},
        bodyText: '',
        body: {
          limits: [
            {
              kind: 'weekly_scoped',
              group: 'weekly',
              percent: 125,
              scope: { model: { display_name: 'Over Limit' } },
            },
          ],
        },
      })
      .mockRejectedValueOnce(new Error('profile unavailable'));

    const result = await fetchClaudeQuota(
      {
        name: 'claude.json',
        type: 'claude',
        authIndex: 'claude-1',
      },
      t
    );

    expect(result.windows).toMatchObject([
      {
        id: 'weekly-scoped-over%20limit',
        label: 'Over Limit',
        usedPercent: 125,
        resetLabel: '-',
        resetAtMs: null,
        resetAccuracy: 'unknown',
      },
    ]);
  });

  it('keeps inactive scoped weekly limits visible and prefers an active duplicate', async () => {
    const dormantResetAt = '2026-07-08T10:00:00Z';
    const activeResetAt = '2026-07-10T10:00:00Z';
    mocks.request
      .mockResolvedValueOnce({
        statusCode: 200,
        hasStatusCode: true,
        header: {},
        bodyText: '',
        body: {
          limits: [
            {
              kind: 'weekly_scoped',
              group: 'weekly',
              percent: 35,
              resets_at: dormantResetAt,
              scope: { model: { id: 'model-dormant', display_name: 'Dormant model' } },
              is_active: false,
            },
            {
              kind: 'weekly_scoped',
              group: 'weekly',
              percent: 95,
              resets_at: activeResetAt,
              scope: { model: { id: 'model-shared', display_name: 'Shared inactive' } },
              is_active: false,
            },
            {
              kind: 'weekly_scoped',
              group: 'weekly',
              percent: 20,
              resets_at: activeResetAt,
              scope: { model: { id: 'model-shared', display_name: 'Shared active' } },
              is_active: true,
            },
            {
              kind: 'weekly_scoped',
              group: 'weekly',
              percent: 95,
              resets_at: '2026-07-10T12:00:00Z',
              scope: { model: { id: 'model-unknown', display_name: 'Unknown inactive' } },
              is_active: false,
            },
            {
              kind: 'weekly_scoped',
              group: 'weekly',
              percent: 20,
              resets_at: '2026-07-10T12:00:00Z',
              scope: { model: { id: 'model-unknown', display_name: 'Unknown preferred' } },
            },
          ],
        },
      })
      .mockRejectedValueOnce(new Error('profile unavailable'));

    const result = await fetchClaudeQuota(
      {
        name: 'claude.json',
        type: 'claude',
        authIndex: 'claude-1',
      },
      t
    );

    expect(result.windows).toMatchObject([
      {
        id: 'weekly-scoped-id-model-dormant',
        label: 'Dormant model',
        usedPercent: 35,
        resetLabel: formatQuotaResetTime(dormantResetAt),
      },
      {
        id: 'weekly-scoped-id-model-shared',
        label: 'Shared active',
        usedPercent: 20,
        resetLabel: formatQuotaResetTime(activeResetAt),
      },
      {
        id: 'weekly-scoped-id-model-unknown',
        label: 'Unknown preferred',
        usedPercent: 20,
        resetLabel: formatQuotaResetTime('2026-07-10T12:00:00Z'),
      },
    ]);
  });

  it('prefers the current reset period before activity and usage for scoped duplicates', async () => {
    const percentResetAt = '2026-07-09T10:00:00Z';
    const newerResetAt = '2026-07-10T10:00:00Z';
    mocks.request
      .mockResolvedValueOnce({
        statusCode: 200,
        hasStatusCode: true,
        header: {},
        bodyText: '',
        body: {
          limits: [
            {
              kind: 'weekly_scoped',
              group: 'weekly',
              percent: 10,
              resets_at: percentResetAt,
              scope: { model: { id: 'model-percent', display_name: 'Old percent' } },
              is_active: false,
            },
            {
              kind: 'weekly_scoped',
              group: 'weekly',
              percent: 80,
              resets_at: percentResetAt,
              scope: { model: { id: 'model-percent', display_name: 'Fresh percent' } },
              is_active: false,
            },
            {
              kind: 'weekly_scoped',
              group: 'weekly',
              percent: 50,
              resets_at: '2026-07-08T12:00:00Z',
              scope: { model: { id: 'model-reset', display_name: 'Old reset' } },
              is_active: true,
            },
            {
              kind: 'weekly_scoped',
              group: 'weekly',
              percent: 50,
              resets_at: newerResetAt,
              scope: { model: { id: 'model-reset', display_name: 'Fresh reset' } },
              is_active: true,
            },
            {
              kind: 'weekly_scoped',
              group: 'weekly',
              percent: 90,
              resets_at: '2026-07-08T14:00:00Z',
              scope: { model: { id: 'model-conservative', display_name: 'Higher usage' } },
              is_active: true,
            },
            {
              kind: 'weekly_scoped',
              group: 'weekly',
              percent: 20,
              resets_at: '2026-07-11T14:00:00Z',
              scope: { model: { id: 'model-conservative', display_name: 'Later reset' } },
              is_active: false,
            },
          ],
        },
      })
      .mockRejectedValueOnce(new Error('profile unavailable'));

    const result = await fetchClaudeQuota(
      {
        name: 'claude.json',
        type: 'claude',
        authIndex: 'claude-1',
      },
      t
    );

    expect(result.windows).toMatchObject([
      {
        id: 'weekly-scoped-id-model-percent',
        label: 'Fresh percent',
        usedPercent: 80,
        resetLabel: formatQuotaResetTime(percentResetAt),
      },
      {
        id: 'weekly-scoped-id-model-reset',
        label: 'Fresh reset',
        usedPercent: 50,
        resetLabel: formatQuotaResetTime(newerResetAt),
      },
      {
        id: 'weekly-scoped-id-model-conservative',
        label: 'Later reset',
        usedPercent: 20,
        resetLabel: formatQuotaResetTime('2026-07-11T14:00:00Z'),
      },
    ]);
  });

  it('prefers an active percent-only scoped candidate over an inactive reset-only candidate in both orders', async () => {
    const resetAt = '2026-07-10T10:00:00Z';
    const activePercentOnly = {
      kind: 'weekly_scoped',
      group: 'weekly',
      percent: 35,
      scope: { model: { id: 'model-partial', display_name: 'Active partial' } },
      is_active: true,
    };
    const inactiveResetOnly = {
      kind: 'weekly_scoped',
      group: 'weekly',
      percent: null,
      resets_at: resetAt,
      scope: { model: { id: 'model-partial', display_name: 'Inactive partial' } },
      is_active: false,
    };

    mocks.request
      .mockResolvedValueOnce({
        statusCode: 200,
        hasStatusCode: true,
        header: {},
        bodyText: '',
        body: { limits: [activePercentOnly, inactiveResetOnly] },
      })
      .mockRejectedValueOnce(new Error('profile unavailable'))
      .mockResolvedValueOnce({
        statusCode: 200,
        hasStatusCode: true,
        header: {},
        bodyText: '',
        body: { limits: [inactiveResetOnly, activePercentOnly] },
      })
      .mockRejectedValueOnce(new Error('profile unavailable'));

    const first = await fetchClaudeQuota(
      { name: 'claude-a.json', type: 'claude', authIndex: 'claude-a' },
      t
    );
    const reversed = await fetchClaudeQuota(
      { name: 'claude-b.json', type: 'claude', authIndex: 'claude-b' },
      t
    );

    const expected = [
      {
        id: 'weekly-scoped-id-model-partial',
        label: 'Active partial',
        usedPercent: 35,
        resetLabel: '-',
      },
    ];
    expect(first.windows).toMatchObject(expected);
    expect(reversed.windows).toMatchObject(expected);
  });

  it('ignores unscoped duplicates, unrelated kinds, and malformed scoped limits', async () => {
    mocks.request
      .mockResolvedValueOnce({
        statusCode: 200,
        hasStatusCode: true,
        header: {},
        bodyText: '',
        body: {
          five_hour: {
            utilization: 12,
            resets_at: '2026-07-01T10:00:00Z',
          },
          seven_day: {
            utilization: 34,
            resets_at: '2026-07-07T10:00:00Z',
          },
          limits: [
            {
              kind: 'session',
              group: 'session',
              percent: 12,
              resets_at: '2026-07-01T10:00:00Z',
              scope: null,
            },
            {
              kind: 'weekly',
              group: 'weekly',
              percent: 34,
              resets_at: '2026-07-07T10:00:00Z',
              scope: null,
            },
            {
              kind: 'weekly_all',
              group: 'weekly',
              percent: 35,
              resets_at: '2026-07-08T10:00:00Z',
              scope: null,
            },
            {
              kind: 'weekly_scoped',
              group: 'weekly',
              percent: 50,
              resets_at: '2026-07-08T10:00:00Z',
              scope: { model: { display_name: '   ' } },
            },
            {
              kind: 'monthly_scoped',
              group: 'monthly',
              percent: 50,
              resets_at: '2026-08-01T10:00:00Z',
              scope: { model: { display_name: 'Unrelated' } },
            },
            {
              kind: 'weekly_scoped',
              group: 'weekly',
              percent: null,
              resets_at: 'not-a-date',
              scope: { model: { display_name: 'Broken' } },
            },
            {
              kind: 'weekly_scoped',
              group: 'weekly',
              percent: 25,
              resets_at: '2026-07-08T10:00:00Z',
              scope: { model: { display_name: 123 } },
            },
            {
              kind: 'weekly_scoped',
              group: 'weekly',
              percent: null,
              resets_at: 'not-a-date',
              scope: { model: { display_name: 'Inactive' } },
              is_active: false,
            },
            {
              kind: 'weekly_scoped',
              group: 'weekly',
              percent: 25,
              resets_at: '2026-07-08T10:00:00Z',
              scope: null,
            },
            {
              kind: 'weekly_scoped',
              group: 'weekly',
              percent: 25,
              resets_at: '2026-07-08T10:00:00Z',
              scope: 'invalid',
            },
            {
              kind: 'weekly_scoped',
              group: 'weekly',
              percent: 25,
              resets_at: '2026-07-08T10:00:00Z',
              scope: { model: null },
            },
            null,
          ],
        },
      })
      .mockRejectedValueOnce(new Error('profile unavailable'));

    const result = await fetchClaudeQuota(
      {
        name: 'claude.json',
        type: 'claude',
        authIndex: 'claude-1',
      },
      t
    );

    expect(result.windows.map((window) => window.id)).toEqual(['five-hour', 'seven-day']);
  });

  it('sorts and deduplicates multiple model-scoped weekly limits', async () => {
    mocks.request
      .mockResolvedValueOnce({
        statusCode: 200,
        hasStatusCode: true,
        header: {},
        bodyText: '',
        body: {
          five_hour: {
            utilization: 10,
            resets_at: '2026-07-01T10:00:00Z',
          },
          seven_day: {
            utilization: 20,
            resets_at: '2026-07-07T10:00:00Z',
          },
          seven_day_oauth_apps: {
            utilization: 30,
            resets_at: '2026-07-07T11:00:00Z',
          },
          limits: [
            {
              kind: 'modelScoped',
              group: 'weekly',
              percent: 70,
              resetsAt: '2026-07-10T10:00:00Z',
              scope: { model: { id: 'model-z', displayName: 'Zulu' } },
            },
            {
              kind: 'weekly-scoped',
              group: 'weekly',
              percent: 40,
              resets_at: '2026-07-08T10:00:00Z',
              scope: { model: { id: 'model-a1', details: { display_name: 'Alpha' } } },
            },
            {
              kind: 'weekly_scoped',
              group: 'weekly',
              percent: 50,
              resets_at: '2026-07-09T10:00:00Z',
              scope: { model: { id: 'model-a2', display_name: 'Alpha' } },
            },
            {
              kind: 'weekly_scoped',
              group: 'weekly',
              percent: 90,
              resets_at: '2026-07-11T10:00:00Z',
              scope: { model: { id: 'model-z', display_name: 'Zulu renamed' } },
            },
          ],
        },
      })
      .mockResolvedValueOnce({
        statusCode: 200,
        hasStatusCode: true,
        header: {},
        bodyText: '',
        body: {},
      });

    const result = await fetchClaudeQuota(
      {
        name: 'claude.json',
        type: 'claude',
        authIndex: 'claude-1',
      },
      t
    );

    expect(result.windows.map((window) => [window.id, window.label, window.usedPercent])).toEqual([
      ['five-hour', 'claude_quota.five_hour', 10],
      ['seven-day', 'claude_quota.seven_day', 20],
      ['weekly-scoped-id-model-a1', 'Alpha (model-a1)', 40],
      ['weekly-scoped-id-model-a2', 'Alpha (model-a2)', 50],
      ['weekly-scoped-id-model-z', 'Zulu renamed', 90],
      ['seven-day-oauth-apps', 'claude_quota.seven_day_oauth_apps', 30],
    ]);
  });

  it('deduplicates the same scoped model with and without an id in both orders', async () => {
    const resetAt = '2026-07-10T10:00:00Z';
    const withId = {
      kind: 'weekly_scoped',
      group: 'weekly',
      percent: 40,
      resets_at: resetAt,
      scope: { model: { id: 'model-shared', display_name: 'Shared Model' } },
      is_active: true,
    };
    const withoutId = {
      kind: 'weekly_scoped',
      group: 'weekly',
      percent: 40,
      resets_at: resetAt,
      scope: { model: { id: null, display_name: 'Shared Model' } },
      is_active: true,
    };

    mocks.request
      .mockResolvedValueOnce({
        statusCode: 200,
        hasStatusCode: true,
        header: {},
        bodyText: '',
        body: { limits: [withoutId, withId] },
      })
      .mockRejectedValueOnce(new Error('profile unavailable'))
      .mockResolvedValueOnce({
        statusCode: 200,
        hasStatusCode: true,
        header: {},
        bodyText: '',
        body: { limits: [withId, withoutId] },
      })
      .mockRejectedValueOnce(new Error('profile unavailable'));

    const withoutIdFirst = await fetchClaudeQuota(
      { name: 'claude-a.json', type: 'claude', authIndex: 'claude-a' },
      t
    );
    const withIdFirst = await fetchClaudeQuota(
      { name: 'claude-b.json', type: 'claude', authIndex: 'claude-b' },
      t
    );

    const expectedWindows = [
      {
        id: 'weekly-scoped-id-model-shared',
        label: 'Shared Model',
        usedPercent: 40,
        resetLabel: formatQuotaResetTime(resetAt),
      },
    ];
    expect(withoutIdFirst.windows).toMatchObject(expectedWindows);
    expect(withIdFirst.windows).toMatchObject(expectedWindows);
  });

  it('preserves non-equivalent label-only scoped data instead of dropping it', async () => {
    const resetAt = '2026-07-10T10:00:00Z';
    mocks.request
      .mockResolvedValueOnce({
        statusCode: 200,
        hasStatusCode: true,
        header: {},
        bodyText: '',
        body: {
          limits: [
            {
              kind: 'weekly_scoped',
              group: 'weekly',
              percent: 40,
              resets_at: resetAt,
              scope: { model: { id: 'model-shared', display_name: 'Shared Model' } },
            },
            {
              kind: 'weekly_scoped',
              group: 'weekly',
              percent: 20,
              resets_at: resetAt,
              scope: { model: { display_name: 'Shared Model' } },
            },
          ],
        },
      })
      .mockRejectedValueOnce(new Error('profile unavailable'));

    const result = await fetchClaudeQuota(
      { name: 'claude-1.json', type: 'claude', authIndex: 'claude-1' },
      t
    );

    expect(result.windows.map((window) => [window.id, window.label, window.usedPercent])).toEqual([
      ['weekly-scoped-id-model-shared', 'Shared Model (model-shared)', 40],
      ['weekly-scoped-shared%20model', 'Shared Model', 20],
    ]);
  });

  it('ignores unrelated nested display names but accepts model details display names', async () => {
    mocks.request
      .mockResolvedValueOnce({
        statusCode: 200,
        hasStatusCode: true,
        header: {},
        bodyText: '',
        body: {
          limits: [
            {
              kind: 'weekly_scoped',
              group: 'weekly',
              percent: 10,
              scope: { model: { metadata: { display_name: 'Ignored' } } },
            },
            {
              kind: 'weekly_scoped',
              group: 'weekly',
              percent: 20,
              scope: { model: { details: { display_name: 'Details model' } } },
            },
          ],
        },
      })
      .mockRejectedValueOnce(new Error('profile unavailable'));

    const result = await fetchClaudeQuota(
      { name: 'claude-1.json', type: 'claude', authIndex: 'claude-1' },
      t
    );

    expect(result.windows.map((window) => window.label)).toEqual(['Details model']);
  });

  it('keeps a label-only scoped entry separate when the label maps to multiple ids', async () => {
    const resetAt = '2026-07-10T10:00:00Z';
    mocks.request
      .mockResolvedValueOnce({
        statusCode: 200,
        hasStatusCode: true,
        header: {},
        bodyText: '',
        body: {
          limits: [
            {
              kind: 'weekly_scoped',
              group: 'weekly',
              percent: 40,
              resets_at: resetAt,
              scope: { model: { id: 'model-a', display_name: 'Shared Model' } },
            },
            {
              kind: 'weekly_scoped',
              group: 'weekly',
              percent: 50,
              resets_at: resetAt,
              scope: { model: { id: 'model-b', display_name: 'Shared Model' } },
            },
            {
              kind: 'weekly_scoped',
              group: 'weekly',
              percent: 60,
              resets_at: '2026-07-11T10:00:00Z',
              scope: { model: { id: null, display_name: 'Shared Model' } },
            },
          ],
        },
      })
      .mockRejectedValueOnce(new Error('profile unavailable'));

    const result = await fetchClaudeQuota(
      { name: 'claude.json', type: 'claude', authIndex: 'claude-1' },
      t
    );

    expect(result.windows.map((window) => [window.id, window.usedPercent])).toEqual([
      ['weekly-scoped-id-model-a', 40],
      ['weekly-scoped-id-model-b', 50],
      ['weekly-scoped-shared%20model', 60],
    ]);
  });

  it('isolates malformed Unicode labels instead of failing the whole refresh', async () => {
    mocks.request
      .mockResolvedValueOnce({
        statusCode: 200,
        hasStatusCode: true,
        header: {},
        bodyText: '',
        body: {
          five_hour: {
            utilization: 10,
            resets_at: '2026-07-01T10:00:00Z',
          },
          limits: [
            {
              kind: 'weekly_scoped',
              group: 'weekly',
              percent: 25,
              resets_at: '2026-07-08T10:00:00Z',
              scope: { model: { display_name: '\ud800' } },
            },
            {
              kind: 'weekly_scoped',
              group: 'weekly',
              percent: 50,
              resets_at: '2026-07-09T10:00:00Z',
              scope: { model: { display_name: 'Healthy' } },
            },
          ],
        },
      })
      .mockRejectedValueOnce(new Error('profile unavailable'));

    const result = await fetchClaudeQuota(
      {
        name: 'claude.json',
        type: 'claude',
        authIndex: 'claude-1',
      },
      t
    );

    expect(result.windows.map((window) => window.id)).toEqual([
      'five-hour',
      'weekly-scoped-healthy',
      'weekly-scoped-utf16-d800',
    ]);
  });

  it('preserves legacy Claude window output when limits are absent', async () => {
    mocks.request
      .mockResolvedValueOnce({
        statusCode: 200,
        hasStatusCode: true,
        header: {},
        bodyText: '',
        body: {
          five_hour: {
            utilization: 12,
            resets_at: '2026-07-01T10:00:00Z',
          },
          seven_day: {
            utilization: 34,
            resets_at: '2026-07-07T10:00:00Z',
          },
        },
      })
      .mockResolvedValueOnce({
        statusCode: 200,
        hasStatusCode: true,
        header: {},
        bodyText: '',
        body: {},
      });

    const result = await fetchClaudeQuota(
      {
        name: 'claude.json',
        type: 'claude',
        authIndex: 'claude-1',
      },
      t
    );

    expect(result.windows.map((window) => window.id)).toEqual(['five-hour', 'seven-day']);
    expect(result.windows.every((window) => window.labelKey)).toBe(true);
  });

  it('keeps usage quota data when profile lookup fails', async () => {
    const scopedResetAt = '2026-07-08T21:00:00+00:00';
    mocks.request
      .mockResolvedValueOnce({
        statusCode: 200,
        hasStatusCode: true,
        header: {},
        bodyText: '',
        body: {
          five_hour: {
            utilization: 12,
            resets_at: '2026-07-01T10:00:00Z',
          },
          limits: [
            {
              kind: 'weekly_scoped',
              group: 'weekly',
              percent: 100,
              resets_at: scopedResetAt,
              scope: { model: { display_name: 'Fable 5 Max' } },
            },
          ],
        },
      })
      .mockRejectedValueOnce(new Error('profile unavailable'));

    const result = await fetchClaudeQuota(
      {
        name: 'claude.json',
        type: 'claude',
        authIndex: 'claude-1',
      },
      t
    );

    expect(result.planType).toBeNull();
    expect(result.windows).toHaveLength(2);
    expect(result.windows[0]).toMatchObject({
      id: 'five-hour',
      usedPercent: 12,
    });
    expect(result.windows[1]).toMatchObject({
      id: 'weekly-scoped-fable%205%20max',
      label: 'Fable 5 Max',
      usedPercent: 100,
      resetLabel: formatQuotaResetTime(scopedResetAt),
      resetAtMs: Date.parse(scopedResetAt),
      resetAccuracy: 'exact',
    });
  });

  it('uses structured Claude limits when top-level windows are absent', async () => {
    mocks.request
      .mockResolvedValueOnce({
        statusCode: 200,
        hasStatusCode: true,
        header: {},
        bodyText: '',
        body: {
          five_hour: null,
          seven_day: null,
          limits: [
            {
              kind: 'session',
              percent: 35,
              resets_at: '2026-07-01T10:00:00Z',
            },
            {
              kind: 'weekly_all',
              percent: 14,
              resets_at: '2026-07-07T10:00:00Z',
            },
            {
              kind: 'weekly_scoped',
              percent: 39,
              resets_at: '2026-07-06T10:00:00Z',
              scope: { model: { display_name: 'Sonnet' } },
            },
          ],
        },
      })
      .mockRejectedValueOnce(new Error('profile unavailable'));

    const result = await fetchClaudeQuota(
      {
        name: 'claude.json',
        type: 'claude',
        authIndex: 'claude-1',
      },
      t
    );

    expect(result.windows.map((window) => window.id)).toEqual([
      'five-hour',
      'seven-day',
      'weekly-scoped-sonnet',
    ]);
    expect(result.windows.map((window) => window.usedPercent)).toEqual([35, 14, 39]);
    expect(result.windows).toMatchObject([
      {
        limitWindowSeconds: 5 * 60 * 60,
        modelScope: { kind: 'all', complete: true },
      },
      {
        limitWindowSeconds: 7 * 24 * 60 * 60,
        modelScope: { kind: 'all', complete: true },
      },
      {
        limitWindowSeconds: 7 * 24 * 60 * 60,
        modelScope: { kind: 'models', models: [], complete: false },
      },
    ]);
    expect(result.quotaInventoryObserved).toBe(true);
  });

  it('does not treat an unrecognized successful Claude payload as a complete inventory', async () => {
    mocks.request
      .mockResolvedValueOnce({
        statusCode: 200,
        hasStatusCode: true,
        header: {},
        bodyText: '',
        body: {},
      })
      .mockResolvedValueOnce({
        statusCode: 200,
        hasStatusCode: true,
        header: {},
        bodyText: '',
        body: {},
      });

    const result = await fetchClaudeQuota(
      { name: 'claude.json', type: 'claude', authIndex: 'claude-1' },
      t
    );

    expect(result.windows).toEqual([]);
    expect(result.quotaInventoryObserved).toBe(false);
  });

  it('accepts an explicit empty Claude limits array as a complete inventory', async () => {
    mocks.request
      .mockResolvedValueOnce({
        statusCode: 200,
        hasStatusCode: true,
        header: {},
        bodyText: '',
        body: { limits: [] },
      })
      .mockRejectedValueOnce(new Error('profile unavailable'));

    const result = await fetchClaudeQuota(
      { name: 'claude.json', type: 'claude', authIndex: 'claude-1' },
      t
    );

    expect(result.windows).toEqual([]);
    expect(result.quotaInventoryObserved).toBe(true);
  });
});

describe('fetchKimiQuota', () => {
  it('does not treat an unrecognized successful payload as a complete inventory', async () => {
    mocks.request.mockResolvedValueOnce({
      statusCode: 200,
      hasStatusCode: true,
      header: {},
      bodyText: '',
      body: {},
    });

    const result = await fetchKimiQuota(
      { name: 'kimi.json', type: 'kimi', authIndex: 'kimi-1' },
      t
    );

    expect(result).toEqual({ rows: [], quotaInventoryObserved: false });
  });

  it('accepts an explicit empty limits array as a complete inventory', async () => {
    mocks.request.mockResolvedValueOnce({
      statusCode: 200,
      hasStatusCode: true,
      header: {},
      bodyText: '',
      body: { limits: [] },
    });

    const result = await fetchKimiQuota(
      { name: 'kimi.json', type: 'kimi', authIndex: 'kimi-1' },
      t
    );

    expect(result).toEqual({ rows: [], quotaInventoryObserved: true });
  });
});

describe('buildXaiBillingSummary', () => {
  it('normalizes cents fields from mixed object and snake-case payloads', () => {
    const summary = buildXaiBillingSummary({
      monthly_limit: { val: '15000' },
      used: { val: 3750 },
      on_demand_cap: '2500',
      billing_period_end: '2026-07-31T00:00:00Z',
    });

    expect(summary).toMatchObject({
      monthlyLimitCents: 15000,
      usedCents: 3750,
      includedUsedCents: 3750,
      onDemandCapCents: 2500,
      onDemandUsedCents: 0,
      onDemandUsedPercent: 0,
      billingPeriodEnd: '2026-07-31T00:00:00Z',
      usedPercent: 25,
    });
  });

  it('splits included and pay-as-you-go usage after monthly credits are exhausted', () => {
    const summary = buildXaiBillingSummary({
      monthly_limit: 10000,
      used: 12500,
      on_demand_cap: 5000,
    });

    expect(summary).toMatchObject({
      monthlyLimitCents: 10000,
      usedCents: 12500,
      includedUsedCents: 10000,
      onDemandCapCents: 5000,
      onDemandUsedCents: 2500,
      usedPercent: 100,
      onDemandUsedPercent: 50,
    });
  });

  it('normalizes weekly credit usage and product usage payloads', () => {
    const summary = buildXaiBillingSummary({
      current_period: {
        type: 'weekly',
        start: '2026-07-01T00:00:00Z',
        end: '2026-07-08T00:00:00Z',
      },
      credit_usage_percent: '42.5',
      product_usage: [
        { product: 'Grok 4', usage_percent: '30' },
        { product: '', usagePercent: null },
      ],
    });

    expect(summary).toMatchObject({
      periodType: 'weekly',
      usagePercent: 42.5,
      periodStart: '2026-07-01T00:00:00Z',
      periodEnd: '2026-07-08T00:00:00Z',
      productUsage: [
        { product: 'Grok 4', usagePercent: 30 },
        { product: 'Product 2', usagePercent: null },
      ],
      monthlyLimitCents: null,
      usedCents: null,
    });
  });

  it('keeps omitted weekly usage unknown even when the period window is valid', () => {
    expect(
      buildXaiBillingSummary({
        currentPeriod: {
          type: 'USAGE_PERIOD_TYPE_WEEKLY',
          start: '2026-08-13T00:00:00Z',
          end: '2026-08-20T00:00:00Z',
        },
      })
    ).toMatchObject({ periodType: 'weekly', usagePercent: null });

    expect(
      buildXaiBillingSummary({
        currentPeriod: {
          type: 'USAGE_PERIOD_TYPE_WEEKLY',
          end: '2026-08-20T00:00:00Z',
        },
      })
    ).toMatchObject({ periodType: 'weekly', usagePercent: null });

    expect(
      buildXaiBillingSummary({
        currentPeriod: {
          type: 'USAGE_PERIOD_TYPE_WEEKLY',
          start: '2026-08-13T00:00:00Z',
          end: '2026-08-20T00:00:00Z',
        },
        creditUsagePercent: 0,
      })
    ).toMatchObject({ periodType: 'weekly', usagePercent: 0 });
  });

  it('treats nested protobuf zero placeholders as absent billing evidence', () => {
    const summary = buildXaiBillingSummary({
      currentPeriod: {
        type: 'weekly',
        start: '2026-08-13T00:00:00Z',
        end: '2026-08-20T00:00:00Z',
      },
      onDemandCap: {},
      usage: {
        includedUsed: {},
        onDemandUsed: {},
        totalUsed: {},
      },
      billingPeriodEnd: '2026-09-01T00:00:00Z',
    });

    expect(summary).toMatchObject({
      usagePercent: null,
      usedCents: null,
      includedUsedCents: null,
      onDemandCapCents: null,
      onDemandUsedCents: null,
    });
    expect(summary?.monthlyLimitCents).toBeNull();
    expect(summary?.billingPeriodEnd).toBeUndefined();
  });

  it('keeps empty cents placeholders absent when sibling monthly fields have evidence', () => {
    const summary = buildXaiBillingSummary({
      monthlyLimit: {},
      used: { val: 500 },
      billingPeriodEnd: '2026-09-01T00:00:00Z',
    });

    expect(summary).toMatchObject({
      monthlyLimitCents: null,
      usedCents: 500,
      includedUsedCents: 500,
      usedPercent: null,
      billingPeriodEnd: '2026-09-01T00:00:00Z',
    });
  });

  it('falls through camel-case placeholders to snake-case cents evidence', () => {
    const summary = buildXaiBillingSummary({
      monthlyLimit: {},
      monthly_limit: { val: 10_000 },
      onDemandCap: { val: 'invalid' },
      on_demand_cap: { val: 5_000 },
      used: { val: 2_500 },
    });

    expect(summary).toMatchObject({
      monthlyLimitCents: 10_000,
      usedCents: 2_500,
      includedUsedCents: 2_500,
      usedPercent: 25,
      onDemandCapCents: 5_000,
    });
  });

  it('derives included usage when its placeholder is mixed with real monthly values', () => {
    const summary = buildXaiBillingSummary({
      monthlyLimit: { val: 10_000 },
      used: { val: 12_500 },
      onDemandCap: { val: 5_000 },
      usage: {
        includedUsed: {},
      },
    });

    expect(summary).toMatchObject({
      monthlyLimitCents: 10_000,
      usedCents: 12_500,
      includedUsedCents: 10_000,
      usedPercent: 100,
      onDemandUsedCents: 2_500,
      onDemandUsedPercent: 50,
    });
  });

  it('falls through top-level protobuf placeholders to nested billing values', () => {
    const summary = buildXaiBillingSummary({
      monthlyLimit: { val: 10_000 },
      used: {},
      onDemandCap: { val: 5_000 },
      onDemandUsed: {},
      usage: {
        includedUsed: { val: 10_000 },
        onDemandUsed: { val: 2_500 },
        totalUsed: { val: 12_500 },
      },
    });

    expect(summary).toMatchObject({
      monthlyLimitCents: 10_000,
      usedCents: 12_500,
      includedUsedCents: 10_000,
      usedPercent: 100,
      onDemandCapCents: 5_000,
      onDemandUsedCents: 2_500,
      onDemandUsedPercent: 50,
    });
  });

  it('preserves the billing reset for weekly plans with positive on-demand credits', () => {
    const summary = buildXaiBillingSummary({
      currentPeriod: {
        type: 'USAGE_PERIOD_TYPE_WEEKLY',
        end: '2026-07-29T00:00:00Z',
      },
      onDemandCap: { val: 5000 },
      onDemandUsed: { val: 1000 },
      billingPeriodEnd: '2026-08-01T00:00:00Z',
    });

    expect(summary).toMatchObject({
      periodType: 'weekly',
      onDemandCapCents: 5000,
      onDemandUsedCents: 1000,
      onDemandUsedPercent: 20,
      billingPeriodEnd: '2026-08-01T00:00:00Z',
    });
  });

  it('does not treat zero on-demand evidence as a billing boundary', () => {
    const summary = buildXaiBillingSummary({
      currentPeriod: {
        type: 'USAGE_PERIOD_TYPE_WEEKLY',
        start: '2026-09-05T00:00:00Z',
        end: '2026-09-12T00:00:00Z',
      },
      onDemandCap: { val: 0 },
      onDemandUsed: { val: 0 },
      billingPeriodStart: '2026-09-05T00:00:00Z',
      billingPeriodEnd: '2026-09-12T00:00:00Z',
    });

    expect(summary).toMatchObject({
      periodType: 'weekly',
      usagePercent: null,
      onDemandCapCents: 0,
      onDemandUsedCents: 0,
      usedCents: null,
    });
    expect(summary?.billingPeriodStart).toBeUndefined();
    expect(summary?.billingPeriodEnd).toBeUndefined();
  });
});

describe('mergeXaiBillingSummaries', () => {
  it('uses weekly fields from the primary summary and monthly fields from the fallback', () => {
    const weekly = buildXaiBillingSummary({
      currentPeriod: {
        type: 'weekly',
        start: '2026-07-01T00:00:00Z',
        end: '2026-07-08T00:00:00Z',
      },
      creditUsagePercent: 60,
      productUsage: [{ product: 'Grok 4', usagePercent: 75 }],
    });
    const monthly = buildXaiBillingSummary({
      monthly_limit: 10000,
      used: 2500,
      on_demand_cap: 5000,
      billing_period_end: '2026-08-01T00:00:00Z',
    });

    expect(mergeXaiBillingSummaries(weekly, monthly)).toMatchObject({
      periodType: 'weekly',
      usagePercent: 60,
      periodEnd: '2026-07-08T00:00:00Z',
      productUsage: [{ product: 'Grok 4', usagePercent: 75 }],
      monthlyLimitCents: 10000,
      usedCents: 2500,
      billingPeriodEnd: '2026-08-01T00:00:00Z',
    });
  });

  it('does not let weekly protobuf zero placeholders override legacy billing groups', () => {
    const weekly = buildXaiBillingSummary({
      currentPeriod: {
        type: 'weekly',
        start: '2026-08-13T00:00:00Z',
        end: '2026-08-20T00:00:00Z',
      },
      usage: {
        includedUsed: {},
        onDemandUsed: {},
        totalUsed: {},
      },
      onDemandCap: {},
      billingPeriodEnd: '2026-09-01T00:00:00Z',
    });
    const legacy = buildXaiBillingSummary({
      monthlyLimit: { val: 10_000 },
      used: { val: 12_500 },
      onDemandCap: { val: 5_000 },
      onDemandUsed: { val: 2_500 },
      billingPeriodEnd: '2026-09-01T00:00:00Z',
    });

    expect(mergeXaiBillingSummaries(weekly, legacy)).toMatchObject({
      periodType: 'weekly',
      usagePercent: null,
      monthlyLimitCents: 10_000,
      usedCents: 12_500,
      includedUsedCents: 10_000,
      usedPercent: 100,
      onDemandCapCents: 5_000,
      onDemandUsedCents: 2_500,
      onDemandUsedPercent: 50,
      billingPeriodEnd: '2026-09-01T00:00:00Z',
    });
  });

  it('keeps weekly and monthly billing reset boundaries separate', () => {
    const weekly = buildXaiBillingSummary({
      currentPeriod: {
        type: 'USAGE_PERIOD_TYPE_WEEKLY',
        start: '2026-09-05T00:00:00Z',
        end: '2026-09-12T00:00:00Z',
      },
      onDemandCap: { val: 0 },
      onDemandUsed: { val: 0 },
      billingPeriodStart: '2026-09-05T00:00:00Z',
      billingPeriodEnd: '2026-09-12T00:00:00Z',
    });
    const monthly = buildXaiBillingSummary({
      monthlyLimit: { val: 0 },
      used: { val: 0 },
      billingPeriodStart: '2026-09-01T00:00:00Z',
      billingPeriodEnd: '2026-10-01T00:00:00Z',
    });

    expect(mergeXaiBillingSummaries(weekly, monthly)).toMatchObject({
      periodType: 'weekly',
      usagePercent: null,
      periodStart: '2026-09-05T00:00:00Z',
      periodEnd: '2026-09-12T00:00:00Z',
      monthlyLimitCents: 0,
      billingPeriodStart: '2026-09-01T00:00:00Z',
      billingPeriodEnd: '2026-10-01T00:00:00Z',
      usedPercent: null,
    });
  });

  it('recomputes total usage when monthly and pay-as-you-go data come from different sources', () => {
    const weekly = buildXaiBillingSummary({
      currentPeriod: {
        type: 'weekly',
        start: '2026-08-13T00:00:00Z',
        end: '2026-08-20T00:00:00Z',
      },
      onDemandCap: { val: 5_000 },
      onDemandUsed: { val: 2_500 },
      billingPeriodEnd: '2026-09-01T00:00:00Z',
    });
    const legacy = buildXaiBillingSummary({
      monthlyLimit: { val: 10_000 },
      usage: {
        includedUsed: { val: 8_000 },
      },
      billingPeriodEnd: '2026-09-01T00:00:00Z',
    });

    expect(mergeXaiBillingSummaries(weekly, legacy)).toMatchObject({
      monthlyLimitCents: 10_000,
      usedCents: 10_500,
      includedUsedCents: 8_000,
      usedPercent: 80,
      onDemandCapCents: 5_000,
      onDemandUsedCents: 2_500,
      onDemandUsedPercent: 50,
    });
  });

  it('keeps conflicting unified billing fields over deprecated legacy values', () => {
    const unified = buildXaiBillingSummary({
      currentPeriod: {
        type: 'weekly',
        start: '2026-08-13T00:00:00Z',
        end: '2026-08-20T00:00:00Z',
      },
      monthlyLimit: { val: 20_000 },
      used: { val: 5_000 },
      onDemandCap: { val: 6_000 },
      onDemandUsed: { val: 1_000 },
      billingPeriodEnd: '2026-09-02T00:00:00Z',
    });
    const legacy = buildXaiBillingSummary({
      monthlyLimit: { val: 10_000 },
      used: { val: 9_000 },
      onDemandCap: { val: 2_000 },
      onDemandUsed: { val: 1_500 },
      billingPeriodEnd: '2026-09-01T00:00:00Z',
    });

    const merged = mergeXaiBillingSummaries(unified, legacy);
    expect(merged).toMatchObject({
      monthlyLimitCents: 20_000,
      usedCents: 5_000,
      includedUsedCents: 5_000,
      usedPercent: 25,
      onDemandCapCents: 6_000,
      onDemandUsedCents: 1_000,
      billingPeriodEnd: '2026-09-02T00:00:00Z',
    });
    expect(merged?.onDemandUsedPercent).toBeCloseTo(100 / 6);
  });

  it('uses partial legacy billing only to fill missing unified fields', () => {
    const unified = buildXaiBillingSummary({
      currentPeriod: {
        type: 'weekly',
        start: '2026-08-13T00:00:00Z',
        end: '2026-08-20T00:00:00Z',
      },
      usage: {
        includedUsed: { val: 5_000 },
      },
      onDemandCap: { val: 6_000 },
      onDemandUsed: { val: 1_000 },
    });
    const legacy = buildXaiBillingSummary({
      monthlyLimit: { val: 20_000 },
      billingPeriodEnd: '2026-09-01T00:00:00Z',
    });

    const merged = mergeXaiBillingSummaries(unified, legacy);
    expect(merged).toMatchObject({
      monthlyLimitCents: 20_000,
      usedCents: 6_000,
      includedUsedCents: 5_000,
      usedPercent: 25,
      onDemandCapCents: 6_000,
      onDemandUsedCents: 1_000,
      billingPeriodEnd: '2026-09-01T00:00:00Z',
    });
    expect(merged?.onDemandUsedPercent).toBeCloseTo(100 / 6);
  });
});

describe('fetchXaiQuota', () => {
  it('requests weekly and monthly billing and merges their summaries', async () => {
    mocks.request
      .mockResolvedValueOnce({
        statusCode: 200,
        hasStatusCode: true,
        header: {},
        bodyText: '',
        body: {
          config: {
            current_period: {
              type: 'weekly',
              start: '2026-07-01T00:00:00Z',
              end: '2026-07-08T00:00:00Z',
            },
            credit_usage_percent: 40,
            product_usage: [{ product: 'Grok 4', usage_percent: 25 }],
          },
        },
      })
      .mockResolvedValueOnce({
        statusCode: 200,
        hasStatusCode: true,
        header: {},
        bodyText: '',
        body: {
          config: {
            monthly_limit: 10000,
            used: 3000,
            on_demand_cap: 5000,
            billing_period_end: '2026-08-01T00:00:00Z',
          },
        },
      });

    const result = await fetchXaiQuota(
      {
        name: 'xai.json',
        type: 'xai',
        authIndex: 'xai-1',
        metadata: {
          user: {
            id: 'user-123',
          },
        },
      },
      t
    );

    expect(mocks.request).toHaveBeenCalledTimes(2);
    expect(mocks.request.mock.calls[0][0]).toMatchObject({
      authIndex: 'xai-1',
      method: 'GET',
      url: XAI_BILLING_WEEKLY_URL,
      header: expect.objectContaining({
        Authorization: 'Bearer $TOKEN$',
        'x-xai-token-auth': 'xai-grok-cli',
        'x-userid': 'user-123',
      }),
    });
    expect(mocks.request.mock.calls[1][0]).toMatchObject({
      authIndex: 'xai-1',
      method: 'GET',
      url: XAI_BILLING_MONTHLY_URL,
      header: expect.objectContaining({
        'x-userid': 'user-123',
      }),
    });
    expect(mocks.request.mock.calls[1][1]).toMatchObject({ timeout: 3000 });
    expect(result).toMatchObject({
      periodType: 'weekly',
      usagePercent: 40,
      productUsage: [{ product: 'Grok 4', usagePercent: 25 }],
      monthlyLimitCents: 10000,
      usedCents: 3000,
      billingPeriodEnd: '2026-08-01T00:00:00Z',
    });
  });

  it('preserves partial monthly summary and sets rateLimited when weekly billing returns 429', async () => {
    mocks.request
      .mockResolvedValueOnce({
        statusCode: 429,
        hasStatusCode: true,
        header: {},
        bodyText: 'Too Many Requests',
        body: null,
      })
      .mockResolvedValueOnce({
        statusCode: 200,
        hasStatusCode: true,
        header: {},
        bodyText: '',
        body: {
          config: {
            monthly_limit: 10000,
            used: 3000,
            on_demand_cap: 5000,
            billing_period_end: '2026-08-01T00:00:00Z',
          },
        },
      });

    const result = await fetchXaiQuota(
      {
        name: 'xai-429.json',
        type: 'xai',
        authIndex: 'xai-429',
      },
      t
    );

    expect(result.partial).toBe(true);
    expect(result.monthlyLimitCents).toBe(10000);
    expect(result.rateLimited).toBe(true);
    expect(result.diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ statusCode: 429 }),
      ])
    );
  });

  it('preserves the usable weekly summary and marks rateLimited when monthly billing returns 429', async () => {
    mocks.request
      .mockResolvedValueOnce({
        statusCode: 200,
        hasStatusCode: true,
        header: {},
        bodyText: '',
        body: {
          config: {
            current_period: {
              type: 'weekly',
              start: '2026-07-01T00:00:00Z',
              end: '2026-07-08T00:00:00Z',
            },
            credit_usage_percent: 40,
          },
        },
      })
      .mockResolvedValueOnce({
        statusCode: 429,
        hasStatusCode: true,
        header: {},
        bodyText: 'Too Many Requests',
        body: null,
      });

    const result = await fetchXaiQuota({ name: 'xai-monthly-429.json', type: 'xai', authIndex: 'xai-monthly-429' }, t);

    expect(result).toMatchObject({
      periodType: 'weekly',
      usagePercent: 40,
      partial: false,
      rateLimited: true,
    });
  });

  it('exposes a monthly 429 when weekly billing has no usable summary', async () => {
    mocks.request
      .mockResolvedValueOnce({
        statusCode: 500,
        hasStatusCode: true,
        header: {},
        bodyText: 'weekly unavailable',
        body: null,
      })
      .mockResolvedValueOnce({
        statusCode: 429,
        hasStatusCode: true,
        header: {},
        bodyText: 'Too Many Requests',
        body: null,
      });

    await expect(
      fetchXaiQuota({ name: 'xai-billing-429.json', type: 'xai', authIndex: 'xai-billing-429' }, t)
    ).rejects.toMatchObject({ status: 429, envelope: { statusCode: 429 } });
  });

  it('does not classify an ordinary monthly failure as rateLimited', async () => {
    mocks.request
      .mockResolvedValueOnce({
        statusCode: 200,
        hasStatusCode: true,
        header: {},
        bodyText: '',
        body: {
          config: {
            current_period: {
              type: 'weekly',
              start: '2026-07-01T00:00:00Z',
              end: '2026-07-08T00:00:00Z',
            },
            credit_usage_percent: 12,
          },
        },
      })
      .mockResolvedValueOnce({
        statusCode: 500,
        hasStatusCode: true,
        header: {},
        bodyText: 'monthly unavailable',
        body: null,
      });

    const result = await fetchXaiQuota({ name: 'xai-monthly-500.json', type: 'xai', authIndex: 'xai-monthly-500' }, t);

    expect(result.rateLimited).not.toBe(true);
  });

  it('keeps monthly billing data when weekly billing fails', async () => {
    mocks.request
      .mockResolvedValueOnce({
        statusCode: 500,
        hasStatusCode: true,
        header: {},
        bodyText: 'weekly down',
        body: null,
      })
      .mockResolvedValueOnce({
        statusCode: 200,
        hasStatusCode: true,
        header: {},
        bodyText: '',
        body: {
          config: {
            monthly_limit: 20000,
            used: 5000,
          },
        },
      });

    const result = await fetchXaiQuota(
      {
        name: 'xai.json',
        type: 'xai',
        authIndex: 'xai-1',
      },
      t
    );

    expect(result).toMatchObject({
      periodType: 'monthly',
      monthlyLimitCents: 20000,
      usedCents: 5000,
      usedPercent: 25,
      partial: true,
      diagnostics: [expect.objectContaining({ classification: 'upstream_error', statusCode: 500 })],
    });
  });

  it('keeps an authoritative weekly blocking failure when legacy monthly data is usable', async () => {
    mocks.request
      .mockResolvedValueOnce({
        statusCode: 402,
        hasStatusCode: true,
        header: {},
        bodyText: '{"code":"personal-team-blocked:spending-limit"}',
        body: { code: 'personal-team-blocked:spending-limit' },
      })
      .mockResolvedValueOnce({
        statusCode: 200,
        hasStatusCode: true,
        header: {},
        bodyText: '',
        body: { config: { monthly_limit: 20000, used: 5000 } },
      });

    const result = await probeXaiQuota({ name: 'xai.json', type: 'xai', authIndex: 'xai-1' }, t);

    expect(result).toMatchObject({
      partial: true,
      summary: { periodType: 'monthly', usedPercent: 25 },
      blockingFailure: {
        decision: { classification: 'spending_limit', suggestedAction: 'disable' },
      },
    });
  });

  it('keeps unified weekly billing healthy when the optional monthly endpoint fails', async () => {
    mocks.request
      .mockResolvedValueOnce({
        statusCode: 200,
        hasStatusCode: true,
        header: {},
        bodyText: '',
        body: {
          config: {
            current_period: {
              type: 'weekly',
              start: '2026-08-13T00:00:00Z',
              end: '2026-08-20T00:00:00Z',
            },
            credit_usage_percent: 3,
          },
        },
      })
      .mockResolvedValueOnce({
        statusCode: 402,
        hasStatusCode: true,
        header: {},
        bodyText: '{"code":"personal-team-blocked:spending-limit"}',
        body: { code: 'personal-team-blocked:spending-limit' },
      });

    const result = await probeXaiQuota({ name: 'xai.json', type: 'xai', authIndex: 'xai-1' }, t);

    expect(result).toMatchObject({
      partial: false,
      failures: [],
      summary: { periodType: 'weekly', usagePercent: 3 },
      statusCode: 200,
    });
    expect(result.blockingFailure).toBeUndefined();
  });

  it('falls back to official API identity health when both CLI billing endpoints deny access', async () => {
    mocks.request
      .mockResolvedValueOnce({
        statusCode: 403,
        hasStatusCode: true,
        header: {},
        bodyText: '{"error":"Access denied"}',
        body: { error: 'Access denied' },
      })
      .mockResolvedValueOnce({
        statusCode: 403,
        hasStatusCode: true,
        header: {},
        bodyText: '{"error":"Access denied"}',
        body: { error: 'Access denied' },
      })
      .mockResolvedValueOnce({
        statusCode: 200,
        hasStatusCode: true,
        header: {},
        bodyText: '',
        body: { user_id: 'user-1', team_id: 'team-1', team_blocked: false },
      });

    const result = await fetchXaiQuota(
      { name: 'paid-xai.json', type: 'xai', authIndex: 'xai-paid-1' },
      t
    );

    expect(mocks.request).toHaveBeenCalledTimes(3);
    expect(mocks.request.mock.calls[2][0]).toEqual({
      authIndex: 'xai-paid-1',
      method: 'GET',
      url: XAI_OFFICIAL_API_ME_URL,
      header: {
        Authorization: 'Bearer $TOKEN$',
        accept: 'application/json',
      },
    });
    expect(result).toMatchObject({
      periodType: 'unknown',
      usagePercent: null,
      productUsage: [],
      officialApiHealth: {
        source: 'api.x.ai/v1/me',
        userId: 'user-1',
        teamId: 'team-1',
        teamBlocked: false,
      },
      partial: false,
      diagnostics: [],
    });
  });

  it.each([
    {
      name: 'an explicit entitlement denial',
      statusCode: 403,
      body: { error: 'Need a Grok subscription' },
      classification: 'entitlement_denied',
    },
    {
      name: 'an ambiguous payment-required response',
      statusCode: 402,
      body: { error: 'Payment required' },
      classification: 'quota_or_entitlement_unknown',
    },
  ])(
    'does not call the official API fallback for $name',
    async ({ body, classification, statusCode }) => {
      mocks.request.mockResolvedValue({
        statusCode,
        hasStatusCode: true,
        header: {},
        bodyText: JSON.stringify(body),
        body,
      });

      await expect(
        fetchXaiQuota({ name: 'paid-xai.json', type: 'xai', authIndex: 'xai-paid-1' }, t)
      ).rejects.toMatchObject({
        decision: { classification },
      });

      expect(mocks.request).toHaveBeenCalledTimes(2);
      expect(mocks.request.mock.calls.map(([request]) => request.url)).not.toContain(
        XAI_OFFICIAL_API_ME_URL
      );
    }
  );

  it.each([
    { name: 'null team_blocked', body: { user_id: '', team_id: '', team_blocked: null } },
    {
      name: 'an invalid team_blocked value',
      body: { user_id: ' ', team_id: '', team_blocked: 'unknown' },
    },
    {
      name: 'a numeric team_blocked value',
      body: { user_id: '', team_id: '', team_blocked: 0 },
    },
    {
      name: 'a non-string identity value',
      body: { user_id: false, team_id: '', team_blocked: null },
    },
  ])('rejects official API identity payloads with empty IDs and $name', async ({ body }) => {
    mocks.request
      .mockResolvedValueOnce({
        statusCode: 403,
        hasStatusCode: true,
        header: {},
        bodyText: '{"error":"Access denied"}',
        body: { error: 'Access denied' },
      })
      .mockResolvedValueOnce({
        statusCode: 403,
        hasStatusCode: true,
        header: {},
        bodyText: '{"error":"Access denied"}',
        body: { error: 'Access denied' },
      })
      .mockResolvedValueOnce({
        statusCode: 200,
        hasStatusCode: true,
        header: {},
        bodyText: JSON.stringify(body),
        body,
      });

    await expect(
      fetchXaiQuota({ name: 'paid-xai.json', type: 'xai', authIndex: 'xai-paid-1' }, t)
    ).rejects.toBeInstanceOf(XaiProbeError);

    expect(mocks.request).toHaveBeenCalledTimes(3);
  });

  it('does not hide a blocked official API team behind the health fallback', async () => {
    mocks.request
      .mockResolvedValueOnce({
        statusCode: 403,
        hasStatusCode: true,
        header: {},
        bodyText: '{"error":"Access denied"}',
        body: { error: 'Access denied' },
      })
      .mockResolvedValueOnce({
        statusCode: 403,
        hasStatusCode: true,
        header: {},
        bodyText: '{"error":"Access denied"}',
        body: { error: 'Access denied' },
      })
      .mockResolvedValueOnce({
        statusCode: 200,
        hasStatusCode: true,
        header: {},
        bodyText: '',
        body: { user_id: 'user-1', team_id: 'team-1', team_blocked: true },
      });

    await expect(
      fetchXaiQuota({ name: 'paid-xai.json', type: 'xai', authIndex: 'xai-paid-1' }, t)
    ).rejects.toMatchObject({
      decision: { classification: 'spending_limit', suggestedAction: 'disable' },
    });
  });

  it('normalizes xAI RPC billing cycle and nested usage payloads', () => {
    const summary = buildXaiBillingSummary({
      billingCycle: {
        billingPeriodStart: '2026-05-01T00:00:00Z',
        billingPeriodEnd: '2026-06-01T00:00:00Z',
      },
      monthlyLimit: { val: 99900 },
      onDemandCap: { val: 0 },
      usage: {
        includedUsed: { val: 12345 },
        onDemandUsed: { val: 0 },
        totalUsed: { val: 12345 },
      },
    });

    expect(summary).toMatchObject({
      periodType: 'monthly',
      monthlyLimitCents: 99900,
      usedCents: 12345,
      includedUsedCents: 12345,
      onDemandUsedCents: 0,
      billingPeriodStart: '2026-05-01T00:00:00Z',
      billingPeriodEnd: '2026-06-01T00:00:00Z',
    });
    expect(summary?.usedPercent).toBeCloseTo(12.36, 2);
  });

  it('marks a one-sided xAI billing response as partial while keeping usable data', async () => {
    mocks.request
      .mockResolvedValueOnce({
        statusCode: 500,
        hasStatusCode: true,
        header: {},
        bodyText: 'weekly down',
        body: null,
      })
      .mockResolvedValueOnce({
        statusCode: 200,
        hasStatusCode: true,
        header: {},
        bodyText: '',
        body: { config: { monthly_limit: 20000, used: 5000 } },
      });

    const result = await probeXaiBilling({ name: 'xai.json', type: 'xai', authIndex: 'xai-1' }, t);

    expect(result).toMatchObject({
      partial: true,
      summary: { monthlyLimitCents: 20000, usedCents: 5000 },
      statusCode: 200,
    });
    expect(result.failures).toHaveLength(1);
  });

  it('ignores a deprecated monthly spending-limit response when weekly billing is usable', async () => {
    mocks.request
      .mockResolvedValueOnce({
        statusCode: 200,
        hasStatusCode: true,
        header: {},
        bodyText: '',
        body: { config: { credit_usage_percent: 3 } },
      })
      .mockResolvedValueOnce({
        statusCode: 402,
        hasStatusCode: true,
        header: {},
        bodyText: '{"code":"personal-team-blocked:spending-limit"}',
        body: { code: 'personal-team-blocked:spending-limit' },
      });

    const result = await probeXaiQuota({ name: 'xai.json', type: 'xai', authIndex: 'xai-1' }, t);

    expect(result).toMatchObject({
      partial: false,
      failures: [],
      summary: { usagePercent: 3 },
      statusCode: 200,
    });
    expect(result.blockingFailure).toBeUndefined();
  });

  it('keeps the unified weekly failure authoritative when both billing requests fail', async () => {
    mocks.request
      .mockResolvedValueOnce({
        statusCode: 500,
        hasStatusCode: true,
        header: {},
        bodyText: 'weekly down',
        body: null,
      })
      .mockResolvedValueOnce({
        statusCode: 402,
        hasStatusCode: true,
        header: {},
        bodyText: '{"code":"subscription:free-usage-exhausted"}',
        body: { code: 'subscription:free-usage-exhausted' },
      });

    await expect(
      probeXaiBilling({ name: 'xai.json', type: 'xai', authIndex: 'xai-1' }, t)
    ).rejects.toMatchObject({
      decision: { classification: 'upstream_error', suggestedAction: 'keep' },
    });
  });

  it('does not let legacy monthly auth errors override the weekly failure', async () => {
    mocks.request
      .mockResolvedValueOnce({
        statusCode: 403,
        hasStatusCode: true,
        header: {},
        bodyText: 'forbidden',
        body: { error: 'forbidden' },
      })
      .mockResolvedValueOnce({
        statusCode: 401,
        hasStatusCode: true,
        header: {},
        bodyText: 'invalid credentials',
        body: { error: 'invalid credentials' },
      });

    await expect(
      probeXaiBilling({ name: 'xai.json', type: 'xai', authIndex: 'xai-1' }, t)
    ).rejects.toMatchObject({
      decision: { classification: 'permission_unknown', suggestedAction: 'keep' },
    });
  });

  it('does not let legacy monthly entitlement denial override the weekly failure', async () => {
    mocks.request
      .mockResolvedValueOnce({
        statusCode: 403,
        hasStatusCode: true,
        header: {},
        bodyText: 'forbidden',
        body: { error: 'forbidden' },
      })
      .mockResolvedValueOnce({
        statusCode: 403,
        hasStatusCode: true,
        header: {},
        bodyText: 'Need a Grok subscription',
        body: { error: 'Need a Grok subscription' },
      })
      .mockResolvedValueOnce({
        statusCode: 503,
        hasStatusCode: true,
        header: {},
        bodyText: 'identity unavailable',
        body: { error: 'identity unavailable' },
      });

    await expect(
      fetchXaiQuota({ name: 'xai.json', type: 'xai', authIndex: 'xai-1' }, t)
    ).rejects.toMatchObject({
      decision: { classification: 'permission_unknown', suggestedAction: 'keep' },
    });
    expect(mocks.request).toHaveBeenCalledTimes(3);
    expect(mocks.request.mock.calls[2][0]).toMatchObject({ url: XAI_OFFICIAL_API_ME_URL });
  });

  it('throws the upstream error when weekly and monthly billing both fail', async () => {
    mocks.request
      .mockResolvedValueOnce({
        statusCode: 500,
        hasStatusCode: true,
        header: {},
        bodyText: 'weekly down',
        body: null,
      })
      .mockResolvedValueOnce({
        statusCode: 503,
        hasStatusCode: true,
        header: {},
        bodyText: 'monthly down',
        body: null,
      });

    await expect(
      fetchXaiQuota(
        {
          name: 'xai.json',
          type: 'xai',
          authIndex: 'xai-1',
        },
        t
      )
    ).rejects.toThrow('500 weekly down');
  });

  it('classifies empty successful xAI billing payloads as protocol changes', async () => {
    mocks.request.mockResolvedValue({
      statusCode: 200,
      hasStatusCode: true,
      header: {},
      bodyText: '',
      body: { config: {} },
    });

    await expect(
      probeXaiBilling({ name: 'xai.json', type: 'xai', authIndex: 'xai-1' }, t)
    ).rejects.toMatchObject({
      decision: { classification: 'protocol_changed', suggestedAction: 'keep' },
    });
  });

  it.each([402, 429])(
    'preserves xAI free usage exhaustion under HTTP %i as a structured error',
    async (statusCode) => {
      mocks.request.mockResolvedValue({
        statusCode,
        hasStatusCode: true,
        header: { 'retry-after': ['3600'] },
        bodyText: '{"code":"subscription:free-usage-exhausted"}',
        body: { code: 'subscription:free-usage-exhausted' },
      });

      const promise = fetchXaiQuota({ name: 'xai.json', type: 'xai', authIndex: 'xai-1' }, t);

      await expect(promise).rejects.toMatchObject({
        name: 'XaiProbeError',
        status: statusCode,
        decision: {
          classification: 'free_quota_exhausted',
          suggestedAction: 'disable',
          retryAfterSeconds: 3600,
        },
      });
    }
  );

  it('classifies an xAI spending limit without treating it as invalid auth', async () => {
    mocks.request.mockResolvedValue({
      statusCode: 403,
      hasStatusCode: true,
      header: {},
      bodyText: '{"code":"personal-team-blocked:spending-limit"}',
      body: { code: 'personal-team-blocked:spending-limit' },
    });

    await expect(
      fetchXaiQuota({ name: 'xai.json', type: 'xai', authIndex: 'xai-1' }, t)
    ).rejects.toMatchObject({
      decision: {
        classification: 'spending_limit',
        suggestedAction: 'disable',
      },
    });
  });

  it('keeps generic xAI 403 responses reviewable and non-destructive', async () => {
    mocks.request.mockResolvedValue({
      statusCode: 403,
      hasStatusCode: true,
      header: {},
      bodyText: '{"error":"Forbidden"}',
      body: { error: 'Forbidden' },
    });

    await expect(
      fetchXaiQuota({ name: 'xai.json', type: 'xai', authIndex: 'xai-1' }, t)
    ).rejects.toMatchObject({
      decision: {
        classification: 'permission_unknown',
        suggestedAction: 'keep',
        needsReview: true,
      },
    });
  });

  it('reports an outdated Grok client without suggesting account mutation', async () => {
    mocks.request.mockResolvedValue({
      statusCode: 426,
      hasStatusCode: true,
      header: {},
      bodyText: '{"error":"client version is too old"}',
      body: { error: 'client version is too old' },
    });

    try {
      await fetchXaiQuota({ name: 'xai.json', type: 'xai', authIndex: 'xai-1' }, t);
      throw new Error('expected fetchXaiQuota to reject');
    } catch (error) {
      expect(error).toBeInstanceOf(XaiProbeError);
      expect(error).toMatchObject({
        decision: {
          classification: 'client_outdated',
          suggestedAction: 'keep',
        },
      });
    }
  });
  it('sends Grok client 1.0.46 headers on weekly and monthly billing requests', async () => {
    mocks.request
      .mockResolvedValueOnce({
        statusCode: 200,
        hasStatusCode: true,
        header: {},
        bodyText: '',
        body: {
          config: {
            current_period: {
              type: 'weekly',
              start: '2026-07-01T00:00:00Z',
              end: '2026-07-08T00:00:00Z',
            },
            credit_usage_percent: 20,
            product_usage: [],
          },
        },
      })
      .mockResolvedValueOnce({
        statusCode: 200,
        hasStatusCode: true,
        header: {},
        bodyText: '',
        body: {
          config: {
            monthly_limit: 10000,
            used: 3000,
            billing_period_end: '2026-08-01T00:00:00Z',
          },
        },
      });

    await fetchXaiQuota({ name: 'xai.json', type: 'xai', authIndex: 'xai-1' }, t);

    expect(mocks.request).toHaveBeenCalledTimes(2);
    expect(mocks.request.mock.calls[0]?.[0]).toMatchObject({
      url: XAI_BILLING_WEEKLY_URL,
      header: {
        'x-grok-client-version': '1.0.46',
        'user-agent': 'grok-pager/1.0.46 grok-shell/1.0.46 (macos; aarch64)',
      },
    });
    expect(mocks.request.mock.calls[1]?.[0]).toMatchObject({
      url: XAI_BILLING_MONTHLY_URL,
      header: {
        'x-grok-client-version': '1.0.46',
        'user-agent': 'grok-pager/1.0.46 grok-shell/1.0.46 (macos; aarch64)',
      },
    });
  });

  it('does not switch to Official API on HTTP 426 and attaches sanitized billing clientContext', async () => {
    const file = Object.freeze({
      name: 'xai-conflict.json',
      type: 'xai',
      authIndex: 'xai-1',
      headers: Object.freeze({
        Authorization: 'Bearer super-secret-should-never-appear',
        'x-grok-client-version': '0.2.93',
      }),
    });
    mocks.request.mockResolvedValue({
      statusCode: 426,
      hasStatusCode: true,
      header: {},
      bodyText:
        '{"error":"Your client version 0.2.93 is too old. Please update to version 1.0.13 or later."}',
      body: {
        error:
          'Your client version 0.2.93 is too old. Please update to version 1.0.13 or later.',
      },
    });

    try {
      await fetchXaiQuota(file, t);
      throw new Error('expected fetchXaiQuota to reject');
    } catch (error) {
      expect(error).toBeInstanceOf(XaiProbeError);
      expect(error).toMatchObject({
        status: 426,
        decision: { classification: 'client_outdated', suggestedAction: 'keep' },
        clientContext: {
          stage: 'billing_weekly',
          clientVersion: '1.0.46',
          minimumVersion: '1.0.13',
          customInferenceUserAgent: null,
          headerConflicts: [{ header: 'x-grok-client-version', value: '0.2.93' }],
        },
      });
    }

    expect(mocks.request).toHaveBeenCalledTimes(2);
    expect(mocks.request.mock.calls.map((call) => call[0].url)).not.toContain(
      XAI_OFFICIAL_API_ME_URL
    );
  });

  it('formats partial HTTP 426 diagnostics with stage, version, conflicts, and scrubbed upstream secrets', async () => {
    mocks.request
      .mockResolvedValueOnce({
        statusCode: 426,
        hasStatusCode: true,
        header: {},
        bodyText:
          '{"error":"Please update to version 1.0.13. Bearer secret-jwt-token sk-abc123"}',
        body: {
          error: 'Please update to version 1.0.13. Bearer secret-jwt-token sk-abc123',
        },
      })
      .mockResolvedValueOnce({
        statusCode: 200,
        hasStatusCode: true,
        header: {},
        bodyText: '',
        body: {
          config: {
            monthly_limit: 10000,
            used: 3000,
            billing_period_end: '2026-08-01T00:00:00Z',
          },
        },
      });

    const result = await fetchXaiQuota(
      {
        name: 'xai-partial-426.json',
        type: 'xai',
        authIndex: 'xai-1',
        metadata: {
          'header:x-grok-client-version': '0.2.93',
        },
      },
      t
    );

    expect(result.partial).toBe(true);
    expect(result.diagnostics).toEqual([
      {
        classification: 'client_outdated',
        statusCode: 426,
        message:
          'stage=billing_weekly, clientVersion=1.0.46, requiredMinVersion=1.0.13, customAuthHeaders=x-grok-client-version:0.2.93 | 426 {"error":"Please update to version 1.0.13. Bearer [redacted] [redacted]"}',
      },
    ]);
  });

  it('fails closed with client_outdated when weekly billing returns 426 and monthly returns 429', async () => {
    mocks.request
      .mockResolvedValueOnce({
        statusCode: 426,
        hasStatusCode: true,
        header: {},
        bodyText: '{"error":"Your client version 0.2.93 is too old. Please update to version 1.0.13"}',
        body: {
          error: 'Your client version 0.2.93 is too old. Please update to version 1.0.13',
        },
      })
      .mockResolvedValueOnce({
        statusCode: 429,
        hasStatusCode: true,
        header: {},
        bodyText: 'Too Many Requests',
        body: null,
      });

    await expect(
      fetchXaiQuota({ name: 'xai-426-vs-429.json', type: 'xai', authIndex: 'xai-1' }, t)
    ).rejects.toMatchObject({
      status: 426,
      decision: { classification: 'client_outdated', suggestedAction: 'keep' },
    });
  });

  it('scrubs upstream secrets from rejected HTTP 426 XaiProbeError message', async () => {
    const rawBodyText =
      '{"access_token":"raw-billing-access","authorization":"Basic dXNlcjpwYXNz","cookie":"sid=raw-cookie","x-api-key":"xai-secret-api-key-123456789012","error":"Please update to version 1.0.13 Bearer \\"quoted-tok\\" Bearer: colon-tok Bearer abc:def eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c2VyMSJ9.sig_nature_1234"}';
    mocks.request.mockResolvedValue({
      statusCode: 426,
      hasStatusCode: true,
      header: {},
      bodyText: rawBodyText,
      body: null,
    });

    try {
      await fetchXaiQuota({ name: 'xai-426-secret.json', type: 'xai', authIndex: 'xai-1' }, t);
      throw new Error('expected fetchXaiQuota to reject');
    } catch (error) {
      expect(error).toBeInstanceOf(XaiProbeError);
      const message = (error as Error).message;
      for (const secret of [
        'raw-billing-access',
        'dXNlcjpwYXNz',
        'raw-cookie',
        'xai-secret-api-key-123456789012',
        'quoted-tok',
        'colon-tok',
        'abc:def',
        'eyJhbGciOiJIUzI1NiJ9',
      ]) {
        expect(message).not.toContain(secret);
      }
      expect(message).toContain('Please update to version 1.0.13');
    }
  });

});

describe('probeXaiInference', () => {
  it('defaults missing auth metadata to the OAuth CLI endpoint', async () => {
    const body = completedXaiInferenceResponse();
    mocks.request.mockResolvedValue({
      statusCode: 200,
      hasStatusCode: true,
      header: {},
      bodyText: JSON.stringify(body),
      body,
    });

    await probeXaiInference(
      {
        name: 'xai-legacy.json',
        type: 'xai',
        authIndex: 'xai-legacy-1',
        metadata: { base_url: XAI_OFFICIAL_API_BASE_URL },
      },
      t
    );

    expect(mocks.request.mock.calls[0][0]).toMatchObject({
      url: `${XAI_CLI_CHAT_PROXY_BASE_URL}/responses`,
      header: {
        'x-xai-token-auth': 'xai-grok-cli',
        'x-grok-client-version': XAI_GROK_CLIENT_VERSION,
        'User-Agent': XAI_INFERENCE_USER_AGENT,
      },
    });
  });

  it('sends a non-streamed real inference request through the OAuth CLI endpoint', async () => {
    const body = completedXaiInferenceResponse();
    mocks.request.mockResolvedValue({
      statusCode: 200,
      hasStatusCode: true,
      header: {},
      bodyText: JSON.stringify(body),
      body,
    });

    const result = await probeXaiInference(
      {
        name: 'xai-oauth.json',
        type: 'xai',
        authIndex: 'xai-oauth-1',
        metadata: { auth_kind: 'oauth', user_id: 'user-123' },
      },
      t
    );

    expect(result).toEqual({ statusCode: 200 });
    expect(mocks.request).toHaveBeenCalledTimes(1);
    const request = mocks.request.mock.calls[0][0];
    expect(request).toMatchObject({
      authIndex: 'xai-oauth-1',
      method: 'POST',
      url: `${XAI_CLI_CHAT_PROXY_BASE_URL}/responses`,
      header: {
        Authorization: 'Bearer $TOKEN$',
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'x-xai-token-auth': 'xai-grok-cli',
        'x-grok-client-version': XAI_GROK_CLIENT_VERSION,
        'User-Agent': XAI_INFERENCE_USER_AGENT,
        'x-userid': 'user-123',
      },
    });
    expect(JSON.parse(request.data)).toEqual({
      model: DEFAULT_XAI_INSPECTION_MODEL,
      input: DEFAULT_XAI_INSPECTION_PROMPT,
      stream: false,
    });
  });

  it('uses the official endpoint without CLI-only headers for API credentials', async () => {
    const body = completedXaiInferenceResponse();
    mocks.request.mockResolvedValue({
      statusCode: 200,
      hasStatusCode: true,
      header: {},
      bodyText: JSON.stringify(body),
      body,
    });

    await probeXaiInference(
      {
        name: 'xai-api.json',
        type: 'xai',
        authIndex: 'xai-api-1',
        metadata: { auth_kind: 'api_key', using_api: true, user_id: 'user-123' },
      },
      t
    );

    expect(mocks.request.mock.calls[0][0]).toMatchObject({
      url: `${XAI_OFFICIAL_API_BASE_URL}/responses`,
      header: {
        Authorization: 'Bearer $TOKEN$',
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'User-Agent': XAI_INFERENCE_USER_AGENT,
      },
    });
    expect(mocks.request.mock.calls[0][0].header).not.toHaveProperty('x-xai-token-auth');
    expect(mocks.request.mock.calls[0][0].header).not.toHaveProperty('x-grok-client-version');
    expect(mocks.request.mock.calls[0][0].header).not.toHaveProperty('x-userid');
  });

  it('forces the official endpoint after verified official identity fallback', async () => {
    const body = completedXaiInferenceResponse();
    mocks.request.mockResolvedValue({
      statusCode: 200,
      hasStatusCode: true,
      header: {},
      bodyText: JSON.stringify(body),
      body,
    });

    await probeXaiInference(
      {
        name: 'xai-paid-oauth.json',
        type: 'xai',
        authIndex: 'xai-paid-oauth-1',
        metadata: { user_id: 'user-123' },
      },
      t,
      undefined,
      { routeMode: 'official' }
    );

    expect(mocks.request.mock.calls[0][0]).toMatchObject({
      url: `${XAI_OFFICIAL_API_BASE_URL}/responses`,
      header: {
        Authorization: 'Bearer $TOKEN$',
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'User-Agent': XAI_INFERENCE_USER_AGENT,
      },
    });
    expect(mocks.request.mock.calls[0][0].header).not.toHaveProperty('x-xai-token-auth');
    expect(mocks.request.mock.calls[0][0].header).not.toHaveProperty('x-grok-client-version');
    expect(mocks.request.mock.calls[0][0].header).not.toHaveProperty('x-userid');
  });

  it('uses the configured model and prompt in the real inference request', async () => {
    const body = completedXaiInferenceResponse();
    mocks.request.mockResolvedValue({
      statusCode: 200,
      hasStatusCode: true,
      header: {},
      bodyText: JSON.stringify(body),
      body,
    });

    await probeXaiInference({ name: 'xai.json', type: 'xai', authIndex: 'xai-1' }, t, undefined, {
      model: 'grok-custom',
      prompt: 'Return a short health response.',
      userAgent: 'xai-custom-agent',
    });

    expect(JSON.parse(mocks.request.mock.calls[0][0].data)).toMatchObject({
      model: 'grok-custom',
      input: 'Return a short health response.',
      stream: false,
    });
    expect(mocks.request.mock.calls[0][0].header).toMatchObject({
      'User-Agent': 'xai-custom-agent',
    });
  });

  it('honors explicit using_api=false even when auth_kind is absent', async () => {
    const body = completedXaiInferenceResponse();
    mocks.request.mockResolvedValue({
      statusCode: 200,
      hasStatusCode: true,
      header: {},
      bodyText: JSON.stringify(body),
      body,
    });

    await probeXaiInference(
      {
        name: 'xai-explicit-cli.json',
        type: 'xai',
        authIndex: 'xai-explicit-cli-1',
        metadata: { using_api: false, base_url: XAI_OFFICIAL_API_BASE_URL },
      },
      t
    );

    expect(mocks.request.mock.calls[0][0]).toMatchObject({
      url: `${XAI_CLI_CHAT_PROXY_BASE_URL}/responses`,
      header: { 'x-xai-token-auth': 'xai-grok-cli' },
    });
  });

  it('rejects a proxy response without status_code as a protocol change', async () => {
    mocks.request.mockResolvedValue({
      statusCode: 0,
      hasStatusCode: false,
      header: {},
      bodyText: '',
      body: '',
    });

    await expect(
      probeXaiInference({ name: 'xai.json', type: 'xai', authIndex: 'xai-1' }, t)
    ).rejects.toMatchObject({ decision: { classification: 'protocol_changed' } });
  });

  it.each([
    { statusCode: 401, body: { error: 'invalid credentials' }, classification: 'auth_invalid' },
    {
      statusCode: 402,
      body: { error: 'Payment required' },
      classification: 'quota_or_entitlement_unknown',
    },
    { statusCode: 429, body: { error: 'Too many requests' }, classification: 'rate_limited' },
  ])(
    'classifies an inference HTTP $statusCode response',
    async ({ statusCode, body, classification }) => {
      mocks.request.mockResolvedValue({
        statusCode,
        hasStatusCode: true,
        header: {},
        bodyText: JSON.stringify(body),
        body,
      });

      await expect(
        probeXaiInference({ name: 'xai.json', type: 'xai', authIndex: 'xai-1' }, t)
      ).rejects.toMatchObject({ decision: { classification } });
    }
  );

  it('rejects a successful HTTP response without completed model output', async () => {
    mocks.request.mockResolvedValue({
      statusCode: 200,
      hasStatusCode: true,
      header: {},
      bodyText: '',
      body: null,
    });

    await expect(
      probeXaiInference({ name: 'xai.json', type: 'xai', authIndex: 'xai-1' }, t)
    ).rejects.toMatchObject({ decision: { classification: 'protocol_changed' } });
  });

  it('accepts a completed non-streaming response with output text', async () => {
    const body = completedXaiInferenceResponse();
    mocks.request.mockResolvedValue({
      statusCode: 200,
      hasStatusCode: true,
      header: {},
      bodyText: JSON.stringify(body),
      body,
    });

    await expect(
      probeXaiInference({ name: 'xai.json', type: 'xai', authIndex: 'xai-1' }, t)
    ).resolves.toEqual({ statusCode: 200 });
  });

  it('upgrades legacy inference User-Agents to 1.0.46 while preserving custom User-Agents verbatim', async () => {
    const body = completedXaiInferenceResponse();
    mocks.request.mockResolvedValue({
      statusCode: 200,
      hasStatusCode: true,
      header: {},
      bodyText: JSON.stringify(body),
      body,
    });

    await probeXaiInference({ name: 'xai.json', type: 'xai', authIndex: 'xai-1' }, t, undefined, {
      userAgent: 'xai-grok-workspace/0.2.101',
    });
    await probeXaiInference({ name: 'xai.json', type: 'xai', authIndex: 'xai-1' }, t, undefined, {
      userAgent: 'xai-grok-workspace/1.0.44',
    });
    await probeXaiInference({ name: 'xai.json', type: 'xai', authIndex: 'xai-1' }, t, undefined, {
      userAgent: 'my-custom-agent/1.0',
    });
    await probeXaiInference({ name: 'xai.json', type: 'xai', authIndex: 'xai-1' }, t, undefined, {
      userAgent: 'xai-grok-workspace/0.2.93',
    });

    expect(mocks.request.mock.calls[0]?.[0].header).toMatchObject({
      'x-grok-client-version': '1.0.46',
      'User-Agent': 'xai-grok-workspace/1.0.46',
    });
    expect(mocks.request.mock.calls[1]?.[0].header).toMatchObject({
      'x-grok-client-version': '1.0.46',
      'User-Agent': 'xai-grok-workspace/1.0.46',
    });
    expect(mocks.request.mock.calls[2]?.[0].header).toMatchObject({
      'x-grok-client-version': '1.0.46',
      'User-Agent': 'my-custom-agent/1.0',
    });
    expect(mocks.request.mock.calls[3]?.[0].header).toMatchObject({
      'x-grok-client-version': '1.0.46',
      'User-Agent': 'xai-grok-workspace/0.2.93',
    });
  });

  it('attaches sanitized clientContext on HTTP 426 inference failures for both CLI proxy and Official API routes', async () => {
    mocks.request.mockResolvedValue({
      statusCode: 426,
      hasStatusCode: true,
      header: {},
      bodyText:
        '{"error":"Your client version 0.2.93 is too old. Please update to version 1.0.13 or later."}',
      body: {
        error:
          'Your client version 0.2.93 is too old. Please update to version 1.0.13 or later.',
      },
    });

    await expect(
      probeXaiInference(
        {
          name: 'xai-cli.json',
          type: 'xai',
          authIndex: 'xai-cli-1',
          headers: { 'user-agent': 'legacy-custom/0.1' },
        },
        t,
        undefined,
        { userAgent: 'my-custom-agent/1.0' }
      )
    ).rejects.toMatchObject({
      status: 426,
      decision: { classification: 'client_outdated', suggestedAction: 'keep' },
      clientContext: {
        stage: 'inference',
        clientVersion: '1.0.46',
        minimumVersion: '1.0.13',
        customInferenceUserAgent: 'my-custom-agent/1.0',
        headerConflicts: [{ header: 'user-agent', value: 'legacy-custom/0.1' }],
      },
    });

    await expect(
      probeXaiInference(
        {
          name: 'xai-api.json',
          type: 'xai',
          authIndex: 'xai-api-1',
          metadata: { using_api: true },
        },
        t,
        undefined,
        { userAgent: 'xai-grok-workspace/1.0.44' }
      )
    ).rejects.toMatchObject({
      status: 426,
      decision: { classification: 'client_outdated', suggestedAction: 'keep' },
      clientContext: {
        stage: 'official_api_inference',
        clientVersion: '1.0.46',
        minimumVersion: '1.0.13',
        customInferenceUserAgent: null,
        headerConflicts: [],
      },
    });
  });

  it('scrubs upstream secrets from inference HTTP 426 XaiProbeError message', async () => {
    mocks.request.mockResolvedValue({
      statusCode: 426,
      hasStatusCode: true,
      header: {},
      bodyText:
        'Authorization: Basic dXNlcjpwYXNz; Cookie: sid=inf-cookie; x-api-key: secret-inf-key; Bearer: inf-bearer-tok; eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJpbmYifQ.sig_nature_1234; xai-secret-api-key-123456789012; Please update to version 1.0.13',
      body: null,
    });

    try {
      await probeXaiInference({ name: 'xai-inf-426.json', type: 'xai', authIndex: 'xai-1' }, t);
      throw new Error('expected probeXaiInference to reject');
    } catch (error) {
      expect(error).toBeInstanceOf(XaiProbeError);
      const message = (error as Error).message;
      for (const secret of [
        'dXNlcjpwYXNz',
        'inf-cookie',
        'secret-inf-key',
        'inf-bearer-tok',
        'eyJhbGciOiJIUzI1NiJ9',
        'xai-secret-api-key-123456789012',
      ]) {
        expect(message).not.toContain(secret);
      }
      expect(message).toContain('Please update to version 1.0.13');
    }
  });
});

describe('fetchAntigravityQuota', () => {
  it('uses quota summary data and includes subscription plan data', async () => {
    mocks.getSubscription.mockResolvedValue({
      plan: 'pro',
      tierName: 'Antigravity Pro',
      tierId: 'g1-pro-tier',
    });
    mocks.request.mockResolvedValueOnce({
      statusCode: 200,
      hasStatusCode: true,
      header: {},
      bodyText: '',
      body: {
        groups: [
          {
            displayName: 'Gemini models',
            buckets: [
              {
                bucketId: 'gemini-weekly',
                displayName: 'Weekly limit',
                window: 'weekly',
                remainingFraction: 0.7,
                resetTime: '2026-07-02T00:00:00Z',
              },
            ],
          },
        ],
      },
    });

    const result = await fetchAntigravityQuota(
      {
        name: 'antigravity.json',
        type: 'antigravity',
        authIndex: 'ag-1',
        project_id: 'project-1',
      },
      t
    );

    expect(mocks.request).toHaveBeenCalledTimes(1);
    expect(mocks.request.mock.calls[0][0]).toMatchObject({
      url: ANTIGRAVITY_QUOTA_SUMMARY_URLS[0],
    });
    expect(mocks.getSubscription).toHaveBeenCalledWith('ag-1', undefined);
    expect(result.subscription).toEqual({
      plan: 'pro',
      tierName: 'Antigravity Pro',
      tierId: 'g1-pro-tier',
    });
    expect(result.groups[0]).toMatchObject({
      label: 'Gemini models',
      buckets: [
        {
          label: 'Weekly limit',
          remainingFraction: 0.7,
        },
      ],
    });
    expect(result.quotaInventoryObserved).toBe(true);
  });

  it('preserves quota groups and marks rateLimited when subscription returns 429', async () => {
    const error429 = new Error('Too Many Requests') as Error & { status?: number };
    error429.status = 429;
    mocks.getSubscription.mockRejectedValueOnce(error429);
    mocks.request.mockResolvedValueOnce({
      statusCode: 200,
      hasStatusCode: true,
      header: {},
      bodyText: '',
      body: {
        groups: [
          {
            displayName: 'Gemini models',
            buckets: [
              {
                bucketId: 'gemini-weekly',
                displayName: 'Weekly limit',
                window: 'weekly',
                remainingFraction: 0.8,
                resetTime: '2026-07-02T00:00:00Z',
              },
            ],
          },
        ],
      },
    });

    const result = await fetchAntigravityQuota(
      {
        name: 'antigravity-429.json',
        type: 'antigravity',
        authIndex: 'ag-429',
        project_id: 'project-429',
      },
      t
    );

    expect(result.groups).toHaveLength(1);
    expect(result.subscription).toBeNull();
    expect(result.rateLimited).toBe(true);
  });

  it('keeps Antigravity quota and subscription requests on the captured CPA scope', async () => {
    mocks.getSubscription.mockResolvedValue(null);
    mocks.request.mockResolvedValueOnce({
      statusCode: 200,
      hasStatusCode: true,
      header: {},
      bodyText: '',
      body: { groups: [] },
    });
    const requestScope = {
      apiBase: 'https://captured-cpa.example.test',
      managementKey: 'captured-key',
    };

    await fetchAntigravityQuota(
      {
        name: 'antigravity.json',
        type: 'antigravity',
        authIndex: 'ag-1',
        project_id: 'project-1',
      },
      t,
      requestScope
    );

    expect(mocks.getSubscription).toHaveBeenCalledWith('ag-1', requestScope);
    expect(mocks.request.mock.calls[0]?.[1]).toMatchObject({
      baseURL: 'https://captured-cpa.example.test/v0/management',
      headers: { Authorization: 'Bearer captured-key' },
      cpampScopedRequest: true,
    });
  });

  it('falls back to available models when summary endpoints have no usable data', async () => {
    ANTIGRAVITY_QUOTA_SUMMARY_URLS.forEach(() => {
      mocks.request.mockResolvedValueOnce({
        statusCode: 404,
        hasStatusCode: true,
        header: {},
        bodyText: 'not found',
        body: null,
      });
    });
    mocks.request.mockResolvedValueOnce({
      statusCode: 200,
      hasStatusCode: true,
      header: {},
      bodyText: '',
      body: {
        models: {
          'claude-sonnet-4-6': {
            displayName: 'Claude Sonnet 4.6',
            quotaInfo: { remainingFraction: 0.5 },
            apiProvider: 'API_PROVIDER_ANTHROPIC_VERTEX',
          },
          'gemini-3-pro-high': {
            displayName: 'Gemini 3 Pro',
            quotaInfo: { remainingFraction: 0.8 },
            apiProvider: 'API_PROVIDER_GOOGLE_GEMINI',
          },
        },
        agentModelSorts: [
          {
            groups: [{ modelIds: ['gemini-3-pro-high'] }],
          },
        ],
      },
    });

    const result = await fetchAntigravityQuota(
      {
        name: 'antigravity.json',
        type: 'antigravity',
        authIndex: 'ag-1',
        project_id: 'project-1',
      },
      t
    );

    expect(mocks.request).toHaveBeenCalledTimes(ANTIGRAVITY_QUOTA_SUMMARY_URLS.length + 1);
    expect(mocks.request.mock.calls[mocks.request.mock.calls.length - 1]?.[0]).toMatchObject({
      url: ANTIGRAVITY_AVAILABLE_MODELS_URLS[0],
    });
    expect(result.groups.map((group) => group.id)).toEqual(['claude-gpt', 'gemini']);
  });

  it('sends the generated Antigravity user agent', async () => {
    mocks.request.mockResolvedValue({
      statusCode: 403,
      hasStatusCode: true,
      header: {},
      bodyText: 'forbidden',
      body: null,
    });

    await expect(
      fetchAntigravityQuota(
        {
          name: 'antigravity.json',
          type: 'antigravity',
          authIndex: 'ag-1',
          project_id: 'project-1',
        },
        t
      )
    ).rejects.toThrow();

    expect(mocks.request.mock.calls[0][0]).toMatchObject({
      authIndex: 'ag-1',
      method: 'POST',
      header: expect.objectContaining({
        Authorization: 'Bearer $TOKEN$',
        'User-Agent': ANTIGRAVITY_USER_AGENT,
      }),
    });
  });

  it('fails fast on 429 response without retrying other fallback URLs', async () => {
    mocks.request.mockResolvedValueOnce({
      statusCode: 429,
      hasStatusCode: true,
      header: {},
      bodyText: 'rate limit exceeded',
      body: null,
    });

    await expect(
      fetchAntigravityQuota(
        {
          name: 'antigravity.json',
          type: 'antigravity',
          authIndex: 'ag-1',
          project_id: 'project-1',
        },
        t
      )
    ).rejects.toThrow();

    expect(mocks.request).toHaveBeenCalledTimes(1);
  });

  it('does not treat unrecognized successful endpoint payloads as a complete inventory', async () => {
    mocks.request.mockResolvedValue({
      statusCode: 200,
      hasStatusCode: true,
      header: {},
      bodyText: '',
      body: {},
    });

    const result = await fetchAntigravityQuota(
      {
        name: 'antigravity.json',
        type: 'antigravity',
        authIndex: 'ag-1',
        project_id: 'project-1',
      },
      t
    );

    expect(result.groups).toEqual([]);
    expect(result.quotaInventoryObserved).toBe(false);
  });

  it('accepts an explicit empty Antigravity group list as a complete inventory', async () => {
    mocks.request.mockResolvedValue({
      statusCode: 200,
      hasStatusCode: true,
      header: {},
      bodyText: '',
      body: { groups: [] },
    });

    const result = await fetchAntigravityQuota(
      {
        name: 'antigravity.json',
        type: 'antigravity',
        authIndex: 'ag-1',
        project_id: 'project-1',
      },
      t
    );

    expect(result.groups).toEqual([]);
    expect(result.quotaInventoryObserved).toBe(true);
  });
});

describe('CODEX_REQUEST_HEADERS', () => {
  it('uses the current codex-tui user agent for quota requests', () => {
    expect(CODEX_REQUEST_HEADERS['User-Agent']).toBe(
      'codex-tui/0.149.1 (Mac OS 26.5.2; arm64) iTerm.app/3.6.11 (codex-tui; 0.149.1)'
    );
  });
});

describe('fetchDevinQuota', () => {
  it('sends POST request to GetUserStatus with exact contract and no Authorization headers', async () => {
    mocks.request.mockResolvedValueOnce({
      statusCode: 200,
      hasStatusCode: true,
      header: {},
      bodyText: '',
      body: {
        userStatus: {
          planStatus: {
            planInfo: { planName: 'Pro' },
            dailyQuotaRemainingPercent: 54,
            dailyQuotaResetAtUnix: 1726400000,
          },
        },
      },
    });

    const file = { name: 'devin.json', type: 'devin', authIndex: 'devin-001' };
    const requestScope = { apiBase: 'https://cpa.example.com', managementKey: 'test-key' };
    const result = await fetchDevinQuota(file, t, requestScope);

    expect(mocks.request).toHaveBeenCalledTimes(1);
    const [payload, config] = mocks.request.mock.calls[0];

    expect(payload).toEqual({
      authIndex: 'devin-001',
      method: 'POST',
      url: 'https://server.codeium.com/exa.seat_management_pb.SeatManagementService/GetUserStatus',
      header: {
        'Content-Type': 'application/json',
        'Connect-Protocol-Version': '1',
      },
      data: JSON.stringify({
        metadata: {
          ideName: 'chisel',
          ideVersion: '3000.10.21',
          apiKey: '$TOKEN$',
          locale: 'en',
          os: 'darwin',
          extensionVersion: '3000.10.21',
          clientName: 'chisel',
        },
      }),
    });

    // Ensure NO Authorization or X-Api-Key headers exist on the proxied upstream request
    expect(payload.header['Authorization']).toBeUndefined();
    expect(payload.header['X-Api-Key']).toBeUndefined();

    // Verify requestScope is captured in axios config for CPA management call
    expect(config?.baseURL).toBe('https://cpa.example.com/v0/management');
    expect(config?.headers?.['Authorization']).toBe('Bearer test-key');
    expect(config?.cpampScopedRequest).toBe(true);

    expect(result.plan).toBe('Pro');
    expect(result.windows[0].remainingPercent).toBe(54);
    expect(result.windows[0].resetAtMs).toBe(1726400000000);
  });

  it('rejects without network request when identity is missing', async () => {
    // Missing authIndex
    await expect(
      fetchDevinQuota({ name: 'devin.json', type: 'devin' }, t)
    ).rejects.toThrow('devin_quota.missing_identity');

    // Missing fileName
    await expect(
      fetchDevinQuota({ name: '', type: 'devin', authIndex: 'devin-1' }, t)
    ).rejects.toThrow('devin_quota.missing_identity');

    expect(mocks.request).not.toHaveBeenCalled();
  });

  it('preserves error status codes like 429 and 401', async () => {
    mocks.request.mockResolvedValueOnce({
      statusCode: 429,
      hasStatusCode: true,
      header: {},
      bodyText: 'Rate limit exceeded',
    });

    const promise = fetchDevinQuota(
      { name: 'devin.json', type: 'devin', authIndex: 'devin-1' },
      t
    );
    await expect(promise).rejects.toMatchObject({ status: 429 });
  });

  it('throws empty_data on 200 response without quota observations', async () => {
    mocks.request.mockResolvedValueOnce({
      statusCode: 200,
      hasStatusCode: true,
      header: {},
      bodyText: '',
      body: {
        userStatus: {
          planStatus: {
            planInfo: { planName: 'Pro' },
          },
        },
      },
    });

    await expect(
      fetchDevinQuota({ name: 'devin.json', type: 'devin', authIndex: 'devin-1' }, t)
    ).rejects.toThrow('devin_quota.empty_data');
  });
});

