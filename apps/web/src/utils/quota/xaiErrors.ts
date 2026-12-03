import { XAI_GROK_CLIENT_VERSION } from './constants';

export type XaiProbeSurface = 'oauth' | 'billing' | 'inference';

export type XaiProbeClassification =
  | 'billing_healthy'
  | 'inference_healthy'
  | 'free_quota_exhausted'
  | 'spending_limit'
  | 'auth_invalid'
  | 'entitlement_denied'
  | 'policy_denied'
  | 'permission_unknown'
  | 'quota_or_entitlement_unknown'
  | 'rate_limited'
  | 'client_outdated'
  | 'probe_invalid'
  | 'model_unavailable'
  | 'upstream_error'
  | 'protocol_changed'
  | 'unknown';

export type XaiProbeSuggestedAction = 'keep' | 'enable' | 'disable' | 'reauth' | 'delete';

export type XaiProbeConfidence = 'verified' | 'inferred' | 'unknown';

export interface XaiErrorEnvelope {
  statusCode: number | null;
  code: string;
  type: string;
  message: string;
  retryAfterSeconds: number | null;
  rawBody: unknown;
}

export interface XaiProbeDecision {
  classification: XaiProbeClassification;
  suggestedAction: XaiProbeSuggestedAction;
  reasonCode: string;
  confidence: XaiProbeConfidence;
  needsReview: boolean;
  retryAfterSeconds: number | null;
}

export interface ParseXaiErrorEnvelopeInput {
  statusCode?: number | null;
  body?: unknown;
  bodyText?: string;
  headers?: Record<string, string[] | string | undefined> | null;
}

export interface ClassifyXaiProbeInput {
  surface: XaiProbeSurface;
  envelope: XaiErrorEnvelope;
  hasPayload?: boolean;
  requestError?: string;
  disabled?: boolean;
  autoRecoverOwned?: boolean;
}

export type XaiClientOutdatedStage =
  | 'billing_weekly'
  | 'billing_monthly'
  | 'inference'
  | 'official_api'
  | 'official_api_inference';

export interface XaiClientHeaderConflict {
  header: 'x-grok-client-version' | 'user-agent';
  value: string;
}

export interface XaiClientOutdatedContext {
  stage: XaiClientOutdatedStage;
  clientVersion: string;
  minimumVersion?: string | null;
  customInferenceUserAgent?: string | null;
  headerConflicts: XaiClientHeaderConflict[];
}

export interface BuildXaiClientOutdatedContextInput {
  stage: XaiClientOutdatedStage;
  file?: unknown;
  envelope?: Pick<XaiErrorEnvelope, 'message' | 'rawBody'> | null;
  effectiveUserAgent?: string | null;
  currentClientVersion?: string;
}

type UnknownRecord = Record<string, unknown>;

const asRecord = (value: unknown): UnknownRecord | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as UnknownRecord)
    : null;

const normalizeString = (value: unknown): string => {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return '';
};

const parseMaybeJson = (value: unknown): unknown => {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  if (!trimmed) return '';
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    return value;
  }
};

const normalizeStatusCode = (value: unknown): number | null => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.trunc(parsed) : null;
};

const collectCandidateRecords = (root: unknown): UnknownRecord[] => {
  const records: UnknownRecord[] = [];
  const seen = new Set<unknown>();
  const visit = (value: unknown, depth: number) => {
    if (depth > 4 || value === null || value === undefined || seen.has(value)) return;
    seen.add(value);
    const parsed = parseMaybeJson(value);
    const record = asRecord(parsed);
    if (!record) return;
    records.push(record);
    for (const key of ['error', 'body', 'response', 'detail', 'cause']) {
      visit(record[key], depth + 1);
    }
  };
  visit(root, 0);
  return records;
};

const firstField = (records: UnknownRecord[], keys: string[]): string => {
  for (const record of records) {
    for (const key of keys) {
      const value = normalizeString(record[key]);
      if (value) return value;
    }
  }
  return '';
};

const getHeaderValue = (headers: ParseXaiErrorEnvelopeInput['headers'], target: string): string => {
  if (!headers) return '';
  const normalizedTarget = target.toLowerCase();
  for (const [key, rawValue] of Object.entries(headers)) {
    if (key.toLowerCase() !== normalizedTarget) continue;
    if (Array.isArray(rawValue)) return rawValue.find((value) => value.trim())?.trim() ?? '';
    return normalizeString(rawValue);
  }
  return '';
};

const parseRetryAfterSeconds = (headers: ParseXaiErrorEnvelopeInput['headers']): number | null => {
  const rawValue = getHeaderValue(headers, 'retry-after');
  if (!rawValue) return null;
  const numeric = Number(rawValue);
  if (Number.isFinite(numeric) && numeric >= 0) return Math.ceil(numeric);
  const retryAt = Date.parse(rawValue);
  if (!Number.isFinite(retryAt)) return null;
  return Math.max(0, Math.ceil((retryAt - Date.now()) / 1000));
};

export const parseXaiErrorEnvelope = ({
  statusCode,
  body,
  bodyText,
  headers,
}: ParseXaiErrorEnvelopeInput): XaiErrorEnvelope => {
  const rawBody = body ?? parseMaybeJson(bodyText ?? '');
  const records = collectCandidateRecords(rawBody);
  let resolvedStatus = normalizeStatusCode(statusCode);
  if (resolvedStatus === null) {
    for (const record of records) {
      resolvedStatus = normalizeStatusCode(
        record.status ?? record.status_code ?? record.statusCode ?? record.http_status
      );
      if (resolvedStatus !== null) break;
    }
  }

  let code = firstField(records, ['code', 'error_code', 'errorCode']);
  const type = firstField(records, ['error_type', 'errorType', 'type']);
  let message = firstField(records, ['message', 'error_description', 'errorDescription']);
  for (const record of records) {
    const errorValue = normalizeString(record.error);
    if (errorValue) {
      if (!code) code = errorValue;
      if (!message) {
        message = errorValue;
      }
      break;
    }
  }
  if (!message && typeof rawBody === 'string') message = rawBody.trim();

  return {
    statusCode: resolvedStatus,
    code,
    type,
    message,
    retryAfterSeconds: parseRetryAfterSeconds(headers),
    rawBody,
  };
};

const includesAny = (text: string, markers: readonly string[]) =>
  markers.some((marker) => text.includes(marker));

const freeQuotaMarkers = [
  'subscription:free-usage-exhausted',
  'free-usage-exhausted',
  'included free usage',
] as const;

const spendingLimitMarkers = [
  'personal-team-blocked:spending-limit',
  'spending-limit',
  'run out of credits',
  'used all available credits',
  'monthly spending limit',
  'purchase more credits',
  'add credits',
] as const;

const invalidAuthMarkers = [
  'invalid_grant',
  'refresh_token_reused',
  'invalid_refresh_token',
  'token_invalidated',
  'token_revoked',
  'refresh token has been revoked',
  'bad-credentials',
  'unauthenticated:bad-credentials',
  'invalid or expired credentials',
  'authentication token has been invalidated',
] as const;

const entitlementMarkers = [
  'need a grok subscription',
  'do not have an active grok subscription',
  'no active grok subscription',
  'not entitled',
  'not authorized for xai api access',
  'tier denied',
  'subscription required',
  'access to the chat endpoint is denied',
] as const;

const policyMarkers = [
  'content violates usage guidelines',
  'usage guideline violation',
  'safety_check',
  'safety check',
  'policy violation',
] as const;

const actionForHealthy = (disabled: boolean, autoRecoverOwned: boolean) =>
  disabled && autoRecoverOwned ? ('enable' as const) : ('keep' as const);

const actionForDisable = (disabled: boolean) =>
  disabled ? ('keep' as const) : ('disable' as const);

export const classifyXaiProbe = ({
  surface,
  envelope,
  hasPayload = false,
  requestError = '',
  disabled = false,
  autoRecoverOwned = false,
}: ClassifyXaiProbeInput): XaiProbeDecision => {
  const status = envelope.statusCode ?? 0;
  const blob = `${envelope.code} ${envelope.type} ${envelope.message} ${requestError}`
    .toLowerCase()
    .trim();
  const base = { retryAfterSeconds: envelope.retryAfterSeconds };

  if (includesAny(blob, freeQuotaMarkers)) {
    return {
      ...base,
      classification: 'free_quota_exhausted',
      suggestedAction: actionForDisable(disabled),
      reasonCode: 'xai_free_usage_exhausted',
      confidence: 'verified',
      needsReview: false,
    };
  }
  if (includesAny(blob, spendingLimitMarkers)) {
    return {
      ...base,
      classification: 'spending_limit',
      suggestedAction: actionForDisable(disabled),
      reasonCode: 'xai_spending_limit',
      confidence: 'verified',
      needsReview: false,
    };
  }
  if (includesAny(blob, invalidAuthMarkers) || status === 401) {
    return {
      ...base,
      classification: 'auth_invalid',
      suggestedAction: 'reauth',
      reasonCode: includesAny(blob, invalidAuthMarkers) ? 'xai_auth_invalid' : 'xai_http_401',
      confidence: includesAny(blob, invalidAuthMarkers) ? 'verified' : 'inferred',
      needsReview: true,
    };
  }
  if (status === 426) {
    return {
      ...base,
      classification: 'client_outdated',
      suggestedAction: 'keep',
      reasonCode: 'xai_client_outdated',
      confidence: 'verified',
      needsReview: false,
    };
  }
  if (includesAny(blob, policyMarkers)) {
    return {
      ...base,
      classification: 'policy_denied',
      suggestedAction: 'keep',
      reasonCode: 'xai_policy_denied',
      confidence: 'verified',
      needsReview: true,
    };
  }
  if (includesAny(blob, entitlementMarkers)) {
    return {
      ...base,
      classification: 'entitlement_denied',
      suggestedAction: actionForDisable(disabled),
      reasonCode: 'xai_entitlement_denied',
      confidence: 'verified',
      needsReview: true,
    };
  }
  if (status === 429) {
    return {
      ...base,
      classification: 'rate_limited',
      suggestedAction: 'keep',
      reasonCode: 'xai_rate_limited',
      confidence: 'inferred',
      needsReview: false,
    };
  }
  if (status === 403) {
    return {
      ...base,
      classification: 'permission_unknown',
      suggestedAction: 'keep',
      reasonCode: 'xai_permission_unknown',
      confidence: 'unknown',
      needsReview: true,
    };
  }
  if (status === 402) {
    return {
      ...base,
      classification: 'quota_or_entitlement_unknown',
      suggestedAction: 'keep',
      reasonCode: 'xai_http_402_unknown',
      confidence: 'unknown',
      needsReview: true,
    };
  }
  if (status === 400 || status === 422) {
    return {
      ...base,
      classification: 'probe_invalid',
      suggestedAction: 'keep',
      reasonCode: `xai_http_${status}`,
      confidence: 'inferred',
      needsReview: false,
    };
  }
  if (status === 404) {
    return {
      ...base,
      classification: 'model_unavailable',
      suggestedAction: 'keep',
      reasonCode: 'xai_model_or_endpoint_unavailable',
      confidence: 'inferred',
      needsReview: false,
    };
  }
  if (requestError || status === 0 || status >= 500) {
    return {
      ...base,
      classification: 'upstream_error',
      suggestedAction: 'keep',
      reasonCode: requestError ? 'xai_request_error' : `xai_http_${status || 0}`,
      confidence: 'inferred',
      needsReview: false,
    };
  }
  if (status >= 200 && status < 300) {
    return {
      ...base,
      classification: hasPayload
        ? surface === 'billing'
          ? 'billing_healthy'
          : 'inference_healthy'
        : 'protocol_changed',
      suggestedAction: hasPayload ? actionForHealthy(disabled, autoRecoverOwned) : 'keep',
      reasonCode: hasPayload
        ? surface === 'billing'
          ? 'xai_billing_healthy'
          : 'xai_inference_healthy'
        : 'xai_empty_or_changed_payload',
      confidence: hasPayload ? 'verified' : 'unknown',
      needsReview: !hasPayload,
    };
  }
  return {
    ...base,
    classification: 'unknown',
    suggestedAction: 'keep',
    reasonCode: 'xai_unknown_error',
    confidence: 'unknown',
    needsReview: true,
  };
};

const XAI_MIN_CLIENT_VERSION_PATTERN =
  /(?:\b(?:update\s+to\s+(?:(?:client\s+)?version\s+)?|upgrade\s+to\s+(?:(?:client\s+)?version\s+)?|minimum(?:\s+(?:supported|required))?(?:\s+client)?\s+version(?:\s*[:=]\s*|\s+(?:is|of)\s+|\s+)|requires?\s+(?:at\s+least\s+)?(?:(?:client\s+)?version\s+)?|at\s+least\s+(?:(?:client\s+)?version\s+)?)|"minimum(?:_client)?_version"\s*:\s*"|>=\s*)v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z]+(?:\.[0-9A-Za-z]+)*)?)/i;
const XAI_CLIENT_VERSION_ALLOWLIST = /^v?\d+(?:\.\d+){1,3}(?:-[0-9A-Za-z]+(?:\.[0-9A-Za-z]+)*)?$/;
const XAI_CLIENT_VERSION_BLOCKED_SUBSTRINGS = [
  'bearer',
  'token',
  'secret',
  'sk-',
  'xai-',
  'key',
  'auth',
  'cookie',
  'pass',
] as const;
const XAI_CLIENT_VERSION_LONG_PRERELEASE_RUN = /[A-Za-z0-9]{16,}/;
const XAI_USER_AGENT_ALLOWLIST = /^[A-Za-z0-9._/();: ,+-]+$/;
const XAI_USER_AGENT_BLOCKED_SUBSTRINGS = [
  'bearer',
  'token',
  'secret',
  'authorization',
  'apikey',
  'api_key',
  'api-key',
  'cookie',
  'password',
  'passwd',
  'sk-',
] as const;
const XAI_USER_AGENT_BASIC_AUTH_PATTERN = /\bbasic\s+[A-Za-z0-9+/=]{8,}/i;
const XAI_USER_AGENT_JWT_PATTERN = /eyJ[A-Za-z0-9_-]{4,}\.eyJ[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}/;
const XAI_USER_AGENT_UUID_PATTERN =
  /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i;
const XAI_USER_AGENT_LONG_ALNUM_RUN = /[A-Za-z0-9]{24,}/;
const XAI_SAFE_USER_AGENT_PRODUCT_TOKENS =
  /(?:xai-grok-workspace|grok-pager|grok-shell)\/[0-9A-Za-z._-]+/g;
const XAI_USER_AGENT_LONG_TOKEN_RUN = /[A-Za-z0-9_-]{24,}/;

const XAI_DIAGNOSTIC_SENSITIVE_KEYS: Record<string, true> = {
  access_token: true,
  refresh_token: true,
  id_token: true,
  token: true,
  api_key: true,
  apikey: true,
  x_api_key: true,
  management_key: true,
  secret: true,
  client_secret: true,
  private_key: true,
  password: true,
  passwd: true,
  authorization: true,
  cookie: true,
  set_cookie: true,
  session: true,
  session_token: true,
  auth_token: true,
  credential: true,
};
const XAI_DIAGNOSTIC_AUTH_HEADER_PATTERN =
  /\b(Authorization)(\s*[:=]\s*)(\[redacted\]|"(?:\\.|[^"\\])*(?:"|$)|'(?:\\.|[^'\\])*(?:'|$)|(?:(?:Bearer|Basic|Token|ApiKey|Api-Key|Api_Key|Digest|Negotiate|NTLM|OAuth|HOBA|Mutual|Bot|Key|AWS4-HMAC-SHA256|SCRAM-SHA-\d+)\s+(?:"(?:\\.|[^"\\])*(?:"|$)|'(?:\\.|[^'\\])*(?:'|$)|[^\s,;'"}\]]+)|[A-Za-z][A-Za-z0-9._-]{0,20}\s+(?:[^\s,;'"}\]]*[0-9._~+/=-][^\s,;'"}\]]*|[^\s,;'"}\]]+(?=\s*(?:[,;}\]]|$)))|[^\s,;'"}\]]+))/gi;
const XAI_DIAGNOSTIC_COOKIE_HEADER_PATTERN =
  /\b(Set-Cookie|Set_Cookie|Cookie)(\s*[:=]\s*)(\[redacted\]|"(?:\\.|[^"\\])*(?:"|$)|'(?:\\.|[^'\\])*(?:'|$)|[^\s;,"'{}[\]]+(?:\s*;\s*[A-Za-z0-9_.-]+=[^\s;,"'{}[\]]+)*)/gi;
const XAI_DIAGNOSTIC_KV_PATTERN =
  /(^|[^A-Za-z0-9_-])(["']?)((?:[a-z0-9]+[-_])?credential|access_token|accesstoken|refresh_token|refreshtoken|id_token|idtoken|session_token|sessiontoken|auth_token|authtoken|management_key|managementkey|client_secret|clientsecret|private_key|privatekey|x-api-key|x_api_key|xapikey|api-key|api_key|apikey|password|passwd|secret|session|token)\2(\s*[:=]\s*)(\[redacted\]|"(?:\\.|[^"\\])*(?:"|$)|'(?:\\.|[^'\\])*(?:'|$)|[^\s,&;'"}\]]+)/gi;
const XAI_BEARER_SECRET_PATTERN =
  /\bBearer\s*[:=]?\s*(?:"[A-Za-z0-9._~+/:=%-]+(?:"|$)|'[A-Za-z0-9._~+/:=%-]+(?:'|$)|[A-Za-z0-9._~+/:=%-]+)/gi;
const XAI_BASIC_SECRET_PATTERN =
  /\bBasic\s*[:=]?\s*(?:"[A-Za-z0-9+/=]{8,}(?:"|$)|'[A-Za-z0-9+/=]{8,}(?:'|$)|[A-Za-z0-9+/=]{8,})/gi;
const XAI_JWT_SECRET_PATTERN = /eyJ[A-Za-z0-9_-]{4,}\.eyJ[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}/g;
const XAI_SK_SECRET_PATTERN = /\bsk-[A-Za-z0-9][A-Za-z0-9_-]*/gi;
const XAI_KEY_SECRET_PATTERN = /\bxai-[A-Za-z0-9_-]{12,}/gi;

const XAI_DIAGNOSTIC_SENSITIVE_SUFFIXES = [
  '_credential',
  '_token',
  '_secret',
  '_key',
  '_password',
  '_passwd',
] as const;

const isSensitiveDiagnosticKey = (key: string): boolean => {
  const normalized = key
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/-/g, '_')
    .toLowerCase();
  if (Object.prototype.hasOwnProperty.call(XAI_DIAGNOSTIC_SENSITIVE_KEYS, normalized)) {
    return true;
  }
  return XAI_DIAGNOSTIC_SENSITIVE_SUFFIXES.some((suffix) => normalized.endsWith(suffix));
};

const redactDiagnosticJsonValue = (value: unknown, depth: number): unknown => {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return '';
    return tryRedactDiagnosticJson(trimmed, depth + 1) ?? scrubRawDiagnosticText(trimmed);
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactDiagnosticJsonValue(item, depth));
  }
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as UnknownRecord).map(([key, item]) => [
        key,
        isSensitiveDiagnosticKey(key) ? '[redacted]' : redactDiagnosticJsonValue(item, depth),
      ])
    );
  }
  return value;
};
const tryRedactDiagnosticJson = (text: string, depth: number): string | null => {
  if (depth > 5) return null;
  const trimmed = text.trim();
  if (!trimmed) return null;

  const parseObjectOrArray = (candidate: string): unknown | undefined => {
    try {
      const parsed: unknown = JSON.parse(candidate);
      return parsed !== null && typeof parsed === 'object' ? parsed : undefined;
    } catch {
      return undefined;
    }
  };

  const direct = parseObjectOrArray(trimmed);
  if (direct !== undefined) {
    try {
      return JSON.stringify(redactDiagnosticJsonValue(direct, depth));
    } catch {
      return null;
    }
  }

  const statusPrefixed = trimmed.match(/^((?:HTTP\s+)?\d{3})\s+([{[][\s\S]*)$/i);
  if (statusPrefixed) {
    const parsed = parseObjectOrArray(statusPrefixed[2]);
    if (parsed !== undefined) {
      try {
        const prefix = statusPrefixed[1].replace(/\s+/g, ' ').trim();
        return `${prefix} ${JSON.stringify(redactDiagnosticJsonValue(parsed, depth))}`;
      } catch {
        return null;
      }
    }
  }

  return null;
};

const scrubRawDiagnosticText = (text: string): string => {
  const normalized = text
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  if (!normalized) return '';

  return normalized
    .replace(XAI_DIAGNOSTIC_AUTH_HEADER_PATTERN, (_match, header: string, sep: string, val: string) =>
      val.startsWith('"')
        ? `${header}${sep}"[redacted]"`
        : val.startsWith("'")
          ? `${header}${sep}'[redacted]'`
          : `${header}${sep}[redacted]`
    )
    .replace(
      XAI_DIAGNOSTIC_COOKIE_HEADER_PATTERN,
      (_match, header: string, sep: string, val: string) =>
        val.startsWith('"')
          ? `${header}${sep}"[redacted]"`
          : val.startsWith("'")
            ? `${header}${sep}'[redacted]'`
            : `${header}${sep}[redacted]`
    )
    .replace(
      XAI_DIAGNOSTIC_KV_PATTERN,
      (
        _match,
        leading: string,
        quote: string,
        key: string,
        sep: string,
        val: string
      ) => {
        if (val === '[redacted]') {
          return `${leading}${quote}${key}${quote}${sep}[redacted]`;
        }
        if (val.startsWith('"')) {
          return `${leading}${quote}${key}${quote}${sep}"[redacted]"`;
        }
        if (val.startsWith("'")) {
          return `${leading}${quote}${key}${quote}${sep}'[redacted]'`;
        }
        return `${leading}${quote}${key}${quote}${sep}[redacted]`;
      }
    )
    .replace(XAI_BEARER_SECRET_PATTERN, 'Bearer [redacted]')
    .replace(XAI_BASIC_SECRET_PATTERN, 'Basic [redacted]')
    .replace(XAI_JWT_SECRET_PATTERN, '[redacted]')
    .replace(XAI_SK_SECRET_PATTERN, '[redacted]')
    .replace(XAI_KEY_SECRET_PATTERN, (match) =>
      match.toLowerCase().startsWith('xai-grok-workspace') ? match : '[redacted]'
    );
};

export const sanitizeXaiUpstreamDiagnosticText = (text: string): string => {
  if (typeof text !== 'string') return '';
  const trimmed = text.trim();
  if (!trimmed) return '';
  return tryRedactDiagnosticJson(trimmed, 0) ?? scrubRawDiagnosticText(trimmed);
};

export const extractXaiMinimumClientVersion = (text: string): string | null => {
  if (typeof text !== 'string') return null;
  const trimmed = text.trim();
  if (!trimmed) return null;
  const match = trimmed.match(XAI_MIN_CLIENT_VERSION_PATTERN);
  const candidate = match?.[1];
  if (!candidate) return null;
  const sanitized = sanitizeXaiClientHeaderValue(candidate, 'version');
  return sanitized === '[redacted]' ? null : sanitized;
};

export const sanitizeXaiClientHeaderValue = (
  value: string,
  kind: 'version' | 'user-agent'
): string => {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  if (!trimmed || trimmed === '[redacted]') return '[redacted]';

  if (kind === 'version') {
    if (trimmed.length > 32 || !XAI_CLIENT_VERSION_ALLOWLIST.test(trimmed)) {
      return '[redacted]';
    }
    const lower = trimmed.toLowerCase();
    if (XAI_CLIENT_VERSION_BLOCKED_SUBSTRINGS.some((marker) => lower.includes(marker))) {
      return '[redacted]';
    }
    const dashIndex = trimmed.indexOf('-');
    if (dashIndex !== -1) {
      const prerelease = trimmed.slice(dashIndex + 1);
      if (XAI_CLIENT_VERSION_LONG_PRERELEASE_RUN.test(prerelease)) {
        return '[redacted]';
      }
    }
    return trimmed;
  }

  if (trimmed.length > 80 || !XAI_USER_AGENT_ALLOWLIST.test(trimmed)) {
    return '[redacted]';
  }

  const lower = trimmed.toLowerCase();
  if (XAI_USER_AGENT_BLOCKED_SUBSTRINGS.some((marker) => lower.includes(marker))) {
    return '[redacted]';
  }
  if (lower.replace(/xai-grok-workspace\//g, ' ').includes('xai-')) {
    return '[redacted]';
  }
  if (XAI_USER_AGENT_BASIC_AUTH_PATTERN.test(trimmed)) {
    return '[redacted]';
  }
  if (XAI_USER_AGENT_JWT_PATTERN.test(trimmed)) {
    return '[redacted]';
  }
  if (XAI_USER_AGENT_UUID_PATTERN.test(trimmed)) {
    return '[redacted]';
  }
  if (XAI_USER_AGENT_LONG_ALNUM_RUN.test(trimmed)) {
    return '[redacted]';
  }
  const strippedSafeTokens = trimmed.replace(XAI_SAFE_USER_AGENT_PRODUCT_TOKENS, ' ');
  if (XAI_USER_AGENT_LONG_TOKEN_RUN.test(strippedSafeTokens)) {
    return '[redacted]';
  }
  return trimmed;
};

const readHeaderValues = (value: unknown): string[] => {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed ? [trimmed] : [];
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return [String(value)];
  }
  if (Array.isArray(value)) {
    const values: string[] = [];
    for (const entry of value) {
      values.push(...readHeaderValues(entry));
    }
    return values;
  }
  return [];
};

export const detectXaiAuthHeaderConflicts = (
  file: unknown,
  currentClientVersion: string = XAI_GROK_CLIENT_VERSION
): XaiClientHeaderConflict[] => {
  const root = asRecord(file);
  if (!root) return [];

  const expectedVersion =
    (typeof currentClientVersion === 'string' ? currentClientVersion.trim() : '') ||
    XAI_GROK_CLIENT_VERSION;
  const expectedGrokUserAgent =
    `grok-pager/${expectedVersion} grok-shell/${expectedVersion} (macos; aarch64)`;
  const expectedInferenceUserAgent = `xai-grok-workspace/${expectedVersion}`;

  const conflicts = new Map<'x-grok-client-version' | 'user-agent', string>();

  const recordHeaderCandidate = (
    header: 'x-grok-client-version' | 'user-agent',
    rawValue: unknown
  ) => {
    if (conflicts.has(header)) return;
    for (const trimmed of readHeaderValues(rawValue)) {
      if (header === 'x-grok-client-version') {
        if (trimmed !== expectedVersion) {
          conflicts.set(header, sanitizeXaiClientHeaderValue(trimmed, 'version'));
          return;
        }
        continue;
      }
      if (trimmed !== expectedGrokUserAgent && trimmed !== expectedInferenceUserAgent) {
        conflicts.set(header, sanitizeXaiClientHeaderValue(trimmed, 'user-agent'));
        return;
      }
    }
  };

  const inspectHeadersMap = (container: unknown) => {
    const headerRecord = asRecord(container);
    if (!headerRecord) return;
    for (const key of Object.keys(headerRecord).sort()) {
      const normalizedKey = key.trim().toLowerCase();
      if (normalizedKey === 'x-grok-client-version' || normalizedKey === 'user-agent') {
        recordHeaderCandidate(normalizedKey, headerRecord[key]);
      }
    }
  };

  const metadata = asRecord(root.metadata);
  const attributes = asRecord(root.attributes);
  for (const record of [root, metadata, attributes]) {
    if (!record) continue;
    const sortedKeys = Object.keys(record).sort();
    for (const key of sortedKeys) {
      if (key.trim().toLowerCase() === 'headers') {
        inspectHeadersMap(record[key]);
      }
    }
    for (const key of sortedKeys) {
      const normalizedKey = key.trim().toLowerCase();
      if (!normalizedKey.startsWith('header:')) continue;
      const headerName = normalizedKey.slice('header:'.length).trim();
      if (headerName === 'x-grok-client-version') {
        recordHeaderCandidate('x-grok-client-version', record[key]);
      } else if (headerName === 'user-agent') {
        recordHeaderCandidate('user-agent', record[key]);
      }
    }
  }

  const ordered: XaiClientHeaderConflict[] = [];
  for (const header of ['x-grok-client-version', 'user-agent'] as const) {
    const value = conflicts.get(header);
    if (value !== undefined) {
      ordered.push({ header, value });
    }
  }
  return ordered;
};

export const formatXaiHeaderConflicts = (
  conflicts: readonly XaiClientHeaderConflict[]
): string =>
  conflicts
    .filter((conflict) => Boolean(conflict?.header && conflict?.value))
    .map(
      (conflict) =>
        `${conflict.header}:${sanitizeXaiClientHeaderValue(
          conflict.value,
          conflict.header === 'x-grok-client-version' ? 'version' : 'user-agent'
        )}`
    )
    .join(';');

export const formatXaiClientOutdatedDetail = (
  context: XaiClientOutdatedContext,
  rawDetail?: string
): string => {
  const parts = [
    `stage=${context.stage}`,
    `clientVersion=${sanitizeXaiClientHeaderValue(context.clientVersion, 'version')}`,
  ];
  const minVersion = typeof context.minimumVersion === 'string' ? context.minimumVersion.trim() : '';
  if (minVersion) {
    parts.push(`requiredMinVersion=${sanitizeXaiClientHeaderValue(minVersion, 'version')}`);
  }
  const customUA =
    typeof context.customInferenceUserAgent === 'string'
      ? context.customInferenceUserAgent.trim()
      : '';
  if (customUA) {
    parts.push(`customInferenceUserAgent=${sanitizeXaiClientHeaderValue(customUA, 'user-agent')}`);
  }
  const formattedConflicts = formatXaiHeaderConflicts(context.headerConflicts);
  if (formattedConflicts) {
    parts.push(`customAuthHeaders=${formattedConflicts}`);
  }
  const summary = parts.join(', ');
  const sanitizedUpstream =
    typeof rawDetail === 'string' ? sanitizeXaiUpstreamDiagnosticText(rawDetail) : '';
  return sanitizedUpstream ? `${summary} | ${sanitizedUpstream}` : summary;
};

const extractEnvelopeMinimumVersion = (
  envelope: Pick<XaiErrorEnvelope, 'message' | 'rawBody'> | null | undefined
): string | null => {
  if (!envelope) return null;
  const fromMessage = extractXaiMinimumClientVersion(envelope.message);
  if (fromMessage) return fromMessage;
  if (typeof envelope.rawBody === 'string') {
    return extractXaiMinimumClientVersion(envelope.rawBody);
  }
  if (envelope.rawBody !== null && envelope.rawBody !== undefined) {
    try {
      return extractXaiMinimumClientVersion(JSON.stringify(envelope.rawBody));
    } catch {
      return null;
    }
  }
  return null;
};

export const buildXaiClientOutdatedContext = ({
  stage,
  file,
  envelope,
  effectiveUserAgent,
  currentClientVersion,
}: BuildXaiClientOutdatedContextInput): XaiClientOutdatedContext => {
  const resolvedClientVersion =
    (typeof currentClientVersion === 'string' ? currentClientVersion.trim() : '') ||
    XAI_GROK_CLIENT_VERSION;
  const defaultInferenceUserAgent = `xai-grok-workspace/${resolvedClientVersion}`;
  const trimmedUserAgent =
    typeof effectiveUserAgent === 'string' ? effectiveUserAgent.trim() : '';
  const isInferenceStage = stage === 'inference' || stage === 'official_api_inference';
  const customInferenceUserAgent =
    isInferenceStage && trimmedUserAgent && trimmedUserAgent !== defaultInferenceUserAgent
      ? sanitizeXaiClientHeaderValue(trimmedUserAgent, 'user-agent')
      : null;

  return {
    stage,
    clientVersion: sanitizeXaiClientHeaderValue(resolvedClientVersion, 'version'),
    minimumVersion: extractEnvelopeMinimumVersion(envelope),
    customInferenceUserAgent,
    headerConflicts: detectXaiAuthHeaderConflicts(file, resolvedClientVersion),
  };
};

export class XaiProbeError extends Error {
  readonly status?: number;
  readonly envelope: XaiErrorEnvelope;
  readonly decision: XaiProbeDecision;
  readonly clientContext?: XaiClientOutdatedContext;

  constructor(
    message: string,
    envelope: XaiErrorEnvelope,
    decision: XaiProbeDecision,
    clientContext?: XaiClientOutdatedContext
  ) {
    const resolvedMessage =
      decision.classification === 'client_outdated'
        ? sanitizeXaiUpstreamDiagnosticText(message) || message
        : message;
    super(resolvedMessage);
    this.name = 'XaiProbeError';
    this.status = envelope.statusCode ?? undefined;
    this.envelope = envelope;
    this.decision = decision;
    if (clientContext !== undefined) {
      this.clientContext = clientContext;
    }
  }
}
