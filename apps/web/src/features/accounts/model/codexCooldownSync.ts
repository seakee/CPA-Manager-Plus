import type { QuotaCooldownInfo, UsageHeaderSnapshot } from '@/services/api';
import type { AuthFileItem, CodexQuotaState } from '@/types';
import {
  getAuthFileCredentialStatusCodes,
  isObservedCodexAuthenticationError,
} from '@/features/authFiles/model/credentialStatus';
import {
  normalizeCodexMemberSnapshot,
  readAuthFileStatusAccountIdInvalid,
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
    // Successful live usage supersedes historical diagnostics, but not failures
    // observed during the refresh or explicit failure in the live inventory.
    (row.inspection !== null &&
      row.inspection.createdAtMs >= (refreshStartedAtMs ?? 0) &&
      (row.inspection.statusCode === 403 || isAccountInspectionAuthenticationFailure(row))) ||
    ((row.quota.failedAtMs ?? row.quota.fetchedAtMs ?? 0) >= (refreshStartedAtMs ?? 0) &&
      (row.quota.errorStatus === 403 ||
        classifyAccountQuotaRefreshEvidence(row) === 'credential_failure')) ||
    ((row.quota.observedAtMs ?? 0) >= (refreshStartedAtMs ?? 0) &&
      classifyAccountObservedDiagnosticEvidence(row) === 'credential_failure') ||
    (latest?.failed === true &&
      latest.timestamp_ms >= (refreshStartedAtMs ?? 0) &&
      (latest.fail_status_code === 403 || kind === 'credential_failure')) ||
    (header !== undefined &&
      header.timestamp_ms >= (refreshStartedAtMs ?? 0) &&
      isObservedCodexAuthenticationError(headerErrorKind, headerErrorCode)) ||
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

export const classifyCodexCooldownIdentity = (
  credential: AuthFileItem,
  record: QuotaCooldownInfo | null
): 'missing' | 'conflicting' | 'matching' => {
  const locators = [credential.authIndex, credential.auth_index, credential['auth-index']]
    .map(normalizeAuthIndex)
    .filter((value) => value !== null);
  if (
    new Set(locators).size > 1 ||
    readAuthFileStatusAccountIdInvalid(credential) ||
    readAuthFileStatusCodexMemberInvalid(credential) ||
    record?.identityConflict
  ) {
    return 'conflicting';
  }
  const identity = resolveCredentialIdentity(credential);
  const accountId = record?.accountId;
  const member = normalizeCodexMemberSnapshot(record?.accountSnapshot);
  if (
    (accountId && identity.accountId && accountId !== identity.accountId) ||
    (member && identity.accountSnapshot && member !== identity.accountSnapshot)
  )
    return 'conflicting';
  if (
    (accountId && !identity.accountId) ||
    (member && !identity.accountSnapshot) ||
    (!identity.accountId && !identity.accountSnapshot)
  )
    return 'missing';
  return 'matching';
};

export const getCodexCooldownTarget = (
  file: AuthFileItem,
  cooldowns: Iterable<QuotaCooldownInfo>
) => {
  const identity = resolveCredentialIdentity(file);
  if (
    identity.provider !== 'codex' ||
    !identity.authIndex ||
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
  // Locators select a candidate; strong identity evidence decides whether it
  // can be used. Conflicting evidence never falls back to filename/auth_index.
  if (
    manager?.earlyRecoveryBlocked ||
    classifyCodexCooldownIdentity(file, manager) !== 'matching'
  ) {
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
    accountId: identity.accountId,
    accountSnapshot: identity.accountSnapshot,
    credentialSignature: JSON.stringify([
      identity,
      file.disabled === true,
      file.modified,
      file.lastRefresh ?? file.last_refresh,
    ]),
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
    record.id,
    record.updatedAtMs,
    record.accountId,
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

export const hasCodexCooldownGeneration = (
  record: QuotaCooldownInfo
): record is QuotaCooldownInfo & { id: number; updatedAtMs: number } =>
  Number.isSafeInteger(record.id) &&
  (record.id ?? 0) > 0 &&
  Number.isSafeInteger(record.updatedAtMs) &&
  (record.updatedAtMs ?? 0) > 0;

type CooldownSideOutcome = 'not_attempted' | 'succeeded' | 'failed' | 'stale';

export type CodexCooldownOutcome = {
  status: 'complete_success' | 'partial_success' | 'failed' | 'stale_cancelled';
  gateway: CooldownSideOutcome;
  manager: CooldownSideOutcome;
};

export function codexCooldownOutcome(
  status: CodexCooldownOutcome['status'],
  gateway: CooldownSideOutcome = 'not_attempted',
  manager: CooldownSideOutcome = 'not_attempted'
): CodexCooldownOutcome {
  return { status, gateway, manager };
}

export const shouldReloadAfterCooldown = ({ gateway, manager }: CodexCooldownOutcome): boolean =>
  // A lost reply or failed post-write verification can leave the server changed.
  gateway !== 'not_attempted' || manager !== 'not_attempted';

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
  recoverManager: (
    record: QuotaCooldownInfo & { id: number; updatedAtMs: number }
  ) => Promise<boolean>;
}): Promise<CodexCooldownOutcome> {
  const verified = async (gatewayWasReset = false) => {
    const [files, records] = await Promise.all([readInventory(), readCooldowns()]);
    if (!isCurrent()) return false;
    const matches = files.filter(
      (file) => resolveCredentialIdentity(file).authIndex === target.authIndex
    );
    // A workspace id is shared by its members. When the live inventory has
    // sibling credentials, require the selected member as well as its locator.
    if (
      target.accountId &&
      !target.accountSnapshot &&
      files.some((file) => {
        if (file === matches[0]) return false;
        const identity = resolveCredentialIdentity(file);
        return identity.provider === 'codex' && identity.accountId === target.accountId;
      })
    )
      return false;
    return (
      matches.length === 1 &&
      matchesCodexCooldownTarget(
        target,
        getCodexCooldownTarget(matches[0], records),
        gatewayWasReset
      )
    );
  };

  let gateway: CooldownSideOutcome = 'not_attempted';
  let manager: CooldownSideOutcome = 'not_attempted';
  const finish = (status: CodexCooldownOutcome['status']) =>
    codexCooldownOutcome(
      status !== 'complete_success' && (gateway === 'succeeded' || manager === 'succeeded')
        ? 'partial_success'
        : status,
      gateway,
      manager
    );
  try {
    if (target.manager && !hasCodexCooldownGeneration(target.manager))
      return finish('stale_cancelled');
    if (!isCurrent() || !(await verified()) || !isCurrent()) return finish('stale_cancelled');
    if (target.gateway) {
      // CPA /reset-quota accepts only auth_index. Re-reading immediately before
      // dispatch narrows but cannot close the CPA-side check/write race.
      gateway = 'failed';
      if (!(await resetGateway(target.authIndex))) return finish('failed');
      gateway = 'succeeded';
    }
    if (target.manager && hasCodexCooldownGeneration(target.manager)) {
      if (!isCurrent() || (target.gateway && !(await verified(true))) || !isCurrent()) {
        return finish('stale_cancelled');
      }
      manager = 'failed';
      if (!(await recoverManager(target.manager))) {
        manager = 'stale';
        return finish('stale_cancelled');
      }
      manager = 'succeeded';
    }
    // All requested writes actually completed, even if the page subsequently
    // moved on. Only the caller may decide whether to publish or reload.
    return finish('complete_success');
  } catch {
    return finish(isCurrent() ? 'failed' : 'stale_cancelled');
  }
}
