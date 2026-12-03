import type {
  CodexConsumableResetCredit,
  CodexRateLimitResetCredit,
  CodexRateLimitResetCreditObservation,
  CodexResetCreditSelectionBlockReason,
  CodexResetCreditSelectionMode,
  CodexResetCreditSelectionResult,
  CodexResetCreditsSummary,
  CodexResetUnknownReconciliationResult,
  CodexResetUnknownReconciliationStatus,
} from '@/types';
import { normalizeNumberValue, normalizeStringValue } from './parsers';

const asRecord = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

const SIGNED_NUMERIC_PATTERN = /^[+-]?\d+(?:\.\d+)?$/;
const ISO_DATE_ONLY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const ISO_DATETIME_WITH_TZ_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(Z|[+-](\d{2}):?(\d{2}))$/i;

const isValidCalendarDate = (year: number, month: number, day: number): boolean => {
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const calendarCheck = new Date(Date.UTC(year, month - 1, day));
  return (
    calendarCheck.getUTCFullYear() === year &&
    calendarCheck.getUTCMonth() === month - 1 &&
    calendarCheck.getUTCDate() === day
  );
};

export const parseCodexResetCreditTimestampMs = (value: unknown): number | null => {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || SIGNED_NUMERIC_PATTERN.test(trimmed)) return null;

  const dateOnlyMatch = ISO_DATE_ONLY_PATTERN.exec(trimmed);
  if (dateOnlyMatch) {
    const year = Number(dateOnlyMatch[1]);
    const month = Number(dateOnlyMatch[2]);
    const day = Number(dateOnlyMatch[3]);
    if (!isValidCalendarDate(year, month, day)) {
      return null;
    }
    const parsed = Date.UTC(year, month - 1, day);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  }

  const match = ISO_DATETIME_WITH_TZ_PATTERN.exec(trimmed);
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = match[6] !== undefined ? Number(match[6]) : 0;
  const tzHour = match[9] !== undefined ? Number(match[9]) : 0;
  const tzMinute = match[10] !== undefined ? Number(match[10]) : 0;

  if (
    !isValidCalendarDate(year, month, day) ||
    hour < 0 ||
    hour > 23 ||
    minute < 0 ||
    minute > 59 ||
    second < 0 ||
    second > 60 ||
    tzHour < 0 ||
    tzHour > 23 ||
    tzMinute < 0 ||
    tzMinute > 59
  ) {
    return null;
  }

  // Normalize space separator, +/-HHMM offset, and sub-millisecond fractional digits for Date.parse.
  let normalizedIso = trimmed.replace(' ', 'T').replace(/\.(\d{3})\d+/, '.$1');
  if (/[+-]\d{4}$/.test(normalizedIso)) {
    normalizedIso = `${normalizedIso.slice(0, -2)}:${normalizedIso.slice(-2)}`;
  }
  const parsed = Date.parse(normalizedIso);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
};

const normalizeObservation = (value: unknown): CodexRateLimitResetCreditObservation => {
  const record = asRecord(value);
  if (!record) {
    return {
      id: null,
      resetType: null,
      status: null,
      grantedAt: null,
      expiresAt: null,
      redeemStartedAt: null,
      redeemedAt: null,
      title: null,
      description: null,
      accountId: null,
    };
  }

  return {
    id: normalizeStringValue(record.id),
    resetType: normalizeStringValue(record.reset_type ?? record.resetType),
    status: normalizeStringValue(record.status),
    grantedAt: normalizeStringValue(record.granted_at ?? record.grantedAt),
    expiresAt: normalizeStringValue(record.expires_at ?? record.expiresAt),
    redeemStartedAt: normalizeStringValue(record.redeem_started_at ?? record.redeemStartedAt),
    redeemedAt: normalizeStringValue(record.redeemed_at ?? record.redeemedAt),
    title: normalizeStringValue(record.title),
    description: normalizeStringValue(record.description),
    accountId: normalizeStringValue(
      record.account_id ??
        record.accountId ??
        record.chatgpt_account_id ??
        record.chatgptAccountId
    ),
  };
};

const normalizeCredit = (value: unknown): CodexRateLimitResetCredit | null => {
  const record = asRecord(value);
  if (!record) return null;

  const observation = normalizeObservation(record);
  if (!observation.id) return null;
  if (!observation.resetType || observation.resetType.toLowerCase() !== 'codex_rate_limits') {
    return null;
  }
  if (!observation.status || observation.status.toLowerCase() !== 'available') {
    return null;
  }
  if (!observation.expiresAt || parseCodexResetCreditTimestampMs(observation.expiresAt) === null) {
    return null;
  }
  if (observation.grantedAt && parseCodexResetCreditTimestampMs(observation.grantedAt) === null) {
    return null;
  }

  return {
    id: observation.id,
    resetType: 'codex_rate_limits',
    status: 'available',
    grantedAt: observation.grantedAt ?? '',
    expiresAt: observation.expiresAt,
    ...(observation.redeemStartedAt ? { redeemStartedAt: observation.redeemStartedAt } : {}),
    ...(observation.redeemedAt ? { redeemedAt: observation.redeemedAt } : {}),
    ...(observation.title ? { title: observation.title } : {}),
    ...(observation.description ? { description: observation.description } : {}),
    ...(observation.accountId ? { accountId: observation.accountId } : {}),
  };
};

export const normalizeCodexResetCreditsPayload = (
  payload: unknown
): CodexResetCreditsSummary => {
  const invalidSummary: CodexResetCreditsSummary = {
    availableCount: null,
    credits: [],
    rawCredits: [],
    payloadAccountId: null,
    creditsObserved: false,
    invalidPayload: true,
  };

  let parsedPayload = payload;
  if (typeof payload === 'string') {
    const trimmed = payload.trim();
    if (!trimmed) {
      return invalidSummary;
    }
    try {
      parsedPayload = JSON.parse(trimmed);
    } catch {
      return invalidSummary;
    }
  }

  const record = asRecord(parsedPayload);
  if (!record) {
    return invalidSummary;
  }

  const parsedCount = normalizeNumberValue(record.available_count ?? record.availableCount);
  const availableCount = parsedCount !== null && parsedCount >= 0 ? parsedCount : null;
  const parsedTotalEarned = normalizeNumberValue(
    record.total_earned_count ?? record.totalEarnedCount
  );
  const totalEarnedCount =
    parsedTotalEarned !== null && parsedTotalEarned >= 0 ? parsedTotalEarned : null;
  const payloadAccountId = normalizeStringValue(
    record.account_id ??
      record.accountId ??
      record.chatgpt_account_id ??
      record.chatgptAccountId
  );
  const rawArray = Array.isArray(record.credits) ? record.credits : null;
  const creditsObserved = rawArray !== null;
  const rawCredits = rawArray ? rawArray.map(normalizeObservation) : [];
  const credits = rawArray
    ? rawArray.map(normalizeCredit).filter((credit): credit is CodexRateLimitResetCredit =>
        Boolean(credit)
      )
    : [];

  const hasCountObservation = availableCount !== null;
  const hasDetailObservation = creditsObserved;
  const invalidPayload = !hasCountObservation && !hasDetailObservation;

  return {
    availableCount,
    ...(totalEarnedCount !== null ? { totalEarnedCount } : {}),
    credits,
    rawCredits,
    payloadAccountId,
    creditsObserved,
    invalidPayload,
  };
};

export const compareConsumableCodexResetCredits = (
  left: Pick<CodexConsumableResetCredit, 'expiresAtMs' | 'grantedAtMs' | 'id'>,
  right: Pick<CodexConsumableResetCredit, 'expiresAtMs' | 'grantedAtMs' | 'id'>
): number => {
  if (left.expiresAtMs !== right.expiresAtMs) {
    return left.expiresAtMs - right.expiresAtMs;
  }
  const leftGranted = left.grantedAtMs ?? Number.POSITIVE_INFINITY;
  const rightGranted = right.grantedAtMs ?? Number.POSITIVE_INFINITY;
  if (leftGranted !== rightGranted) {
    return leftGranted - rightGranted;
  }
  if (left.id < right.id) return -1;
  if (left.id > right.id) return 1;
  return 0;
};

export const formatCodexResetCreditShortId = (id: string | null | undefined): string => {
  const trimmed = typeof id === 'string' ? id.trim() : '';
  if (!trimmed) return '-';
  if (trimmed.length <= 14) return trimmed;
  return `${trimmed.slice(0, 6)}…${trimmed.slice(-4)}`;
};

const areConsumableCreditsIdentical = (
  left: CodexConsumableResetCredit,
  right: CodexConsumableResetCredit
): boolean =>
  left.id === right.id &&
  left.expiresAtMs === right.expiresAtMs &&
  left.grantedAtMs === right.grantedAtMs &&
  left.accountId === right.accountId &&
  left.title === right.title &&
  left.description === right.description;

interface ObservationConflictSignature {
  status: string | null;
  resetType: string | null;
  expiresAt: number | string | null;
  grantedAt: number | string | null;
  accountId: string | null;
}

const buildObservationConflictSignature = (
  item: CodexRateLimitResetCreditObservation
): ObservationConflictSignature => {
  const normalizedExpiresAt = normalizeStringValue(item.expiresAt);
  const normalizedGrantedAt = normalizeStringValue(item.grantedAt);
  return {
    status: item.status ? item.status.trim().toLowerCase() : null,
    resetType: item.resetType ? item.resetType.trim().toLowerCase() : null,
    expiresAt: normalizedExpiresAt
      ? (parseCodexResetCreditTimestampMs(normalizedExpiresAt) ?? normalizedExpiresAt)
      : null,
    grantedAt: normalizedGrantedAt
      ? (parseCodexResetCreditTimestampMs(normalizedGrantedAt) ?? normalizedGrantedAt)
      : null,
    accountId: normalizeStringValue(item.accountId),
  };
};

const areObservationSignaturesEqual = (
  left: ObservationConflictSignature,
  right: ObservationConflictSignature
): boolean =>
  left.status === right.status &&
  left.resetType === right.resetType &&
  left.expiresAt === right.expiresAt &&
  left.grantedAt === right.grantedAt &&
  left.accountId === right.accountId;

const collectConflictingObservationIds = (
  items: readonly CodexRateLimitResetCreditObservation[]
): Set<string> => {
  const seenById = new Map<string, ObservationConflictSignature>();
  const conflictingIds = new Set<string>();
  for (const item of items) {
    const id = normalizeStringValue(item.id);
    if (!id) continue;
    const signature = buildObservationConflictSignature(item);
    const existing = seenById.get(id);
    if (!existing) {
      seenById.set(id, signature);
    } else if (!areObservationSignaturesEqual(existing, signature)) {
      conflictingIds.add(id);
    }
  }
  return conflictingIds;
};

const isObservationMalformed = (
  item: CodexRateLimitResetCreditObservation,
  expectedAccountId: string | null
): boolean => {
  const resetTypeLower = item.resetType ? item.resetType.trim().toLowerCase() : null;
  const statusLower = item.status ? item.status.trim().toLowerCase() : null;
  if (!resetTypeLower || !statusLower) {
    return true;
  }
  const itemAccountId = normalizeStringValue(item.accountId);
  if (itemAccountId && expectedAccountId && itemAccountId !== expectedAccountId) {
    return true;
  }
  const expiresAt = normalizeStringValue(item.expiresAt);
  if (expiresAt !== null && parseCodexResetCreditTimestampMs(expiresAt) === null) {
    return true;
  }
  if (resetTypeLower === 'codex_rate_limits' && statusLower === 'available' && expiresAt === null) {
    return true;
  }
  const grantedAt = normalizeStringValue(item.grantedAt);
  if (grantedAt !== null && parseCodexResetCreditTimestampMs(grantedAt) === null) {
    return true;
  }
  const redeemedAt = normalizeStringValue(item.redeemedAt);
  if (redeemedAt !== null && parseCodexResetCreditTimestampMs(redeemedAt) === null) {
    return true;
  }
  const redeemStartedAt = normalizeStringValue(item.redeemStartedAt);
  if (redeemStartedAt !== null && parseCodexResetCreditTimestampMs(redeemStartedAt) === null) {
    return true;
  }
  return false;
};

export const hasCodexResetCreditsAccountMismatch = (
  data: {
    payloadAccountId?: string | null;
    credits?: readonly CodexRateLimitResetCredit[] | null;
    rawCredits?: readonly CodexRateLimitResetCreditObservation[] | null;
  },
  expectedAccountId: string | null | undefined
): boolean => {
  const normalizedExpected = normalizeStringValue(expectedAccountId);
  if (!normalizedExpected) return false;
  const payloadAccountId = normalizeStringValue(data.payloadAccountId);
  if (payloadAccountId && payloadAccountId !== normalizedExpected) {
    return true;
  }
  const observations =
    Array.isArray(data.rawCredits) && data.rawCredits.length > 0
      ? data.rawCredits
      : (data.credits ?? []);
  return observations.some((item) => {
    const itemAccountId = normalizeStringValue(item.accountId);
    return Boolean(itemAccountId && itemAccountId !== normalizedExpected);
  });
};
export interface SelectCodexResetCreditInput {
  isRealtime: boolean;
  creditsObserved: boolean;
  invalidPayload?: boolean;
  availableCount: number | null;
  credits?: readonly CodexRateLimitResetCredit[] | null;
  rawCredits?: readonly CodexRateLimitResetCreditObservation[] | null;
  payloadAccountId?: string | null;
  expectedAccountId?: string | null;
  preferredCreditId?: string | null;
  requiredCreditId?: string | null;
  allowIncompleteList?: boolean;
  nowMs?: number;
}

export const selectCodexResetCreditForConsumption = (
  input: SelectCodexResetCreditInput
): CodexResetCreditSelectionResult => {
  const nowMs = input.nowMs ?? Date.now();
  const availableCount =
    typeof input.availableCount === 'number' &&
    Number.isFinite(input.availableCount) &&
    input.availableCount >= 0
      ? input.availableCount
      : null;
  const expectedAccountId = normalizeStringValue(input.expectedAccountId);
  const payloadAccountId = normalizeStringValue(input.payloadAccountId);
  const preferredCreditId = normalizeStringValue(input.preferredCreditId);
  const requiredCreditId = normalizeStringValue(input.requiredCreditId);
  const allowIncompleteList = input.allowIncompleteList === true;

  const buildBlocked = (
    reason: CodexResetCreditSelectionBlockReason,
    overrides?: Partial<CodexResetCreditSelectionResult>
  ): CodexResetCreditSelectionResult => ({
    ok: false,
    reason,
    availableCount,
    observedCount: availableCount,
    candidates: [],
    selectedCredit: null,
    selectionMode: requiredCreditId || preferredCreditId ? 'manual' : 'auto_fefo',
    selectedWasEarliest: false,
    requestedCreditFound: false,
    isListTruncated: false,
    expiredCount: 0,
    invalidCount: 0,
    mismatchedAccountCount: 0,
    ...overrides,
  });
  if (!input.isRealtime) {
    return buildBlocked('not_realtime');
  }
  if (input.invalidPayload) {
    return buildBlocked('invalid_payload');
  }
  if (payloadAccountId && expectedAccountId && payloadAccountId !== expectedAccountId) {
    return buildBlocked('account_mismatch', { mismatchedAccountCount: 1 });
  }
  if (!input.creditsObserved) {
    if (availableCount !== null && availableCount > 0) {
      return buildBlocked('count_only_no_details');
    }
    if (availableCount === 0) {
      return buildBlocked('no_valid_credits');
    }
    return buildBlocked('invalid_payload');
  }
  if (availableCount === 0) {
    return buildBlocked('no_valid_credits');
  }

  const useRawObservations = Array.isArray(input.rawCredits);
  const items: CodexRateLimitResetCreditObservation[] = useRawObservations
    ? [...(input.rawCredits ?? [])]
    : (input.credits ?? []).map((credit) => ({
        id: normalizeStringValue(credit.id),
        resetType:
          credit.resetType === undefined
            ? 'codex_rate_limits'
            : normalizeStringValue(credit.resetType),
        status: normalizeStringValue(credit.status),
        grantedAt: normalizeStringValue(credit.grantedAt),
        expiresAt: normalizeStringValue(credit.expiresAt),
        redeemStartedAt: normalizeStringValue(credit.redeemStartedAt),
        redeemedAt: normalizeStringValue(credit.redeemedAt),
        title: normalizeStringValue(credit.title),
        description: normalizeStringValue(credit.description),
        accountId: normalizeStringValue(credit.accountId),
      }));

  // First pass across ALL observations (before skipping non-available/expired/mismatched items):
  // detect cross-row conflicting duplicate IDs and any foreign-account entries.
  const conflictingIds = collectConflictingObservationIds(items);
  let mismatchedAccountCount = 0;
  for (const item of items) {
    const itemAccountId = normalizeStringValue(item.accountId);
    if (itemAccountId && expectedAccountId && itemAccountId !== expectedAccountId) {
      mismatchedAccountCount += 1;
    }
  }

  const byId = new Map<string, CodexConsumableResetCredit>();
  let expiredCount = 0;
  let invalidCount = conflictingIds.size;

  for (const item of items) {
    const resetTypeLower = item.resetType ? item.resetType.toLowerCase() : null;
    const statusLower = item.status ? item.status.toLowerCase() : null;

    if (resetTypeLower !== null && resetTypeLower !== 'codex_rate_limits') {
      continue;
    }
    if (statusLower !== null && statusLower !== 'available') {
      continue;
    }
    if (resetTypeLower === null || statusLower === null) {
      invalidCount += 1;
      continue;
    }

    const id = normalizeStringValue(item.id);
    if (!id) {
      invalidCount += 1;
      continue;
    }

    if (conflictingIds.has(id)) {
      continue;
    }

    const itemAccountId = normalizeStringValue(item.accountId);
    if (itemAccountId && expectedAccountId && itemAccountId !== expectedAccountId) {
      continue;
    }

    const expiresAt = normalizeStringValue(item.expiresAt);
    const expiresAtMs = expiresAt ? parseCodexResetCreditTimestampMs(expiresAt) : null;
    if (!expiresAt || expiresAtMs === null) {
      invalidCount += 1;
      continue;
    }

    const grantedAt = normalizeStringValue(item.grantedAt);
    let grantedAtMs: number | null = null;
    if (grantedAt !== null) {
      grantedAtMs = parseCodexResetCreditTimestampMs(grantedAt);
      if (grantedAtMs === null) {
        invalidCount += 1;
        continue;
      }
    }

    if (expiresAtMs <= nowMs) {
      expiredCount += 1;
      continue;
    }

    const candidate: CodexConsumableResetCredit = {
      id,
      resetType: 'codex_rate_limits',
      status: 'available',
      grantedAt,
      grantedAtMs,
      expiresAt,
      expiresAtMs,
      title: normalizeStringValue(item.title),
      description: normalizeStringValue(item.description),
      accountId: itemAccountId,
    };

    const existing = byId.get(id);
    if (existing) {
      if (!areConsumableCreditsIdentical(existing, candidate)) {
        byId.delete(id);
        conflictingIds.add(id);
        invalidCount += 1;
      }
      continue;
    }

    byId.set(id, candidate);
  }

  const candidates = Array.from(byId.values()).sort(compareConsumableCodexResetCredits);
  const isListTruncated = availableCount !== null && availableCount > candidates.length;

  // Fail closed whenever foreign-account items or malformed/conflicting credit rows exist,
  // even if other valid cards are present in the same payload.
  if (mismatchedAccountCount > 0) {
    return buildBlocked('account_mismatch', {
      isListTruncated,
      expiredCount,
      invalidCount,
      mismatchedAccountCount,
    });
  }

  if (conflictingIds.size > 0 || invalidCount > 0) {
    return buildBlocked('invalid_credit_payload', {
      isListTruncated,
      expiredCount,
      invalidCount,
      mismatchedAccountCount,
    });
  }

  if (candidates.length === 0) {
    const reason: CodexResetCreditSelectionBlockReason =
      expiredCount > 0 ? 'all_credits_expired' : 'no_valid_credits';
    return buildBlocked(reason, {
      isListTruncated,
      expiredCount,
      invalidCount,
      mismatchedAccountCount,
    });
  }

  const earliest = candidates[0];

  if (requiredCreditId) {
    const match = candidates.find((candidate) => candidate.id === requiredCreditId) ?? null;
    if (!match) {
      return buildBlocked('selected_credit_unavailable', {
        candidates,
        isListTruncated,
        expiredCount,
        invalidCount,
        mismatchedAccountCount,
      });
    }
    return {
      ok: true,
      availableCount,
      observedCount: availableCount,
      candidates,
      selectedCredit: match,
      selectionMode: 'manual',
      selectedWasEarliest: match.expiresAtMs <= earliest.expiresAtMs,
      requestedCreditFound: true,
      isListTruncated,
      expiredCount,
      invalidCount,
      mismatchedAccountCount,
    };
  }

  if (preferredCreditId) {
    const match = candidates.find((candidate) => candidate.id === preferredCreditId) ?? null;
    if (match) {
      return {
        ok: true,
        availableCount,
        observedCount: availableCount,
        candidates,
        selectedCredit: match,
        selectionMode: 'manual',
        selectedWasEarliest: match.expiresAtMs <= earliest.expiresAtMs,
        requestedCreditFound: true,
        isListTruncated,
        expiredCount,
        invalidCount,
        mismatchedAccountCount,
      };
    }
    if (isListTruncated && !allowIncompleteList) {
      return buildBlocked('incomplete_credit_details', {
        candidates,
        isListTruncated: true,
        observedCount: availableCount,
        expiredCount,
        invalidCount,
        mismatchedAccountCount,
      });
    }
    return {
      ok: true,
      availableCount,
      observedCount: availableCount,
      candidates,
      selectedCredit: earliest,
      selectionMode: 'auto_fefo',
      selectedWasEarliest: true,
      requestedCreditFound: false,
      isListTruncated,
      expiredCount,
      invalidCount,
      mismatchedAccountCount,
    };
  }

  if (isListTruncated && !allowIncompleteList) {
    return buildBlocked('incomplete_credit_details', {
      candidates,
      isListTruncated: true,
      observedCount: availableCount,
      expiredCount,
      invalidCount,
      mismatchedAccountCount,
    });
  }

  const selectionMode: CodexResetCreditSelectionMode = 'auto_fefo';
  return {
    ok: true,
    availableCount,
    observedCount: availableCount,
    candidates,
    selectedCredit: earliest,
    selectionMode,
    selectedWasEarliest: true,
    requestedCreditFound: true,
    isListTruncated,
    expiredCount,
    invalidCount,
    mismatchedAccountCount,
  };
};

export const isCodexResetReconciliationTerminal = (
  status: CodexResetUnknownReconciliationStatus
): boolean =>
  status === 'target_redeemed' ||
  status === 'target_expired' ||
  status === 'target_no_longer_available';

export interface ReconcileCodexResetUnknownOutcomeInput {
  targetCreditId: string;
  targetExpiresAtMs?: number | null;
  expectedAccountId?: string | null;
  liveResult: {
    availableCount: number | null;
    credits: CodexRateLimitResetCredit[];
    rawCredits?: CodexRateLimitResetCreditObservation[];
    payloadAccountId?: string | null;
    creditsObserved: boolean;
    isRealtime?: boolean;
    error: string | null;
  } | null;
  nowMs?: number;
}

export const reconcileCodexResetUnknownOutcome = (
  input: ReconcileCodexResetUnknownOutcomeInput
): CodexResetUnknownReconciliationResult => {
  const targetId = normalizeStringValue(input.targetCreditId);
  const knownTargetExpiresAtMs =
    typeof input.targetExpiresAtMs === 'number' && Number.isFinite(input.targetExpiresAtMs)
      ? input.targetExpiresAtMs
      : null;
  const live = input.liveResult;
  const nowMs = input.nowMs ?? Date.now();
  const expectedAccountId = normalizeStringValue(input.expectedAccountId);

  if (!targetId || !live || live.error || live.isRealtime !== true || !live.creditsObserved) {
    return {
      status: 'unresolved_unknown',
      isTerminal: false,
      availableCount: live?.availableCount ?? null,
      candidates: [],
      targetObservation: null,
      targetStillAvailable: false,
    };
  }

  if (hasCodexResetCreditsAccountMismatch(live, expectedAccountId)) {
    return {
      status: 'unresolved_unknown',
      isTerminal: false,
      availableCount: live.availableCount,
      candidates: [],
      targetObservation: null,
      targetStillAvailable: false,
    };
  }

  const items: CodexRateLimitResetCreditObservation[] = Array.isArray(live.rawCredits)
    ? [...live.rawCredits]
    : live.credits.map((credit) => ({
        id: normalizeStringValue(credit.id),
        resetType:
          credit.resetType === undefined
            ? 'codex_rate_limits'
            : normalizeStringValue(credit.resetType),
        status: normalizeStringValue(credit.status),
        grantedAt: normalizeStringValue(credit.grantedAt),
        expiresAt: normalizeStringValue(credit.expiresAt),
        redeemStartedAt: normalizeStringValue(credit.redeemStartedAt),
        redeemedAt: normalizeStringValue(credit.redeemedAt),
        title: normalizeStringValue(credit.title),
        description: normalizeStringValue(credit.description),
        accountId: normalizeStringValue(credit.accountId),
      }));

  const conflictingIds = collectConflictingObservationIds(items);
  const selection = selectCodexResetCreditForConsumption({
    isRealtime: true,
    creditsObserved: live.creditsObserved,
    availableCount: live.availableCount,
    credits: live.credits,
    rawCredits: items,
    payloadAccountId: live.payloadAccountId,
    expectedAccountId,
    allowIncompleteList: true,
    nowMs,
  });

  const targetObservations = items.filter((obs) => normalizeStringValue(obs.id) === targetId);
  if (targetObservations.length > 0) {
    // Never classify a malformed, account-mismatched, or conflicting target observation as terminal.
    if (
      conflictingIds.has(targetId) ||
      targetObservations.some((obs) => isObservationMalformed(obs, expectedAccountId))
    ) {
      return {
        status: 'unresolved_unknown',
        isTerminal: false,
        availableCount: live.availableCount,
        candidates: selection.candidates,
        targetObservation: targetObservations[0],
        targetStillAvailable: false,
      };
    }

    const targetObservation = targetObservations[0];
    const targetResetType = targetObservation.resetType?.trim().toLowerCase() ?? '';
    const targetStatus = targetObservation.status?.trim().toLowerCase() ?? '';
    const obsExpiresAtMs = targetObservation.expiresAt
      ? parseCodexResetCreditTimestampMs(targetObservation.expiresAt)
      : null;
    const effectiveTargetExpiresAtMs = obsExpiresAtMs ?? knownTargetExpiresAtMs;

    if (targetStatus === 'redeemed') {
      return {
        status: 'target_redeemed',
        isTerminal: true,
        availableCount: live.availableCount,
        candidates: selection.candidates,
        targetObservation,
        targetStillAvailable: false,
      };
    }

    if (targetStatus === 'redeeming') {
      return {
        status: 'target_redeeming',
        isTerminal: false,
        availableCount: live.availableCount,
        candidates: selection.candidates,
        targetObservation,
        targetStillAvailable: false,
      };
    }

    if (targetStatus === 'available') {
      if (targetObservation.redeemedAt) {
        return {
          status: 'unresolved_unknown',
          isTerminal: false,
          availableCount: live.availableCount,
          candidates: selection.candidates,
          targetObservation,
          targetStillAvailable: false,
        };
      }
      if (targetObservation.redeemStartedAt) {
        return {
          status: 'target_redeeming',
          isTerminal: false,
          availableCount: live.availableCount,
          candidates: selection.candidates,
          targetObservation,
          targetStillAvailable: false,
        };
      }
      if (
        targetResetType === 'codex_rate_limits' &&
        obsExpiresAtMs !== null &&
        obsExpiresAtMs > nowMs
      ) {
        return {
          status: 'still_available_unverified',
          isTerminal: false,
          availableCount: live.availableCount,
          candidates: selection.candidates,
          targetObservation,
          targetStillAvailable: true,
        };
      }
      if (effectiveTargetExpiresAtMs !== null && effectiveTargetExpiresAtMs <= nowMs) {
        return {
          status: 'target_expired',
          isTerminal: true,
          availableCount: live.availableCount,
          candidates: selection.candidates,
          targetObservation,
          targetStillAvailable: false,
        };
      }
      return {
        status: 'unresolved_unknown',
        isTerminal: false,
        availableCount: live.availableCount,
        candidates: selection.candidates,
        targetObservation,
        targetStillAvailable: false,
      };
    }

    if (targetObservation.redeemedAt) {
      return {
        status: 'target_redeemed',
        isTerminal: true,
        availableCount: live.availableCount,
        candidates: selection.candidates,
        targetObservation,
        targetStillAvailable: false,
      };
    }

    if (targetObservation.redeemStartedAt) {
      return {
        status: 'target_redeeming',
        isTerminal: false,
        availableCount: live.availableCount,
        candidates: selection.candidates,
        targetObservation,
        targetStillAvailable: false,
      };
    }

    if (
      targetStatus === 'expired' ||
      (effectiveTargetExpiresAtMs !== null && effectiveTargetExpiresAtMs <= nowMs)
    ) {
      return {
        status: 'target_expired',
        isTerminal: true,
        availableCount: live.availableCount,
        candidates: selection.candidates,
        targetObservation,
        targetStillAvailable: false,
      };
    }

    if (targetStatus === 'used' || targetStatus === 'consumed' || targetStatus === 'revoked') {
      return {
        status: 'target_no_longer_available',
        isTerminal: true,
        availableCount: live.availableCount,
        candidates: selection.candidates,
        targetObservation,
        targetStillAvailable: false,
      };
    }

    return {
      status: 'unresolved_unknown',
      isTerminal: false,
      availableCount: live.availableCount,
      candidates: selection.candidates,
      targetObservation,
      targetStillAvailable: false,
    };
  }

  // Target is absent from live details: scan raw rows directly before treating absence as
  // terminal, because selectCodexResetCreditForConsumption short-circuits when availableCount === 0
  // and skips non-'available' rows (e.g. a malformed 'redeeming' row with id: null).
  const hasMalformedRow = items.some(
    (obs) => !normalizeStringValue(obs.id) || isObservationMalformed(obs, expectedAccountId)
  );
  if (
    conflictingIds.size > 0 ||
    hasMalformedRow ||
    selection.invalidCount > 0 ||
    selection.mismatchedAccountCount > 0
  ) {
    return {
      status: 'unresolved_unknown',
      isTerminal: false,
      availableCount: live.availableCount,
      candidates: selection.candidates,
      targetObservation: null,
      targetStillAvailable: false,
    };
  }

  // Compare availableCount against valid available codex_rate_limits candidates
  // (NOT total rawList.length, which includes historical redeemed/expired rows).
  const observedAvailableCount = selection.candidates.length;
  if (
    typeof live.availableCount === 'number' &&
    Number.isFinite(live.availableCount) &&
    live.availableCount > observedAvailableCount
  ) {
    return {
      status: 'unresolved_unknown',
      isTerminal: false,
      availableCount: live.availableCount,
      candidates: selection.candidates,
      targetObservation: null,
      targetStillAvailable: false,
    };
  }

  if (knownTargetExpiresAtMs !== null && knownTargetExpiresAtMs <= nowMs) {
    return {
      status: 'target_expired',
      isTerminal: true,
      availableCount: live.availableCount,
      candidates: selection.candidates,
      targetObservation: null,
      targetStillAvailable: false,
    };
  }

  return {
    status: 'target_no_longer_available',
    isTerminal: true,
    availableCount: live.availableCount,
    candidates: selection.candidates,
    targetObservation: null,
    targetStillAvailable: false,
  };
};

export const RESET_CREDITS_DETAIL_TTL_MS = 5 * 60 * 1000;

export const resolveCodexResetCreditsCountEvidenceAtMs = (
  quota: Partial<import('@/types').CodexQuotaState> | null | undefined
): number | null => {
  if (!quota) return null;
  if (
    typeof quota.resetCreditsCountEvidenceAtMs === 'number' &&
    Number.isFinite(quota.resetCreditsCountEvidenceAtMs) &&
    quota.resetCreditsCountEvidenceAtMs > 0
  ) {
    return quota.resetCreditsCountEvidenceAtMs;
  }
  const hasCount =
    typeof quota.rateLimitResetCreditsAvailableCount === 'number' &&
    Number.isFinite(quota.rateLimitResetCreditsAvailableCount);
  if (hasCount) {
    if (
      typeof quota.resetCreditsEvidenceAtMs === 'number' &&
      Number.isFinite(quota.resetCreditsEvidenceAtMs) &&
      quota.resetCreditsEvidenceAtMs > 0
    ) {
      return quota.resetCreditsEvidenceAtMs;
    }
    const fallback = quota.fetchedAtMs ?? quota.observedAtMs;
    return typeof fallback === 'number' && Number.isFinite(fallback) && fallback > 0
      ? fallback
      : null;
  }
  return null;
};

export const resolveCodexResetCreditsObservationCount = (
  availableCount: number | null | undefined,
  credits?: readonly unknown[] | null,
  creditsObserved?: boolean
): number | null => {
  if (typeof availableCount === 'number' && Number.isFinite(availableCount)) {
    return availableCount;
  }
  const isCreditsObserved = creditsObserved !== undefined ? creditsObserved : Array.isArray(credits);
  if (isCreditsObserved && Array.isArray(credits)) {
    return credits.length;
  }
  return null;
};

export const resolveCodexResetCreditsDetailEvidenceAtMs = (
  quota: Partial<import('@/types').CodexQuotaState> | null | undefined
): number | null => {
  if (!quota) return null;
  if (
    typeof quota.resetCreditsDetailEvidenceAtMs === 'number' &&
    Number.isFinite(quota.resetCreditsDetailEvidenceAtMs) &&
    quota.resetCreditsDetailEvidenceAtMs > 0
  ) {
    return quota.resetCreditsDetailEvidenceAtMs;
  }
  const hasCredits =
    Array.isArray(quota.rateLimitResetCredits) && quota.rateLimitResetCredits.length > 0;
  if (hasCredits) {
    if (
      typeof quota.resetCreditsEvidenceAtMs === 'number' &&
      Number.isFinite(quota.resetCreditsEvidenceAtMs) &&
      quota.resetCreditsEvidenceAtMs > 0
    ) {
      return quota.resetCreditsEvidenceAtMs;
    }
    const fallback = quota.fetchedAtMs ?? quota.observedAtMs;
    return typeof fallback === 'number' && Number.isFinite(fallback) && fallback > 0
      ? fallback
      : null;
  }
  return null;
};

export interface CodexResetCreditsMergeInput {
  resetCreditsCountSource?: 'summary' | 'dedicated';
  rateLimitResetCreditsAvailableCount?: number | null;
  rateLimitResetCredits?: CodexRateLimitResetCredit[];
  rateLimitResetCreditsError?: string | null;
  resetCreditsEvidenceAtMs?: number | null;
  resetCreditsCountEvidenceAtMs?: number | null;
  resetCreditsDetailEvidenceAtMs?: number | null;
  resetCreditsDetailStale?: boolean;
  observedAtMs?: number;
}

export interface CodexResetCreditsMergeResult {
  rateLimitResetCreditsAvailableCount: number | null;
  resetCreditsCountSource: 'summary' | 'dedicated';
  rateLimitResetCredits: CodexRateLimitResetCredit[];
  rateLimitResetCreditsError: string | null;
  resetCreditsEvidenceAtMs: number | null;
  resetCreditsCountEvidenceAtMs: number | null;
  resetCreditsDetailEvidenceAtMs: number | null;
  resetCreditsDetailStale: boolean;
}

export const mergeCodexResetCreditsEvidence = (
  previousState: Partial<import('@/types').CodexQuotaState> | undefined,
  incoming: CodexResetCreditsMergeInput,
  options?: { isFullDetailObservation?: boolean }
): CodexResetCreditsMergeResult => {
  const incomingDetailEvidence =
    incoming.resetCreditsDetailEvidenceAtMs !== undefined
      ? incoming.resetCreditsDetailEvidenceAtMs
      : (incoming.resetCreditsEvidenceAtMs ?? null);
  const isFullDetail =
    options?.isFullDetailObservation ??
    (!incoming.rateLimitResetCreditsError && incomingDetailEvidence != null);
  const previousSource: 'summary' | 'dedicated' =
    previousState?.resetCreditsCountSource ??
    (resolveCodexResetCreditsDetailEvidenceAtMs(previousState) !== null ? 'dedicated' : 'summary');
  const oldCountEvidence = resolveCodexResetCreditsCountEvidenceAtMs(previousState);
  const oldDetailEvidence = resolveCodexResetCreditsDetailEvidenceAtMs(previousState);
  const incomingSource =
    incoming.resetCreditsCountSource ?? (isFullDetail ? 'dedicated' : 'summary');
  const countAt =
    incoming.resetCreditsCountEvidenceAtMs ??
    incoming.resetCreditsEvidenceAtMs ??
    incoming.observedAtMs ??
    incomingDetailEvidence ??
    Date.now();
  // At equal time dedicated beats summary; equal-authority observations keep
  // the existing value. Detail presence never upgrades an explicit count source.
  const countIsCurrent =
    oldCountEvidence === null ||
    countAt > oldCountEvidence ||
    (countAt === oldCountEvidence &&
      incomingSource === 'dedicated' &&
      previousSource === 'summary');
  const preserved: CodexResetCreditsMergeResult = {
    rateLimitResetCreditsAvailableCount: previousState?.rateLimitResetCreditsAvailableCount ?? null,
    resetCreditsCountSource: previousSource,
    rateLimitResetCredits: previousState?.rateLimitResetCredits ?? [],
    rateLimitResetCreditsError: previousState?.rateLimitResetCreditsError ?? null,
    resetCreditsEvidenceAtMs: previousState?.resetCreditsEvidenceAtMs ?? null,
    resetCreditsCountEvidenceAtMs: oldCountEvidence,
    resetCreditsDetailEvidenceAtMs: oldDetailEvidence,
    resetCreditsDetailStale: previousState?.resetCreditsDetailStale ?? false,
  };

  if (isFullDetail) {
    const observedAt = incomingDetailEvidence ?? incoming.observedAtMs ?? Date.now();
    const observedCount = resolveCodexResetCreditsObservationCount(
      incoming.rateLimitResetCreditsAvailableCount,
      incoming.rateLimitResetCredits
    );
    const result = { ...preserved };
    if (observedCount !== null && countIsCurrent) {
      result.rateLimitResetCreditsAvailableCount = observedCount;
      result.resetCreditsCountSource = incomingSource;
      result.resetCreditsCountEvidenceAtMs = countAt;
      if (observedCount !== preserved.rateLimitResetCreditsAvailableCount) {
        result.resetCreditsDetailStale = true;
      }
    }
    if (oldDetailEvidence === null || observedAt > oldDetailEvidence) {
      result.rateLimitResetCredits =
        observedCount === 0
          ? []
          : (incoming.rateLimitResetCredits ?? []);
      result.rateLimitResetCreditsError = null;
      result.resetCreditsDetailEvidenceAtMs = observedAt;
      result.resetCreditsDetailStale = observedCount !== result.rateLimitResetCreditsAvailableCount;
      result.resetCreditsEvidenceAtMs = Math.max(
        preserved.resetCreditsEvidenceAtMs ?? 0,
        observedAt
      );
    }
    return result;
  }

  // Applies to dedicated count-only zero as well as summary observations.
  if (incoming.rateLimitResetCreditsAvailableCount != null && !countIsCurrent) return preserved;

  const incomingCount = incoming.rateLimitResetCreditsAvailableCount;
  const detailError = incoming.rateLimitResetCreditsError ?? null;
  const oldCount = previousState?.rateLimitResetCreditsAvailableCount ?? null;
  const oldCredits = previousState?.rateLimitResetCredits ?? [];
  const oldDetailStale = previousState?.resetCreditsDetailStale ?? false;

  const hasNewCountObservation =
    incomingCount !== undefined &&
    incomingCount !== null &&
    (typeof incoming.resetCreditsCountEvidenceAtMs === 'number' ||
      typeof incoming.observedAtMs === 'number');
  const incomingCountEvidence = countAt;
  const detailIsNewer = oldDetailEvidence !== null && oldDetailEvidence > incomingCountEvidence;

  if (!hasNewCountObservation && incomingCount == null) {
    return {
      rateLimitResetCreditsAvailableCount: oldCount,
      resetCreditsCountSource: previousSource,
      rateLimitResetCredits: oldCredits,
      rateLimitResetCreditsError: detailError,
      resetCreditsEvidenceAtMs: previousState?.resetCreditsEvidenceAtMs ?? null,
      resetCreditsCountEvidenceAtMs: oldCountEvidence,
      resetCreditsDetailEvidenceAtMs: oldDetailEvidence,
      resetCreditsDetailStale: oldDetailStale || detailError !== null,
    };
  }

  // A direct observation from the dedicated reset-credit endpoint is
  // authoritative even when it returns only available_count and omits credits[].
  if (incomingCount === 0 && incoming.resetCreditsCountSource === 'dedicated') {
    return {
      rateLimitResetCreditsAvailableCount: 0,
      resetCreditsCountSource: 'dedicated',
      rateLimitResetCredits: detailIsNewer ? oldCredits : [],
      rateLimitResetCreditsError: detailError,
      resetCreditsEvidenceAtMs: incomingCountEvidence,
      resetCreditsCountEvidenceAtMs: incomingCountEvidence,
      resetCreditsDetailEvidenceAtMs: oldDetailEvidence,
      resetCreditsDetailStale: detailIsNewer,
    };
  }

  // A summary/count-only zero is provisional when any positive local evidence exists.
  const hasTrustedPositiveDetail = oldCredits.length > 0 && oldDetailEvidence !== null;
  const hasKnownPositiveCount = oldCount !== null && oldCount > 0;
  if (incomingCount === 0 && (hasTrustedPositiveDetail || hasKnownPositiveCount)) {
    return {
      rateLimitResetCreditsAvailableCount:
        oldCount !== null && oldCount > 0 ? oldCount : oldCredits.length,
      resetCreditsCountSource: previousSource,
      rateLimitResetCredits: oldCredits,
      rateLimitResetCreditsError: detailError,
      resetCreditsEvidenceAtMs: Math.max(
        previousState?.resetCreditsEvidenceAtMs ?? 0,
        incomingCountEvidence
      ),
      resetCreditsCountEvidenceAtMs: oldCountEvidence,
      resetCreditsDetailEvidenceAtMs: oldDetailEvidence,
      resetCreditsDetailStale: true,
    };
  }

  if (incomingCount === 0) {
    return {
      rateLimitResetCreditsAvailableCount: 0,
      resetCreditsCountSource:
        incoming.resetCreditsCountSource === 'dedicated' ? 'dedicated' : 'summary',
      rateLimitResetCredits: [],
      rateLimitResetCreditsError: detailError,
      resetCreditsEvidenceAtMs: incomingCountEvidence,
      resetCreditsCountEvidenceAtMs: incomingCountEvidence,
      resetCreditsDetailEvidenceAtMs: oldDetailEvidence,
      resetCreditsDetailStale: false,
    };
  }

  if (oldCount !== null && incomingCount === oldCount) {
    return {
      rateLimitResetCreditsAvailableCount: incomingCount,
      resetCreditsCountSource: incomingSource,
      rateLimitResetCredits: oldCredits,
      rateLimitResetCreditsError: detailError,
      resetCreditsEvidenceAtMs:
        previousState?.resetCreditsEvidenceAtMs ?? oldDetailEvidence ?? incomingCountEvidence,
      resetCreditsCountEvidenceAtMs: incomingCountEvidence,
      resetCreditsDetailEvidenceAtMs: oldDetailEvidence,
      resetCreditsDetailStale: oldDetailStale || detailError !== null,
    };
  }

  return {
    rateLimitResetCreditsAvailableCount: incomingCount ?? null,
    resetCreditsCountSource:
      incoming.resetCreditsCountSource === 'dedicated' ? 'dedicated' : 'summary',
    rateLimitResetCredits: detailIsNewer ? oldCredits : [],
    rateLimitResetCreditsError: detailError,
    resetCreditsEvidenceAtMs: previousState?.resetCreditsEvidenceAtMs ?? incomingCountEvidence,
    resetCreditsCountEvidenceAtMs: incomingCountEvidence,
    resetCreditsDetailEvidenceAtMs: oldDetailEvidence,
    resetCreditsDetailStale: true,
  };
};

export const shouldAutoFetchCodexResetCreditDetails = (
  quota: Partial<import('@/types').CodexQuotaState> | null | undefined,
  nowMs = Date.now()
): boolean => {
  if (!quota) return false;
  const count = quota.rateLimitResetCreditsAvailableCount;
  if (typeof count !== 'number' || !Number.isFinite(count) || count <= 0) {
    return false;
  }
  if (quota.resetCreditsDetailStale === true) {
    return true;
  }
  const detailEvidenceAtMs = resolveCodexResetCreditsDetailEvidenceAtMs(quota);
  if (detailEvidenceAtMs === null || detailEvidenceAtMs <= 0) {
    return true;
  }
  return nowMs - detailEvidenceAtMs > RESET_CREDITS_DETAIL_TTL_MS;
};

export const buildCodexResetCreditAutoFetchSignature = (
  selectionKey: string,
  quota: Partial<import('@/types').CodexQuotaState> | null | undefined
): string => {
  const count = quota?.rateLimitResetCreditsAvailableCount ?? 'unknown';
  const countEvidence = resolveCodexResetCreditsCountEvidenceAtMs(quota) ?? 'none';
  const detailEvidence = resolveCodexResetCreditsDetailEvidenceAtMs(quota) ?? 'none';
  const stale = quota?.resetCreditsDetailStale ? 'stale' : 'fresh';
  return `${selectionKey}:${count}:${countEvidence}:${detailEvidence}:${stale}`;
};
