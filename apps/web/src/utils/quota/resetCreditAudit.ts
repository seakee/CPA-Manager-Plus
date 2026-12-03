import type {
  CodexResetConsumeOutcome,
  CodexResetCreditSelectionBlockReason,
  CodexResetCreditSelectionMode,
  CodexResetUnknownReconciliationStatus,
} from '@/types';

const AUDIT_STORAGE_KEY = 'cpamp:codex-reset-credit-audit:v1';
const MAX_AUDIT_ENTRIES = 50;
const MAX_DETAIL_LENGTH = 240;

export type CodexResetAuditGatewayStatus = 'not_attempted' | 'succeeded' | 'failed' | 'skipped';
export type CodexResetAuditCooldownStatus = 'not_attempted' | 'succeeded' | 'failed' | 'skipped';

export type CodexResetCreditAuditOutcome =
  | CodexResetConsumeOutcome
  | CodexResetCreditSelectionBlockReason
  | 'cancelled'
  | 'lock_busy'
  | 'verify_failed';

export interface CodexResetCreditAuditEntry {
  timestampIso: string;
  accountLabel: string;
  accountId: string | null;
  authIndex: string | null;
  creditId: string | null;
  consumedCreditId: string | null;
  redeemRequestId: string | null;
  selectionMode: CodexResetCreditSelectionMode | null;
  selectedWasEarliest: boolean | null;
  outcome: CodexResetCreditAuditOutcome;
  reconciliationStatus: CodexResetUnknownReconciliationStatus | null;
  gatewayResetStatus: CodexResetAuditGatewayStatus;
  managerCooldownStatus: CodexResetAuditCooldownStatus;
  detail: string | null;
}

export interface CodexResetCreditAuditInput {
  timestampIso?: string;
  accountLabel: string;
  accountId?: string | null;
  authIndex?: string | null;
  creditId?: string | null;
  consumedCreditId?: string | null;
  redeemRequestId?: string | null;
  selectionMode?: CodexResetCreditSelectionMode | null;
  selectedWasEarliest?: boolean | null;
  outcome: CodexResetCreditAuditOutcome;
  reconciliationStatus?: CodexResetUnknownReconciliationStatus | null;
  gatewayResetStatus?: CodexResetAuditGatewayStatus;
  managerCooldownStatus?: CodexResetAuditCooldownStatus;
  detail?: string | null;
}

const auditBuffer: CodexResetCreditAuditEntry[] = [];

const getSafeSessionStorage = (): Storage | null => {
  try {
    return typeof globalThis.sessionStorage !== 'undefined' ? globalThis.sessionStorage : null;
  } catch {
    return null;
  }
};

const stripControlChars = (value: string): string =>
  Array.from(value)
    .map((char) => {
      const code = char.charCodeAt(0);
      if (code <= 0x1f || code === 0x7f) {
        return ' ';
      }
      return char;
    })
    .join('')
    .replace(/\s+/g, ' ')
    .trim();

export const redactCodexResetAuditText = (
  value: string | null | undefined,
  maxLength = MAX_DETAIL_LENGTH
): string => {
  if (typeof value !== 'string') return '';
  let sanitized = stripControlChars(value);
  if (!sanitized) return '';

  // Redact JWTs (three base64url segments starting with eyJ).
  sanitized = sanitized.replace(
    /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
    '[REDACTED_JWT]'
  );

  // Redact Bearer / Basic authorization headers or token phrases (including trailing base64 '=' padding).
  sanitized = sanitized.replace(/\b(Bearer|Basic)\s+[^\s,;}"']+/gi, '$1 [REDACTED]');

  // Redact common API / session / management / OAuth secret prefixes.
  sanitized = sanitized.replace(
    /\b(?:sk|sess|cmp_admin|ghp|gho|ghu|ghs|pat|rt|at)_[A-Za-z0-9_-]{8,}\b/gi,
    '[REDACTED_SECRET]'
  );
  sanitized = sanitized.replace(/\bsk-[A-Za-z0-9_-]{12,}\b/gi, '[REDACTED_SECRET]');

  // Redact structured key/value secret pairs in JSON (including quoted keys) or query/header strings.
  sanitized = sanitized.replace(
    /(["']?(?:access_token|refresh_token|id_token|authorization|api_key|management_key|cookie|set-cookie|client_secret|password|secret|token)["']?\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;}"']+)/gi,
    '$1[REDACTED]'
  );

  if (sanitized.length > maxLength) {
    return `${sanitized.slice(0, Math.max(1, maxLength - 1))}…`;
  }
  return sanitized;
};

const sanitizeOptionalField = (
  value: string | null | undefined,
  maxLength = 128
): string | null => {
  if (typeof value !== 'string') return null;
  const cleaned = redactCodexResetAuditText(value, maxLength);
  return cleaned || null;
};

const persistAuditBuffer = (): void => {
  const storage = getSafeSessionStorage();
  if (!storage) return;
  try {
    storage.setItem(AUDIT_STORAGE_KEY, JSON.stringify(auditBuffer));
  } catch {
    // Ignore storage write failures.
  }
};

export const recordCodexResetCreditAudit = (
  input: CodexResetCreditAuditInput
): CodexResetCreditAuditEntry => {
  const entry: CodexResetCreditAuditEntry = {
    timestampIso: input.timestampIso ?? new Date().toISOString(),
    accountLabel: redactCodexResetAuditText(input.accountLabel, 128) || 'unknown',
    accountId: sanitizeOptionalField(input.accountId, 128),
    authIndex: sanitizeOptionalField(input.authIndex, 128),
    creditId: sanitizeOptionalField(input.creditId, 128),
    consumedCreditId: sanitizeOptionalField(input.consumedCreditId, 128),
    redeemRequestId: sanitizeOptionalField(input.redeemRequestId, 128),
    selectionMode: input.selectionMode ?? null,
    selectedWasEarliest:
      typeof input.selectedWasEarliest === 'boolean' ? input.selectedWasEarliest : null,
    outcome: input.outcome,
    reconciliationStatus: input.reconciliationStatus ?? null,
    gatewayResetStatus: input.gatewayResetStatus ?? 'not_attempted',
    managerCooldownStatus: input.managerCooldownStatus ?? 'not_attempted',
    detail: sanitizeOptionalField(input.detail, MAX_DETAIL_LENGTH),
  };

  auditBuffer.push(entry);
  if (auditBuffer.length > MAX_AUDIT_ENTRIES) {
    auditBuffer.splice(0, auditBuffer.length - MAX_AUDIT_ENTRIES);
  }
  persistAuditBuffer();

  console.info('[CodexResetCreditAudit]', entry);
  return entry;
};

export const getCodexResetCreditAuditLog = (): CodexResetCreditAuditEntry[] => {
  if (auditBuffer.length > 0) {
    return auditBuffer.map((entry) => ({ ...entry }));
  }
  const storage = getSafeSessionStorage();
  if (!storage) return [];
  try {
    const raw = storage.getItem(AUDIT_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed as CodexResetCreditAuditEntry[];
  } catch {
    return [];
  }
};

export const clearCodexResetCreditAuditLogForTests = (): void => {
  auditBuffer.length = 0;
  const storage = getSafeSessionStorage();
  if (!storage) return;
  try {
    storage.removeItem(AUDIT_STORAGE_KEY);
  } catch {
    // Ignore storage cleanup errors.
  }
};
