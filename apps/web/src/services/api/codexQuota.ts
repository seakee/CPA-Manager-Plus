import type { AxiosRequestConfig } from 'axios';
import type { TFunction } from 'i18next';
import type { AuthFileItem, CodexResetConsumeOutcome, CodexUsagePayload } from '@/types';
import {
  CODEX_RATE_LIMIT_RESET_CREDITS_CONSUME_URL,
  CODEX_USAGE_URL,
} from '@/utils/quota/constants';
import { buildCodexUsageRequestHeaders } from '@/utils/quota/codexRequestHeaders';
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

export type ConsumeCodexResetCreditParams = {
  file: AuthFileItem;
  creditId: string;
  redeemRequestId: string;
  t?: TFunction;
  requestScope?: ApiClientRequestScope;
  timeoutMs?: number;
};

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

const formatUuidV4Bytes = (bytes: Uint8Array): string => {
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
};

/**
 * Generates an RFC 4122 UUID v4 redeem_request_id for UI-initiated Codex reset credit consumption.
 * Upstream `openai/codex` accepts any non-empty string `redeem_request_id`, while the UI always
 * mints a unique UUID v4 per consume intent (falling back to `crypto.getRandomValues` when
 * `crypto.randomUUID` is unavailable).
 */
export const createCodexRedeemRequestId = (): string => {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
    return formatUuidV4Bytes(bytes);
  }
  for (let i = 0; i < bytes.length; i += 1) {
    bytes[i] = Math.floor(Math.random() * 256);
  }
  return formatUuidV4Bytes(bytes);
};

const asRecord = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

const parseConsumeResponseBody = (
  result: ApiCallResult
): { parsed: Record<string, unknown> | null; rawBody: unknown } => {
  const bodyRecord = asRecord(result.body);
  if (bodyRecord) {
    return { parsed: bodyRecord, rawBody: result.body };
  }
  const bodyText = typeof result.bodyText === 'string' ? result.bodyText.trim() : '';
  if (bodyText) {
    try {
      const parsedJson = JSON.parse(bodyText);
      return { parsed: asRecord(parsedJson), rawBody: parsedJson };
    } catch {
      return { parsed: null, rawBody: result.bodyText };
    }
  }
  return { parsed: null, rawBody: result.body ?? null };
};

const UNSUPPORTED_CREDIT_ID_REASON_PATTERN =
  /\b(?:extra[_\s-]*inputs?|extra[_\s-]*forbid|unknown[_\s-]*(?:field|parameter|property|key)|unrecognized[_\s-]*(?:field|parameter|property|key)|unsupported[_\s-]*(?:field|parameter|property|key)?|unexpected[_\s-]*(?:field|keyword|parameter|property|argument)|not\s+(?:permitted|allowed|supported|recognized)|additional\s+properties|invalid[_\s-]*(?:field|parameter|property)|forbidden[_\s-]*field)\b/i;

const isUnsupportedCreditIdResponse = (
  parsedBody: Record<string, unknown> | null,
  bodyText: string,
  errorMessage: string
): boolean => {
  const fragments: string[] = [];
  if (errorMessage) fragments.push(errorMessage);
  if (bodyText) fragments.push(bodyText);
  if (parsedBody) {
    try {
      fragments.push(JSON.stringify(parsedBody));
    } catch {
      // Ignore non-serializable values.
    }
  }
  const combined = fragments.join(' ');
  if (!/credit_id|creditid/i.test(combined)) {
    return false;
  }
  return UNSUPPORTED_CREDIT_ID_REASON_PATTERN.test(combined);
};

const extractErrorStatusCode = (err: unknown): number | null => {
  if (!err || typeof err !== 'object') return null;
  const record = err as {
    status?: unknown;
    statusCode?: unknown;
    response?: { status?: unknown };
  };
  const candidate = record.response?.status ?? record.status ?? record.statusCode;
  return typeof candidate === 'number' && Number.isFinite(candidate) && candidate > 0
    ? candidate
    : null;
};

const extractErrorBody = (
  err: unknown
): { parsed: Record<string, unknown> | null; bodyText: string; rawBody: unknown } => {
  if (!err || typeof err !== 'object') {
    return { parsed: null, bodyText: '', rawBody: undefined };
  }
  const record = err as {
    data?: unknown;
    details?: unknown;
    response?: { data?: unknown };
  };
  const candidate = record.response?.data ?? record.data ?? record.details;
  const asObj = asRecord(candidate);
  if (asObj) {
    return { parsed: asObj, bodyText: '', rawBody: candidate };
  }
  if (typeof candidate === 'string') {
    const trimmed = candidate.trim();
    if (trimmed) {
      try {
        const parsedJson = JSON.parse(trimmed);
        return { parsed: asRecord(parsedJson), bodyText: candidate, rawBody: parsedJson };
      } catch {
        return { parsed: null, bodyText: candidate, rawBody: candidate };
      }
    }
  }
  return { parsed: null, bodyText: '', rawBody: candidate };
};

/**
 * Calls upstream `POST /backend-api/wham/rate-limit-reset-credits/consume` with explicit
 * `credit_id` and `redeem_request_id`.
 *
 * Contract: validates non-empty trimmed `redeemRequestId` (matching upstream `openai/codex`,
 * which requires a non-empty string rather than restricting callers to UUID syntax) and non-empty
 * trimmed `creditId`. Never falls back to omitting `credit_id`.
 */
export const consumeCodexRateLimitResetCredit = async ({
  file,
  creditId,
  redeemRequestId,
  t,
  requestScope,
  timeoutMs,
}: ConsumeCodexResetCreditParams): Promise<ConsumeCodexResetCreditResult> => {
  const rawAuthIndex = file['auth_index'] ?? file.authIndex;
  const authIndex = normalizeAuthIndex(rawAuthIndex);
  if (!authIndex) {
    throw new Error(t?.('codex_quota.missing_auth_index') ?? 'Auth file missing auth_index');
  }

  if (isCodexChatgptAccountIdInvalid(file)) {
    throw new Error(
      t?.('codex_quota.invalid_account_id') ??
        'Codex credential has a conflicting or invalid ChatGPT account ID'
    );
  }

  const requestedCreditId = typeof creditId === 'string' ? creditId.trim() : '';
  if (!requestedCreditId) {
    throw new Error(
      t?.('codex_quota.reset_missing_credit_id') ?? 'Missing required Codex reset credit_id'
    );
  }

  const normalizedRedeemRequestId =
    typeof redeemRequestId === 'string' ? redeemRequestId.trim() : '';
  if (!normalizedRedeemRequestId) {
    throw new Error(
      t?.('codex_quota.reset_missing_redeem_request_id') ?? 'Missing required redeem_request_id'
    );
  }

  const accountId = resolveCodexChatgptAccountId(file);
  const scopedConfig = requestScope ? createScopedApiRequestConfig(requestScope) : undefined;
  const effectiveTimeoutMs =
    typeof timeoutMs === 'number' && Number.isFinite(timeoutMs) && timeoutMs > 0
      ? timeoutMs
      : CODEX_RESET_CREDITS_CONSUME_TIMEOUT_MS;
  const requestConfig: AxiosRequestConfig = scopedConfig
    ? { ...scopedConfig, timeout: effectiveTimeoutMs }
    : { timeout: effectiveTimeoutMs };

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
          redeem_request_id: normalizedRedeemRequestId,
          credit_id: requestedCreditId,
        }),
      },
      requestConfig
    );
  } catch (err: unknown) {
    const errorStatus = extractErrorStatusCode(err);
    const errorMessage = err instanceof Error ? err.message : 'Consume request failed';
    const {
      parsed: errorParsed,
      bodyText: errorBodyText,
      rawBody: errorRawBody,
    } = extractErrorBody(err);
    let outcome: CodexResetConsumeOutcome = 'outcome_unknown';
    if (
      (errorStatus === 400 || errorStatus === 422) &&
      isUnsupportedCreditIdResponse(errorParsed, errorBodyText, errorMessage)
    ) {
      outcome = 'unsupported_credit_id';
    } else if (errorStatus === 401 || errorStatus === 403) {
      outcome = 'rejected';
    }
    return {
      statusCode: errorStatus,
      outcome,
      redeemRequestId: normalizedRedeemRequestId,
      requestedCreditId,
      consumedCreditId: null,
      consumedCreditMismatch: false,
      windowsReset: null,
      errorMessage,
      ...(errorRawBody !== undefined ? { rawBody: errorRawBody } : {}),
    };
  }

  const statusCode =
    result.hasStatusCode === false ||
    typeof result.statusCode !== 'number' ||
    !Number.isFinite(result.statusCode) ||
    result.statusCode <= 0
      ? null
      : result.statusCode;

  const { parsed, rawBody } = parseConsumeResponseBody(result);
  const rawCode = typeof parsed?.code === 'string' ? parsed.code.trim().toLowerCase() : undefined;
  const creditRecord = asRecord(parsed?.credit);
  const consumedCreditId = normalizeStringValue(
    creditRecord?.id ?? parsed?.credit_id ?? parsed?.creditId
  );
  const consumedCreditMismatch = Boolean(
    consumedCreditId && consumedCreditId !== requestedCreditId
  );
  const windowsReset = normalizeNumberValue(parsed?.windows_reset ?? parsed?.windowsReset);
  const errorMessage = getApiCallErrorMessage(result);

  const baseResult = {
    statusCode,
    code: rawCode,
    redeemRequestId: normalizedRedeemRequestId,
    requestedCreditId,
    consumedCreditId,
    consumedCreditMismatch,
    windowsReset,
    rawBody,
    result,
  };

  if (statusCode === null) {
    return {
      ...baseResult,
      outcome: 'outcome_unknown',
      errorMessage,
    };
  }

  if (statusCode >= 200 && statusCode < 300) {
    if (
      rawCode === 'reset' ||
      rawCode === 'already_redeemed' ||
      rawCode === 'nothing_to_reset' ||
      rawCode === 'no_credit'
    ) {
      return {
        ...baseResult,
        outcome: rawCode,
      };
    }
    return {
      ...baseResult,
      outcome: 'outcome_unknown',
      errorMessage:
        rawCode ||
        t?.('codex_quota.reset_invalid_outcome') ||
        'Upstream response is missing a valid reset status',
    };
  }

  if (statusCode === 408 || statusCode >= 500) {
    return {
      ...baseResult,
      outcome: 'outcome_unknown',
      errorMessage,
    };
  }

  if (statusCode === 409) {
    if (rawCode === 'already_redeemed' || rawCode === 'no_credit' || rawCode === 'nothing_to_reset') {
      return {
        ...baseResult,
        outcome: rawCode,
        errorMessage,
      };
    }
    return {
      ...baseResult,
      outcome: 'outcome_unknown',
      errorMessage,
    };
  }

  if (statusCode >= 400 && statusCode < 500) {
    if (rawCode === 'already_redeemed' || rawCode === 'no_credit' || rawCode === 'nothing_to_reset') {
      return {
        ...baseResult,
        outcome: rawCode,
        errorMessage,
      };
    }
    if (
      (statusCode === 400 || statusCode === 422) &&
      isUnsupportedCreditIdResponse(parsed, result.bodyText ?? '', errorMessage)
    ) {
      return {
        ...baseResult,
        outcome: 'unsupported_credit_id',
        errorMessage,
      };
    }
    return {
      ...baseResult,
      outcome: 'rejected',
      errorMessage,
    };
  }

  return {
    ...baseResult,
    outcome: 'outcome_unknown',
    errorMessage,
  };
};
