import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mocks } = vi.hoisted(() => ({
  mocks: {
    request: vi.fn(),
  },
}));

vi.mock('./apiCall', () => ({
  apiCallApi: {
    request: mocks.request,
  },
  getApiCallErrorMessage: (result: { statusCode: number; bodyText?: string }) =>
    `${result.statusCode} ${result.bodyText ?? ''}`.trim(),
}));

import { CODEX_RATE_LIMIT_RESET_CREDITS_CONSUME_URL } from '@/utils/quota/constants';
import {
  CODEX_RESET_CREDITS_CONSUME_TIMEOUT_MS,
  buildCodexUsageRequestHeaders,
  consumeCodexRateLimitResetCredit,
  createCodexRedeemRequestId,
} from './codexQuota';
beforeEach(() => {
  mocks.request.mockReset();
});

describe('buildCodexUsageRequestHeaders', () => {
  it('does not include Chatgpt-Account-Id when account id is missing', () => {
    const headers = buildCodexUsageRequestHeaders(null);

    expect(headers).not.toHaveProperty('Chatgpt-Account-Id');
    expect(headers.Authorization).toBe('Bearer $TOKEN$');
  });

  it('includes trimmed account id when available', () => {
    const headers = buildCodexUsageRequestHeaders(' account-123 ');

    expect(headers['Chatgpt-Account-Id']).toBe('account-123');
  });

  it('allows Codex inspection to override User-Agent', () => {
    const headers = buildCodexUsageRequestHeaders('account-123', {
      userAgent: 'codex-test-agent',
    });

    expect(headers['User-Agent']).toBe('codex-test-agent');
  });
});

describe('consumeCodexRateLimitResetCredit', () => {
  it('rejects before any HTTP call when creditId, redeemRequestId, authIndex, or accountId is invalid', async () => {
    await expect(
      consumeCodexRateLimitResetCredit(
        { name: 'codex.json', type: 'codex', authIndex: 'auth-1' },
        { creditId: '   ', redeemRequestId: 'req-1' }
      )
    ).rejects.toThrow();

    await expect(
      consumeCodexRateLimitResetCredit(
        { name: 'codex.json', type: 'codex', authIndex: 'auth-1' },
        { creditId: 'cred-1', redeemRequestId: '' }
      )
    ).rejects.toThrow();

    await expect(
      consumeCodexRateLimitResetCredit(
        { name: 'codex.json', type: 'codex' },
        { creditId: 'cred-1', redeemRequestId: 'req-1' }
      )
    ).rejects.toThrow();

    await expect(
      consumeCodexRateLimitResetCredit(
        {
          name: 'codex-invalid.json',
          type: 'codex',
          authIndex: 'auth-1',
          account_id: 'acct-a',
          chatgpt_account_id: 'acct-b',
        },
        { creditId: 'cred-1', redeemRequestId: 'req-1' }
      )
    ).rejects.toThrow();

    expect(mocks.request).not.toHaveBeenCalled();
  });

  it('posts explicit credit_id and redeem_request_id with Content-Type and 15s timeout', async () => {
    mocks.request.mockResolvedValue({
      statusCode: 200,
      hasStatusCode: true,
      header: {},
      bodyText: '{"code":"reset","credit":{"id":"cred-1"},"windows_reset":2}',
      body: { code: 'reset', credit: { id: 'cred-1' }, windows_reset: 2 },
    });

    const requestScope = {
      apiBase: 'https://captured-cpa.example.test',
      managementKey: 'captured-key',
    };
    const redeemRequestId = createCodexRedeemRequestId();
    const res = await consumeCodexRateLimitResetCredit(
      {
        name: 'codex-auth.json',
        type: 'codex',
        authIndex: ' auth-1 ',
        id_token: { account_id: 'acct-1' },
      },
      { creditId: ' cred-1 ', redeemRequestId },
      undefined,
      requestScope
    );

    expect(mocks.request).toHaveBeenCalledTimes(1);
    const [payload, config] = mocks.request.mock.calls[0];
    expect(payload).toMatchObject({
      authIndex: 'auth-1',
      method: 'POST',
      url: CODEX_RATE_LIMIT_RESET_CREDITS_CONSUME_URL,
      header: expect.objectContaining({
        Authorization: 'Bearer $TOKEN$',
        'Chatgpt-Account-Id': 'acct-1',
        'Content-Type': 'application/json',
      }),
    });
    expect(JSON.parse(payload.data)).toEqual({
      redeem_request_id: redeemRequestId,
      credit_id: 'cred-1',
    });
    expect(config).toMatchObject({
      baseURL: 'https://captured-cpa.example.test/v0/management',
      headers: { Authorization: 'Bearer captured-key' },
      cpampScopedRequest: true,
      timeout: CODEX_RESET_CREDITS_CONSUME_TIMEOUT_MS,
    });
    // Caller requestScope must remain unmutated.
    expect(requestScope).toEqual({
      apiBase: 'https://captured-cpa.example.test',
      managementKey: 'captured-key',
    });
    expect(res).toMatchObject({
      statusCode: 200,
      outcome: 'reset',
      code: 'reset',
      redeemRequestId,
      requestedCreditId: 'cred-1',
      consumedCreditId: 'cred-1',
      consumedCreditMismatch: false,
      windowsReset: 2,
    });
  });

  it('flags consumedCreditMismatch when upstream reports a different credit id on reset or already_redeemed', async () => {
    mocks.request.mockResolvedValueOnce({
      statusCode: 200,
      hasStatusCode: true,
      header: {},
      bodyText: '',
      body: { code: 'already_redeemed', credit: { id: 'cred-other' }, windows_reset: 1 },
    });

    const res = await consumeCodexRateLimitResetCredit(
      { name: 'codex.json', type: 'codex', authIndex: 'auth-1' },
      { creditId: 'cred-1', redeemRequestId: 'req-1' }
    );

    expect(res).toMatchObject({
      statusCode: 200,
      outcome: 'already_redeemed',
      requestedCreditId: 'cred-1',
      consumedCreditId: 'cred-other',
      consumedCreditMismatch: true,
      windowsReset: 1,
    });
  });

  it('classifies nothing_to_reset, no_credit (2xx and 4xx), unsupported_credit_id, and rejected responses', async () => {
    const file = { name: 'codex.json', type: 'codex', authIndex: 'auth-1' };

    mocks.request.mockResolvedValueOnce({
      statusCode: 200,
      hasStatusCode: true,
      header: {},
      bodyText: '',
      body: { code: 'nothing_to_reset' },
    });
    expect(
      (await consumeCodexRateLimitResetCredit(file, { creditId: 'c1', redeemRequestId: 'r1' }))
        .outcome
    ).toBe('nothing_to_reset');

    mocks.request.mockResolvedValueOnce({
      statusCode: 400,
      hasStatusCode: true,
      header: {},
      bodyText: '{"code":"no_credit","message":"credit_id no longer available"}',
      body: { code: 'no_credit', message: 'credit_id no longer available' },
    });
    expect(
      (await consumeCodexRateLimitResetCredit(file, { creditId: 'c1', redeemRequestId: 'r2' }))
        .outcome
    ).toBe('no_credit');

    mocks.request.mockResolvedValueOnce({
      statusCode: 409,
      hasStatusCode: true,
      header: {},
      bodyText: '{"code":"already_redeemed","credit":{"id":"c1"}}',
      body: { code: 'already_redeemed', credit: { id: 'c1' } },
    });
    expect(
      (await consumeCodexRateLimitResetCredit(file, { creditId: 'c1', redeemRequestId: 'r3' }))
        .outcome
    ).toBe('already_redeemed');

    mocks.request.mockResolvedValueOnce({
      statusCode: 422,
      hasStatusCode: true,
      header: {},
      bodyText:
        '{"detail":[{"type":"extra_forbidden","loc":["body","credit_id"],"msg":"Extra inputs are not permitted"}]}',
      body: {
        detail: [
          {
            type: 'extra_forbidden',
            loc: ['body', 'credit_id'],
            msg: 'Extra inputs are not permitted',
          },
        ],
      },
    });
    expect(
      (await consumeCodexRateLimitResetCredit(file, { creditId: 'c1', redeemRequestId: 'r4' }))
        .outcome
    ).toBe('unsupported_credit_id');

    mocks.request.mockResolvedValueOnce({
      statusCode: 400,
      hasStatusCode: true,
      header: {},
      bodyText: '{"error":{"message":"Unknown field: credit_id"}}',
      body: { error: { message: 'Unknown field: credit_id' } },
    });
    expect(
      (await consumeCodexRateLimitResetCredit(file, { creditId: 'c1', redeemRequestId: 'r5' }))
        .outcome
    ).toBe('unsupported_credit_id');

    mocks.request.mockResolvedValueOnce({
      statusCode: 403,
      hasStatusCode: true,
      header: {},
      bodyText: 'Forbidden',
      body: null,
    });
    expect(
      (await consumeCodexRateLimitResetCredit(file, { creditId: 'c1', redeemRequestId: 'r6' }))
        .outcome
    ).toBe('rejected');
  });

  it('classifies timeout, network error, 408, 409 without business code, 5xx, missing statusCode, and 2xx with missing/unrecognized/non-JSON code as outcome_unknown', async () => {
    const file = { name: 'codex.json', type: 'codex', authIndex: 'auth-1' };

    mocks.request.mockRejectedValueOnce(new Error('timeout of 15000ms exceeded'));
    expect(
      (await consumeCodexRateLimitResetCredit(file, { creditId: 'c1', redeemRequestId: 'r1' }))
        .outcome
    ).toBe('outcome_unknown');

    mocks.request.mockResolvedValueOnce({
      statusCode: 408,
      hasStatusCode: true,
      header: {},
      bodyText: 'Request Timeout',
      body: null,
    });
    expect(
      (await consumeCodexRateLimitResetCredit(file, { creditId: 'c1', redeemRequestId: 'r2' }))
        .outcome
    ).toBe('outcome_unknown');

    mocks.request.mockResolvedValueOnce({
      statusCode: 409,
      hasStatusCode: true,
      header: {},
      bodyText: '{"error":"conflict"}',
      body: { error: 'conflict' },
    });
    expect(
      (await consumeCodexRateLimitResetCredit(file, { creditId: 'c1', redeemRequestId: 'r3' }))
        .outcome
    ).toBe('outcome_unknown');

    mocks.request.mockResolvedValueOnce({
      statusCode: 503,
      hasStatusCode: true,
      header: {},
      bodyText: 'Service Unavailable',
      body: null,
    });
    expect(
      (await consumeCodexRateLimitResetCredit(file, { creditId: 'c1', redeemRequestId: 'r4' }))
        .outcome
    ).toBe('outcome_unknown');

    mocks.request.mockResolvedValueOnce({
      statusCode: 0,
      hasStatusCode: false,
      header: {},
      bodyText: '',
      body: null,
    });
    expect(
      (await consumeCodexRateLimitResetCredit(file, { creditId: 'c1', redeemRequestId: 'r5' }))
        .outcome
    ).toBe('outcome_unknown');

    mocks.request.mockResolvedValueOnce({
      statusCode: 200,
      hasStatusCode: true,
      header: {},
      bodyText: '{}',
      body: {},
    });
    expect(
      (await consumeCodexRateLimitResetCredit(file, { creditId: 'c1', redeemRequestId: 'r6' }))
        .outcome
    ).toBe('outcome_unknown');

    mocks.request.mockResolvedValueOnce({
      statusCode: 200,
      hasStatusCode: true,
      header: {},
      bodyText: '{"code":"future_unknown"}',
      body: { code: 'future_unknown' },
    });
    expect(
      (await consumeCodexRateLimitResetCredit(file, { creditId: 'c1', redeemRequestId: 'r7' }))
        .outcome
    ).toBe('outcome_unknown');

    mocks.request.mockResolvedValueOnce({
      statusCode: 200,
      hasStatusCode: true,
      header: {},
      bodyText: '<html>ok</html>',
      body: null,
    });
    expect(
      (await consumeCodexRateLimitResetCredit(file, { creditId: 'c1', redeemRequestId: 'r8' }))
        .outcome
    ).toBe('outcome_unknown');
  });

  it('inspects thrown 4xx error response data for business codes and unsupported_credit_id', async () => {
    const file = { name: 'codex.json', type: 'codex', authIndex: 'auth-1' };

    mocks.request.mockRejectedValueOnce(
      Object.assign(new Error('Request failed with status code 422'), {
        response: {
          status: 422,
          data: {
            detail: [
              {
                type: 'extra_forbidden',
                loc: ['body', 'credit_id'],
                msg: 'Extra inputs are not permitted',
              },
            ],
          },
        },
      })
    );
    expect(
      (await consumeCodexRateLimitResetCredit(file, { creditId: 'c1', redeemRequestId: 'r1' }))
        .outcome
    ).toBe('unsupported_credit_id');

    mocks.request.mockRejectedValueOnce(
      Object.assign(new Error('Request failed with status code 400'), {
        response: {
          status: 400,
          data: { code: 'no_credit', message: 'credit unavailable' },
        },
      })
    );
    expect(
      (await consumeCodexRateLimitResetCredit(file, { creditId: 'c1', redeemRequestId: 'r2' }))
        .outcome
    ).toBe('no_credit');

    mocks.request.mockRejectedValueOnce(
      Object.assign(new Error('Request failed with status code 409'), {
        response: {
          status: 409,
          data: { code: 'already_redeemed', credit: { id: 'c-other' } },
        },
      })
    );
    expect(
      await consumeCodexRateLimitResetCredit(file, { creditId: 'c1', redeemRequestId: 'r3' })
    ).toMatchObject({
      statusCode: 409,
      outcome: 'already_redeemed',
      consumedCreditId: 'c-other',
      consumedCreditMismatch: true,
    });
  });

  it('generates RFC 4122 UUID v4 redeem_request_id when crypto.randomUUID is unavailable', () => {
    const uuidV4Pattern =
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    try {
      vi.stubGlobal('crypto', {
        getRandomValues: (arr: Uint8Array) => {
          for (let i = 0; i < arr.length; i += 1) {
            arr[i] = (i * 19 + 7) & 0xff;
          }
          return arr;
        },
      });
      expect(createCodexRedeemRequestId()).toMatch(uuidV4Pattern);

      vi.stubGlobal('crypto', undefined);
      expect(createCodexRedeemRequestId()).toMatch(uuidV4Pattern);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('extracts consumedCreditId from credit.credit_id and top-level credit_id and flags mismatch', async () => {
    const file = { name: 'codex.json', type: 'codex', authIndex: 'auth-1' };

    mocks.request.mockResolvedValueOnce({
      statusCode: 200,
      hasStatusCode: true,
      header: {},
      bodyText: JSON.stringify({ code: 'reset', credit: { credit_id: 'cred-alt-1' } }),
      body: { code: 'reset', credit: { credit_id: 'cred-alt-1' } },
    });
    await expect(
      consumeCodexRateLimitResetCredit(file, { creditId: 'cred-expected', redeemRequestId: 'r-alt-1' })
    ).resolves.toMatchObject({
      outcome: 'reset',
      consumedCreditId: 'cred-alt-1',
      consumedCreditMismatch: true,
    });

    mocks.request.mockResolvedValueOnce({
      statusCode: 200,
      hasStatusCode: true,
      header: {},
      bodyText: JSON.stringify({ code: 'already_redeemed', credit_id: 'cred-alt-2' }),
      body: { code: 'already_redeemed', credit_id: 'cred-alt-2' },
    });
    await expect(
      consumeCodexRateLimitResetCredit(file, { creditId: 'cred-expected', redeemRequestId: 'r-alt-2' })
    ).resolves.toMatchObject({
      outcome: 'already_redeemed',
      consumedCreditId: 'cred-alt-2',
      consumedCreditMismatch: true,
    });
  });

  it('accepts arbitrary non-empty string redeem_request_id per upstream contract while rejecting empty or whitespace', async () => {
    const file = { name: 'codex.json', type: 'codex', authIndex: 'auth-1' };
    await expect(
      consumeCodexRateLimitResetCredit(file, { creditId: 'cred-1', redeemRequestId: '   ' })
    ).rejects.toThrow();

    mocks.request.mockResolvedValueOnce({
      statusCode: 200,
      hasStatusCode: true,
      header: {},
      bodyText: '{"code":"reset","credit":{"id":"cred-1"}}',
      body: { code: 'reset', credit: { id: 'cred-1' } },
    });

    const res = await consumeCodexRateLimitResetCredit(file, {
      creditId: 'cred-1',
      redeemRequestId: '  non-uuid-idempotency-key-42  ',
    });
    expect(res.outcome).toBe('reset');
    expect(res.redeemRequestId).toBe('non-uuid-idempotency-key-42');
    expect(JSON.parse(mocks.request.mock.calls[0][0].data)).toEqual({
      redeem_request_id: 'non-uuid-idempotency-key-42',
      credit_id: 'cred-1',
    });
  });
});
