import { describe, expect, it, vi } from 'vitest';
import {
  XaiProbeError,
  buildXaiClientOutdatedContext,
  classifyXaiProbe,
  detectXaiAuthHeaderConflicts,
  extractXaiMinimumClientVersion,
  formatXaiClientOutdatedDetail,
  formatXaiHeaderConflicts,
  parseXaiErrorEnvelope,
  sanitizeXaiClientHeaderValue,
  sanitizeXaiUpstreamDiagnosticText,
  type XaiProbeSurface,
} from './xaiErrors';
import sharedXaiInspectionCasesJSON from '../../../../../tests/fixtures/xai-inspection-cases.json?raw';

type SharedXaiInspectionCase = {
  name: string;
  surface: XaiProbeSurface;
  statusCode: number;
  body: unknown;
  headers?: Record<string, string>;
  expected: {
    classification: string;
    action: string;
    reasonCode: string;
    retryAfterSeconds: number | null;
  };
};

const sharedXaiInspectionCases = JSON.parse(
  sharedXaiInspectionCasesJSON
) as SharedXaiInspectionCase[];

describe('parseXaiErrorEnvelope', () => {
  it('parses nested websocket errors and Retry-After headers', () => {
    const envelope = parseXaiErrorEnvelope({
      body: {
        type: 'error',
        status: 429,
        error: {
          code: 'subscription:free-usage-exhausted',
          message: "You've used all the included free usage for now.",
        },
      },
      headers: { 'Retry-After': ['3600'] },
    });

    expect(envelope).toMatchObject({
      statusCode: 429,
      code: 'subscription:free-usage-exhausted',
      message: "You've used all the included free usage for now.",
      retryAfterSeconds: 3600,
    });
  });

  it('parses JSON strings and HTTP-date Retry-After values', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-15T00:00:00Z'));
    const envelope = parseXaiErrorEnvelope({
      statusCode: 403,
      bodyText: JSON.stringify({
        code: 'The caller does not have permission to execute the specified operation',
        error: 'You need a Grok subscription.',
      }),
      headers: { 'retry-after': 'Wed, 15 Jul 2026 00:01:00 GMT' },
    });
    vi.useRealTimers();

    expect(envelope.statusCode).toBe(403);
    expect(envelope.message).toBe('You need a Grok subscription.');
    expect(envelope.retryAfterSeconds).toBe(60);
  });
});

describe('classifyXaiProbe', () => {
  const classify = (statusCode: number, body: unknown) =>
    classifyXaiProbe({
      surface: 'inference',
      envelope: parseXaiErrorEnvelope({ statusCode, body }),
    });

  it.each(sharedXaiInspectionCases)('matches shared fixture: $name', (fixture) => {
    const envelope = parseXaiErrorEnvelope({
      statusCode: fixture.statusCode,
      body: fixture.body,
      headers: fixture.headers,
    });
    const decision = classifyXaiProbe({ surface: fixture.surface, envelope });

    expect(decision).toMatchObject({
      classification: fixture.expected.classification,
      suggestedAction: fixture.expected.action,
      reasonCode: fixture.expected.reasonCode,
      retryAfterSeconds: fixture.expected.retryAfterSeconds,
    });
  });

  it.each([402, 429])('classifies free usage exhaustion under HTTP %i', (statusCode) => {
    expect(
      classify(statusCode, {
        code: 'subscription:free-usage-exhausted',
        error: "You've used all the included free usage for now.",
      })
    ).toMatchObject({
      classification: 'free_quota_exhausted',
      suggestedAction: 'disable',
      confidence: 'verified',
    });
  });

  it('classifies spending limits before generic permission handling', () => {
    expect(
      classify(403, {
        code: 'The caller does not have permission to execute the specified operation',
        error: 'Your team has used all available credits or reached its monthly spending limit.',
      })
    ).toMatchObject({
      classification: 'spending_limit',
      suggestedAction: 'disable',
    });
  });

  it('keeps generic 429 as a retryable rate limit', () => {
    expect(classify(429, { code: 'rate_limit', error: 'too many requests' })).toMatchObject({
      classification: 'rate_limited',
      suggestedAction: 'keep',
    });
  });

  it('does not turn a generic 403 into delete or reauth', () => {
    expect(
      classify(403, {
        code: 'The caller does not have permission to execute the specified operation',
        error: 'Forbidden',
      })
    ).toMatchObject({
      classification: 'permission_unknown',
      suggestedAction: 'keep',
      needsReview: true,
    });
  });

  it('separates policy failures from account failures', () => {
    expect(
      classify(403, {
        code: 'The caller does not have permission to execute the specified operation',
        error: 'Content violates usage guidelines. Failed check: SAFETY_CHECK_TYPE_DATA_LEAKAGE',
      })
    ).toMatchObject({
      classification: 'policy_denied',
      suggestedAction: 'keep',
    });
  });

  it('classifies invalid refresh credentials as reauth', () => {
    expect(
      classify(400, { error: 'invalid_grant', error_description: 'Refresh token reused' })
    ).toMatchObject({
      classification: 'auth_invalid',
      suggestedAction: 'reauth',
      confidence: 'verified',
    });
  });

  it('classifies client version errors without mutating the account', () => {
    expect(classify(426, { error: 'client version is too old' })).toMatchObject({
      classification: 'client_outdated',
      suggestedAction: 'keep',
    });
  });

  it('does not claim inference health from billing success', () => {
    const envelope = parseXaiErrorEnvelope({ statusCode: 200, body: { config: {} } });
    expect(classifyXaiProbe({ surface: 'billing', envelope, hasPayload: true })).toMatchObject({
      classification: 'billing_healthy',
      suggestedAction: 'keep',
    });
  });

  it('only enables healthy accounts owned by automatic recovery', () => {
    const envelope = parseXaiErrorEnvelope({ statusCode: 200, body: { config: {} } });
    expect(
      classifyXaiProbe({
        surface: 'billing',
        envelope,
        hasPayload: true,
        disabled: true,
        autoRecoverOwned: false,
      }).suggestedAction
    ).toBe('keep');
    expect(
      classifyXaiProbe({
        surface: 'billing',
        envelope,
        hasPayload: true,
        disabled: true,
        autoRecoverOwned: true,
      }).suggestedAction
    ).toBe('enable');
  });
});
describe('xAI HTTP 426 diagnostics and auth-header conflict helpers', () => {
  it('extracts required minimum version without confusing the rejected client version', () => {
    expect(
      extractXaiMinimumClientVersion(
        'Your client version 0.2.93 is too old. Please update to version 1.0.13 or later.'
      )
    ).toBe('1.0.13');
    expect(
      extractXaiMinimumClientVersion(
        '<version>0.2.93</version> Please update to version 1.0.13'
      )
    ).toBe('1.0.13');
    expect(extractXaiMinimumClientVersion('<p>0.2.93</p>')).toBeNull();
    expect(extractXaiMinimumClientVersion('cat least 0.2.93')).toBeNull();
    expect(extractXaiMinimumClientVersion('Please upgrade to 1.0.13')).toBe('1.0.13');
    expect(extractXaiMinimumClientVersion('Minimum supported version is v1.0.13')).toBe('1.0.13');
    expect(extractXaiMinimumClientVersion('Minimum required version: 1.0.13')).toBe('1.0.13');
    expect(extractXaiMinimumClientVersion('minimum version: 1.2.3-beta.1')).toBe('1.2.3-beta.1');
    expect(extractXaiMinimumClientVersion('minimum version:1.0.13')).toBe('1.0.13');
    expect(extractXaiMinimumClientVersion('minimum client version is 1.0.13')).toBe('1.0.13');
    expect(extractXaiMinimumClientVersion('{"minimum_version":"1.0.13"}')).toBe('1.0.13');
    expect(extractXaiMinimumClientVersion('{"minimum_client_version":"1.0.13-rc.2"}')).toBe(
      '1.0.13-rc.2'
    );
    expect(extractXaiMinimumClientVersion('Requires at least version 1.0.13')).toBe('1.0.13');
    expect(extractXaiMinimumClientVersion('Requires >= v1.0.13')).toBe('1.0.13');
    expect(extractXaiMinimumClientVersion('minimum version: 1.0.13-secret123')).toBeNull();
    expect(
      extractXaiMinimumClientVersion('minimum version: 1.0.13-0123456789abcdef')
    ).toBeNull();
    expect(extractXaiMinimumClientVersion('Your client version 0.2.93 is too old.')).toBeNull();
    expect(extractXaiMinimumClientVersion('')).toBeNull();
  });

  it('applies strict allowlist sanitization to version and user-agent values', () => {
    expect(sanitizeXaiClientHeaderValue(' 1.0.46 ', 'version')).toBe('1.0.46');
    expect(sanitizeXaiClientHeaderValue('v1.0.13-beta.1', 'version')).toBe('v1.0.13-beta.1');
    expect(sanitizeXaiClientHeaderValue('1.0.13-rc.2', 'version')).toBe('1.0.13-rc.2');
    for (const badVersion of [
      'Bearer secret',
      '1.0.46; sk-1234',
      '1.0.0.' + 'a'.repeat(30),
      '1.0.46-sk-proj1234',
      '0.0-Bearer.mysecret',
      '0.0-xai-secret12345',
      '1.0.0-0123456789abcdef',
      '1.0.0-token.1',
      '1.0.0-key.1',
      '1.0.0-auth.1',
      '1.0.0-cookie.1',
      '1.0.0-pass.1',
    ]) {
      expect(sanitizeXaiClientHeaderValue(badVersion, 'version'), badVersion).toBe('[redacted]');
    }

    expect(sanitizeXaiClientHeaderValue('my-custom-agent/1.0', 'user-agent')).toBe(
      'my-custom-agent/1.0'
    );
    expect(sanitizeXaiClientHeaderValue('xai-grok-workspace/0.2.93', 'user-agent')).toBe(
      'xai-grok-workspace/0.2.93'
    );
    expect(
      sanitizeXaiClientHeaderValue('grok-pager/1.0.46 grok-shell/1.0.46 (macos; aarch64)', 'user-agent')
    ).toBe('grok-pager/1.0.46 grok-shell/1.0.46 (macos; aarch64)');

    for (const sensitive of [
      'Bearer abc123',
      'Basic dXNlcjpwYXNz',
      'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c2VyMSJ9.sig_nature_1234',
      '550e8400-e29b-41d4-a716-446655440000',
      'my-token-ua/1.0',
      'secret-client/1.0',
      'authorization-helper/1.0',
      'apikey-agent/1.0',
      'api_key-agent/1.0',
      'api-key-agent/1.0',
      'x-api-key',
      'cookie-jar/1.0',
      'password-tool/1.0',
      'passwd-tool/1.0',
      'sk-proj123456',
      'xai-custom-prefix/1.0',
      'custom_long_secret_token_value/1.0',
      'a'.repeat(24),
      'agent/1.0=bad',
      'a'.repeat(81),
    ]) {
      expect(sanitizeXaiClientHeaderValue(sensitive, 'user-agent'), sensitive).toBe('[redacted]');
    }
  });

  it('detects custom auth header conflicts read-only without inspecting Authorization or secrets', () => {
    const headersProxy = new Proxy(
      {
        Authorization: 'Bearer secret-token',
        Cookie: 'session=secret',
        'x-api-key': 'xai-secret',
        'x-xai-token-auth': 'xai-grok-cli',
        'X-Grok-Client-Version': '0.2.93',
        'User-Agent': 'Bearer sk-secret-leak',
      },
      {
        get(target, prop, receiver) {
          if (
            typeof prop === 'string' &&
            ['authorization', 'cookie', 'x-api-key', 'x-xai-token-auth'].includes(
              prop.toLowerCase()
            )
          ) {
            throw new Error(`Must not read sensitive header ${prop}`);
          }
          return Reflect.get(target, prop, receiver);
        },
      }
    );
    const authFile = Object.freeze({
      name: 'xai.json',
      headers: headersProxy,
      metadata: Object.freeze({
        'Header:X-Grok-Client-Version': '0.2.101',
        headers: Object.freeze({
          'user-agent': 'my-custom-ua/1.0',
        }),
      }),
    });

    const conflicts = detectXaiAuthHeaderConflicts(authFile, '1.0.46');
    expect(conflicts).toEqual([
      { header: 'x-grok-client-version', value: '0.2.93' },
      { header: 'user-agent', value: '[redacted]' },
    ]);
    expect(formatXaiHeaderConflicts(conflicts)).toBe(
      'x-grok-client-version:0.2.93;user-agent:[redacted]'
    );

    expect(
      detectXaiAuthHeaderConflicts({
        headers: {
          'x-grok-client-version': '1.0.46',
          'user-agent': 'xai-grok-workspace/1.0.46',
        },
        attributes: {
          'header:user-agent': 'grok-pager/1.0.46 grok-shell/1.0.46 (macos; aarch64)',
        },
      })
    ).toEqual([]);

    expect(
      detectXaiAuthHeaderConflicts(
        {
          Headers: {
            'X-Grok-Client-Version': ['1.0.46', '0.2.93'],
          },
          metadata: {
            'header: user-agent': 'my-spaced-agent/1.0',
          },
        },
        '1.0.46'
      )
    ).toEqual([
      { header: 'x-grok-client-version', value: '0.2.93' },
      { header: 'user-agent', value: 'my-spaced-agent/1.0' },
    ]);

    expect(
      detectXaiAuthHeaderConflicts(
        {
          'header: x-grok-client-version': '0.2.101',
        },
        '1.0.46'
      )
    ).toEqual([{ header: 'x-grok-client-version', value: '0.2.101' }]);
  });

  it('scrubs secrets in upstream diagnostic text and formats HTTP 426 details', () => {
    expect(
      sanitizeXaiUpstreamDiagnosticText(
        'Invalid auth Bearer jwt.token.here with sk-proj123456 and xai-1234567890abcdefghij\nPlease update to version 1.0.13'
      )
    ).toBe(
      'Invalid auth Bearer [redacted] with [redacted] and [redacted] Please update to version 1.0.13'
    );

    const rawLeak =
      '426 {"access_token":"tok-a","refresh_token":"tok-r","id_token":"tok-id","token":"tok-g","api_key":"ak-1","apikey":"ak-2","x-api-key":"ak-3","x_api_key":"ak-4","management_key":"mk-1","secret":"sec-1","client_secret":"cs-1","private_key":"pk-1","password":"pw-1","passwd":"pw-2","authorization":"Basic dXNlcjpwYXNz","cookie":"sid=123","set-cookie":"sid=456","set_cookie":"sid=789","session":"sess-1","session_token":"st-1","auth_token":"at-1","credential":"cred-1","error":"Please update to version 1.0.13 via xai-grok-workspace/1.0.46"}';
    const scrubbedJson = sanitizeXaiUpstreamDiagnosticText(rawLeak);
    for (const secret of [
      'tok-a',
      'tok-r',
      'tok-id',
      'tok-g',
      'ak-1',
      'ak-2',
      'ak-3',
      'ak-4',
      'mk-1',
      'sec-1',
      'cs-1',
      'pk-1',
      'pw-1',
      'pw-2',
      'dXNlcjpwYXNz',
      'sid=123',
      'sid=456',
      'sid=789',
      'sess-1',
      'st-1',
      'at-1',
      'cred-1',
    ]) {
      expect(scrubbedJson).not.toContain(secret);
    }
    expect(scrubbedJson).toContain('xai-grok-workspace/1.0.46');
    expect(scrubbedJson).toContain('Please update to version 1.0.13');

    const rawText =
      'Authorization: Basic dXNlcjpwYXNz; Authorization: Token custom-tok-1; Cookie: session=cookie-sec; Set-Cookie: sid=set-cookie-sec; Path=/; x-api-key: short-api-sec; Bearer "quoted-tok"; Bearer: colon-tok; Bearer abc:def; jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c2VyLTEifQ.sig_nature_1234; xai-secret-api-key-123456789012; UA xai-grok-workspace/1.0.46';
    const scrubbedRaw = sanitizeXaiUpstreamDiagnosticText(rawText);
    for (const secret of [
      'dXNlcjpwYXNz',
      'custom-tok-1',
      'cookie-sec',
      'set-cookie-sec',
      'short-api-sec',
      'quoted-tok',
      'colon-tok',
      'abc:def',
      'eyJhbGciOiJIUzI1NiJ9',
      'xai-secret-api-key-123456789012',
    ]) {
      expect(scrubbedRaw).not.toContain(secret);
    }
    expect(scrubbedRaw).toContain('xai-grok-workspace/1.0.46');

    const envelope = parseXaiErrorEnvelope({
      statusCode: 426,
      body: {
        error:
          'Your client version 0.2.93 is too old. Please update to version 1.0.13 or later. Bearer secret123',
      },
    });
    const context = buildXaiClientOutdatedContext({
      stage: 'inference',
      file: {
        metadata: {
          'header:x-grok-client-version': '0.2.93',
        },
      },
      envelope,
      effectiveUserAgent: 'my-custom-agent/1.0',
    });

    expect(context).toEqual({
      stage: 'inference',
      clientVersion: '1.0.46',
      minimumVersion: '1.0.13',
      customInferenceUserAgent: 'my-custom-agent/1.0',
      headerConflicts: [{ header: 'x-grok-client-version', value: '0.2.93' }],
    });

    expect(formatXaiClientOutdatedDetail(context, envelope.message)).toBe(
      'stage=inference, clientVersion=1.0.46, requiredMinVersion=1.0.13, customInferenceUserAgent=my-custom-agent/1.0, customAuthHeaders=x-grok-client-version:0.2.93 | Your client version 0.2.93 is too old. Please update to version 1.0.13 or later. Bearer [redacted]'
    );

    const err = new XaiProbeError(
      '426 too old Authorization: Basic dXNlcjpwYXNz Cookie: sid=secret123 xai-secret-api-key-123456789012',
      envelope,
      classifyXaiProbe({ surface: 'inference', envelope }),
      context
    );
    expect(err.clientContext).toEqual(context);
    expect(err.message).not.toContain('dXNlcjpwYXNz');
    expect(err.message).not.toContain('secret123');
    expect(err.message).not.toContain('xai-secret-api-key-123456789012');

    const scrubbedCredJson = sanitizeXaiUpstreamDiagnosticText(
      '{"error":"too old","credential":"cred-1","client_credential":"cc-1","custom_secret":"cs-1"}'
    );
    expect(scrubbedCredJson).not.toContain('cred-1');
    expect(scrubbedCredJson).not.toContain('cc-1');
    expect(scrubbedCredJson).not.toContain('cs-1');
    expect(sanitizeXaiUpstreamDiagnosticText('client_credential=cc-2')).not.toContain('cc-2');
  });
});
