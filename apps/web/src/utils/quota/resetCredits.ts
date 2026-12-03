import type {
  CodexConsumableResetCredit,
  CodexRateLimitResetCredit,
  CodexRateLimitResetCreditObservation,
  CodexResetCreditSelectionFailureReason,
  CodexResetCreditSelectionMode,
  CodexResetCreditSelectionResult,
  CodexResetCreditsSummary,
  CodexResetUnknownReconciliationResult,
  CodexResetUnknownReconciliationStatus,
} from '@/types';
import { normalizeNumberValue, normalizeStringValue } from './parsers';

const CODEX_RATE_LIMITS_RESET_TYPE = 'codex_rate_limits';
const CODEX_CREDIT_STATUS_AVAILABLE = 'available';
const CODEX_ACCOUNT_ID_KEYS = [
  'chatgpt_account_id',
  'chatgptAccountId',
  'account_id',
  'accountId',
] as const;

const asRecord = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

const readRecordAccountId = (
  record: Record<string, unknown>
): { accountId: string | null; conflicting: boolean } => {
  const candidates = new Set<string>();
  for (const key of CODEX_ACCOUNT_ID_KEYS) {
    if (!(key in record)) continue;
    const raw = record[key];
    if (raw === undefined || raw === null) continue;
    if (typeof raw === 'string' && raw.trim() === '') continue;
    const normalized = normalizeStringValue(raw);
    if (!normalized) {
      return { accountId: null, conflicting: true };
    }
    candidates.add(normalized);
  }
  if (candidates.size > 1) {
    return { accountId: null, conflicting: true };
  }
  return { accountId: candidates.values().next().value ?? null, conflicting: false };
};

const ISO_DATE_ONLY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const ISO_DATE_TIME_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})[Tt](\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(?:[Zz]|([+-])(\d{2}):?(\d{2}))$/;

export const parseCodexResetCreditTimestampMs = (value: unknown): number | null => {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;

  const dateOnlyMatch = ISO_DATE_ONLY_PATTERN.exec(trimmed);
  if (dateOnlyMatch) {
    const year = Number(dateOnlyMatch[1]);
    const month = Number(dateOnlyMatch[2]);
    const day = Number(dateOnlyMatch[3]);
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    const utcMs = Date.UTC(year, month - 1, day);
    const check = new Date(utcMs);
    if (
      !Number.isFinite(utcMs) ||
      utcMs <= 0 ||
      check.getUTCFullYear() !== year ||
      check.getUTCMonth() !== month - 1 ||
      check.getUTCDate() !== day
    ) {
      return null;
    }
    return utcMs;
  }

  const dateTimeMatch = ISO_DATE_TIME_PATTERN.exec(trimmed);
  if (!dateTimeMatch) return null;

  const year = Number(dateTimeMatch[1]);
  const month = Number(dateTimeMatch[2]);
  const day = Number(dateTimeMatch[3]);
  const hour = Number(dateTimeMatch[4]);
  const minute = Number(dateTimeMatch[5]);
  const second = Number(dateTimeMatch[6]);
  const fractionRaw = dateTimeMatch[7] ?? '';
  const tzSign = dateTimeMatch[8];
  const tzHours = tzSign ? Number(dateTimeMatch[9]) : 0;
  const tzMinutes = tzSign ? Number(dateTimeMatch[10]) : 0;

  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour > 23 ||
    minute > 59 ||
    second > 59 ||
    tzHours > 23 ||
    tzMinutes > 59
  ) {
    return null;
  }

  const msPart = fractionRaw ? Number(fractionRaw.slice(0, 3).padEnd(3, '0')) : 0;
  const localUtcMs = Date.UTC(year, month - 1, day, hour, minute, second, msPart);
  const check = new Date(localUtcMs);
  if (
    !Number.isFinite(localUtcMs) ||
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day ||
    check.getUTCHours() !== hour ||
    check.getUTCMinutes() !== minute ||
    check.getUTCSeconds() !== second
  ) {
    return null;
  }

  const offsetMs = (tzHours * 60 + tzMinutes) * 60_000 * (tzSign === '+' ? 1 : -1);
  const parsed = tzSign ? localUtcMs - offsetMs : localUtcMs;
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
};

export const compareCodexResetCreditIds = (leftId: string, rightId: string): number =>
  leftId < rightId ? -1 : leftId > rightId ? 1 : 0;

export const compareConsumableCodexResetCredits = (
  left: Pick<CodexConsumableResetCredit, 'id' | 'expiresAtMs' | 'grantedAtMs'>,
  right: Pick<CodexConsumableResetCredit, 'id' | 'expiresAtMs' | 'grantedAtMs'>
): number => {
  if (left.expiresAtMs !== right.expiresAtMs) {
    return left.expiresAtMs - right.expiresAtMs;
  }
  const leftGranted = left.grantedAtMs ?? Number.POSITIVE_INFINITY;
  const rightGranted = right.grantedAtMs ?? Number.POSITIVE_INFINITY;
  if (leftGranted !== rightGranted) {
    return leftGranted - rightGranted;
  }
  return compareCodexResetCreditIds(left.id, right.id);
};

export const formatCodexResetCreditShortId = (creditId: string | null | undefined): string => {
  const trimmed = typeof creditId === 'string' ? creditId.trim() : '';
  if (!trimmed) return '-';
  if (trimmed.length <= 16) return trimmed;
  return `${trimmed.slice(0, 8)}…${trimmed.slice(-4)}`;
};

const normalizeRawCreditObservation = (value: unknown): CodexRateLimitResetCreditObservation => {
  const record = asRecord(value);
  if (!record) {
    return {
      id: null,
      resetType: null,
      status: null,
      grantedAt: null,
      expiresAt: null,
    };
  }

  const id = normalizeStringValue(record.id);
  const resetType = normalizeStringValue(record.reset_type ?? record.resetType);
  const status = normalizeStringValue(record.status);
  const rawGrantedAt = record.granted_at ?? record.grantedAt;
  const grantedAt =
    rawGrantedAt === undefined || rawGrantedAt === null
      ? null
      : typeof rawGrantedAt === 'string'
        ? rawGrantedAt.trim() || null
        : String(rawGrantedAt);
  const rawExpiresAt = record.expires_at ?? record.expiresAt;
  const expiresAt =
    rawExpiresAt === undefined || rawExpiresAt === null
      ? null
      : typeof rawExpiresAt === 'string'
        ? rawExpiresAt.trim() || null
        : String(rawExpiresAt);
  const redeemStartedAt = normalizeStringValue(record.redeem_started_at ?? record.redeemStartedAt);
  const redeemedAt = normalizeStringValue(record.redeemed_at ?? record.redeemedAt);
  const title = normalizeStringValue(record.title);
  const description = normalizeStringValue(record.description);
  const accountEvidence = readRecordAccountId(record);

  const observation: CodexRateLimitResetCreditObservation = {
    id,
    resetType,
    status,
    grantedAt,
    expiresAt,
  };
  if (redeemStartedAt !== null) observation.redeemStartedAt = redeemStartedAt;
  if (redeemedAt !== null) observation.redeemedAt = redeemedAt;
  if (title !== null) observation.title = title;
  if (description !== null) observation.description = description;
  if (accountEvidence.conflicting) {
    observation.accountId = '__conflicting__';
  } else if (accountEvidence.accountId !== null) {
    observation.accountId = accountEvidence.accountId;
  }
  return observation;
};

const normalizeCredit = (value: unknown): CodexRateLimitResetCredit | null => {
  const record = asRecord(value);
  if (!record) return null;

  const id = normalizeStringValue(record.id);
  if (!id) return null;

  const resetType = normalizeStringValue(record.reset_type ?? record.resetType);
  if (!resetType || resetType.toLowerCase() !== CODEX_RATE_LIMITS_RESET_TYPE) {
    return null;
  }

  const status = normalizeStringValue(record.status);
  if (!status || status.toLowerCase() !== CODEX_CREDIT_STATUS_AVAILABLE) {
    return null;
  }

  const rawExpiresAt = record.expires_at ?? record.expiresAt;
  const expiresAtMs = parseCodexResetCreditTimestampMs(rawExpiresAt);
  if (expiresAtMs === null) return null;
  const expiresAt = (rawExpiresAt as string).trim();

  const rawGrantedAt = record.granted_at ?? record.grantedAt;
  let grantedAt = '';
  if (rawGrantedAt !== undefined && rawGrantedAt !== null) {
    if (typeof rawGrantedAt !== 'string') return null;
    const trimmedGrantedAt = rawGrantedAt.trim();
    if (trimmedGrantedAt) {
      if (parseCodexResetCreditTimestampMs(trimmedGrantedAt) === null) return null;
      grantedAt = trimmedGrantedAt;
    }
  }

  const accountEvidence = readRecordAccountId(record);
  if (accountEvidence.conflicting) return null;

  const title = normalizeStringValue(record.title);
  const description = normalizeStringValue(record.description);

  const normalized: CodexRateLimitResetCredit = {
    id,
    status: status.toLowerCase(),
    grantedAt,
    expiresAt,
    resetType: resetType.toLowerCase(),
  };
  if (title !== null) normalized.title = title;
  if (description !== null) normalized.description = description;
  if (accountEvidence.accountId !== null) normalized.accountId = accountEvidence.accountId;
  return normalized;
};

export const normalizeCodexResetCreditsPayload = (
  payload: unknown
): CodexResetCreditsSummary => {
  const invalidSummary = (): CodexResetCreditsSummary => ({
    availableCount: null,
    credits: [],
    rawCredits: [],
    payloadAccountId: null,
    creditsObserved: false,
    invalidPayload: true,
  });

  let parsedPayload = payload;
  if (typeof payload === 'string') {
    const trimmed = payload.trim();
    if (!trimmed) {
      return invalidSummary();
    }
    try {
      parsedPayload = JSON.parse(trimmed);
    } catch {
      return invalidSummary();
    }
  }

  const record = asRecord(parsedPayload);
  if (!record) {
    return invalidSummary();
  }

  const payloadAccountEvidence = readRecordAccountId(record);
  if (payloadAccountEvidence.conflicting) {
    return invalidSummary();
  }

  const availableCount = normalizeNumberValue(record.available_count ?? record.availableCount);
  const rawCreditsInput = Array.isArray(record.credits) ? record.credits : null;
  const creditsObserved = rawCreditsInput !== null;
  const rawCredits = rawCreditsInput ? rawCreditsInput.map(normalizeRawCreditObservation) : [];
  const credits = rawCreditsInput
    ? rawCreditsInput
        .map(normalizeCredit)
        .filter((credit): credit is CodexRateLimitResetCredit => Boolean(credit))
    : [];

  const hasCountObservation = availableCount !== null;
  const hasDetailObservation = creditsObserved;
  const invalidPayload = !hasCountObservation && !hasDetailObservation;

  return {
    availableCount,
    credits,
    rawCredits,
    payloadAccountId: payloadAccountEvidence.accountId,
    creditsObserved,
    invalidPayload,
  };
};

export interface SelectCodexResetCreditInput {
  isRealtime: boolean;
  creditsObserved: boolean;
  invalidPayload?: boolean;
  availableCount?: number | null;
  credits?: readonly CodexRateLimitResetCredit[] | null;
  rawCredits?: readonly CodexRateLimitResetCreditObservation[] | null;
  payloadAccountId?: string | null;
  expectedAccountId?: string | null;
  nowMs?: number;
  mode?: CodexResetCreditSelectionMode;
  preferredCreditId?: string | null;
  allowIncompleteList?: boolean;
}

const buildFailedSelection = (
  mode: CodexResetCreditSelectionMode,
  reason: CodexResetCreditSelectionFailureReason,
  candidates: CodexConsumableResetCredit[] = [],
  options?: { isListTruncated?: boolean; observedCount?: number | null }
): CodexResetCreditSelectionResult => ({
  ok: false,
  mode,
  selectedCredit: null,
  candidates,
  earliestCredit: candidates[0] ?? null,
  selectedWasEarliest: false,
  isListTruncated: options?.isListTruncated ?? false,
  observedCount: options?.observedCount ?? null,
  reason,
});

const toObservationList = (
  rawCredits: readonly CodexRateLimitResetCreditObservation[] | null | undefined,
  credits: readonly CodexRateLimitResetCredit[] | null | undefined
): readonly CodexRateLimitResetCreditObservation[] => {
  if (Array.isArray(rawCredits)) {
    return rawCredits;
  }
  if (!Array.isArray(credits)) {
    return [];
  }
  return credits.map((credit) => ({
    id: normalizeStringValue(credit.id),
    resetType: normalizeStringValue(credit.resetType),
    status: normalizeStringValue(credit.status),
    grantedAt: normalizeStringValue(credit.grantedAt),
    expiresAt: normalizeStringValue(credit.expiresAt),
    title: credit.title ?? null,
    description: credit.description ?? null,
    accountId: credit.accountId ?? null,
  }));
};

const buildObservationFingerprint = (obs: CodexRateLimitResetCreditObservation): string => {
  const resetType = normalizeStringValue(obs.resetType)?.toLowerCase() ?? '';
  const status = normalizeStringValue(obs.status)?.toLowerCase() ?? '';
  const expiresMs = parseCodexResetCreditTimestampMs(obs.expiresAt);
  const grantedMs = parseCodexResetCreditTimestampMs(obs.grantedAt);
  const expiresPart = expiresMs !== null ? String(expiresMs) : (obs.expiresAt ?? '').trim();
  const grantedPart = grantedMs !== null ? String(grantedMs) : (obs.grantedAt ?? '').trim();
  const accountPart = normalizeStringValue(obs.accountId) ?? '';
  return `${resetType}|${status}|${expiresPart}|${grantedPart}|${accountPart}`;
};

export const selectCodexResetCreditForConsumption = (
  input: SelectCodexResetCreditInput
): CodexResetCreditSelectionResult => {
  const mode: CodexResetCreditSelectionMode = input.mode ?? 'auto_fefo';
  const nowMs = input.nowMs ?? Date.now();
  const expectedAccountId = normalizeStringValue(input.expectedAccountId);
  const payloadAccountId = normalizeStringValue(input.payloadAccountId);
  const observedCount =
    typeof input.availableCount === 'number' && Number.isFinite(input.availableCount)
      ? input.availableCount
      : null;

  if (!input.isRealtime) {
    return buildFailedSelection(mode, 'not_realtime', [], { observedCount });
  }
  if (input.invalidPayload) {
    return buildFailedSelection(mode, 'invalid_payload', [], { observedCount });
  }
  if (!input.creditsObserved) {
    return buildFailedSelection(mode, 'count_only_no_details', [], { observedCount });
  }
  if (expectedAccountId && payloadAccountId && payloadAccountId !== expectedAccountId) {
    return buildFailedSelection(mode, 'account_mismatch', [], { observedCount });
  }

  const observations = toObservationList(input.rawCredits, input.credits);
  const seenById = new Map<string, string>();
  const candidates: CodexConsumableResetCredit[] = [];
  let hasMalformedCandidate = false;
  let hasExpiredAvailableCredit = false;
  let expiredAvailableCount = 0;

  for (const obs of observations) {
    const obsAccountId = normalizeStringValue(obs.accountId);
    if (obsAccountId === '__conflicting__') {
      return buildFailedSelection(mode, 'account_mismatch', [], { observedCount });
    }
    if (expectedAccountId && obsAccountId && obsAccountId !== expectedAccountId) {
      return buildFailedSelection(mode, 'account_mismatch', [], { observedCount });
    }

    const id = normalizeStringValue(obs.id);
    const fingerprint = buildObservationFingerprint(obs);
    if (id) {
      const previousFingerprint = seenById.get(id);
      if (previousFingerprint !== undefined) {
        if (previousFingerprint !== fingerprint) {
          return buildFailedSelection(mode, 'duplicate_conflicting_id', [], { observedCount });
        }
        continue;
      }
      seenById.set(id, fingerprint);
    }

    const resetType = normalizeStringValue(obs.resetType)?.toLowerCase() ?? null;
    const status = normalizeStringValue(obs.status)?.toLowerCase() ?? null;

    if (resetType !== null && resetType !== CODEX_RATE_LIMITS_RESET_TYPE) {
      continue;
    }
    if (status !== null && status !== CODEX_CREDIT_STATUS_AVAILABLE) {
      continue;
    }
    if (resetType === null || status === null) {
      hasMalformedCandidate = true;
      continue;
    }
    if (!id) {
      hasMalformedCandidate = true;
      continue;
    }

    const expiresAtMs = parseCodexResetCreditTimestampMs(obs.expiresAt);
    if (expiresAtMs === null) {
      hasMalformedCandidate = true;
      continue;
    }

    const trimmedGrantedAt = typeof obs.grantedAt === 'string' ? obs.grantedAt.trim() : '';
    let grantedAtMs: number | null = null;
    if (trimmedGrantedAt) {
      grantedAtMs = parseCodexResetCreditTimestampMs(trimmedGrantedAt);
      if (grantedAtMs === null) {
        hasMalformedCandidate = true;
        continue;
      }
    }

    if (expiresAtMs <= nowMs) {
      hasExpiredAvailableCredit = true;
      expiredAvailableCount += 1;
      continue;
    }

    const candidate: CodexConsumableResetCredit = {
      id,
      status: CODEX_CREDIT_STATUS_AVAILABLE,
      resetType: CODEX_RATE_LIMITS_RESET_TYPE,
      grantedAt: trimmedGrantedAt,
      expiresAt: (obs.expiresAt as string).trim(),
      expiresAtMs,
      grantedAtMs,
    };
    if (obs.title !== undefined && obs.title !== null) candidate.title = obs.title;
    if (obs.description !== undefined && obs.description !== null) {
      candidate.description = obs.description;
    }
    if (obsAccountId !== null) candidate.accountId = obsAccountId;
    candidates.push(candidate);
  }

  candidates.sort(compareConsumableCodexResetCredits);

  // Fail closed whenever any available codex_rate_limits card is malformed, even if
  // other valid cards exist: an unreadable card could expire earlier than visible cards.
  if (hasMalformedCandidate) {
    return buildFailedSelection(mode, 'invalid_credit_payload', [], { observedCount });
  }

  if (observedCount !== null && observedCount <= 0) {
    return buildFailedSelection(mode, 'no_valid_credits', [], {
      isListTruncated: false,
      observedCount,
    });
  }

  const isListTruncated = observedCount !== null && observedCount > candidates.length;
  const hasRequestedCreditId =
    input.preferredCreditId !== undefined && input.preferredCreditId !== null;
  const allowIncompleteList = input.allowIncompleteList === true;

  if (candidates.length === 0) {
    if (
      hasExpiredAvailableCredit &&
      (observedCount === null || observedCount <= expiredAvailableCount)
    ) {
      return buildFailedSelection(mode, 'all_credits_expired', [], {
        isListTruncated: false,
        observedCount,
      });
    }
    if (isListTruncated && !hasRequestedCreditId && !allowIncompleteList) {
      return buildFailedSelection(mode, 'incomplete_credit_details', [], {
        isListTruncated: true,
        observedCount,
      });
    }
    if (hasExpiredAvailableCredit) {
      return buildFailedSelection(mode, 'all_credits_expired', [], {
        isListTruncated,
        observedCount,
      });
    }
    return buildFailedSelection(mode, 'no_valid_credits', [], {
      isListTruncated,
      observedCount,
    });
  }

  const earliestCredit = candidates[0];
  if (hasRequestedCreditId) {
    const preferredId = (input.preferredCreditId ?? '').trim();
    if (!preferredId) {
      return buildFailedSelection(mode, 'selected_credit_unavailable', candidates, {
        isListTruncated,
        observedCount,
      });
    }
    const matched = candidates.find((candidate) => candidate.id === preferredId) ?? null;
    if (!matched) {
      return buildFailedSelection(mode, 'selected_credit_unavailable', candidates, {
        isListTruncated,
        observedCount,
      });
    }
    return {
      ok: true,
      mode,
      selectedCredit: matched,
      candidates,
      earliestCredit,
      selectedWasEarliest: !isListTruncated && matched.id === earliestCredit.id,
      isListTruncated,
      observedCount,
    };
  }

  if (isListTruncated && !allowIncompleteList) {
    return buildFailedSelection(mode, 'incomplete_credit_details', candidates, {
      isListTruncated: true,
      observedCount,
    });
  }

  if (mode === 'manual') {
    return buildFailedSelection(mode, 'selected_credit_unavailable', candidates, {
      isListTruncated,
      observedCount,
    });
  }

  return {
    ok: true,
    mode: 'auto_fefo',
    selectedCredit: earliestCredit,
    candidates,
    earliestCredit,
    selectedWasEarliest: !isListTruncated,
    isListTruncated,
    observedCount,
  };
};

export interface ReconcileCodexResetUnknownOutcomeInput {
  targetCreditId: string;
  targetExpiresAtMs?: number | null;
  verification: {
    error?: string | null;
    isRealtime?: boolean;
    creditsObserved: boolean;
    invalidPayload?: boolean;
    availableCount?: number | null;
    credits?: readonly CodexRateLimitResetCredit[] | null;
    rawCredits?: readonly CodexRateLimitResetCreditObservation[] | null;
    payloadAccountId?: string | null;
  } | null;
  expectedAccountId?: string | null;
  nowMs?: number;
}

export const isTerminalCodexResetReconciliationStatus = (
  status: CodexResetUnknownReconciliationStatus
): boolean =>
  status === 'target_redeemed' ||
  status === 'target_expired' ||
  status === 'target_no_longer_available';

export const reconcileCodexResetUnknownOutcome = (
  input: ReconcileCodexResetUnknownOutcomeInput
): CodexResetUnknownReconciliationResult => {
  const targetCreditId = input.targetCreditId.trim();
  const nowMs = input.nowMs ?? Date.now();
  const verification = input.verification;

  if (
    !targetCreditId ||
    !verification ||
    verification.error ||
    verification.invalidPayload ||
    verification.isRealtime !== true ||
    !verification.creditsObserved
  ) {
    return {
      status: 'unresolved_unknown',
      targetCreditId,
      matchedObservation: null,
      remainingCandidates: [],
    };
  }

  const selection = selectCodexResetCreditForConsumption({
    isRealtime: true,
    creditsObserved: true,
    invalidPayload: false,
    availableCount: verification.availableCount,
    credits: verification.credits,
    rawCredits: verification.rawCredits,
    payloadAccountId: verification.payloadAccountId,
    expectedAccountId: input.expectedAccountId,
    nowMs,
    mode: 'auto_fefo',
    allowIncompleteList: true,
  });

  if (
    !selection.ok &&
    (selection.reason === 'account_mismatch' ||
      selection.reason === 'duplicate_conflicting_id' ||
      selection.reason === 'invalid_payload' ||
      selection.reason === 'invalid_credit_payload')
  ) {
    return {
      status: 'unresolved_unknown',
      targetCreditId,
      matchedObservation: null,
      remainingCandidates: [],
    };
  }

  const observations = toObservationList(verification.rawCredits, verification.credits);
  const matchedObservation =
    observations.find((obs) => normalizeStringValue(obs.id) === targetCreditId) ?? null;
  const stillConsumable = selection.candidates.some(
    (candidate) => candidate.id === targetCreditId
  );

  if (matchedObservation) {
    const status = normalizeStringValue(matchedObservation.status)?.toLowerCase() ?? '';
    const resetType = normalizeStringValue(matchedObservation.resetType)?.toLowerCase() ?? '';
    const obsExpiresAtMs = parseCodexResetCreditTimestampMs(matchedObservation.expiresAt);
    const hasRedeemedAt = Boolean(normalizeStringValue(matchedObservation.redeemedAt));
    const hasRedeemStartedAt = Boolean(normalizeStringValue(matchedObservation.redeemStartedAt));

    if (status === 'redeemed') {
      return {
        status: 'target_redeemed',
        targetCreditId,
        matchedObservation,
        remainingCandidates: selection.candidates,
      };
    }

    if (status === 'redeeming') {
      return {
        status: 'target_redeeming',
        targetCreditId,
        matchedObservation,
        remainingCandidates: selection.candidates,
      };
    }

    if (hasRedeemStartedAt && !hasRedeemedAt && status !== 'expired') {
      return {
        status: 'target_redeeming',
        targetCreditId,
        matchedObservation,
        remainingCandidates: selection.candidates,
      };
    }

    if (status === CODEX_CREDIT_STATUS_AVAILABLE && hasRedeemedAt) {
      return {
        status: 'unresolved_unknown',
        targetCreditId,
        matchedObservation,
        remainingCandidates: selection.candidates,
      };
    }

    if (status === '' && hasRedeemedAt) {
      return {
        status: 'target_redeemed',
        targetCreditId,
        matchedObservation,
        remainingCandidates: selection.candidates,
      };
    }

    if (status === 'expired' || (obsExpiresAtMs !== null && obsExpiresAtMs <= nowMs)) {
      return {
        status: 'target_expired',
        targetCreditId,
        matchedObservation,
        remainingCandidates: selection.candidates,
      };
    }

    if (stillConsumable) {
      // A single available observation after an uncertain POST does NOT prove the
      // previous request will not complete upstream; keep the guard active.
      return {
        status: 'still_available_unverified',
        targetCreditId,
        matchedObservation,
        remainingCandidates: selection.candidates,
      };
    }

    if (
      status === CODEX_CREDIT_STATUS_AVAILABLE &&
      resetType === CODEX_RATE_LIMITS_RESET_TYPE &&
      obsExpiresAtMs !== null &&
      obsExpiresAtMs > nowMs
    ) {
      // Contradictory state (e.g., available_count=0 while target card still reports available
      // & unexpired): fail closed as unresolved_unknown.
      return {
        status: 'unresolved_unknown',
        targetCreditId,
        matchedObservation,
        remainingCandidates: selection.candidates,
      };
    }

    if (
      typeof input.targetExpiresAtMs === 'number' &&
      Number.isFinite(input.targetExpiresAtMs) &&
      input.targetExpiresAtMs <= nowMs &&
      status !== CODEX_CREDIT_STATUS_AVAILABLE &&
      status !== 'redeeming'
    ) {
      return {
        status: 'target_expired',
        targetCreditId,
        matchedObservation,
        remainingCandidates: selection.candidates,
      };
    }

    return {
      status: 'unresolved_unknown',
      targetCreditId,
      matchedObservation,
      remainingCandidates: selection.candidates,
    };
  }

  if (observations.some((obs) => !normalizeStringValue(obs.id))) {
    // A missing-id entry (even when availableCount === 0 or status is non-available such as
    // redeeming) could correspond to the target credit; fail closed as unresolved_unknown.
    return {
      status: 'unresolved_unknown',
      targetCreditId,
      matchedObservation: null,
      remainingCandidates: selection.candidates,
    };
  }

  if (
    typeof input.targetExpiresAtMs === 'number' &&
    Number.isFinite(input.targetExpiresAtMs) &&
    input.targetExpiresAtMs <= nowMs
  ) {
    return {
      status: 'target_expired',
      targetCreditId,
      matchedObservation: null,
      remainingCandidates: selection.candidates,
    };
  }

  if (
    typeof verification.availableCount === 'number' &&
    Number.isFinite(verification.availableCount) &&
    verification.availableCount > selection.candidates.length
  ) {
    // Upstream reports more available credits than the valid available cards returned;
    // treat a missing target in a truncated list as unresolved_unknown.
    return {
      status: 'unresolved_unknown',
      targetCreditId,
      matchedObservation: null,
      remainingCandidates: selection.candidates,
    };
  }

  return {
    status: 'target_no_longer_available',
    targetCreditId,
    matchedObservation: null,
    remainingCandidates: selection.candidates,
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

  if (isFullDetail) {
    const observedAt = incomingDetailEvidence ?? incoming.observedAtMs ?? Date.now();
    const previousDetailAt = resolveCodexResetCreditsDetailEvidenceAtMs(previousState);
    if (previousDetailAt !== null && observedAt < previousDetailAt) {
      return {
        rateLimitResetCreditsAvailableCount:
          previousState?.rateLimitResetCreditsAvailableCount ?? null,
        resetCreditsCountSource: previousSource,
        rateLimitResetCredits: previousState?.rateLimitResetCredits ?? [],
        rateLimitResetCreditsError: previousState?.rateLimitResetCreditsError ?? null,
        resetCreditsEvidenceAtMs: previousState?.resetCreditsEvidenceAtMs ?? previousDetailAt,
        resetCreditsCountEvidenceAtMs: resolveCodexResetCreditsCountEvidenceAtMs(previousState),
        resetCreditsDetailEvidenceAtMs: previousDetailAt,
        resetCreditsDetailStale: previousState?.resetCreditsDetailStale ?? false,
      };
    }

    const count =
      resolveCodexResetCreditsObservationCount(
        incoming.rateLimitResetCreditsAvailableCount,
        incoming.rateLimitResetCredits
      ) ?? (previousState?.rateLimitResetCreditsAvailableCount ?? null);
    const countEvidence =
      incoming.resetCreditsCountEvidenceAtMs ?? incoming.resetCreditsEvidenceAtMs ?? observedAt;
    return {
      rateLimitResetCreditsAvailableCount: count,
      resetCreditsCountSource: 'dedicated',
      rateLimitResetCredits: count === 0 ? [] : (incoming.rateLimitResetCredits ?? []),
      rateLimitResetCreditsError: null,
      resetCreditsEvidenceAtMs: observedAt,
      resetCreditsCountEvidenceAtMs: countEvidence,
      resetCreditsDetailEvidenceAtMs: observedAt,
      resetCreditsDetailStale: false,
    };
  }

  const incomingCount = incoming.rateLimitResetCreditsAvailableCount;
  const detailError = incoming.rateLimitResetCreditsError ?? null;
  const oldCount = previousState?.rateLimitResetCreditsAvailableCount ?? null;
  const oldCredits = previousState?.rateLimitResetCredits ?? [];
  const oldDetailEvidence = resolveCodexResetCreditsDetailEvidenceAtMs(previousState);
  const oldDetailStale = previousState?.resetCreditsDetailStale ?? false;
  const oldCountEvidence = resolveCodexResetCreditsCountEvidenceAtMs(previousState);

  const hasNewCountObservation =
    incomingCount !== undefined &&
    incomingCount !== null &&
    (typeof incoming.resetCreditsCountEvidenceAtMs === 'number' ||
      typeof incoming.observedAtMs === 'number');
  const incomingCountEvidence =
    incoming.resetCreditsCountEvidenceAtMs ?? incoming.observedAtMs ?? Date.now();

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
      rateLimitResetCredits: [],
      rateLimitResetCreditsError: detailError,
      resetCreditsEvidenceAtMs: incomingCountEvidence,
      resetCreditsCountEvidenceAtMs: incomingCountEvidence,
      resetCreditsDetailEvidenceAtMs: null,
      resetCreditsDetailStale: false,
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
      resetCreditsDetailEvidenceAtMs: null,
      resetCreditsDetailStale: false,
    };
  }

  if (oldCount !== null && incomingCount === oldCount) {
    return {
      rateLimitResetCreditsAvailableCount: incomingCount,
      resetCreditsCountSource:
        incoming.resetCreditsCountSource === 'dedicated' ? 'dedicated' : previousSource,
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
    rateLimitResetCredits: [],
    rateLimitResetCreditsError: detailError,
    resetCreditsEvidenceAtMs:
      previousState?.resetCreditsEvidenceAtMs ?? incomingCountEvidence,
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

