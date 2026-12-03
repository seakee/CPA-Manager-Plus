import type { ApiCallRequest, ApiCallResult } from '@/services/api/apiCall';
import type { AxiosRequestConfig } from 'axios';

type TokenParameter = 'max_tokens' | 'max_completion_tokens';
type SendRequest = (payload: ApiCallRequest, config?: AxiosRequestConfig) => Promise<ApiCallResult>;

const UNSUPPORTED_PARAMETER_PHRASING =
  /unsupported parameter|is not supported|not supported|(?:does not|doesn't) support|unrecognized|unknown parameter|unknown field|extra inputs are not permitted|not permitted/i;

const UNSUPPORTED_VALUE_PHRASING = /unsupported[\s_]+value|invalid[\s_]+value/i;

const isModernOpenAIModelName = (segment: string): boolean => {
  const base = segment.trim().split(/[@(]/)[0]?.trim() ?? '';
  if (!base) return false;
  const gptGeneration = /^gpt-(\d+)(?:[.-]|$)/i.exec(base);
  return (
    (gptGeneration !== null && Number(gptGeneration[1]) >= 5) ||
    /^o\d+(?:[.-]|$)/i.test(base)
  );
};

const usesCompletionTokens = (model: string): boolean => {
  const trimmed = model.trim();
  if (!trimmed) return false;

  if (/^ft:/i.test(trimmed)) {
    const fineTunedBase = (trimmed.split(':')[1] ?? '').trim().split('/').pop() ?? '';
    return isModernOpenAIModelName(fineTunedBase);
  }

  const slashTail = trimmed.split('/').pop()?.trim() ?? '';
  if (!slashTail) return false;

  const colonParts = slashTail
    .split(':')
    .map((part) => part.trim())
    .filter(Boolean);
  if (colonParts.length === 0) return false;

  if (/^ft$/i.test(colonParts[0])) {
    return colonParts.length > 1 && isModernOpenAIModelName(colonParts[1]);
  }

  if (isModernOpenAIModelName(colonParts[0])) {
    return true;
  }

  // Keep legacy GPT / o-series models on their base segment instead of inspecting trailing variant tags.
  if (/^(?:gpt-|o\d)/i.test(colonParts[0])) {
    return false;
  }

  return colonParts.length > 1 && isModernOpenAIModelName(colonParts[1]);
};

const extractRejectionSignal = (
  result: ApiCallResult
): { param: unknown; code: unknown; message: string } => {
  const body =
    result.body !== null && typeof result.body === 'object' && !Array.isArray(result.body)
      ? result.body
      : null;
  const rawError = body && 'error' in body ? body.error : undefined;
  const error =
    rawError !== null && typeof rawError === 'object' && !Array.isArray(rawError)
      ? rawError
      : null;
  const rawErrorMessage = error && 'message' in error ? error.message : undefined;
  const rawBodyMessage = body && 'message' in body ? body.message : undefined;
  const bodyText = typeof result.bodyText === 'string' ? result.bodyText : '';
  const errorMessage =
    typeof rawErrorMessage === 'string' && rawErrorMessage.trim().length > 0
      ? rawErrorMessage
      : typeof rawError === 'string' && rawError.trim().length > 0
        ? rawError
        : !bodyText.trim() && typeof rawBodyMessage === 'string' && rawBodyMessage.trim().length > 0
          ? rawBodyMessage
          : !bodyText.trim() && typeof result.body === 'string' && result.body.trim().length > 0
            ? result.body
            : '';
  return {
    param:
      error && 'param' in error ? error.param : body && 'param' in body ? body.param : undefined,
    code: error && 'code' in error ? error.code : body && 'code' in body ? body.code : undefined,
    message: (errorMessage || bodyText).toLowerCase(),
  };
};

const rejectsTokenParameter = (result: ApiCallResult, parameter: TokenParameter): boolean => {
  if (!result.hasStatusCode || (result.statusCode !== 400 && result.statusCode !== 422)) {
    return false;
  }

  const { param, code, message } = extractRejectionSignal(result);
  const normalizedCode = typeof code === 'string' ? code.trim().toLowerCase() : '';
  if (normalizedCode === 'unsupported_value' || normalizedCode === 'invalid_value') {
    return false;
  }

  const trimmedParam = typeof param === 'string' ? param.trim() : '';
  if (trimmedParam.length > 0 && trimmedParam !== parameter) {
    return false;
  }

  const namesParameter =
    trimmedParam === parameter || new RegExp(`\\b${parameter}\\b`, 'i').test(message);
  if (!namesParameter) {
    return false;
  }

  if (normalizedCode === 'unsupported_parameter') {
    return true;
  }

  if (UNSUPPORTED_VALUE_PHRASING.test(message)) {
    return false;
  }

  return UNSUPPORTED_PARAMETER_PHRASING.test(message);
};

/** Probe the chosen model without depending on a separate legacy model being configured. */
export async function requestOpenAIConnectivityTest(
  send: SendRequest,
  payload: Omit<ApiCallRequest, 'data'>,
  model: string,
  config?: AxiosRequestConfig
): Promise<ApiCallResult> {
  const parameter: TokenParameter = usesCompletionTokens(model)
    ? 'max_completion_tokens'
    : 'max_tokens';
  const request = (tokenParameter: TokenParameter) =>
    send(
      {
        ...payload,
        data: JSON.stringify({
          model,
          messages: [{ role: 'user', content: 'Reply with OK.' }],
          stream: false,
          [tokenParameter]: tokenParameter === 'max_completion_tokens' ? 128 : 5,
        }),
      },
      config
    );

  const result = await request(parameter);
  // Some compatible providers use aliases or support only the older token field.
  // Retry once only for an explicit parameter rejection, never for quota/auth/rate errors.
  if (!rejectsTokenParameter(result, parameter)) return result;
  return request(parameter === 'max_tokens' ? 'max_completion_tokens' : 'max_tokens');
}
