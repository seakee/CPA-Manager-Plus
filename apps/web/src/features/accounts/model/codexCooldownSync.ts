import type { QuotaCooldownInfo, UsageHeaderSnapshot } from '@/services/api';
import type { AuthFileItem, CodexQuotaState } from '@/types';
import {
  getAuthFileCredentialStatusCodes,
  isObservedCodexAuthenticationError,
} from '@/features/authFiles/model/credentialStatus';
import {
  normalizeCodexMemberSnapshot,
  readAuthFileStatusCodexMemberInvalid,
  resolveCredentialIdentity,
} from '@/utils/authFileCredentialIdentity';
import { normalizeAuthIndex } from '@/utils/authIndex';
import {
  getHeaderSnapshotErrorCode,
  getHeaderSnapshotErrorKind,
} from '@/utils/usageHeaderSnapshots';
import { isKnownHealthyCodexQuota } from './accountCredentialEvidence';
import {
  classifyAccountObservedDiagnosticEvidence,
  classifyAccountQuotaRefreshEvidence,
  classifyAccountRequestEvidence,
  isAccountInspectionAuthenticationFailure,
  orderAccountRequestEvidence,
  type AccountRequestEvidenceInput,
} from './accountHealthEvidence';
import type { AccountRow } from './accountRows';

export const CODEX_COOLDOWN_OWNER = 'cpamp_usage_429';
const NON_FAILURE_GATEWAY_STATES = new Set([
  '',
  'active',
  'available',
  'enabled',
  'healthy',
  'ok',
  'disabled',
]);

export const canReconcileCodexCooldownFromQuota = (
  quota: CodexQuotaState,
  mainRateLimitHealthy: boolean | undefined
): boolean => mainRateLimitHealthy === true && isKnownHealthyCodexQuota(quota);

export const hasBlockingCodexCooldownDiagnostics = (
  row: AccountRow,
  requests?: AccountRequestEvidenceInput,
  header?: UsageHeaderSnapshot,
  refreshStartedAtMs?: number
): boolean => {
  const latest = orderAccountRequestEvidence(requests)[0];
  const kind = latest ? classifyAccountRequestEvidence(latest) : null;
  const headerErrorKind = getHeaderSnapshotErrorKind(header);
  const headerErrorCode = getHeaderSnapshotErrorCode(header);
  const hasNewQuotaFailure =
    refreshStartedAtMs !== undefined &&
    ((latest?.failed === true && latest.timestamp_ms >= refreshStartedAtMs && kind === 'quota') ||
      (header !== undefined &&
        header.timestamp_ms >= refreshStartedAtMs &&
        classifyAccountRequestEvidence({
          timestamp_ms: header.timestamp_ms,
          failed: true,
          header_error_kind: headerErrorKind,
          header_error_code: headerErrorCode,
        }) === 'quota') ||
      (row.inspection !== null &&
        row.inspection.createdAtMs >= refreshStartedAtMs &&
        (row.inspection.isQuota === true || row.inspection.statusCode === 429)));
  return (
    row.inspection?.statusCode === 403 ||
    isAccountInspectionAuthenticationFailure(row) ||
    row.quota.errorStatus === 403 ||
    classifyAccountQuotaRefreshEvidence(row) === 'credential_failure' ||
    classifyAccountObservedDiagnosticEvidence(row) === 'credential_failure' ||
    (latest?.failed === true &&
      (latest.fail_status_code === 403 || kind === 'credential_failure')) ||
    isObservedCodexAuthenticationError(headerErrorKind, headerErrorCode) ||
    hasNewQuotaFailure
  );
};

export const readCodexGatewayCooldown = (file: AuthFileItem) => {
  const status = String(file.status ?? '')
    .trim()
    .toLowerCase();
  const message = String(file.statusMessage ?? file['status_message'] ?? '')
    .trim()
    .toLowerCase();
  const codes = getAuthFileCredentialStatusCodes(file);
  const statusText = `${status} ${message}`;
  const textCode =
    /^([45]\d\d)\b|\b(?:http(?: status)?[ :]+|status(?:_code)?[" :]+)([45]\d\d)\b/.exec(message);
  const textStatus = textCode ? Number(textCode[1] ?? textCode[2]) : null;
  const classify = (summary: string) =>
    classifyAccountRequestEvidence({
      failed: true,
      timestamp_ms: 0,
      fail_status_code: codes.find((code) => code >= 400) ?? textStatus,
      fail_summary: summary,
    });
  const quota = file.quota_exceeded === true || classify(statusText) === 'quota';
  const blocked =
    [...codes, textStatus ?? 0].some((code) => code >= 400 && code !== 402 && code !== 429) ||
    /\b(?:401|403|forbidden)\b|\bmanually[_ -]disabled\b/.test(statusText) ||
    isObservedCodexAuthenticationError(status, message) ||
    (message !== '' && !NON_FAILURE_GATEWAY_STATES.has(message) && classify(message) !== 'quota') ||
    (!quota && (file.unavailable === true || !NON_FAILURE_GATEWAY_STATES.has(status)));
  return { quota, blocked, status, message, codes };
};

export const getCodexCooldownTarget = (
  file: AuthFileItem,
  cooldowns: Iterable<QuotaCooldownInfo>
) => {
  const identity = resolveCredentialIdentity(file);
  if (
    identity.provider !== 'codex' ||
    !identity.authIndex ||
    readAuthFileStatusCodexMemberInvalid(file) ||
    file.runtimeOnly === true ||
    file.runtimeOnly === 'true' ||
    file.runtime_only === true
  ) {
    return null;
  }
  const matching = Array.from(cooldowns).filter(
    (cooldown) =>
      cooldown.owner === CODEX_COOLDOWN_OWNER &&
      cooldown.provider === 'codex' &&
      cooldown.authFileName === file.name &&
      normalizeAuthIndex(cooldown.authIndex) === identity.authIndex
  );
  if (matching.length > 1) return null;
  const manager = matching[0] ?? null;
  const managerMember = normalizeCodexMemberSnapshot(manager?.accountSnapshot);
  // A reused locator is not ownership evidence when both sides name different members.
  if (identity.accountSnapshot && managerMember && identity.accountSnapshot !== managerMember) {
    return null;
  }
  const gateway = readCodexGatewayCooldown(file);
  if (gateway.blocked || (file.disabled === true && !manager) || (!gateway.quota && !manager)) {
    return null;
  }
  return {
    authIndex: identity.authIndex,
    gateway: gateway.quota,
    manager,
    credentialSignature: JSON.stringify([identity, file.disabled === true]),
    gatewaySignature: JSON.stringify([
      file.unavailable === true,
      gateway,
      file.next_retry_after ?? file.nextRetryAfter,
      file.updated_at ?? file.updatedAt,
    ]),
  };
};

export type CodexCooldownTarget = NonNullable<ReturnType<typeof getCodexCooldownTarget>>;

const getRecordVersion = (record: QuotaCooldownInfo | null) =>
  record &&
  JSON.stringify([
    record.authFileName,
    record.authIndex,
    record.provider,
    record.owner,
    normalizeCodexMemberSnapshot(record.accountSnapshot),
    record.createdAtMs,
    record.disabledAtMs,
    record.recoverAtMs,
  ]);

export const matchesCodexCooldownTarget = (
  expected: CodexCooldownTarget,
  current: CodexCooldownTarget | null,
  gatewayWasReset = false
): boolean =>
  Boolean(
    current &&
    current.credentialSignature === expected.credentialSignature &&
    getRecordVersion(current.manager) === getRecordVersion(expected.manager) &&
    ((gatewayWasReset && !current.gateway) ||
      current.gatewaySignature === expected.gatewaySignature)
  );

export async function reconcileCodexCooldown({
  target,
  isCurrent,
  readInventory,
  readCooldowns,
  resetGateway,
  recoverManager,
}: {
  target: CodexCooldownTarget;
  isCurrent: () => boolean;
  readInventory: () => Promise<AuthFileItem[]>;
  readCooldowns: () => Promise<QuotaCooldownInfo[]>;
  resetGateway: (authIndex: string) => Promise<boolean>;
  recoverManager: (record: QuotaCooldownInfo, authIndex: string) => Promise<boolean>;
}): Promise<'synced' | 'stale' | 'failed'> {
  const verified = async (gatewayWasReset = false) => {
    const [files, records] = await Promise.all([readInventory(), readCooldowns()]);
    if (!isCurrent()) return false;
    const matches = files.filter(
      (file) => resolveCredentialIdentity(file).authIndex === target.authIndex
    );
    return (
      matches.length === 1 &&
      matchesCodexCooldownTarget(
        target,
        getCodexCooldownTarget(matches[0], records),
        gatewayWasReset
      )
    );
  };

  try {
    // The endpoints operate on the current locator. Recheck the target before
    // each write: a newer retry deadline/Manager record or changed identity wins.
    if (!isCurrent() || !(await verified()) || !isCurrent()) return 'stale';
    if (target.gateway && !(await resetGateway(target.authIndex))) return 'failed';
    if (target.manager) {
      if (!isCurrent() || (target.gateway && !(await verified(true))) || !isCurrent())
        return 'stale';
      if (!(await recoverManager(target.manager, target.authIndex))) return 'failed';
    }
    return isCurrent() ? 'synced' : 'stale';
  } catch {
    return isCurrent() ? 'failed' : 'stale';
  }
}
