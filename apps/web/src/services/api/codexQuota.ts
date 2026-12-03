import type { AxiosRequestConfig } from 'axios';
import type { TFunction } from 'i18next';
import type { AuthFileItem, CodexResetConsumeOutcome, CodexUsagePayload } from '@/types';
import {
  CODEX_RATE_LIMIT_RESET_CREDITS_CONSUME_URL,
  CODEX_USAGE_URL,
} from '@/utils/quota/constants';
import { buildCodexUsageRequestHeaders } from '@/utils/quota/codexRequestHeaders';
import { getStatusFromError } from '@/utils/quota/formatters';
import {
  normalizeAuthIndex,
  normalizeNumberValue,
  normalizeStringValue,
  parseCodexUsagePayload,
} from '@/utils/quota/parsers';
import {
  isCodexChatgptAccountIdInvalid,
  resolveCodexChatgptAccountId,
} from '@/utils/quota/resolvers';
import { apiCallApi, getApiCallErrorMessage, type ApiCallResult } from './apiCall';
import { createScopedApiRequestConfig, type ApiClientRequestScope } from './client';

export const CODEX_RESET_CREDITS_CONSUME_TIMEOUT_MS = 15_000;

/**
 * Parameters for consuming a specific Codex rate-limit reset credit.
 *
 * Both `creditId` and `redeemRequestId` must be non-empty strings (matching the
 * upstream `openai/codex` non-empty string idempotency contract). UI flows
 * generate RFC 4122 UUID v4 values via `createCodexRedeemRequestId()`.
 */
export interface ConsumeCodexResetCreditParams {
  creditId: string;
  redeemRequestId: string;
}

export interface ConsumeCodexResetCreditResult {
  statusCode: number | null;
  outcome: CodexResetConsumeOutcome;
  code?: string;
  redeemRequestId: string;
  requestedCreditId: string;
  consumedCreditId?: string | null;
  consumedCreditMismatch: boolean;
  windowsReset?: number | null;
  errorMessage?: string;
  rawBody?: unknown;
  result?: ApiCallResult;
}

export type CodexUsageRequestParams = {
  authIndex: string;
  accountId?: string | null;
  userAgent?: string;
  requestConfig?: AxiosRequestConfig;
};

export type CodexUsageRawResult = {
  result: ApiCallResult;
  payload: CodexUsagePayload | null;
};

export { buildCodexUsageRequestHeaders };

export const requestCodexUsageRaw = async ({
  authIndex,
  accountId,
  userAgent,
  requestConfig,
}: CodexUsageRequestParams): Promise<CodexUsageRawResult> => {
  const result = await apiCallApi.request(
    {
      authIndex,
      method: 'GET',
      url: CODEX_USAGE_URL,
      header: buildCodexUsageRequestHeaders(accountId, { userAgent }),
    },
    requestConfig
  );

  return {
    result,
    payload: parseCodexUsagePayload(result.body ?? result.bodyText),
  };
};

export const requestCodexUsagePayload = async (
  params: CodexUsageRequestParams,
  options: { emptyMessage?: string } = {}
): Promise<CodexUsagePayload> => {
  const { result, payload } = await requestCodexUsageRaw(params);
  if (result.statusCode < 200 || result.statusCode >= 300) {
    throw new Error(getApiCallErrorMessage(result));
  }
  if (!payload) {
    throw new Error(options.emptyMessage || 'No Codex quota data available');
  }
  return payload;
};

/**
 * Generates an RFC 4122 UUID v4 idempotency key for Codex reset-credit consumption.
 * Uses `crypto.randomUUID()` when available, falling back to `crypto.getRandomValues()`.
 */
export const createCodexRedeemRequestId = (): string => {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let index = 0; index < bytes.length; index += 1) {
      bytes[index] = Math.floor(Math.random() * 256);
    }
  }
  // RFC 4122 UUID v4 version (0100) and variant (10xx) bits.
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
};

const asObjectRecord = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

const parseConsumeJsonBody = (result: ApiCallResult): Record<string, unknown> | null => {
  const directRecord = asObjectRecord(result.body);
  if (directRecord) return directRecord;
  if (typeof result.bodyText === 'string' && result.bodyText.trim()) {
    try {
      return asObjectRecord(JSON.parse(result.bodyText.trim()));
    } catch {
      return null;
    }
  }
  return null;
};

const extractThrownErrorResponseBody = (
  err: unknown
): { bodyRecord: Record<string, unknown> | null; bodyText: string } => {
  const errRecord = asObjectRecord(err);
  const responseRecord = asObjectRecord(errRecord?.response);
  const rawData = responseRecord?.data ?? errRecord?.data;
  const directRecord = asObjectRecord(rawData);
  if (directRecord) {
    let bodyText = '';
    try {
      bodyText = JSON.stringify(directRecord);
    } catch {
      bodyText = '';
    }
    return { bodyRecord: directRecord, bodyText };
  }
  if (typeof rawData === 'string') {
    const trimmed = rawData.trim();
    if (!trimmed) return { bodyRecord: null, bodyText: '' };
    try {
      return { bodyRecord: asObjectRecord(JSON.parse(trimmed)), bodyText: trimmed };
    } catch {
      return { bodyRecord: null, bodyText: trimmed };
    }
  }
  return { bodyRecord: null, bodyText: '' };
};

const UNSUPPORTED_CREDIT_ID_SCHEMA_PATTERN =
  /(unknown|unrecognized|unexpected|unsupported|extra|additional|not permitted|not allowed|forbidden|disallowed|extra_forbidden|unrecognized_keys|invalid\s+(?:field|param|parameter|property|key|input))/i;

const isUnsupportedCreditIdResponse = (
  statusCode: number,
  bodyRecord: Record<string, unknown> | null,
  bodyText: string,
  errorMessage: string
): boolean => {
  if (statusCode !== 400 && statusCode !== 422) return false;
  const parts: string[] = [];
  if (errorMessage) parts.push(errorMessage);
  if (bodyText) parts.push(bodyText);
  if (bodyRecord) {
    try {
      parts.push(JSON.stringify(bodyRecord));
    } catch {
      // Ignore non-serializable body.
    }
  }
  const haystack = parts.join(' ').toLowerCase();
  if (!haystack.includes('credit_id') && !haystack.includes('creditid')) {
    return false;
  }
  return UNSUPPORTED_CREDIT_ID_SCHEMA_PATTERN.test(haystack);
};

/**
 * Consumes an explicit Codex rate-limit reset credit via `/wham/rate-limit-reset-credits/consume`.
 *
 * Validates that `creditId` and `redeemRequestId` are non-empty strings (matching
 * upstream's non-empty string contract; UI callers generate RFC 4122 UUID v4 values
 * via `createCodexRedeemRequestId()`), always submits explicit `credit_id`, and
 * never falls back to omitting `credit_id`.
 */
export const consumeCodexRateLimitResetCredit = async (
  file: AuthFileItem,
  params: ConsumeCodexResetCreditParams,
  t?: TFunction,
  requestScope?: ApiClientRequestScope
): Promise<ConsumeCodexResetCreditResult> => {
  const creditId = typeof params?.creditId === 'string' ? params.creditId.trim() : '';
  if (!creditId) {
    throw new Error(t?.('codex_quota.reset_missing_credit_id') ?? 'Missing target Codex reset credit ID');
  }

  const redeemRequestId =
    typeof params?.redeemRequestId === 'string' ? params.redeemRequestId.trim() : '';
  if (!redeemRequestId) {
    throw new Error(
      t?.('codex_quota.reset_missing_redeem_request_id') ?? 'Missing Codex reset redeem request ID'
    );
  }

  const rawAuthIndex = file['auth_index'] ?? file.authIndex;
  const authIndex = normalizeAuthIndex(rawAuthIndex);
  if (!authIndex) {
    throw new Error(t?.('codex_quota.missing_auth_index') ?? 'Auth file missing auth_index');
  }

  if (isCodexChatgptAccountIdInvalid(file)) {
    throw new Error(
      t?.('codex_quota.invalid_account_id') ??
        'Codex credential has an invalid or conflicting ChatGPT account ID'
    );
  }

  const accountId = resolveCodexChatgptAccountId(file);
  const scopedConfig = requestScope ? createScopedApiRequestConfig(requestScope) : undefined;
  const requestConfig: AxiosRequestConfig = scopedConfig
    ? { ...scopedConfig, timeout: CODEX_RESET_CREDITS_CONSUME_TIMEOUT_MS }
    : { timeout: CODEX_RESET_CREDITS_CONSUME_TIMEOUT_MS };

  let result: ApiCallResult;
  try {
    result = await apiCallApi.request(
      {
        authIndex,
        method: 'POST',
        url: CODEX_RATE_LIMIT_RESET_CREDITS_CONSUME_URL,
        header: {
          ...buildCodexUsageRequestHeaders(accountId),
          'Content-Type': 'application/json',
        },
        data: JSON.stringify({
          redeem_request_id: redeemRequestId,
          credit_id: creditId,
        }),
      },
      requestConfig
    );
  } catch (err: unknown) {
    const errRecord = asObjectRecord(err);
    const errStatus = getStatusFromError(err) ?? getStatusFromError(errRecord?.response);
    const errorMessage = err instanceof Error ? err.message : String(err ?? 'Request failed');
    const { bodyRecord, bodyText } = extractThrownErrorResponseBody(err);
    const errorRecord = asObjectRecord(bodyRecord?.error);
    const rawCode = normalizeStringValue(bodyRecord?.code ?? errorRecord?.code);
    const normalizedCode = rawCode ? rawCode.toLowerCase() : undefined;
    const creditRecord = asObjectRecord(bodyRecord?.credit);
    const consumedCreditId =
      normalizeStringValue(
        creditRecord?.id ?? creditRecord?.credit_id ?? bodyRecord?.credit_id ?? bodyRecord?.creditId
      ) ?? null;
    const windowsReset = normalizeNumberValue(
      bodyRecord?.windows_reset ?? bodyRecord?.windowsReset
    );
    const rawBody = bodyRecord ?? (bodyText || undefined);

    if (errStatus && errStatus >= 400 && errStatus < 500) {
      if (normalizedCode === 'already_redeemed') {
        return {
          statusCode: errStatus,
          outcome: 'already_redeemed',
          code: 'already_redeemed',
          redeemRequestId,
          requestedCreditId: creditId,
          consumedCreditId,
          consumedCreditMismatch: Boolean(consumedCreditId && consumedCreditId !== creditId),
          windowsReset,
          errorMessage,
          rawBody,
        };
      }
      if (normalizedCode === 'no_credit' || normalizedCode === 'nothing_to_reset') {
        return {
          statusCode: errStatus,
          outcome: normalizedCode,
          code: normalizedCode,
          redeemRequestId,
          requestedCreditId: creditId,
          consumedCreditId,
          consumedCreditMismatch: false,
          windowsReset,
          errorMessage,
          rawBody,
        };
      }
      if (errStatus === 408 || errStatus === 409) {
        return {
          statusCode: errStatus,
          outcome: 'outcome_unknown',
          code: normalizedCode,
          redeemRequestId,
          requestedCreditId: creditId,
          consumedCreditId,
          consumedCreditMismatch: false,
          windowsReset,
          errorMessage,
          rawBody,
        };
      }
      if (isUnsupportedCreditIdResponse(errStatus, bodyRecord, bodyText, errorMessage)) {
        return {
          statusCode: errStatus,
          outcome: 'unsupported_credit_id',
          code: normalizedCode,
          redeemRequestId,
          requestedCreditId: creditId,
          consumedCreditId: null,
          consumedCreditMismatch: false,
          windowsReset,
          errorMessage,
          rawBody,
        };
      }
      return {
        statusCode: errStatus,
        outcome: 'rejected',
        code: normalizedCode,
        redeemRequestId,
        requestedCreditId: creditId,
        consumedCreditId,
        consumedCreditMismatch: false,
        windowsReset,
        errorMessage,
        rawBody,
      };
    }

    return {
      statusCode: errStatus ?? null,
      outcome: 'outcome_unknown',
      code: normalizedCode,
      redeemRequestId,
      requestedCreditId: creditId,
      consumedCreditId,
      consumedCreditMismatch: false,
      windowsReset,
      errorMessage,
      rawBody,
    };
  }

  const hasValidStatusCode =
    result.hasStatusCode !== false &&
    typeof result.statusCode === 'number' &&
    Number.isFinite(result.statusCode) &&
    result.statusCode > 0;
  const rawBody = result.body ?? result.bodyText;

  if (!hasValidStatusCode) {
    return {
      statusCode: null,
      outcome: 'outcome_unknown',
      redeemRequestId,
      requestedCreditId: creditId,
      consumedCreditId: null,
      consumedCreditMismatch: false,
      windowsReset: null,
      errorMessage: getApiCallErrorMessage(result),
      rawBody,
      result,
    };
  }

  const statusCode = result.statusCode;
  const bodyRecord = parseConsumeJsonBody(result);
  const errorRecord = asObjectRecord(bodyRecord?.error);
  const rawCode = normalizeStringValue(bodyRecord?.code ?? errorRecord?.code);
  const normalizedCode = rawCode ? rawCode.toLowerCase() : undefined;
  const creditRecord = asObjectRecord(bodyRecord?.credit);
  const consumedCreditId =
    normalizeStringValue(
      creditRecord?.id ?? creditRecord?.credit_id ?? bodyRecord?.credit_id ?? bodyRecord?.creditId
    ) ?? null;
  const windowsReset = normalizeNumberValue(bodyRecord?.windows_reset ?? bodyRecord?.windowsReset);

  if (statusCode >= 200 && statusCode < 300) {
    if (normalizedCode === 'reset' || normalizedCode === 'already_redeemed') {
      return {
        statusCode,
        outcome: normalizedCode,
        code: normalizedCode,
        redeemRequestId,
        requestedCreditId: creditId,
        consumedCreditId,
        consumedCreditMismatch: Boolean(consumedCreditId && consumedCreditId !== creditId),
        windowsReset,
        rawBody,
        result,
      };
    }
    if (normalizedCode === 'nothing_to_reset' || normalizedCode === 'no_credit') {
      return {
        statusCode,
        outcome: normalizedCode,
        code: normalizedCode,
        redeemRequestId,
        requestedCreditId: creditId,
        consumedCreditId,
        consumedCreditMismatch: false,
        windowsReset,
        rawBody,
        result,
      };
    }
    return {
      statusCode,
      outcome: 'outcome_unknown',
      code: normalizedCode,
      redeemRequestId,
      requestedCreditId: creditId,
      consumedCreditId,
      consumedCreditMismatch: false,
      windowsReset,
      errorMessage: normalizedCode || getApiCallErrorMessage(result),
      rawBody,
      result,
    };
  }

  if (statusCode >= 400 && statusCode < 500) {
    if (normalizedCode === 'already_redeemed') {
      return {
        statusCode,
        outcome: 'already_redeemed',
        code: 'already_redeemed',
        redeemRequestId,
        requestedCreditId: creditId,
        consumedCreditId,
        consumedCreditMismatch: Boolean(consumedCreditId && consumedCreditId !== creditId),
        windowsReset,
        rawBody,
        result,
      };
    }
    if (normalizedCode === 'no_credit' || normalizedCode === 'nothing_to_reset') {
      return {
        statusCode,
        outcome: normalizedCode,
        code: normalizedCode,
        redeemRequestId,
        requestedCreditId: creditId,
        consumedCreditId,
        consumedCreditMismatch: false,
        windowsReset,
        errorMessage: getApiCallErrorMessage(result),
        rawBody,
        result,
      };
    }
    if (statusCode === 408 || statusCode === 409) {
      return {
        statusCode,
        outcome: 'outcome_unknown',
        code: normalizedCode,
        redeemRequestId,
        requestedCreditId: creditId,
        consumedCreditId,
        consumedCreditMismatch: false,
        windowsReset,
        errorMessage: getApiCallErrorMessage(result),
        rawBody,
        result,
      };
    }
    const errorMessage = getApiCallErrorMessage(result);
    if (isUnsupportedCreditIdResponse(statusCode, bodyRecord, result.bodyText, errorMessage)) {
      return {
        statusCode,
        outcome: 'unsupported_credit_id',
        code: normalizedCode,
        redeemRequestId,
        requestedCreditId: creditId,
        consumedCreditId: null,
        consumedCreditMismatch: false,
        windowsReset,
        errorMessage,
        rawBody,
        result,
      };
    }
    return {
      statusCode,
      outcome: 'rejected',
      code: normalizedCode,
      redeemRequestId,
      requestedCreditId: creditId,
      consumedCreditId,
      consumedCreditMismatch: false,
      windowsReset,
      errorMessage,
      rawBody,
      result,
    };
  }

  return {
    statusCode,
    outcome: 'outcome_unknown',
    code: normalizedCode,
    redeemRequestId,
    requestedCreditId: creditId,
    consumedCreditId,
    consumedCreditMismatch: false,
    windowsReset,
    errorMessage: getApiCallErrorMessage(result),
    rawBody,
    result,
  };
};
