import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthFileItem } from '@/types';
import {
  CODEX_RESET_CREDITS_CONSUME_TIMEOUT_MS,
  buildCodexUsageRequestHeaders,
  consumeCodexRateLimitResetCredit,
  createCodexRedeemRequestId,
  requestCodexUsagePayload,
  requestCodexUsageRaw,
} from './codexQuota';

const { apiCallRequestMock } = vi.hoisted(() => ({
  apiCallRequestMock: vi.fn(),
}));

vi.mock('./apiCall', async () => {
  const actual = await vi.importActual<typeof import('./apiCall')>('./apiCall');
  return {
    ...actual,
    apiCallApi: {
      ...actual.apiCallApi,
      request: apiCallRequestMock,
    },
  };
});

const baseCodexFile: AuthFileItem = {
  name: 'codex.json',
  type: 'codex',
  auth_index: 'auth-1',
  account_id: 'acct-1',
};

describe('codexQuota API service', () => {
  beforeEach(() => {
    apiCallRequestMock.mockReset();
  });

  it('requests raw Codex usage through apiCall with standard headers', async () => {
    apiCallRequestMock.mockResolvedValueOnce({
      statusCode: 200,
      hasStatusCode: true,
      header: {},
      bodyText: '',
      body: {
        plan_type: 'plus',
        rate_limit: {
          primary_window: { used_percent: 25 },
        },
      },
    });

    const { result, payload } = await requestCodexUsageRaw({
      authIndex: 'auth-1',
      accountId: 'acct-1',
    });

    expect(result.statusCode).toBe(200);
    expect(payload?.plan_type).toBe('plus');
    expect(apiCallRequestMock).toHaveBeenCalledWith(
      {
        authIndex: 'auth-1',
        method: 'GET',
        url: 'https://chatgpt.com/backend-api/wham/usage',
        header: buildCodexUsageRequestHeaders('acct-1'),
      },
      undefined
    );
  });

  it('throws emptyMessage when payload is missing in requestCodexUsagePayload', async () => {
    apiCallRequestMock.mockResolvedValueOnce({
      statusCode: 200,
      hasStatusCode: true,
      header: {},
      bodyText: 'invalid-json',
      body: null,
    });

    await expect(
      requestCodexUsagePayload({ authIndex: 'auth-1' }, { emptyMessage: 'Empty Codex quota' })
    ).rejects.toThrow('Empty Codex quota');
  });

  it('generates non-empty redeem request IDs', () => {
    const id1 = createCodexRedeemRequestId();
    const id2 = createCodexRedeemRequestId();
    expect(id1.length).toBeGreaterThan(8);
    expect(id2).not.toBe(id1);
  });

  it('rejects before HTTP call when auth_index, account_id, creditId, or redeemRequestId is invalid', async () => {
    await expect(
      consumeCodexRateLimitResetCredit({
        file: { name: 'codex.json', type: 'codex' },
        creditId: 'cr_1',
        redeemRequestId: 'req-1',
      })
    ).rejects.toThrow(/auth_index/i);

    await expect(
      consumeCodexRateLimitResetCredit({
        file: {
          ...baseCodexFile,
          metadata: { chatgpt_account_id: 'acct-conflict' },
        },
        creditId: 'cr_1',
        redeemRequestId: 'req-1',
      })
    ).rejects.toThrow(/account ID/i);

    await expect(
      consumeCodexRateLimitResetCredit({
        file: baseCodexFile,
        creditId: '   ',
        redeemRequestId: 'req-1',
      })
    ).rejects.toThrow(/credit_id/i);

    await expect(
      consumeCodexRateLimitResetCredit({
        file: baseCodexFile,
        creditId: 'cr_1',
        redeemRequestId: '',
      })
    ).rejects.toThrow(/redeem_request_id/i);

    expect(apiCallRequestMock).not.toHaveBeenCalled();
  });

  it('sends Content-Type, explicit credit_id + redeem_request_id JSON body, and timeout without mutating requestScope', async () => {
    apiCallRequestMock.mockResolvedValueOnce({
      statusCode: 200,
      hasStatusCode: true,
      header: {},
      bodyText: '',
      body: {
        code: 'reset',
        credit: { id: 'cr_target_1' },
        windows_reset: 2,
      },
    });

    const requestScope = Object.freeze({
      apiBase: 'https://manager.example.com',
      managementKey: 'secret-key',
    });

    const result = await consumeCodexRateLimitResetCredit({
      file: baseCodexFile,
      creditId: ' cr_target_1 ',
      redeemRequestId: ' req-uuid-1 ',
      requestScope,
    });

    expect(result).toMatchObject({
      statusCode: 200,
      outcome: 'reset',
      code: 'reset',
      redeemRequestId: 'req-uuid-1',
      requestedCreditId: 'cr_target_1',
      consumedCreditId: 'cr_target_1',
      consumedCreditMismatch: false,
      windowsReset: 2,
    });

    const [payloadArg, configArg] = apiCallRequestMock.mock.calls[0];
    expect(payloadArg).toEqual({
      authIndex: 'auth-1',
      method: 'POST',
      url: 'https://chatgpt.com/backend-api/wham/rate-limit-reset-credits/consume',
      header: {
        ...buildCodexUsageRequestHeaders('acct-1'),
        'Content-Type': 'application/json',
      },
      data: JSON.stringify({
        redeem_request_id: 'req-uuid-1',
        credit_id: 'cr_target_1',
      }),
    });
    expect(configArg).toMatchObject({
      timeout: CODEX_RESET_CREDITS_CONSUME_TIMEOUT_MS,
    });
  });

  it('flags consumedCreditMismatch when upstream reports a different credit id on reset or already_redeemed', async () => {
    apiCallRequestMock.mockResolvedValueOnce({
      statusCode: 200,
      hasStatusCode: true,
      header: {},
      bodyText: '',
      body: {
        code: 'already_redeemed',
        credit: { id: 'cr_other_99' },
      },
    });

    const result = await consumeCodexRateLimitResetCredit({
      file: baseCodexFile,
      creditId: 'cr_requested_1',
      redeemRequestId: 'req-uuid-2',
    });

    expect(result.outcome).toBe('already_redeemed');
    expect(result.consumedCreditId).toBe('cr_other_99');
    expect(result.consumedCreditMismatch).toBe(true);
  });

  it('classifies business outcomes on 2xx and 4xx responses', async () => {
    apiCallRequestMock.mockResolvedValueOnce({
      statusCode: 200,
      hasStatusCode: true,
      header: {},
      bodyText: JSON.stringify({ code: 'nothing_to_reset' }),
      body: null,
    });
    expect(
      (
        await consumeCodexRateLimitResetCredit({
          file: baseCodexFile,
          creditId: 'cr_1',
          redeemRequestId: 'req-1',
        })
      ).outcome
    ).toBe('nothing_to_reset');

    apiCallRequestMock.mockResolvedValueOnce({
      statusCode: 400,
      hasStatusCode: true,
      header: {},
      bodyText: '',
      body: { code: 'no_credit' },
    });
    expect(
      (
        await consumeCodexRateLimitResetCredit({
          file: baseCodexFile,
          creditId: 'cr_1',
          redeemRequestId: 'req-2',
        })
      ).outcome
    ).toBe('no_credit');

    apiCallRequestMock.mockResolvedValueOnce({
      statusCode: 409,
      hasStatusCode: true,
      header: {},
      bodyText: '',
      body: { code: 'already_redeemed', credit: { id: 'cr_1' } },
    });
    expect(
      (
        await consumeCodexRateLimitResetCredit({
          file: baseCodexFile,
          creditId: 'cr_1',
          redeemRequestId: 'req-3',
        })
      ).outcome
    ).toBe('already_redeemed');
  });

  it('classifies 400/422 unknown/extra credit_id errors as unsupported_credit_id', async () => {
    apiCallRequestMock.mockResolvedValueOnce({
      statusCode: 422,
      hasStatusCode: true,
      header: {},
      bodyText: '',
      body: {
        detail: [
          {
            loc: ['body', 'credit_id'],
            msg: 'Extra inputs are not permitted',
            type: 'extra_forbidden',
          },
        ],
      },
    });

    const result = await consumeCodexRateLimitResetCredit({
      file: baseCodexFile,
      creditId: 'cr_1',
      redeemRequestId: 'req-422',
    });
    expect(result.outcome).toBe('unsupported_credit_id');

    apiCallRequestMock.mockResolvedValueOnce({
      statusCode: 400,
      hasStatusCode: true,
      header: {},
      bodyText: '{"error":"unknown field credit_id"}',
      body: null,
    });

    const result400 = await consumeCodexRateLimitResetCredit({
      file: baseCodexFile,
      creditId: 'cr_1',
      redeemRequestId: 'req-400',
    });
    expect(result400.outcome).toBe('unsupported_credit_id');
  });

  it('classifies timeouts, network errors, 408, 409 without code, 5xx, missing statusCode, and 2xx without valid code as outcome_unknown', async () => {
    const cases: Array<() => void> = [
      () => apiCallRequestMock.mockRejectedValueOnce(new Error('timeout of 15000ms exceeded')),
      () =>
        apiCallRequestMock.mockResolvedValueOnce({
          statusCode: 408,
          hasStatusCode: true,
          header: {},
          bodyText: 'Request Timeout',
          body: null,
        }),
      () =>
        apiCallRequestMock.mockResolvedValueOnce({
          statusCode: 409,
          hasStatusCode: true,
          header: {},
          bodyText: '{"detail":"conflict"}',
          body: { detail: 'conflict' },
        }),
      () =>
        apiCallRequestMock.mockResolvedValueOnce({
          statusCode: 502,
          hasStatusCode: true,
          header: {},
          bodyText: 'Bad Gateway',
          body: null,
        }),
      () =>
        apiCallRequestMock.mockResolvedValueOnce({
          statusCode: 0,
          hasStatusCode: false,
          header: {},
          bodyText: '',
          body: null,
        }),
      () =>
        apiCallRequestMock.mockResolvedValueOnce({
          statusCode: 200,
          hasStatusCode: true,
          header: {},
          bodyText: '<html>ok</html>',
          body: null,
        }),
      () =>
        apiCallRequestMock.mockResolvedValueOnce({
          statusCode: 200,
          hasStatusCode: true,
          header: {},
          bodyText: '',
          body: { code: 'unexpected_state' },
        }),
    ];

    for (const setupMock of cases) {
      setupMock();
      const result = await consumeCodexRateLimitResetCredit({
        file: baseCodexFile,
        creditId: 'cr_1',
        redeemRequestId: 'req-unknown',
      });
      expect(result.outcome).toBe('outcome_unknown');
    }
  });

  it('classifies plain 403/400 rejection without business code as rejected', async () => {
    apiCallRequestMock.mockResolvedValueOnce({
      statusCode: 403,
      hasStatusCode: true,
      header: {},
      bodyText: '',
      body: { detail: 'forbidden' },
    });

    const result = await consumeCodexRateLimitResetCredit({
      file: baseCodexFile,
      creditId: 'cr_1',
      redeemRequestId: 'req-rej',
    });
    expect(result.outcome).toBe('rejected');
  });

  it('generates strict RFC 4122 UUID v4 in createCodexRedeemRequestId when crypto.randomUUID or crypto is unavailable', () => {
    const uuidV4Regex =
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    const originalCrypto = globalThis.crypto;
    try {
      Object.defineProperty(globalThis, 'crypto', {
        configurable: true,
        value: {
          getRandomValues: (arr: Uint8Array) => {
            for (let i = 0; i < arr.length; i += 1) {
              arr[i] = (i * 17 + 11) & 0xff;
            }
            return arr;
          },
        },
      });
      const fromGetRandomValues = createCodexRedeemRequestId();
      expect(fromGetRandomValues).toMatch(uuidV4Regex);

      Object.defineProperty(globalThis, 'crypto', {
        configurable: true,
        value: undefined,
      });
      const fromMathRandom = createCodexRedeemRequestId();
      expect(fromMathRandom).toMatch(uuidV4Regex);
    } finally {
      Object.defineProperty(globalThis, 'crypto', {
        configurable: true,
        value: originalCrypto,
      });
    }
  });

  it('checks top-level body.credit_id for consumedCreditId/mismatch and inspects thrown ApiError.data on 400/422 for unsupported_credit_id', async () => {
    apiCallRequestMock.mockResolvedValueOnce({
      statusCode: 200,
      hasStatusCode: true,
      header: {},
      body: { code: 'reset', credit_id: 'cr_actual_top_level', windows_reset: 2 },
      bodyText: '{"code":"reset","credit_id":"cr_actual_top_level","windows_reset":2}',
    });

    const topLevelResult = await consumeCodexRateLimitResetCredit({
      file: baseCodexFile,
      creditId: 'cr_expected',
      redeemRequestId: 'req-top-level-1',
    });
    expect(topLevelResult.outcome).toBe('reset');
    expect(topLevelResult.consumedCreditId).toBe('cr_actual_top_level');
    expect(topLevelResult.consumedCreditMismatch).toBe(true);

    const apiErr = Object.assign(new Error('Request failed'), {
      status: 422,
      data: { error: { message: 'Unknown field: credit_id' } },
    });
    apiCallRequestMock.mockRejectedValueOnce(apiErr);

    const errResult = await consumeCodexRateLimitResetCredit({
      file: baseCodexFile,
      creditId: 'cr_expected',
      redeemRequestId: 'req-thrown-422',
    });
    expect(errResult.outcome).toBe('unsupported_credit_id');
    expect(errResult.statusCode).toBe(422);
  });

  it('accepts arbitrary non-empty trimmed redeem_request_id strings while createCodexRedeemRequestId generates RFC 4122 UUID v4', async () => {
    const uuidV4Regex =
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    expect(createCodexRedeemRequestId()).toMatch(uuidV4Regex);

    apiCallRequestMock.mockResolvedValueOnce({
      statusCode: 200,
      hasStatusCode: true,
      header: {},
      bodyText: '',
      body: { code: 'reset', credit: { id: 'cr_1' }, windows_reset: 1 },
    });
    const result = await consumeCodexRateLimitResetCredit({
      file: baseCodexFile,
      creditId: 'cr_1',
      redeemRequestId: '  upstream-non-uuid-id-123  ',
    });
    expect(result.outcome).toBe('reset');
    expect(result.redeemRequestId).toBe('upstream-non-uuid-id-123');

    apiCallRequestMock.mockResolvedValueOnce({
      statusCode: 503,
      hasStatusCode: true,
      header: {},
      bodyText: '{"detail":"service unavailable"}',
      body: { detail: 'service unavailable' },
    });
    const unavailable = await consumeCodexRateLimitResetCredit({
      file: baseCodexFile,
      creditId: 'cr_1',
      redeemRequestId: 'upstream-non-uuid-id-456',
    });
    expect(unavailable.outcome).toBe('outcome_unknown');
  });
});
