import { describe, expect, it, vi } from 'vitest';
import type { ApiCallResult } from '@/services/api/apiCall';
import { requestOpenAIConnectivityTest } from './openAIConnectivityTest';

const result = (statusCode: number, error?: Record<string, string>): ApiCallResult => ({
  statusCode,
  hasStatusCode: true,
  header: {},
  body: error ? { error } : { choices: [{ message: { content: 'OK' } }] },
  bodyText: error ? JSON.stringify({ error }) : '{}',
});

const payload = {
  method: 'POST',
  url: 'https://model.example/v1/chat/completions',
  authIndex: 'existing-credential',
  proxyUrl: 'http://proxy.example',
  header: { Authorization: 'Bearer $TOKEN$', 'X-Provider': 'test' },
};
const config = { timeout: 30_000 };

describe('OpenAI connectivity test compatibility', () => {
  it.each([
    'gpt-5',
    'gpt-5-mini',
    'gpt-5.4',
    'gpt-5-codex',
    'gpt-5:free',
    'gpt-5:high',
    'gpt-5(high)',
    'o3-mini@latest',
    'o3@latest',
    'gpt-6.1-terra',
    'gpt-6.1-sol',
    'gpt-10',
    'openai/gpt-5',
    'official/gpt-6.1-terra',
    'openrouter/openai/gpt-5.4',
    'openrouter/openai/o3-mini',
    'openai:gpt-5.4',
    'openai:o3-mini@latest',
    'ft:gpt-5-mini:org:custom:id',
    'ft:o3-mini:org:custom:id',
    'o1',
    'o1-mini',
    'o1-preview',
    'o3',
    'o3-mini',
    'o4-mini',
    'openai/o3-mini',
  ])('probes %s directly using completion tokens', async (model) => {
    const send = vi.fn().mockResolvedValue(result(200));
    await requestOpenAIConnectivityTest(send, payload, model, config);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith({ ...payload, data: expect.any(String) }, config);
    const body = JSON.parse(send.mock.calls[0][0].data);
    expect(body).toEqual({
      model,
      messages: [{ role: 'user', content: 'Reply with OK.' }],
      stream: false,
      max_completion_tokens: 128,
    });
    expect(body).not.toHaveProperty('max_tokens');
    expect(body).not.toHaveProperty('temperature');
  });

  it.each([
    'gpt-4o',
    'gpt-4o-mini',
    'gpt-4.1',
    'gpt-4-turbo',
    'gpt-3.5-turbo',
    'openai/gpt-4o-mini',
    'openai:gpt-4o',
    'ft:gpt-4o:org:custom:id',
    'ft:gpt-4.1-mini:org:custom:id',
    'gpt-4o:high',
    'gpt-4.1@latest',
    'deepseek-chat',
    'local-model',
    'ollama',
    'gpt-oss-120b',
  ])('preserves legacy compatible model requests for %s', async (model) => {
    const send = vi.fn().mockResolvedValue(result(200));
    await requestOpenAIConnectivityTest(send, payload, model, config);
    expect(send).toHaveBeenCalledWith({ ...payload, data: expect.any(String) }, config);
    const body = JSON.parse(send.mock.calls[0][0].data);
    expect(body).toMatchObject({ model, max_tokens: 5 });
    expect(body).not.toHaveProperty('max_completion_tokens');
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('retries an aliased modern model once with a 128 completion-token budget after max_tokens rejection', async () => {
    const send = vi
      .fn()
      .mockResolvedValueOnce(
        result(400, {
          param: 'max_tokens',
          code: 'unsupported_parameter',
          message: 'Use max_completion_tokens instead.',
        })
      )
      .mockResolvedValueOnce(result(200));
    expect(
      (await requestOpenAIConnectivityTest(send, payload, 'my-terra', config)).statusCode
    ).toBe(200);
    expect(send).toHaveBeenCalledTimes(2);
    expect(JSON.parse(send.mock.calls[0][0].data)).toMatchObject({ max_tokens: 5 });
    expect(JSON.parse(send.mock.calls[1][0].data)).toMatchObject({ max_completion_tokens: 128 });
    expect(JSON.parse(send.mock.calls[1][0].data)).not.toHaveProperty('max_tokens');
    expect(send.mock.calls[1][0]).toMatchObject(payload);
    expect(send.mock.calls[1][1]).toBe(config);

    const sendOmittedParam = vi
      .fn()
      .mockResolvedValueOnce(
        result(400, {
          code: 'unsupported_parameter',
          message: "Unsupported parameter: 'max_tokens'",
        })
      )
      .mockResolvedValueOnce(result(200));
    expect(
      (await requestOpenAIConnectivityTest(sendOmittedParam, payload, 'my-terra', config)).statusCode
    ).toBe(200);
    expect(sendOmittedParam).toHaveBeenCalledTimes(2);
    expect(JSON.parse(sendOmittedParam.mock.calls[1][0].data)).toMatchObject({
      max_completion_tokens: 128,
    });
  });

  it('supports legacy providers rejecting completion tokens with HTTP 400 or 422 without retrying indefinitely', async () => {
    const failure = result(400, { message: "Unknown parameter 'max_completion_tokens'" });
    const send = vi.fn().mockResolvedValue(failure);
    expect(await requestOpenAIConnectivityTest(send, payload, 'gpt-6.1-sol', config)).toBe(failure);
    expect(send).toHaveBeenCalledTimes(2);
    const body = JSON.parse(send.mock.calls[1][0].data);
    expect(body).toMatchObject({ max_tokens: 5 });
    expect(body).not.toHaveProperty('max_completion_tokens');
    expect(send.mock.calls[1][0]).toMatchObject(payload);
    expect(send.mock.calls[1][1]).toBe(config);

    const fastApi422: ApiCallResult = {
      statusCode: 422,
      hasStatusCode: true,
      header: {},
      body: {
        detail: [
          {
            type: 'extra_forbidden',
            loc: ['body', 'max_completion_tokens'],
            msg: 'Extra inputs are not permitted',
          },
        ],
      },
      bodyText: JSON.stringify({
        detail: [
          {
            type: 'extra_forbidden',
            loc: ['body', 'max_completion_tokens'],
            msg: 'Extra inputs are not permitted',
          },
        ],
      }),
    };
    const send422 = vi.fn().mockResolvedValueOnce(fastApi422).mockResolvedValueOnce(result(200));
    expect((await requestOpenAIConnectivityTest(send422, payload, 'gpt-5.4')).statusCode).toBe(200);
    expect(send422).toHaveBeenCalledTimes(2);
    expect(JSON.parse(send422.mock.calls[1][0].data)).toMatchObject({ max_tokens: 5 });
  });

  it('retries when error.message is empty or whitespace and bodyText names an unsupported parameter', async () => {
    const sendEmptyMsg = vi
      .fn()
      .mockResolvedValueOnce({
        statusCode: 400,
        hasStatusCode: true,
        header: {},
        body: { error: { message: '' }, detail: "Unknown parameter 'max_tokens'" },
        bodyText: JSON.stringify({ error: { message: '' }, detail: "Unknown parameter 'max_tokens'" }),
      })
      .mockResolvedValueOnce(result(200));
    expect((await requestOpenAIConnectivityTest(sendEmptyMsg, payload, 'custom-reasoning')).statusCode).toBe(200);
    expect(sendEmptyMsg).toHaveBeenCalledTimes(2);
    expect(JSON.parse(sendEmptyMsg.mock.calls[1][0].data)).toMatchObject({ max_completion_tokens: 128 });

    const sendWhitespaceMsg = vi
      .fn()
      .mockResolvedValueOnce({
        statusCode: 400,
        hasStatusCode: true,
        header: {},
        body: { error: { message: '   ' }, message: 'Bad request', detail: "Unknown field 'max_tokens'" },
        bodyText: JSON.stringify({
          error: { message: '   ' },
          message: 'Bad request',
          detail: "Unknown field 'max_tokens'",
        }),
      })
      .mockResolvedValueOnce(result(200));
    expect(
      (await requestOpenAIConnectivityTest(sendWhitespaceMsg, payload, 'custom-reasoning')).statusCode
    ).toBe(200);
    expect(sendWhitespaceMsg).toHaveBeenCalledTimes(2);
    expect(JSON.parse(sendWhitespaceMsg.mock.calls[1][0].data)).toMatchObject({
      max_completion_tokens: 128,
    });

    const sendDoesNotSupport = vi
      .fn()
      .mockResolvedValueOnce(result(400, { message: "This model does not support 'max_tokens'" }))
      .mockResolvedValueOnce(result(200));
    expect((await requestOpenAIConnectivityTest(sendDoesNotSupport, payload, 'custom-reasoning')).statusCode).toBe(200);
    expect(sendDoesNotSupport).toHaveBeenCalledTimes(2);

    const sendUnrecognized = vi
      .fn()
      .mockResolvedValueOnce(
        result(400, { message: 'Unrecognized request argument supplied: max_tokens' })
      )
      .mockResolvedValueOnce(result(200));
    expect((await requestOpenAIConnectivityTest(sendUnrecognized, payload, 'custom-reasoning')).statusCode).toBe(200);
    expect(sendUnrecognized).toHaveBeenCalledTimes(2);
  });

  it.each([401, 403, 429, 500, 502, 503])('does not retry HTTP %s errors', async (status) => {
    const send = vi.fn().mockResolvedValue(result(status, { message: 'max_tokens not supported' }));
    await requestOpenAIConnectivityTest(send, payload, 'local-model');
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('does not retry unsupported_value, invalid_value, plain 400, wrong error.param, or missing status codes', async () => {
    const sendModelErr = vi.fn().mockResolvedValue(
      result(400, {
        param: 'model',
        code: 'unsupported_parameter',
        message: 'Unsupported model',
      })
    );
    await requestOpenAIConnectivityTest(sendModelErr, payload, 'gpt-6.1-sol');
    expect(sendModelErr).toHaveBeenCalledTimes(1);

    const sendOtherParamInText = vi.fn().mockResolvedValue(
      result(400, {
        param: 'temperature',
        code: 'unsupported_parameter',
        message: "Parameter 'temperature' is not supported when using 'max_completion_tokens'",
      })
    );
    await requestOpenAIConnectivityTest(sendOtherParamInText, payload, 'gpt-6.1-sol');
    expect(sendOtherParamInText).toHaveBeenCalledTimes(1);

    const sendOmittedParamNoName = vi.fn().mockResolvedValue(
      result(400, {
        code: 'unsupported_parameter',
        message: 'Unsupported parameter',
      })
    );
    await requestOpenAIConnectivityTest(sendOmittedParamNoName, payload, 'local-model');
    expect(sendOmittedParamNoName).toHaveBeenCalledTimes(1);

    const sendUnsupportedValue = vi.fn().mockResolvedValue(
      result(400, {
        param: 'max_completion_tokens',
        code: 'unsupported_value',
        message: "Unsupported value: 'max_completion_tokens' is not supported below 16",
      })
    );
    await requestOpenAIConnectivityTest(sendUnsupportedValue, payload, 'gpt-5.4');
    expect(sendUnsupportedValue).toHaveBeenCalledTimes(1);

    const sendUnsupportedValueTextOnly = vi.fn().mockResolvedValue(
      result(400, {
        message: "Unsupported value: 'max_tokens' is not supported below 1",
      })
    );
    await requestOpenAIConnectivityTest(sendUnsupportedValueTextOnly, payload, 'local-model');
    expect(sendUnsupportedValueTextOnly).toHaveBeenCalledTimes(1);

    const sendRangeErr = vi.fn().mockResolvedValue(
      result(400, {
        param: 'max_tokens',
        code: 'invalid_value',
        message: 'Value must be <= 4096',
      })
    );
    await requestOpenAIConnectivityTest(sendRangeErr, payload, 'local-model');
    expect(sendRangeErr).toHaveBeenCalledTimes(1);

    const sendPlain400 = vi.fn().mockResolvedValue(
      result(400, {
        message: 'Bad request: invalid JSON payload near max_tokens',
      })
    );
    await requestOpenAIConnectivityTest(sendPlain400, payload, 'local-model');
    expect(sendPlain400).toHaveBeenCalledTimes(1);

    const sendNoStatusZero = vi.fn().mockResolvedValue({
      statusCode: 0,
      hasStatusCode: false,
      header: {},
      body: { error: { message: 'max_tokens not supported' } },
      bodyText: '',
    });
    await requestOpenAIConnectivityTest(sendNoStatusZero, payload, 'local-model');
    expect(sendNoStatusZero).toHaveBeenCalledTimes(1);

    const sendNoStatusFlag400 = vi.fn().mockResolvedValue({
      statusCode: 400,
      hasStatusCode: false,
      header: {},
      body: {
        error: {
          param: 'max_tokens',
          code: 'unsupported_parameter',
          message: 'Use max_completion_tokens instead.',
        },
      },
      bodyText: '',
    });
    await requestOpenAIConnectivityTest(sendNoStatusFlag400, payload, 'local-model');
    expect(sendNoStatusFlag400).toHaveBeenCalledTimes(1);
  });

  it('does not retry network timeouts or connection failures', async () => {
    const sendTimeout = vi.fn().mockRejectedValue(new Error('timeout'));
    await expect(requestOpenAIConnectivityTest(sendTimeout, payload, 'gpt-6.1-terra')).rejects.toThrow(
      'timeout'
    );
    expect(sendTimeout).toHaveBeenCalledTimes(1);

    const sendConn = vi.fn().mockRejectedValue(new Error('ECONNREFUSED'));
    await expect(requestOpenAIConnectivityTest(sendConn, payload, 'gpt-6.1-terra')).rejects.toThrow(
      'ECONNREFUSED'
    );
    expect(sendConn).toHaveBeenCalledTimes(1);
  });
});
