import type {
  CodexResetConsumeOutcome,
  CodexResetCreditSelectionMode,
  CodexResetUnknownReconciliationStatus,
} from '@/types';

export const CODEX_RESET_CREDIT_AUDIT_MAX_ENTRIES = 50;
const AUDIT_STORAGE_KEY = 'cpamp:codex-reset-credit-audit';
const MAX_AUDIT_TEXT_LENGTH = 240;

export type CodexResetCreditAuditOutcome =
  | CodexResetConsumeOutcome
  | 'aborted'
  | 'verification_failed'
  | 'revalidation_failed'
  | 'locked';

export type CodexResetCreditAuditReconciliationStatus =
  | CodexResetUnknownReconciliationStatus
  | 'not_needed'
  | 'failed';

export type CodexResetCreditAuditSideEffectStatus = 'skipped' | 'success' | 'failed';

export interface CodexResetCreditAuditEntry {
  timestampIso: string;
  accountLabel: string;
  accountId: string | null;
  authIndex: string | null;
  creditId: string | null;
  consumedCreditId: string | null;
  redeemRequestId: string | null;
  selectionMode: CodexResetCreditSelectionMode;
  selectedWasEarliest: boolean | null;
  outcome: CodexResetCreditAuditOutcome;
  reconciliationStatus: CodexResetCreditAuditReconciliationStatus;
  gatewayResetStatus: CodexResetCreditAuditSideEffectStatus;
  managerCooldownStatus: CodexResetCreditAuditSideEffectStatus;
  reason?: string | null;
}

const inMemoryAuditEntries: CodexResetCreditAuditEntry[] = [];

const getSessionStorageSafe = (): Storage | null => {
  try {
    return typeof globalThis !== 'undefined' && 'sessionStorage' in globalThis
      ? globalThis.sessionStorage
      : null;
  } catch {
    return null;
  }
};

export const sanitizeCodexResetAuditText = (value: string | null | undefined): string => {
  if (typeof value !== 'string') return '';
  let sanitized = value.trim();
  if (!sanitized) return '';
  // Redact explicit Authorization header values cleanly without double-redacting the scheme.
  sanitized = sanitized.replace(
    /\b(authorization\s*[:=]\s*["']?)(Bearer|Basic)\s+(?!\[REDACTED\])[^\s,"';}&]+(["']?)/gi,
    '$1$2 [REDACTED]$3'
  );

  // Redact standalone Bearer tokens and Base64-like Basic credentials without clobbering benign prose (e.g. "Basic auth failed").
  sanitized = sanitized.replace(
    /\bBearer\s+(?!\[REDACTED\])[A-Za-z0-9._~+/=-]{6,}(?=$|[\s"'`,;})])/gi,
    'Bearer [REDACTED]'
  );
  sanitized = sanitized.replace(
    /\b(?:Basic|basic)\s+(?!\[REDACTED\])(?=[A-Za-z0-9+/=-]*(?:[\d+/=]|[a-z][A-Z]))[A-Za-z0-9+/]{8,}={0,2}(?=$|[\s"'`,;})])/g,
    'Basic [REDACTED]'
  );
  sanitized = sanitized.replace(
    /\bBasic\s+(?!\[REDACTED\])[A-Za-z0-9+/]{20,}={0,2}(?=$|[\s"'`,;})])/gi,
    'Basic [REDACTED]'
  );

  // Redact JWTs (three base64url segments).
  sanitized = sanitized.replace(
    /\beyJ[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}\b/g,
    '[REDACTED_JWT]'
  );
  sanitized = sanitized.replace(
    /\b[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{12,}\b/g,
    '[REDACTED_JWT]'
  );

  // Redact well-known key/token prefixes.
  sanitized = sanitized.replace(
    /\b(sk-[A-Za-z0-9_-]{8,}|cmp_admin_[A-Za-z0-9_-]{4,}|sess-[A-Za-z0-9_-]{8,}|rt_[A-Za-z0-9_-]{8,})\b/g,
    '[REDACTED_SECRET]'
  );

  // Redact key=value or "key":"value" secret patterns (preserving already-redacted Authorization scheme).
  sanitized = sanitized.replace(
    /("?(?:access_token|refresh_token|id_token|authorization|api_key|apikey|x-api-key|x-management-key|openai_api_key|client_secret|secret|password|management_key|set-cookie|cookie|session_token|session_id|chatgpt_token|token)"?\s*[:=]\s*["']?)(?!(?:Bearer|Basic)\s+\[REDACTED\])(?!\[REDACTED(?:_JWT|_SECRET)?\])([^\s,"';}&]+)(["']?)/gi,
    '$1[REDACTED]$3'
  );
  if (sanitized.length > MAX_AUDIT_TEXT_LENGTH) {
    sanitized = `${sanitized.slice(0, MAX_AUDIT_TEXT_LENGTH - 1)}…`;
  }
  return sanitized;
};

const sanitizeOptionalAuditField = (value: string | null | undefined): string | null => {
  const sanitized = sanitizeCodexResetAuditText(value);
  return sanitized || null;
};

const sanitizeAuditEntry = (entry: CodexResetCreditAuditEntry): CodexResetCreditAuditEntry => {
  const sanitized: CodexResetCreditAuditEntry = {
    timestampIso: sanitizeCodexResetAuditText(entry.timestampIso) || new Date().toISOString(),
    accountLabel: sanitizeCodexResetAuditText(entry.accountLabel) || '-',
    accountId: sanitizeOptionalAuditField(entry.accountId),
    authIndex: sanitizeOptionalAuditField(entry.authIndex),
    creditId: sanitizeOptionalAuditField(entry.creditId),
    consumedCreditId: sanitizeOptionalAuditField(entry.consumedCreditId),
    redeemRequestId: sanitizeOptionalAuditField(entry.redeemRequestId),
    selectionMode: entry.selectionMode,
    selectedWasEarliest: entry.selectedWasEarliest,
    outcome: entry.outcome,
    reconciliationStatus: entry.reconciliationStatus,
    gatewayResetStatus: entry.gatewayResetStatus,
    managerCooldownStatus: entry.managerCooldownStatus,
  };
  if (entry.reason !== undefined) {
    sanitized.reason = sanitizeOptionalAuditField(entry.reason);
  }
  return sanitized;
};

const readStoredEntries = (): CodexResetCreditAuditEntry[] | null => {
  const storage = getSessionStorageSafe();
  if (!storage) return null;
  try {
    const raw = storage.getItem(AUDIT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as CodexResetCreditAuditEntry[]) : null;
  } catch {
    return null;
  }
};

const writeStoredEntries = (entries: readonly CodexResetCreditAuditEntry[]): void => {
  const storage = getSessionStorageSafe();
  if (!storage) return;
  try {
    storage.setItem(AUDIT_STORAGE_KEY, JSON.stringify(entries));
  } catch {
    // Ignore storage write errors.
  }
};

export const recordCodexResetCreditAudit = (
  entry: CodexResetCreditAuditEntry
): CodexResetCreditAuditEntry => {
  const sanitized = sanitizeAuditEntry(entry);

  if (inMemoryAuditEntries.length === 0) {
    const stored = readStoredEntries();
    if (stored && stored.length > 0) {
      inMemoryAuditEntries.push(...stored.slice(-CODEX_RESET_CREDIT_AUDIT_MAX_ENTRIES));
    }
  }

  inMemoryAuditEntries.push(sanitized);
  if (inMemoryAuditEntries.length > CODEX_RESET_CREDIT_AUDIT_MAX_ENTRIES) {
    inMemoryAuditEntries.splice(
      0,
      inMemoryAuditEntries.length - CODEX_RESET_CREDIT_AUDIT_MAX_ENTRIES
    );
  }

  writeStoredEntries(inMemoryAuditEntries);
  console.info('[CodexResetCreditAudit]', sanitized);
  return sanitized;
};

export const getCodexResetCreditAuditEntries = (): CodexResetCreditAuditEntry[] => {
  if (inMemoryAuditEntries.length > 0) {
    return inMemoryAuditEntries.map((entry) => ({ ...entry }));
  }
  const stored = readStoredEntries();
  if (stored && stored.length > 0) {
    return stored.slice(-CODEX_RESET_CREDIT_AUDIT_MAX_ENTRIES).map((entry) => ({ ...entry }));
  }
  return [];
};

export const clearCodexResetCreditAuditEntriesForTests = (): void => {
  inMemoryAuditEntries.length = 0;
  const storage = getSessionStorageSafe();
  if (!storage) return;
  try {
    storage.removeItem(AUDIT_STORAGE_KEY);
  } catch {
    // Ignore storage cleanup errors.
  }
};
