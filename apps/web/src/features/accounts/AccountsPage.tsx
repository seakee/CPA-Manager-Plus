import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type {
  KeyboardEvent,
  MouseEvent as ReactMouseEvent,
  ReactNode,
  SetStateAction,
} from 'react';
import { createPortal } from 'react-dom';
import { useLocation, useNavigate, type BlockerFunction } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { Button } from '@/components/ui/Button';
import { Drawer } from '@/components/ui/Drawer';
import { DropdownMenu, type DropdownMenuItem } from '@/components/ui/DropdownMenu';
import { EmptyState } from '@/components/ui/EmptyState';
import { Input } from '@/components/ui/Input';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { Modal } from '@/components/ui/Modal';
import { Select } from '@/components/ui/Select';
import { SegmentedTabs, type SegmentedTabItem } from '@/components/ui/SegmentedTabs';
import { ToggleSwitch } from '@/components/ui/ToggleSwitch';
import {
  IconCheck,
  IconBinary,
  IconDollarSign,
  IconSend,
  IconChartLine,
  IconArrowDownWideNarrow,
  IconArrowUpNarrowWide,
  IconCopy,
  IconDownload,
  IconEye,
  IconEyeOff,
  IconFileText,
  IconKey,
  IconMoreVertical,
  IconModelCluster,
  IconPlus,
  IconPin,
  IconRefreshCw,
  IconRotateCcw,
  IconSearch,
  IconSettings,
  IconShield,
  IconSlidersHorizontal,
  IconTrash2,
  IconTrendingUp,
  IconX,
} from '@/components/ui/icons';
import {
  ANTIGRAVITY_CONFIG,
  CLAUDE_CONFIG,
  CODEX_CONFIG,
  CODEX_SUMMARY_CONFIG,
  DEVIN_CONFIG,
  KIMI_CONFIG,
  META_CONFIG,
  XAI_CONFIG,
  buildObservedCodexQuotaState,
  buildQuotaFailureState,
  refreshQuotaWithConfig,
  type QuotaConfig,
  type QuotaRefreshResult,
  type QuotaSetter,
} from '@/components/quota';
import {
  getScopedQuotaState,
} from '@/components/quota/quotaConfigs';
import { useHeaderRefresh } from '@/hooks/useHeaderRefresh';
import { useInterval } from '@/hooks/useInterval';
import { usePanelFeatureAvailability } from '@/hooks/usePanelFeatureAvailability';
import { useUnsavedChangesGuard } from '@/hooks/useUnsavedChangesGuard';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { getAuthFileIcon, isQuotaRefreshSupportedProvider } from '@/features/authFiles/constants';
import {
  useAuthFilesData,
  type AuthFilesCredentialMutation,
} from '@/features/authFiles/hooks/useAuthFilesData';
import { useAuthFilesOauth } from '@/features/authFiles/hooks/useAuthFilesOauth';
import { useAuthFilesModels } from '@/features/authFiles/hooks/useAuthFilesModels';
import { useAuthFileConfigurationEditor } from '@/features/authFiles/hooks/useAuthFileConfigurationEditor';
import {
  createCredentialInspectionSnapshotScopeKey,
  useCredentialInspectionSnapshot,
} from '@/features/accounts/hooks/useCredentialInspectionSnapshot';
import { useAccountsWorkspaceRefresh } from '@/features/accounts/hooks/useAccountsWorkspaceRefresh';
import { useHeaderSnapshotsLoader } from '@/features/monitoring/hooks/useHeaderSnapshotsLoader';
import { PaginationControls } from '@/features/monitoring/components/MonitoringShared';
import { CredentialHealthInspectionWorkspace } from '@/features/monitoring/components/CredentialHealthInspectionWorkspace';
import { AuthJsonPasteModal } from '@/features/authFiles/components/AuthJsonPasteModal';
import { OAuthExcludedCard } from '@/features/authFiles/components/OAuthExcludedCard';
import {
  OAuthExcludedEditorModal,
  OAuthModelAliasEditorModal,
} from '@/features/authFiles/components/OAuthEditorModals';
import { OAuthModelAliasCard } from '@/features/authFiles/components/OAuthModelAliasCard';
import { CodexReauthDialog } from '@/features/oauth/CodexReauthDialog';
import {
  CodexReauthReconciliationError,
  createCodexReauthTargetFromAuthFile,
  type CodexReauthTarget,
} from '@/features/oauth/codexReauthModel';
import { runCredentialVisibilityRetry } from '@/features/accounts/model/accountCredentialVisibilityRetry';
import {
  ACCOUNT_CODEX_STATUS_FILTERS,
  buildAccountInspectionBySelectionKey,
  buildAccountMetrics,
  buildAccountRows,
  filterSuppressedAccountInspectionResults,
  findAccountRowForInspectionTarget,
  filterAccountRows,
  getHandledAccountInspectionResultKeys,
  getPlanOptionLabel,
  getPlanOptionValue,
  getPlanOptions,
  getProviderOptions,
  isAccountCodexStatusFilter,
  normalizeAccountProvider,
  readAuthFileCredentialRefreshAtMs,
  readAuthFileUpdatedAtMs,
  sortAccountRows,
  type AccountQuotaBand,
  type AccountRow,
  type AccountRowSort,
  type AccountStatusFilter,
} from '@/features/accounts/model/accountRows';
import {
  buildInspectionCodexQuotaState,
  getEffectiveAccountInspectionAction,
  getAccountCredentialEvidenceCutoffs,
  getCodexQuotaEvidenceAtMs,
  isEvidenceOlderThan,
  isKnownHealthyCodexQuota,
  mergeConfirmedReauthCodexQuotaStates,
  reconcileCodexQuotaEvidence,
  stripSupersededAccountInspectionStatus,
  type AccountCredentialEvidenceBoundary,
} from '@/features/accounts/model/accountCredentialEvidence';
import {
  loadAccountCredentialEvidenceBoundaryState,
  saveAccountCredentialEvidenceBoundaryState,
} from '@/features/accounts/model/accountCredentialEvidenceStorage';
import {
  acknowledgeAccountCredentialMutationMarkers,
  createAccountCredentialMutationBaseline,
  hasAccountCredentialMutationEvidence,
  listAccountCredentialMutationMarkers,
  resolveAccountCredentialMutationFiles,
  type AccountCredentialMutationMarker,
} from '@/features/accounts/model/accountCredentialMutationMarker';
import {
  acknowledgePendingAccountDirectReauths,
  createAccountDirectReauthBaseline,
  listPendingAccountDirectReauths,
  reconcileAccountDirectReauth,
  recordPendingAccountDirectReauth,
  type AccountDirectReauthBaseline,
  type AccountDirectReauthReconciliation,
  type PendingAccountDirectReauth,
} from '@/features/accounts/model/accountDirectReauth';
import { buildAccountRecommendations } from '@/features/accounts/model/quotaRecommendations';
import {
  buildAccountListItem,
  buildRecommendationBySelectionKey,
  type AccountListHealthStatusKey,
} from '@/features/accounts/model/accountListPresentation';
import {
  buildAccountHistoryByRowKey,
  buildAccountHistoryTargetBatches,
  buildAccountHistoryTargetEntries,
  retainAccountHistoryRowKeys,
  type AccountHistoryTargetEntry,
} from '@/features/accounts/model/accountHistoryRows';
import { mapWithConcurrency } from '@/features/accounts/model/asyncPool';
import {
  buildAccountWindowUsageByKey,
  buildAccountWindowUsageTargetEntries,
  filterAccountWindowUsageByTargetRanges,
} from '@/features/accounts/model/accountWindowUsageRows';
import {
  buildAccountQuotaDisplayWindows,
  type AccountQuotaDisplayWindow,
} from '@/features/accounts/model/accountQuotaDisplayWindows';
import {
  buildAccountQuotaWindowDefinitions,
  type AccountQuotaWindowDefinition,
} from '@/features/accounts/model/accountQuotaWindowDefinitions';
import { ProviderStatusBar } from '@/components/providers/ProviderStatusBar';
import { statusBarDataFromRecentRequests } from '@/utils/recentRequests';
import {
  buildAccountQuotaSnapshotQueryAccounts,
  buildAccountQuotaSnapshotWriteEntries,
  mergeCodexResetCreditsFromQuotaSnapshots,
  mergeAccountQuotaSnapshotWindows,
} from '@/features/accounts/model/accountQuotaSnapshots';
import {
  ACCOUNT_OVERVIEW_ACTIVITY_RANGE_MS,
  buildAccountDetailViewModel,
  buildOverviewRecentStatus,
} from '@/features/accounts/model/accountDetailViewModel';
import {
  ACCOUNT_SORT_DEFAULT_DIRECTIONS,
  ACCOUNT_SORT_FIELD_OPTIONS,
  DETAIL_EVENTS_LIMIT,
  DETAIL_EVENTS_RANGE_MS,
  PAGE_SIZE_OPTIONS,
  formatHistoryNumber,
  formatHistorySuccessRate,
  getAccountHistoryTitle,
  formatPercent,
  formatQuotaRemainingPercentDisplay,
  formatQuotaRemainingPercentParts,
  formatQuotaResetDisplay,
  formatQuotaResetRelative,
  formatQuotaResetTimestamp,
  formatQuotaResetTooltipParams,
  getAccountQuotaLifecycleBarOverride,
  getAccountSortFieldOption,
  getProviderLabel,
  getQuotaResetRemainingDuration,
  getQuotaWindowReadableLabel,
  parsePriorityValue,
  resolveWindowDurationSeconds,
  selectAccountQuotaMainListWindows,
  toAuthFileCodexInspectionSnapshot,
  type AccountSortFieldValue,
  type AccountQuotaLifecycleBarOverride,
  type AccountsView,
  type DetailTab,
} from '@/features/accounts/model/accountsPagePresentation';
import {
  buildAccountSubscriptionPresentation,
  resolveAccountListSubscriptionQuota,
} from '@/features/accounts/model/accountSubscriptionPresentation';
import { resolveAccountQuotaWindowUsageAndForecast } from '@/features/accounts/model/accountQuotaWindowUsagePresentation';
import { formatCompactNumber, formatCompactUsd, formatUsd } from '@/utils/usage';
import { resolveCredentialIdentity } from '@/utils/authFileCredentialIdentity';
import {
  getAuthFileCodexInspectionKeyForFile,
  getAuthFileCodexInspectionKeyForIdentity,
  getAuthFileNameFromSelectionKey,
  getAuthFileCodexStatus,
  getAuthFilePatchTarget,
  getAuthFileSelectionKey,
  getAuthFileCredentialStatusCodes,
  getAuthFileScopedCodexQuota,
  getFreshAuthFileCodexStatusSources,
  hasPartialSharedAuthFileSelection,
  sanitizeSupersededAuthQuotaState,
  sanitizeSupersededAuthHeaderSnapshot,
  isObservedCodexAuthenticationError,
} from '@/features/authFiles/model/credentialStatus';
import {
  buildUsageValueRowFromMonitoringSummary,
  buildUsageValueRowsFromRecent,
  type UsageValueRow,
} from '@/features/accounts/model/usageValueRows';
import {
  buildOAuthRulePreviewRows,
  getOAuthRulePreviewProviders,
  partitionOAuthRulePreviewRows,
} from '@/features/accounts/model/oauthRulePreview';
import { resolveAccountReauthAction } from '@/features/accounts/model/accountReauth';
import {
  beginAccountOAuthReauthSession,
  buildAccountOAuthReauthPath,
  readCompletedAccountReauthResultKeys,
  recordCompletedAccountReauthSession,
} from '@/features/accounts/model/accountReauthSession';
import { beginAccountQuotaRequest } from '@/features/accounts/model/accountQuotaRequestGate';
import {
  CODEX_COOLDOWN_OWNER,
  canReconcileCodexCooldownFromQuota,
  classifyCodexCooldownIdentity,
  codexCooldownOutcome,
  getCodexCooldownTarget,
  hasBlockingCodexCooldownDiagnostics,
  hasCodexCooldownGeneration,
  readCodexGatewayCooldown,
  reconcileCodexCooldown,
  shouldReloadAfterCooldown,
  type CodexCooldownTarget,
} from '@/features/accounts/model/codexCooldownSync';
import {
  buildAccountOperationalItemsByRowKey,
  getAccountOperationalItemIdentityKey,
} from '@/features/accounts/model/accountOperationalScope';
import {
  getAccountRequestCredentialEvidence,
  isAccountInspectionStatusEvidenceCurrent,
  isAccountRequestCredentialEvidenceCurrent,
  resolveAccountAuthenticationProblemEvidence,
  resolveAccountRequestHealthEvidence,
  type AccountRequestEvidenceInput,
} from '@/features/accounts/model/accountHealthEvidence';
import {
  applyAccountPinnedOrder,
  readAccountPinnedKeys,
  toggleAccountPinnedKey,
  writeAccountPinnedKeys,
} from '@/features/accounts/model/accountPinnedRows';
import {
  DEFAULT_ACCOUNTS_WORKSPACE_UI_STATE,
  readAccountsWorkspaceUiState,
  writeAccountsWorkspaceUiState,
  type AccountOperationalFilter,
  type AccountsLayoutMode,
  type AccountsWorkspaceUiState,
} from '@/features/accounts/model/accountsWorkspaceUiState';
import {
  readAccountsWorkspaceUrlState,
  writeAccountsWorkspaceUrlSearch,
} from '@/features/accounts/model/accountsWorkspaceUrlState';
import {
  AccountConfigurationTab,
  AccountDiagnosticsTab,
  AccountLatestRequest,
  AccountMetricsGrid,
  AccountModelsTab,
  AccountOverviewTab,
  AccountProviderTabs,
  AccountQuotaTab,
  AccountsBatchDeletePreview,
} from '@/features/accounts/components';
import {
  accountQuotaSnapshotApi,
  authFilesApi,
  consumeCodexRateLimitResetCredit,
  createCodexRedeemRequestId,
  monitoringAnalyticsApi,
  usageServiceApi,
  type AccountActionCandidate,
  type AccountQuotaSnapshotObservationInput,
  type AccountQuotaSnapshotWriteEntry,
  type AccountQuotaSnapshotWindow,
  type ConsumeCodexResetCreditResult,
  type MonitoringAnalyticsAccountStatRow,
  type MonitoringAnalyticsEventRow,
  type MonitoringAnalyticsRecentFailure,
  type MonitoringAnalyticsSummary,
  type MonitoringAccountHistoryItem,
  type MonitoringAccountWindowUsageItem,
  type QuotaCooldownInfo,
  type UsageHeaderSnapshot,
  type UsageHeaderSnapshotsResponse,
} from '@/services/api';
import type {
  AuthFileItem,
  CodexConsumableResetCredit,
  CodexQuotaState,
  CodexResetUnknownReconciliationResult,
  DevinQuotaData,
  DevinQuotaState,
  MetaQuotaData,
  MetaQuotaState,
  XaiQuotaState,
} from '@/types';
import {
  acquireCodexResetCreditLocks,
  buildCodexResetCreditAutoFetchSignature,
  buildCodexResetCreditLockKey,
  buildCodexResetCreditLockKeys,
  clearCodexResetPendingIntent,
  createCodexResetTransactionId,
  fetchCodexResetCredits,
  formatCodexResetCreditShortId,
  getCodexResetPendingIntent,
  hasCodexResetPendingIntentForCredential,
  isCodexChatgptAccountIdInvalid,
  isCodexResetCreditLocked,
  isTerminalCodexResetReconciliationStatus,
  mergeCodexResetCreditsEvidence,
  reconcileCodexResetUnknownOutcome,
  recordCodexResetCreditAudit,
  recordCodexResetPendingIntent,
  resolveCodexChatgptAccountId,
  resolveCodexResetCreditsCountEvidenceAtMs,
  resolveCodexResetCreditsDetailEvidenceAtMs,
  resolveCodexResetCreditsObservationCount,
  selectCodexResetCreditForConsumption,
  shouldAutoFetchCodexResetCreditDetails,
  updateCodexResetPendingIntent,
  type CodexResetCreditLockHandle,
  type CodexResetCreditsData,
  type CodexResetCreditsMergeInput,
  type CodexResetObservedCreditStatus,
  type CodexResetPendingIntent,
} from '@/utils/quota';
import type { AuthJsonInputType } from '@/features/authFiles/sessionAuthConverter';
import {
  maskQuotaAccountText,
  type QuotaAccountDisplayMode,
} from '@/components/quota/quotaDisplay';
import {
  captureQuotaCacheGeneration,
  commitIfQuotaCacheCurrent,
  publishAccountCredentialMutationRevision,
  useAuthStore,
  useNotificationStore,
  useQuotaStore,
  useThemeStore,
} from '@/stores';
import { useUsageHeaderSnapshotStore } from '@/stores/useUsageHeaderSnapshotStore';
import { normalizeAuthIndex } from '@/utils/authIndex';
import { copyToClipboard } from '@/utils/clipboard';
import {
  buildUsageHeaderSnapshotLookup,
  getHeaderSnapshotErrorCode,
  getHeaderSnapshotErrorKind,
  getHeaderSnapshotQuotaMetadata,
  getHighConfidenceUsageHeaderSnapshotForAuthFile,
  hasUsageHeaderQuotaSignal,
  isUsageHeaderQuotaSnapshotExpired,
} from '@/utils/usageHeaderSnapshots';
import { isCodexImageQuotaLimit } from '@/utils/quota/codexQuota';
import {
  buildQuotaCredentialIdentity,
  getCredentialScopedQuotaState,
  getQuotaCredentialStoreKey,
} from '@/utils/quota/credentialScope';
import {
  buildProviderCredentialTaskPlan,
  runProviderCredentialTaskPlan,
} from '@/utils/quota/providerRefreshScheduler';
import { createCodexInspectionConnectionFingerprint } from '@/features/monitoring/codexInspection';
import type {
  CredentialHealthInspectionMode,
  CredentialInspectionSnapshot,
  CredentialInspectionTarget,
} from '@/features/monitoring/model/credentialInspectionSnapshot';
import { getServerCredentialMutationSyncKey } from '@/features/monitoring/model/credentialInspectionSnapshot';
import styles from './AccountsPage.module.scss';

const renderAccountDetailTrigger = ({
  isSelectionMode,
  className,
  title,
  ariaLabel,
  kind,
  onOpen,
  children,
}: {
  isSelectionMode: boolean;
  className: string;
  title: string;
  ariaLabel: string;
  kind: 'history' | 'quota';
  onOpen: () => void;
  children: ReactNode;
}) =>
  isSelectionMode ? (
    <div className={className} title={title} data-account-detail-region={kind}>
      {children}
    </div>
  ) : (
    <button
      type="button"
      className={`${className} ${styles.accountCardDetailTrigger}`}
      title={title}
      aria-label={ariaLabel}
      data-account-detail-region={kind}
      data-account-detail-trigger={kind}
      onClick={(event) => {
        event.stopPropagation();
        onOpen();
      }}
    >
      {children}
    </button>
  );

const MAX_CONCURRENT_QUOTA_REFRESHES_PER_PROVIDER = 1;
const MAX_CONCURRENT_QUOTA_REFRESH_PROVIDERS = 3;
const MAX_CONCURRENT_ACCOUNT_HISTORY_REQUESTS = 2;
const PASSIVE_ACCOUNTS_EVIDENCE_REFRESH_MS = 60_000;
const CREDENTIAL_EVIDENCE_UNIQUE_FILE_NAME_BOUNDARY_PREFIX = 'unique-file-name\u0000';
const CREDENTIAL_EVIDENCE_SOURCE_FILE_BOUNDARY_PREFIX = 'source-file\u0000';
const CREDENTIAL_EVIDENCE_PROVIDER_BOUNDARY_PREFIX = 'provider\u0000';
const ANTIGRAVITY_MULTI_WINDOW_PLAN_TYPES = new Set(['pro', 'ultra', 'ultra-lite']);
const ANTIGRAVITY_MAIN_LIST_QUOTA_WINDOW_LIMIT = 5;

type AccountQuotaRefreshMode = 'summary' | 'detail';

const getAccountQuotaRefreshKey = (row: AccountRow): string =>
  `${row.provider}:${getQuotaCredentialStoreKey(row.raw)}`;

const getMainListQuotaWindowLimit = (
  layoutMode: AccountsLayoutMode,
  row: AccountRow
): number => {
  if (row.provider === ANTIGRAVITY_CONFIG.type) {
    if (layoutMode === 'table') return ANTIGRAVITY_MAIN_LIST_QUOTA_WINDOW_LIMIT;
    return ANTIGRAVITY_MULTI_WINDOW_PLAN_TYPES.has(row.canonicalPlanType ?? '')
      ? ANTIGRAVITY_MAIN_LIST_QUOTA_WINDOW_LIMIT
      : 2;
  }
  return layoutMode === 'table' ? 4 : 2;
};

const getCardQuotaWindowGroups = (
  row: AccountRow,
  windows: AccountQuotaDisplayWindow[]
): Array<{ key: string; windows: AccountQuotaDisplayWindow[] }> => {
  if (row.provider !== ANTIGRAVITY_CONFIG.type) return [{ key: 'all', windows }];

  const grouped = new Map<string, AccountQuotaDisplayWindow[]>();
  windows.forEach((window) => {
    const key = window.groupLabel?.trim() || window.modelScope?.key || window.key;
    const group = grouped.get(key) ?? [];
    group.push(window);
    grouped.set(key, group);
  });

  return [...grouped.entries()].map(([key, groupWindows]) => ({
    key,
    windows: groupWindows
      .map((window, index) => ({ window, index }))
      .sort((left, right) => {
        const durationDiff =
          resolveWindowDurationSeconds(left.window) - resolveWindowDurationSeconds(right.window);
        return durationDiff !== 0 ? durationDiff : left.index - right.index;
      })
      .map(({ window }) => window),
  }));
};

type AccountQuotaRefreshOutcome =
  | { status: 'success'; rateLimited?: boolean; cooldownSyncFailed?: boolean }
  | { status: 'error'; error: string; errorStatus?: number }
  | { status: 'skipped'; reason: 'provider_rate_limit' }
  | { status: 'ignored' };

type AccountHistoryLoadOutcome = { status: 'success' } | { status: 'error'; error: string };

type CodexResetCreditRequestEntry = {
  promise: Promise<CodexResetCreditsData | null>;
  isCurrent: () => boolean;
  quotaGenerationAtStart: number;
};

const toAccountQuotaRefreshOutcome = <TState, TData>(
  result: QuotaRefreshResult<TState, TData> | null
): AccountQuotaRefreshOutcome => {
  if (!result) return { status: 'ignored' };
  if (result.status === 'success') {
    const rawData = typeof result.data === 'object' && result.data !== null
      ? (result.data as Record<string, unknown>)
      : null;
    const isRateLimited =
      Boolean(rawData?.rateLimited) ||
      Boolean((rawData?.billingSummary as Record<string, unknown> | undefined)?.rateLimited);
    return {
      status: 'success',
      ...(isRateLimited ? { rateLimited: true } : {}),
    };
  }
  return { status: 'error', error: result.error, errorStatus: result.errorStatus };
};

interface CodexCredentialEvidenceInvalidation {
  file: AuthFileItem;
  invalidatedAtMs: number;
}

interface AccountDirectReauthReconciliationBatch {
  files: AuthFileItem[];
  reconciliations: Map<string, AccountDirectReauthReconciliation>;
}

interface AccountCredentialEvidenceBoundarySessionState {
  scopeKey: string;
  evidence: Map<string, AccountCredentialEvidenceBoundary>;
  status: Map<string, AccountCredentialEvidenceBoundary>;
}

const EMPTY_ACCOUNT_CREDENTIAL_EVIDENCE_BOUNDARY: AccountCredentialEvidenceBoundary = {
  localAtMs: 0,
  inspectionAtMs: 0,
  inspectionBaselinePending: false,
  headerAtMs: 0,
  headerBaselinePending: false,
  actionAtMs: 0,
  actionBaselinePending: false,
  authenticationActionAtMs: 0,
  authenticationActionBaselinePending: false,
  quotaActionAtMs: 0,
  quotaActionBaselinePending: false,
  cooldownAtMs: 0,
  cooldownBaselinePending: false,
  fallbackInspectionAtMs: 0,
  fallbackInspectionBaselinePending: false,
  fallbackHeaderAtMs: 0,
  fallbackHeaderBaselinePending: false,
  fallbackActionAtMs: 0,
  fallbackActionBaselinePending: false,
  fallbackCooldownAtMs: 0,
  fallbackCooldownBaselinePending: false,
  authenticationAtMs: 0,
  rawStatusAtMs: 0,
  rawStatusMessages: [],
  rawStatusCodes: [],
};

const mirrorAccountCredentialEvidenceBoundaryToFallback = (
  boundary: AccountCredentialEvidenceBoundary
): AccountCredentialEvidenceBoundary => ({
  ...boundary,
  fallbackInspectionAtMs: Math.max(boundary.fallbackInspectionAtMs, boundary.inspectionAtMs),
  fallbackInspectionBaselinePending:
    boundary.fallbackInspectionBaselinePending === true ||
    boundary.inspectionBaselinePending === true,
  fallbackHeaderAtMs: Math.max(boundary.fallbackHeaderAtMs, boundary.headerAtMs),
  fallbackHeaderBaselinePending:
    boundary.fallbackHeaderBaselinePending === true || boundary.headerBaselinePending === true,
  fallbackActionAtMs: Math.max(boundary.fallbackActionAtMs, boundary.actionAtMs),
  fallbackActionBaselinePending:
    boundary.fallbackActionBaselinePending === true || boundary.actionBaselinePending === true,
  fallbackCooldownAtMs: Math.max(boundary.fallbackCooldownAtMs, boundary.cooldownAtMs),
  fallbackCooldownBaselinePending:
    boundary.fallbackCooldownBaselinePending === true || boundary.cooldownBaselinePending === true,
  authenticationAtMs: boundary.authenticationAtMs,
  rawStatusAtMs: boundary.rawStatusAtMs,
  rawStatusMessages: boundary.rawStatusMessages,
  rawStatusCodes: boundary.rawStatusCodes,
});

const toFallbackAccountCredentialEvidenceBoundary = (
  boundary: AccountCredentialEvidenceBoundary
): AccountCredentialEvidenceBoundary => ({
  ...EMPTY_ACCOUNT_CREDENTIAL_EVIDENCE_BOUNDARY,
  localAtMs: boundary.localAtMs,
  fallbackInspectionAtMs: Math.max(boundary.fallbackInspectionAtMs, boundary.inspectionAtMs),
  fallbackInspectionBaselinePending:
    boundary.fallbackInspectionBaselinePending === true ||
    boundary.inspectionBaselinePending === true,
  fallbackHeaderAtMs: Math.max(boundary.fallbackHeaderAtMs, boundary.headerAtMs),
  fallbackHeaderBaselinePending:
    boundary.fallbackHeaderBaselinePending === true || boundary.headerBaselinePending === true,
  fallbackActionAtMs: Math.max(boundary.fallbackActionAtMs, boundary.actionAtMs),
  fallbackActionBaselinePending:
    boundary.fallbackActionBaselinePending === true || boundary.actionBaselinePending === true,
  fallbackCooldownAtMs: Math.max(boundary.fallbackCooldownAtMs, boundary.cooldownAtMs),
  fallbackCooldownBaselinePending:
    boundary.fallbackCooldownBaselinePending === true || boundary.cooldownBaselinePending === true,
  authenticationAtMs: boundary.authenticationAtMs,
  rawStatusAtMs: boundary.rawStatusAtMs,
  rawStatusMessages: boundary.rawStatusMessages,
  rawStatusCodes: boundary.rawStatusCodes,
});

const getCredentialEvidenceUniqueFileNameBoundaryKey = (fileName: string): string =>
  `${CREDENTIAL_EVIDENCE_UNIQUE_FILE_NAME_BOUNDARY_PREFIX}${fileName}`;

const getCredentialEvidenceSourceFileBoundaryKey = (fileName: string): string =>
  `${CREDENTIAL_EVIDENCE_SOURCE_FILE_BOUNDARY_PREFIX}${fileName}`;

const getCredentialEvidenceProviderBoundaryKey = (provider: string): string =>
  `${CREDENTIAL_EVIDENCE_PROVIDER_BOUNDARY_PREFIX}${provider}`;

const clearCredentialSpecificFallbackEvidence = (
  boundary: AccountCredentialEvidenceBoundary
): AccountCredentialEvidenceBoundary => ({
  ...boundary,
  authenticationAtMs: 0,
  rawStatusAtMs: 0,
  rawStatusMessages: [],
  rawStatusCodes: [],
});

const keepAuthenticationRecoveryBoundary = (
  boundary: AccountCredentialEvidenceBoundary
): AccountCredentialEvidenceBoundary => ({
  ...boundary,
  inspectionAtMs: 0,
  inspectionBaselinePending: false,
  headerAtMs: 0,
  headerBaselinePending: false,
  fallbackInspectionAtMs: 0,
  fallbackInspectionBaselinePending: false,
  fallbackHeaderAtMs: 0,
  fallbackHeaderBaselinePending: false,
});

const releaseObservedRawStatusBoundaries = (
  current: Map<string, AccountCredentialEvidenceBoundary>,
  files: readonly AuthFileItem[]
): Map<string, AccountCredentialEvidenceBoundary> => {
  let next: Map<string, AccountCredentialEvidenceBoundary> | null = null;
  current.forEach((boundary, key) => {
    const boundaryRawStatusMessages = boundary.rawStatusMessages ?? [];
    const boundaryRawStatusCodes = boundary.rawStatusCodes ?? [];
    const uniqueFileNameFallback = key.startsWith(
      CREDENTIAL_EVIDENCE_UNIQUE_FILE_NAME_BOUNDARY_PREFIX
    );
    let matchingFiles: readonly AuthFileItem[];
    if (key.startsWith(CREDENTIAL_EVIDENCE_SOURCE_FILE_BOUNDARY_PREFIX)) {
      const fileName = key.slice(CREDENTIAL_EVIDENCE_SOURCE_FILE_BOUNDARY_PREFIX.length);
      matchingFiles = files.filter((file) => file.name === fileName);
    } else if (key.startsWith(CREDENTIAL_EVIDENCE_PROVIDER_BOUNDARY_PREFIX)) {
      const provider = key.slice(CREDENTIAL_EVIDENCE_PROVIDER_BOUNDARY_PREFIX.length);
      matchingFiles = files.filter((file) => normalizeAccountProvider(file) === provider);
    } else if (uniqueFileNameFallback) {
      const fileName = key.slice(CREDENTIAL_EVIDENCE_UNIQUE_FILE_NAME_BOUNDARY_PREFIX.length);
      matchingFiles = files.filter((file) => file.name === fileName);
    } else {
      matchingFiles = files.filter((file) => getAuthFileSelectionKey(file) === key);
    }
    const hasCredentialSpecificFallbackEvidence =
      boundary.authenticationAtMs > 0 ||
      boundary.rawStatusAtMs > 0 ||
      boundaryRawStatusMessages.length > 0 ||
      boundaryRawStatusCodes.length > 0;
    if (matchingFiles.length === 0) {
      if (!uniqueFileNameFallback || !hasCredentialSpecificFallbackEvidence) return;
      if (!next) next = new Map(current);
      next.set(key, clearCredentialSpecificFallbackEvidence(boundary));
      return;
    }
    const sharedUniqueFileNameFallback = uniqueFileNameFallback && matchingFiles.length > 1;
    const boundaryForRelease = sharedUniqueFileNameFallback
      ? clearCredentialSpecificFallbackEvidence(boundary)
      : boundary;
    const shouldReleaseCredentialSpecificFallback =
      sharedUniqueFileNameFallback &&
      (boundaryForRelease.authenticationAtMs !== boundary.authenticationAtMs ||
        boundaryForRelease.rawStatusAtMs !== boundary.rawStatusAtMs ||
        boundaryForRelease.rawStatusMessages.length !== boundaryRawStatusMessages.length ||
        boundaryForRelease.rawStatusCodes.length !== boundaryRawStatusCodes.length);
    if (
      boundaryRawStatusMessages.length === 0 &&
      boundaryRawStatusCodes.length === 0 &&
      !shouldReleaseCredentialSpecificFallback
    ) {
      return;
    }
    const currentMessages = new Set(matchingFiles.map(readAccountRawStatusMessage).filter(Boolean));
    const currentStatusCodes = new Set(
      matchingFiles.flatMap((file) => getAuthFileCredentialStatusCodes(file))
    );
    const remainingMessages = sharedUniqueFileNameFallback
      ? []
      : boundaryRawStatusMessages.filter((message) => currentMessages.has(message));
    const remainingStatusCodes = sharedUniqueFileNameFallback
      ? []
      : boundaryRawStatusCodes.filter((statusCode) => currentStatusCodes.has(statusCode));
    if (
      !shouldReleaseCredentialSpecificFallback &&
      remainingMessages.length === boundaryRawStatusMessages.length &&
      remainingStatusCodes.length === boundaryRawStatusCodes.length
    ) {
      return;
    }
    if (!next) next = new Map(current);
    next.set(key, {
      ...boundaryForRelease,
      rawStatusAtMs:
        remainingMessages.length > 0 || remainingStatusCodes.length > 0
          ? boundaryForRelease.rawStatusAtMs
          : 0,
      rawStatusMessages: remainingMessages,
      rawStatusCodes: remainingStatusCodes,
    });
  });
  return next ?? current;
};

const pruneCodexQuotaStatesForCredentialMutation = (
  current: Record<string, CodexQuotaState>,
  {
    affectedFileNames,
    invalidatedStoreKeys = new Set<string>(),
    preservedFiles = [],
    preserveEvidenceAfterMs = 0,
  }: {
    affectedFileNames: ReadonlySet<string>;
    invalidatedStoreKeys?: ReadonlySet<string>;
    preservedFiles?: readonly AuthFileItem[];
    preserveEvidenceAfterMs?: number;
  }
): Record<string, CodexQuotaState> => {
  let changed = false;
  const next = { ...current };
  Object.entries(current).forEach(([key, state]) => {
    if (
      preserveEvidenceAfterMs > 0 &&
      (getCodexQuotaEvidenceAtMs(state) ?? 0) > preserveEvidenceAfterMs
    ) {
      return;
    }
    if (invalidatedStoreKeys.has(key)) {
      delete next[key];
      changed = true;
      return;
    }
    const stateFileName = state.authFileName?.trim() ?? '';
    if (!affectedFileNames.has(key) && !affectedFileNames.has(stateFileName)) return;
    if (preservedFiles.some((file) => getAuthFileScopedCodexQuota(file, state) === state)) return;
    delete next[key];
    changed = true;
  });
  return changed ? next : current;
};

const getBaselineCodexQuotaStoreKey = (baseline: AccountDirectReauthBaseline): string =>
  getQuotaCredentialStoreKey({
    name: baseline.target.fileName ?? '',
    type: 'codex',
    provider: baseline.target.provider ?? 'codex',
    id: baseline.target.runtimeId ?? undefined,
    authIndex: baseline.target.authIndex ?? null,
    account_id: baseline.target.accountId ?? undefined,
    accountSnapshot: baseline.target.accountSnapshot ?? undefined,
    account: baseline.target.account,
  });

const migrateConfirmedReauthCodexQuotaState = (
  current: Record<string, CodexQuotaState>,
  {
    baseline,
    confirmedFile,
    inventoryFiles,
    authenticationAtMs,
  }: {
    baseline: AccountDirectReauthBaseline;
    confirmedFile: AuthFileItem;
    inventoryFiles: readonly AuthFileItem[];
    authenticationAtMs: number;
  }
): Record<string, CodexQuotaState> => {
  const oldStoreKey = getBaselineCodexQuotaStoreKey(baseline);
  const newStoreKey = getQuotaCredentialStoreKey(confirmedFile);
  if (!oldStoreKey || oldStoreKey === newStoreKey || authenticationAtMs <= 0) return current;

  // If the old exact key is still owned by a different post-OAuth credential,
  // the state cannot be attributed safely to the confirmed credential.
  if (
    inventoryFiles.some(
      (file) =>
        getQuotaCredentialStoreKey(file) === oldStoreKey &&
        getQuotaCredentialStoreKey(file) !== newStoreKey
    )
  ) {
    return current;
  }

  const oldEntries = Object.entries(current).filter(
    ([, state]) => state.authFileKey?.trim() === oldStoreKey
  );
  if (oldEntries.length === 0) return current;

  const sourceEntry = [...oldEntries].sort(([leftKey, leftState], [rightKey, rightState]) => {
    const leftAtMs = getCodexQuotaEvidenceAtMs(leftState) ?? 0;
    const rightAtMs = getCodexQuotaEvidenceAtMs(rightState) ?? 0;
    return (
      rightAtMs - leftAtMs ||
      Number(rightKey === oldStoreKey) - Number(leftKey === oldStoreKey) ||
      rightState.windows.length - leftState.windows.length
    );
  })[0];
  if (!sourceEntry) return current;
  const [, sourceState] = sourceEntry;
  const existingNewState = current[newStoreKey];
  const mergedState = mergeConfirmedReauthCodexQuotaStates(
    sourceState,
    existingNewState?.authFileKey?.trim() === newStoreKey ? existingNewState : undefined,
    authenticationAtMs
  );
  if (!mergedState) return current;
  const migratedState: CodexQuotaState = {
    ...mergedState,
    ...buildQuotaCredentialIdentity(confirmedFile),
  };

  const next = { ...current };
  oldEntries.forEach(([key]) => {
    if (key !== newStoreKey) delete next[key];
  });
  next[newStoreKey] = migratedState;
  return next;
};

const pruneCredentialQuotaStatesForProviderMutation = <
  TState extends {
    authFileName?: string;
    authFileKey?: string;
    fetchedAtMs?: number;
    failedAtMs?: number;
  },
>(
  current: Record<string, TState>,
  targetFiles: readonly AuthFileItem[],
  getStoreKey: (file: AuthFileItem) => string,
  preserveEvidenceAfterMs = 0,
  preservedFiles: readonly AuthFileItem[] = []
): Record<string, TState> => {
  const storeKeys = new Set(targetFiles.map(getStoreKey));
  const fileNames = new Set(targetFiles.map((file) => file.name));
  let changed = false;
  const next = { ...current };
  Object.entries(current).forEach(([key, state]) => {
    const evidenceAtMs = Math.max(state.fetchedAtMs ?? 0, state.failedAtMs ?? 0);
    if (preserveEvidenceAfterMs > 0 && evidenceAtMs > preserveEvidenceAfterMs) return;
    const stateFileName = state.authFileName?.trim() ?? '';
    const stateFileKey = state.authFileKey?.trim() ?? '';
    if (
      !storeKeys.has(key) &&
      (!stateFileKey || !storeKeys.has(stateFileKey)) &&
      (!stateFileName || !fileNames.has(stateFileName))
    ) {
      return;
    }
    if (
      preservedFiles.some((file) => {
        const preservedStoreKey = getStoreKey(file);
        return key === preservedStoreKey || stateFileKey === preservedStoreKey;
      })
    ) {
      return;
    }
    delete next[key];
    changed = true;
  });
  return changed ? next : current;
};

const mergeAccountCredentialEvidenceBoundaries = (
  ...boundaries: Array<AccountCredentialEvidenceBoundary | undefined>
): AccountCredentialEvidenceBoundary => {
  const rawStatusMessages = new Set<string>();
  const rawStatusCodes = new Set<number>();
  let localAtMs = 0;
  let inspectionAtMs = 0;
  let inspectionBaselinePending = false;
  let headerAtMs = 0;
  let headerBaselinePending = false;
  let actionAtMs = 0;
  let actionBaselinePending = false;
  let authenticationActionAtMs = 0;
  let authenticationActionBaselinePending = false;
  let quotaActionAtMs = 0;
  let quotaActionBaselinePending = false;
  let cooldownAtMs = 0;
  let cooldownBaselinePending = false;
  let fallbackInspectionAtMs = 0;
  let fallbackInspectionBaselinePending = false;
  let fallbackHeaderAtMs = 0;
  let fallbackHeaderBaselinePending = false;
  let fallbackActionAtMs = 0;
  let fallbackActionBaselinePending = false;
  let fallbackCooldownAtMs = 0;
  let fallbackCooldownBaselinePending = false;
  let authenticationAtMs = 0;
  let rawStatusAtMs = 0;
  boundaries.forEach((boundary) => {
    if (!boundary) return;
    localAtMs = Math.max(localAtMs, boundary.localAtMs);
    inspectionAtMs = Math.max(inspectionAtMs, boundary.inspectionAtMs);
    inspectionBaselinePending =
      inspectionBaselinePending || boundary.inspectionBaselinePending === true;
    headerAtMs = Math.max(headerAtMs, boundary.headerAtMs);
    headerBaselinePending = headerBaselinePending || boundary.headerBaselinePending === true;
    actionAtMs = Math.max(actionAtMs, boundary.actionAtMs);
    actionBaselinePending = actionBaselinePending || boundary.actionBaselinePending === true;
    authenticationActionAtMs = Math.max(
      authenticationActionAtMs,
      boundary.authenticationActionAtMs
    );
    authenticationActionBaselinePending =
      authenticationActionBaselinePending || boundary.authenticationActionBaselinePending === true;
    quotaActionAtMs = Math.max(quotaActionAtMs, boundary.quotaActionAtMs);
    quotaActionBaselinePending =
      quotaActionBaselinePending || boundary.quotaActionBaselinePending === true;
    cooldownAtMs = Math.max(cooldownAtMs, boundary.cooldownAtMs);
    cooldownBaselinePending = cooldownBaselinePending || boundary.cooldownBaselinePending === true;
    fallbackInspectionAtMs = Math.max(fallbackInspectionAtMs, boundary.fallbackInspectionAtMs);
    fallbackInspectionBaselinePending =
      fallbackInspectionBaselinePending || boundary.fallbackInspectionBaselinePending === true;
    fallbackHeaderAtMs = Math.max(fallbackHeaderAtMs, boundary.fallbackHeaderAtMs);
    fallbackHeaderBaselinePending =
      fallbackHeaderBaselinePending || boundary.fallbackHeaderBaselinePending === true;
    fallbackActionAtMs = Math.max(fallbackActionAtMs, boundary.fallbackActionAtMs);
    fallbackActionBaselinePending =
      fallbackActionBaselinePending || boundary.fallbackActionBaselinePending === true;
    fallbackCooldownAtMs = Math.max(fallbackCooldownAtMs, boundary.fallbackCooldownAtMs);
    fallbackCooldownBaselinePending =
      fallbackCooldownBaselinePending || boundary.fallbackCooldownBaselinePending === true;
    authenticationAtMs = Math.max(authenticationAtMs, boundary.authenticationAtMs ?? 0);
    rawStatusAtMs = Math.max(rawStatusAtMs, boundary.rawStatusAtMs);
    (boundary.rawStatusMessages ?? []).forEach((message) => rawStatusMessages.add(message));
    (boundary.rawStatusCodes ?? []).forEach((statusCode) => rawStatusCodes.add(statusCode));
  });
  if (
    localAtMs === 0 &&
    inspectionAtMs === 0 &&
    headerAtMs === 0 &&
    actionAtMs === 0 &&
    authenticationActionAtMs === 0 &&
    quotaActionAtMs === 0 &&
    cooldownAtMs === 0 &&
    fallbackInspectionAtMs === 0 &&
    fallbackHeaderAtMs === 0 &&
    fallbackActionAtMs === 0 &&
    fallbackCooldownAtMs === 0 &&
    authenticationAtMs === 0 &&
    rawStatusAtMs === 0 &&
    rawStatusMessages.size === 0 &&
    rawStatusCodes.size === 0
  ) {
    return EMPTY_ACCOUNT_CREDENTIAL_EVIDENCE_BOUNDARY;
  }
  return {
    localAtMs,
    inspectionAtMs,
    inspectionBaselinePending,
    headerAtMs,
    headerBaselinePending,
    actionAtMs,
    actionBaselinePending,
    authenticationActionAtMs,
    authenticationActionBaselinePending,
    quotaActionAtMs,
    quotaActionBaselinePending,
    cooldownAtMs,
    cooldownBaselinePending,
    fallbackInspectionAtMs,
    fallbackInspectionBaselinePending,
    fallbackHeaderAtMs,
    fallbackHeaderBaselinePending,
    fallbackActionAtMs,
    fallbackActionBaselinePending,
    fallbackCooldownAtMs,
    fallbackCooldownBaselinePending,
    authenticationAtMs,
    rawStatusAtMs,
    rawStatusMessages: Array.from(rawStatusMessages),
    rawStatusCodes: Array.from(rawStatusCodes),
  };
};

const upsertAccountCredentialEvidenceBoundaries = (
  current: ReadonlyMap<string, AccountCredentialEvidenceBoundary>,
  entries: Iterable<readonly [string, AccountCredentialEvidenceBoundary]>
): Map<string, AccountCredentialEvidenceBoundary> => {
  const next = new Map(current);
  for (const [key, boundary] of entries) {
    next.set(key, mergeAccountCredentialEvidenceBoundaries(next.get(key), boundary));
  }
  return next;
};

type AccountCredentialEvidenceBaselineSource = 'inspection' | 'header' | 'action' | 'cooldown';

interface AccountCredentialEvidenceBaselineIndex {
  exactBySelectionKey: ReadonlyMap<string, number>;
  anyByFileName: ReadonlyMap<string, number>;
  fallbackByFileName: ReadonlyMap<string, number>;
  defaultAtMs: number;
}

interface AccountCredentialEvidenceTimestampItem {
  fileName: string;
  identityKey: string;
  atMs: number;
}

const updateCredentialEvidenceTimestamp = (
  target: Map<string, number>,
  key: string,
  value: number
): void => {
  const normalizedKey = key.trim();
  if (!normalizedKey || !Number.isFinite(value) || value <= 0) return;
  target.set(normalizedKey, Math.max(target.get(normalizedKey) ?? 0, value));
};

const buildAccountCredentialEvidenceBaselineIndex = (
  files: readonly AuthFileItem[],
  items: readonly AccountCredentialEvidenceTimestampItem[],
  defaultAtMs = 0
): AccountCredentialEvidenceBaselineIndex => {
  const byIdentity = new Map<string, number>();
  const anyByFileName = new Map<string, number>();
  const fallbackByFileName = new Map<string, number>();
  items.forEach((item) => {
    const fileName = item.fileName.trim();
    if (!fileName) return;
    updateCredentialEvidenceTimestamp(byIdentity, item.identityKey, item.atMs);
    updateCredentialEvidenceTimestamp(anyByFileName, fileName, item.atMs);
    if (item.identityKey === getAuthFileCodexInspectionKeyForIdentity({ fileName })) {
      updateCredentialEvidenceTimestamp(fallbackByFileName, fileName, item.atMs);
    }
  });
  const exactBySelectionKey = new Map<string, number>();
  files.forEach((file) => {
    const atMs = byIdentity.get(getAuthFileCodexInspectionKeyForFile(file)) ?? 0;
    updateCredentialEvidenceTimestamp(exactBySelectionKey, getAuthFileSelectionKey(file), atMs);
  });
  return {
    exactBySelectionKey,
    anyByFileName,
    fallbackByFileName,
    defaultAtMs: Number.isFinite(defaultAtMs) && defaultAtMs > 0 ? Math.trunc(defaultAtMs) : 0,
  };
};

const resolveAccountCredentialEvidenceBaseline = (
  key: string,
  index: AccountCredentialEvidenceBaselineIndex
): { atMs: number; fallbackAtMs: number } => {
  if (key.startsWith(CREDENTIAL_EVIDENCE_SOURCE_FILE_BOUNDARY_PREFIX)) {
    const fileName = key.slice(CREDENTIAL_EVIDENCE_SOURCE_FILE_BOUNDARY_PREFIX.length);
    return {
      atMs: Math.max(index.defaultAtMs, index.anyByFileName.get(fileName) ?? 0),
      fallbackAtMs: Math.max(index.defaultAtMs, index.fallbackByFileName.get(fileName) ?? 0),
    };
  }
  if (key.startsWith(CREDENTIAL_EVIDENCE_PROVIDER_BOUNDARY_PREFIX)) {
    return { atMs: index.defaultAtMs, fallbackAtMs: index.defaultAtMs };
  }
  if (key.startsWith(CREDENTIAL_EVIDENCE_UNIQUE_FILE_NAME_BOUNDARY_PREFIX)) {
    const fileName = key.slice(CREDENTIAL_EVIDENCE_UNIQUE_FILE_NAME_BOUNDARY_PREFIX.length);
    return {
      atMs: index.defaultAtMs,
      fallbackAtMs: Math.max(index.defaultAtMs, index.fallbackByFileName.get(fileName) ?? 0),
    };
  }
  const fileName = getAuthFileNameFromSelectionKey(key).trim();
  return {
    atMs: Math.max(index.defaultAtMs, index.exactBySelectionKey.get(key) ?? 0),
    fallbackAtMs: Math.max(index.defaultAtMs, index.fallbackByFileName.get(fileName) ?? 0),
  };
};

const ACCOUNT_CREDENTIAL_EVIDENCE_BASELINE_FIELDS = {
  inspection: {
    atMs: 'inspectionAtMs',
    pending: 'inspectionBaselinePending',
    fallbackAtMs: 'fallbackInspectionAtMs',
    fallbackPending: 'fallbackInspectionBaselinePending',
  },
  header: {
    atMs: 'headerAtMs',
    pending: 'headerBaselinePending',
    fallbackAtMs: 'fallbackHeaderAtMs',
    fallbackPending: 'fallbackHeaderBaselinePending',
  },
  action: {
    atMs: 'actionAtMs',
    pending: 'actionBaselinePending',
    fallbackAtMs: 'fallbackActionAtMs',
    fallbackPending: 'fallbackActionBaselinePending',
  },
  cooldown: {
    atMs: 'cooldownAtMs',
    pending: 'cooldownBaselinePending',
    fallbackAtMs: 'fallbackCooldownAtMs',
    fallbackPending: 'fallbackCooldownBaselinePending',
  },
} as const;

const capturePendingAccountCredentialEvidenceBaseline = (
  current: Map<string, AccountCredentialEvidenceBoundary>,
  source: AccountCredentialEvidenceBaselineSource,
  index: AccountCredentialEvidenceBaselineIndex
): Map<string, AccountCredentialEvidenceBoundary> => {
  const fields = ACCOUNT_CREDENTIAL_EVIDENCE_BASELINE_FIELDS[source];
  let next: Map<string, AccountCredentialEvidenceBoundary> | null = null;
  current.forEach((boundary, key) => {
    if (boundary[fields.pending] !== true && boundary[fields.fallbackPending] !== true) return;

    const baseline = resolveAccountCredentialEvidenceBaseline(key, index);
    const updated = { ...boundary };
    if (boundary[fields.pending] === true) {
      updated[fields.atMs] = Math.max(updated[fields.atMs], baseline.atMs);
      updated[fields.pending] = false;
    }
    if (boundary[fields.fallbackPending] === true) {
      updated[fields.fallbackAtMs] = Math.max(updated[fields.fallbackAtMs], baseline.fallbackAtMs);
      updated[fields.fallbackPending] = false;
    }
    if (!next) next = new Map(current);
    next.set(key, updated);
  });
  return next ?? current;
};

const readAccountRawStatusMessage = (file: AuthFileItem): string => {
  const value = file.statusMessage ?? file['status_message'];
  return typeof value === 'string' ? value.trim() : '';
};

const buildProviderCredentialMutationBoundary = (
  createdAtMs: number
): AccountCredentialEvidenceBoundary => ({
  ...EMPTY_ACCOUNT_CREDENTIAL_EVIDENCE_BOUNDARY,
  localAtMs: createdAtMs,
  inspectionAtMs: createdAtMs,
  headerAtMs: createdAtMs,
  actionAtMs: createdAtMs,
  authenticationActionAtMs: createdAtMs,
  quotaActionAtMs: createdAtMs,
  cooldownAtMs: createdAtMs,
  fallbackInspectionAtMs: createdAtMs,
  fallbackHeaderAtMs: createdAtMs,
  fallbackActionAtMs: createdAtMs,
  fallbackCooldownAtMs: createdAtMs,
});

const buildCredentialMutationRawStatusBoundary = (
  file: AuthFileItem,
  createdAtMs: number
): AccountCredentialEvidenceBoundary | null => {
  const updatedAtMs = readAuthFileUpdatedAtMs(file);
  const rawStatusMessage = readAccountRawStatusMessage(file);
  const rawStatusCodes = getAuthFileCredentialStatusCodes(file);
  if (
    updatedAtMs === null ||
    updatedAtMs > createdAtMs ||
    (!rawStatusMessage && rawStatusCodes.length === 0)
  ) {
    return null;
  }
  return {
    ...EMPTY_ACCOUNT_CREDENTIAL_EVIDENCE_BOUNDARY,
    localAtMs: createdAtMs,
    rawStatusAtMs: createdAtMs,
    rawStatusMessages: rawStatusMessage ? [rawStatusMessage] : [],
    rawStatusCodes,
  };
};

const getCredentialEvidenceBoundaryForFile = (
  file: AuthFileItem,
  boundaries: ReadonlyMap<string, AccountCredentialEvidenceBoundary>,
  fileNameCounts: ReadonlyMap<string, number>
): AccountCredentialEvidenceBoundary =>
  mergeAccountCredentialEvidenceBoundaries(
    boundaries.get(getAuthFileSelectionKey(file)),
    boundaries.get(getCredentialEvidenceProviderBoundaryKey(normalizeAccountProvider(file))),
    boundaries.get(getCredentialEvidenceSourceFileBoundaryKey(file.name)),
    fileNameCounts.get(file.name) === 1
      ? boundaries.get(getCredentialEvidenceUniqueFileNameBoundaryKey(file.name))
      : undefined
  );

const readAccountsSearchFromHash = (hash: string): string => {
  const queryIndex = hash.indexOf('?');
  return queryIndex >= 0 ? hash.slice(queryIndex) : '';
};

const isConfigurationDetailTab = (tab: DetailTab): boolean => tab === 'config' || tab === 'models';

const getHealthStatusClass = (status: AccountListHealthStatusKey) => {
  switch (status) {
    case 'available':
      return styles.badgeGood;
    case 'five_hour_cooldown':
    case 'weekly_cooldown':
    case 'monthly_cooldown':
    case 'limited':
    case 'partial':
      return styles.badgeWarn;
    case 'five_hour_exhausted':
    case 'weekly_exhausted':
    case 'monthly_exhausted':
    case 'exception':
    case 'reauth':
      return styles.badgeBad;
    case 'disabled':
      return styles.badgeMuted;
    default:
      return styles.badgeNeutral;
  }
};

const getWindowRemainingBarClass = (remainingPercent: number | null) => {
  if (remainingPercent === null) return styles.quotaBarNeutral;
  if (remainingPercent <= 0) return styles.quotaBarBad;
  if (remainingPercent < 20) return styles.quotaBarWarn;
  return styles.quotaBarGood;
};

const getFallbackWindowBarClass = (
  lifecycleBarOverride: AccountQuotaLifecycleBarOverride,
  remainingPercent: number | null
) => {
  if (lifecycleBarOverride === 'bad') return styles.quotaBarBad;
  if (lifecycleBarOverride === 'neutral') return styles.quotaBarNeutral;
  return getWindowRemainingBarClass(remainingPercent);
};

const resolveAccountQuotaSnapshotLabel = (
  snapshot: AccountQuotaSnapshotWindow,
  provider: string | undefined,
  t: TFunction
): string => {
  if (provider === 'claude' && snapshot.provider_window_id === 'extra-usage') {
    return t('claude_quota.extra_usage_label');
  }
  if (provider === 'meta') {
    if (snapshot.provider_window_id === 'meta:window') {
      return t('meta_quota.window');
    }
    if (snapshot.provider_window_id === 'meta:weekly') {
      return t('meta_quota.weekly');
    }
  }
  const kind = snapshot.window_kind;
  if (kind === 'rolling_24h') {
    return t('accounts.detail_snapshot_window_rolling_24h');
  }
  if (kind === 'five_hour') return t('accounts.detail_snapshot_window_five_hour');
  if (kind === 'daily') {
    return provider === 'codex' && isCodexImageQuotaLimit(snapshot.model_scope_key)
      ? t('codex_quota.image_daily_window')
      : t('accounts.detail_snapshot_window_daily');
  }
  if (kind === 'weekly') return t('accounts.detail_snapshot_window_weekly');
  if (kind === 'monthly') return t('accounts.detail_snapshot_window_monthly');
  return snapshot.provider_window_id;
};

const hasCodexResetCreditsAccountMismatch = (
  targetFile: AuthFileItem,
  data: Pick<CodexResetCreditsData, 'payloadAccountId' | 'rawCredits' | 'credits'>
): boolean => {
  const expectedAccountId = resolveCodexChatgptAccountId(targetFile);
  if (!expectedAccountId) return false;
  const payloadAccountId =
    typeof data.payloadAccountId === 'string' ? data.payloadAccountId.trim() : '';
  if (payloadAccountId && payloadAccountId !== expectedAccountId) {
    return true;
  }
  for (const item of data.rawCredits ?? []) {
    const itemAccountId = typeof item.accountId === 'string' ? item.accountId.trim() : '';
    if (itemAccountId && itemAccountId !== expectedAccountId) {
      return true;
    }
  }
  for (const credit of data.credits ?? []) {
    const creditAccountId = typeof credit.accountId === 'string' ? credit.accountId.trim() : '';
    if (creditAccountId && creditAccountId !== expectedAccountId) {
      return true;
    }
  }
  return false;
};

export function AccountsPage() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const showNotification = useNotificationStore((state) => state.showNotification);
  const showConfirmation = useNotificationStore((state) => state.showConfirmation);
  const hideConfirmation = useNotificationStore((state) => state.hideConfirmation);
  const apiBase = useAuthStore((state) => state.apiBase);
  const managementKey = useAuthStore((state) => state.managementKey);
  const connectionStatus = useAuthStore((state) => state.connectionStatus);
  const resolvedTheme = useThemeStore((state) => state.resolvedTheme);
  const featureAvailability = usePanelFeatureAvailability();
  const initialWorkspaceUiState = useRef(readAccountsWorkspaceUiState());
  const initialWorkspaceUrlState = useRef(
    readAccountsWorkspaceUrlState(location.search, initialWorkspaceUiState.current)
  );
  const modelsLoadKeyRef = useRef('');
  const modelRulesLoadKeyRef = useRef('');
  const connectionFingerprint = useMemo(
    () => createCodexInspectionConnectionFingerprint(apiBase, managementKey) ?? '',
    [apiBase, managementKey]
  );
  const authFilesRequestScope = useMemo(
    () => ({ apiBase, managementKey }),
    [apiBase, managementKey]
  );
  const managerStorageAvailable =
    !featureAvailability.checking &&
    Boolean(featureAvailability.managerServiceBase) &&
    Boolean(managementKey);
  const managerConnectionFingerprint = useMemo(
    () =>
      createCodexInspectionConnectionFingerprint(
        featureAvailability.managerServiceBase ?? '',
        managementKey
      ),
    [featureAvailability.managerServiceBase, managementKey]
  );
  const requestHistoryAvailable =
    managerStorageAvailable && featureAvailability.requestMonitoringAvailable;
  const credentialMutationHandlerRef = useRef<(mutation: AuthFilesCredentialMutation) => void>(
    () => undefined
  );
  const handleCredentialMutation = useCallback((mutation: AuthFilesCredentialMutation) => {
    credentialMutationHandlerRef.current(mutation);
  }, []);

  const {
    files,
    selectedFiles,
    selectionCount,
    loading,
    initialLoading,
    hasLoaded,
    error,
    uploading,
    authJsonPasteSaving,
    deleting,
    credentialRefreshing = {},
    batchFieldsUpdating,
    fileInputRef,
    loadFiles,
    handleUploadClick,
    handleFileChange,
    savePastedAuthJson,
    handleDelete,
    handleDownload,
    handleCredentialRefresh,
    toggleSelect,
    selectAllVisible,
    invertVisibleSelection,
    deselectAll,
    batchDownload,
    batchSetStatus,
    batchPatchFields,
    batchDelete,
    reconcileAuthFileSource,
  } = useAuthFilesData({
    connectionFingerprint,
    requestScope: authFilesRequestScope,
    onCredentialMutation: handleCredentialMutation,
  });
  const filesRef = useRef(files);
  filesRef.current = files;

  const [oauthViewMode, setOauthViewMode] = useState<'diagram' | 'list'>('list');
  const oauthState = useAuthFilesOauth({
    viewMode: oauthViewMode,
    files,
    connectionKey: connectionFingerprint,
    requestScope: authFilesRequestScope,
  });
  const {
    modelsLoading,
    modelsRefreshing,
    modelsList,
    modelDefinitions,
    modelDefinitionsLoading,
    modelDefinitionsError,
    modelsFileName,
    modelsFileType,
    modelsSelectionKey,
    modelsError,
    showModels,
    refreshModels,
    invalidateModels,
  } = useAuthFilesModels({
    connectionKey: connectionFingerprint,
    requestScope: authFilesRequestScope,
  });
  const antigravityQuota = useQuotaStore((state) => state.antigravityQuota);
  const claudeQuota = useQuotaStore((state) => state.claudeQuota);
  const codexQuota = useQuotaStore((state) => state.codexQuota);
  const devinQuota = useQuotaStore((state) => state.devinQuota);
  const kimiQuota = useQuotaStore((state) => state.kimiQuota);
  const metaQuota = useQuotaStore((state) => state.metaQuota);
  const xaiQuota = useQuotaStore((state) => state.xaiQuota);
  const baseQuotaStores = useMemo(
    () => ({
      antigravityQuota,
      claudeQuota,
      codexQuota,
      devinQuota,
      kimiQuota,
      metaQuota,
      xaiQuota,
    }),
    [antigravityQuota, claudeQuota, codexQuota, devinQuota, kimiQuota, metaQuota, xaiQuota]
  );
  const setAntigravityQuota = useQuotaStore((state) => state.setAntigravityQuota);
  const setClaudeQuota = useQuotaStore((state) => state.setClaudeQuota);
  const setCodexQuota = useQuotaStore((state) => state.setCodexQuota);
  const setDevinQuota = useQuotaStore((state) => state.setDevinQuota);
  const setKimiQuota = useQuotaStore((state) => state.setKimiQuota);
  const setMetaQuota = useQuotaStore((state) => state.setMetaQuota);
  const setXaiQuota = useQuotaStore((state) => state.setXaiQuota);

  const [activeView, setActiveView] = useState<AccountsView>(
    () => initialWorkspaceUrlState.current.view
  );
  const [documentVisible, setDocumentVisible] = useState(
    () => typeof document === 'undefined' || document.visibilityState !== 'hidden'
  );
  const previousDocumentVisibleRef = useRef(documentVisible);
  const [healthMode, setHealthMode] = useState<CredentialHealthInspectionMode>(
    () => initialWorkspaceUrlState.current.healthMode
  );
  const headerSnapshotRequestGenerationRef = useRef(0);
  const {
    snapshot: inspectionSnapshot,
    results: inspectionResults,
    loading: inspectionLoading,
    refresh: loadInspectionSummary,
    applySnapshot: applyInspectionSnapshot,
    invalidatePendingRefresh: invalidateInspectionSummaryRequest,
  } = useCredentialInspectionSnapshot({
    connectionFingerprint,
    checking: featureAvailability.checking,
    serverAvailable: featureAvailability.serverCodexInspectionAvailable,
    managerServiceBase: featureAvailability.managerServiceBase ?? '',
    managementKey,
  });
  const inspectionSnapshotRef = useRef(inspectionSnapshot);
  inspectionSnapshotRef.current = inspectionSnapshot;
  const [quotaRefreshing, setQuotaRefreshing] = useState(false);
  const [manualQuotaRefreshingKeys, setManualQuotaRefreshingKeys] = useState<ReadonlySet<string>>(
    () => new Set()
  );
  const [historyRefreshing, setHistoryRefreshing] = useState(false);
  const [accountHistoryRefreshRevision, setAccountHistoryRefreshRevision] = useState(0);
  const [accountHistoryAutoRefreshRevision, setAccountHistoryAutoRefreshRevision] = useState(0);
  const [accountQuotaRefreshRevision, setAccountQuotaRefreshRevision] = useState(0);
  const [listWindowUsageRefreshRevision, setListWindowUsageRefreshRevision] = useState(0);
  const [suppressedInspectionResultKeys, setSuppressedInspectionResultKeys] = useState<Set<string>>(
    () => readCompletedAccountReauthResultKeys(connectionFingerprint)
  );
  const [statusUpdating, setStatusUpdating] = useState(false);
  const [selectedRowKey, setSelectedRowKey] = useState<string | null>(
    () => initialWorkspaceUrlState.current.account
  );
  const [isSelectionMode, setIsSelectionMode] = useState(false);
  const [detailTab, setDetailTab] = useState<DetailTab>(
    () => initialWorkspaceUrlState.current.detailTab
  );
  const [providerFilter, setProviderFilter] = useState(
    () => initialWorkspaceUrlState.current.providerFilter
  );
  const [statusFilter, setStatusFilter] = useState<AccountStatusFilter>(
    () => initialWorkspaceUrlState.current.statusFilter
  );
  const [planFilter, setPlanFilter] = useState(() => initialWorkspaceUrlState.current.planFilter);
  const [quotaBandFilter, setQuotaBandFilter] = useState<AccountQuotaBand>(
    () => initialWorkspaceUrlState.current.quotaBandFilter
  );
  const [operationalFilter, setOperationalFilter] = useState<AccountOperationalFilter>(
    () => initialWorkspaceUrlState.current.operationalFilter
  );
  const effectiveOperationalFilter =
    !managerStorageAvailable &&
    (operationalFilter === 'cooldown' || operationalFilter === 'automation')
      ? 'all'
      : operationalFilter;
  const [search, setSearch] = useState(() => initialWorkspaceUrlState.current.search);
  const [accountSort, setAccountSort] = useState<AccountRowSort>(
    () => initialWorkspaceUrlState.current.accountSort
  );
  const [isMobileFiltersOpen, setIsMobileFiltersOpen] = useState(false);
  const [isAccountSortDropdownOpen, setIsAccountSortDropdownOpen] = useState(false);
  const [highlightedAccountSortIndex, setHighlightedAccountSortIndex] = useState(-1);
  const [batchPriorityOpen, setBatchPriorityOpen] = useState(false);
  const [batchPriorityValue, setBatchPriorityValue] = useState('');
  const [editingPriorityState, setEditingPriorityState] = useState<{
    rowKey: string;
    value: string;
  } | null>(null);
  const [inlinePrioritySaving, setInlinePrioritySaving] = useState(false);
  const inlinePriorityCancelledRef = useRef(false);
  const inlinePrioritySavingRef = useRef(false);
  const inlinePriorityInputRef = useRef<HTMLInputElement | null>(null);
  const [editingNoteState, setEditingNoteState] = useState<{
    rowKey: string;
    value: string;
  } | null>(null);
  const [inlineNoteSaving, setInlineNoteSaving] = useState(false);
  const inlineNoteCancelledRef = useRef(false);
  const inlineNoteSavingRef = useRef(false);
  const inlineNoteInputRef = useRef<HTMLInputElement | null>(null);

  // Focus/select only when editing starts or changes rows, not when the draft value changes.
  const editingPriorityRowKey = editingPriorityState?.rowKey ?? null;
  const editingNoteRowKey = editingNoteState?.rowKey ?? null;

  useEffect(() => {
    if (!editingPriorityRowKey) return;
    const input = inlinePriorityInputRef.current;
    input?.focus();
    input?.select();
  }, [editingPriorityRowKey]);

  useEffect(() => {
    if (!editingNoteRowKey) return;
    const input = inlineNoteInputRef.current;
    input?.focus();
    input?.select();
  }, [editingNoteRowKey]);

  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(() => initialWorkspaceUrlState.current.pageSize);
  const [usageRows, setUsageRows] = useState<UsageValueRow[]>([]);
  type ScopedAccountHistory = {
    item: MonitoringAccountHistoryItem;
    identitySignature: string;
  };
  const [accountHistoryByRowKey, setAccountHistoryByRowKey] = useState<
    Map<string, ScopedAccountHistory>
  >(() => new Map());
  const [accountHistoryLoading, setAccountHistoryLoading] = useState(false);
  const [accountHistoryErrorsByRowKey, setAccountHistoryErrorsByRowKey] = useState<
    Map<string, string>
  >(() => new Map());
  const [accountWindowUsageByKey, setAccountWindowUsageByKey] = useState<
    Map<string, MonitoringAccountWindowUsageItem>
  >(() => new Map());
  const [listWindowUsageByKey, setListWindowUsageByKey] = useState<
    Map<string, MonitoringAccountWindowUsageItem>
  >(() => new Map());
  const [listWindowUsageQueryContext, setListWindowUsageQueryContext] = useState<{
    pageKeys: string[];
    identityByRowKey: Map<string, string>;
    asOfMs: number;
  } | null>(null);
  const [accountWindowUsageQueryContext, setAccountWindowUsageQueryContext] = useState<{
    rowKey: string;
    identitySignature: string;
    asOfMs: number;
  } | null>(null);
  const [accountWindowUsageError, setAccountWindowUsageError] = useState('');
  const [quotaSnapshotWindowsByRowKey, setQuotaSnapshotWindowsByRowKey] = useState<
    Map<string, AccountQuotaSnapshotWindow[]>
  >(() => new Map());
  const [resettingQuotaKeys, setResettingQuotaKeys] = useState<ReadonlySet<string>>(
    () => new Set()
  );
  const [accountActionCandidates, setAccountActionCandidates] = useState<AccountActionCandidate[]>(
    []
  );
  const [accountActionCandidatesLoading, setAccountActionCandidatesLoading] = useState(false);
  const [accountActionCandidatesError, setAccountActionCandidatesError] = useState('');
  const [oauthPreviewModel, setOauthPreviewModel] = useState('');
  const [oauthPreviewProvider, setOauthPreviewProvider] = useState('');
  const [oauthDirectExpanded, setOauthDirectExpanded] = useState(false);
  const [oauthExcludedEditorProvider, setOauthExcludedEditorProvider] = useState<string | null>(
    () =>
      initialWorkspaceUrlState.current.editor === 'excluded'
        ? initialWorkspaceUrlState.current.editorProvider
        : null
  );
  const [oauthModelAliasEditorProvider, setOauthModelAliasEditorProvider] = useState<string | null>(
    () =>
      initialWorkspaceUrlState.current.editor === 'alias'
        ? initialWorkspaceUrlState.current.editorProvider
        : null
  );
  const oauthEditorConnectionFingerprintRef = useRef(connectionFingerprint);
  const [authJsonPasteOpen, setAuthJsonPasteOpen] = useState(false);
  const [codexReauthTarget, setCodexReauthTarget] = useState<CodexReauthTarget | null>(null);
  const codexReauthBaselineRef = useRef<AccountDirectReauthBaseline | null>(null);
  const inspectionCodexReauthBaselineRef = useRef<{
    scopeKey: string;
    target: CodexReauthTarget;
    baseline: AccountDirectReauthBaseline;
  } | null>(null);
  const [detailEventsRowKey, setDetailEventsRowKey] = useState<string | null>(null);
  const [detailEvents, setDetailEvents] = useState<MonitoringAnalyticsEventRow[]>([]);
  const [detailEventsSummary, setDetailEventsSummary] = useState<MonitoringAnalyticsSummary | null>(
    null
  );
  const [detailEventsRecentFailure, setDetailEventsRecentFailure] =
    useState<MonitoringAnalyticsRecentFailure | null>(null);
  const [detailEventsTotalCount, setDetailEventsTotalCount] = useState(0);
  const [detailEventsHasMore, setDetailEventsHasMore] = useState(false);
  const [detailEventsNextBeforeMs, setDetailEventsNextBeforeMs] = useState<number | null>(null);
  const [detailEventsNextBeforeId, setDetailEventsNextBeforeId] = useState<number | null>(null);
  const [detailEventsLoading, setDetailEventsLoading] = useState(false);
  const [detailEventsRefreshing, setDetailEventsRefreshing] = useState(false);
  const [detailEventsAppending, setDetailEventsAppending] = useState(false);
  const [detailEventsError, setDetailEventsError] = useState('');
  const [quotaCooldowns, setQuotaCooldowns] = useState<Map<string, QuotaCooldownInfo>>(
    () => new Map()
  );
  const credentialEvidenceScopeKey = useMemo(
    () =>
      createCredentialInspectionSnapshotScopeKey(
        connectionFingerprint,
        featureAvailability.managerServiceBase ?? '',
        managementKey
      ),
    [connectionFingerprint, featureAvailability.managerServiceBase, managementKey]
  );
  const activeCredentialEvidenceScopeKeyRef = useRef(credentialEvidenceScopeKey);
  const passiveAccountsRefreshIdRef = useRef(0);
  if (activeCredentialEvidenceScopeKeyRef.current !== credentialEvidenceScopeKey) {
    passiveAccountsRefreshIdRef.current += 1;
  }
  activeCredentialEvidenceScopeKeyRef.current = credentialEvidenceScopeKey;
  const [credentialEvidenceBoundarySessionState, setCredentialEvidenceBoundarySessionState] =
    useState<AccountCredentialEvidenceBoundarySessionState>(() => ({
      scopeKey: credentialEvidenceScopeKey,
      ...loadAccountCredentialEvidenceBoundaryState(credentialEvidenceScopeKey),
    }));
  const credentialEvidenceBoundaries = useMemo(
    () =>
      credentialEvidenceBoundarySessionState.scopeKey === credentialEvidenceScopeKey
        ? credentialEvidenceBoundarySessionState.evidence
        : new Map<string, AccountCredentialEvidenceBoundary>(),
    [credentialEvidenceBoundarySessionState, credentialEvidenceScopeKey]
  );
  const credentialStatusBoundaries = useMemo(
    () =>
      credentialEvidenceBoundarySessionState.scopeKey === credentialEvidenceScopeKey
        ? credentialEvidenceBoundarySessionState.status
        : new Map<string, AccountCredentialEvidenceBoundary>(),
    [credentialEvidenceBoundarySessionState, credentialEvidenceScopeKey]
  );
  const setCredentialEvidenceBoundaries = useCallback(
    (update: SetStateAction<Map<string, AccountCredentialEvidenceBoundary>>) => {
      setCredentialEvidenceBoundarySessionState((current) => {
        const active =
          current.scopeKey === credentialEvidenceScopeKey
            ? current
            : {
                scopeKey: credentialEvidenceScopeKey,
                ...loadAccountCredentialEvidenceBoundaryState(credentialEvidenceScopeKey),
              };
        const evidence = typeof update === 'function' ? update(active.evidence) : update;
        return evidence === active.evidence && active === current
          ? current
          : { ...active, evidence };
      });
    },
    [credentialEvidenceScopeKey]
  );
  const setCredentialStatusBoundaries = useCallback(
    (update: SetStateAction<Map<string, AccountCredentialEvidenceBoundary>>) => {
      setCredentialEvidenceBoundarySessionState((current) => {
        const active =
          current.scopeKey === credentialEvidenceScopeKey
            ? current
            : {
                scopeKey: credentialEvidenceScopeKey,
                ...loadAccountCredentialEvidenceBoundaryState(credentialEvidenceScopeKey),
              };
        const status = typeof update === 'function' ? update(active.status) : update;
        return status === active.status && active === current ? current : { ...active, status };
      });
    },
    [credentialEvidenceScopeKey]
  );
  const headerSnapshotLoadKey = useMemo(() => {
    return JSON.stringify({
      connectionFingerprint,
      managerConnectionFingerprint,
      requestMonitoringAvailable: featureAvailability.requestMonitoringAvailable,
    });
  }, [
    connectionFingerprint,
    featureAvailability.requestMonitoringAvailable,
    managerConnectionFingerprint,
  ]);
  const headerSnapshots = useUsageHeaderSnapshotStore((state) => state.items);
  const headerSnapshotGeneratedAtMs = useUsageHeaderSnapshotStore((state) => state.generatedAtMs);
  const headerSnapshotsLoadedAtMs = useUsageHeaderSnapshotStore((state) => state.loadedAtMs);
  const [headerSnapshotLoadedKey, setHeaderSnapshotLoadedKey] = useState('');
  const headerSnapshotLoadKeyRef = useRef(headerSnapshotLoadKey);
  headerSnapshotLoadKeyRef.current = headerSnapshotLoadKey;
  const [accountDisplayMode, setAccountDisplayMode] = useState<QuotaAccountDisplayMode>(
    () => initialWorkspaceUrlState.current.accountDisplayMode
  );
  const [layoutMode, setLayoutMode] = useState<AccountsLayoutMode>(
    () => initialWorkspaceUrlState.current.layoutMode
  );
  const isCompactScreen = useMediaQuery('(max-width: 1024px)');
  const effectiveLayoutMode = isCompactScreen ? 'grid' : layoutMode;
  const [copiedIdentityKey, setCopiedIdentityKey] = useState<string | null>(null);
  const [pinnedKeys, setPinnedKeys] = useState<string[]>(readAccountPinnedKeys);
  const detailEventsRequestIdRef = useRef(0);
  const detailEventsAutoLoadKeyRef = useRef<string | null>(null);
  const quotaCooldownRequestIdRef = useRef(0);
  const accountHistoryAutoAbortRef = useRef<AbortController | null>(null);
  const accountHistoryTargetAbortRef = useRef<AbortController | null>(null);
  const accountHistoryRequestVersionsRef = useRef<Map<string, symbol>>(new Map());
  const accountHistoryPendingRequestsRef = useRef<Set<symbol>>(new Set());
  const accountHistoryAutoLoadKeyRef = useRef<string | null>(null);
  const accountHistoryAutoRequestContextKeyRef = useRef<string | null>(null);
  const accountWindowUsageReqIdRef = useRef(0);
  const accountWindowUsageAbortRef = useRef<AbortController | null>(null);
  const accountWindowUsageAutoLoadKeyRef = useRef<string | null>(null);
  const listWindowUsageReqIdRef = useRef(0);
  const listWindowUsageAbortRef = useRef<AbortController | null>(null);
  const listWindowUsageAutoLoadKeyRef = useRef<string | null>(null);
  const quotaRefreshBatchRef = useRef<{
    connectionFingerprint: string;
    generation: number;
    promise: Promise<void>;
  } | null>(null);
  const quotaRefreshGenerationRef = useRef(0);
  const manualQuotaRefreshingKeysRef = useRef<Set<string>>(new Set());
  const accountHistoryRefreshRequestIdRef = useRef(0);
  const accountHistoryRefreshPromiseRef = useRef<{
    key: string;
    promise: Promise<void>;
  } | null>(null);
  const usageValuesRequestIdRef = useRef(0);
  const usageValuesAutoLoadKeyRef = useRef<string | null>(null);
  const accountActionCandidatesReqIdRef = useRef(0);
  const accountActionCandidatesRef = useRef<AccountActionCandidate[]>([]);
  const quotaCooldownsRef = useRef<Map<string, QuotaCooldownInfo>>(new Map());
  const accountActionCandidatesLoadedRef = useRef(false);
  const quotaCooldownsLoadedRef = useRef(false);
  const consumedCredentialMutationMarkerIdsRef = useRef<Set<string>>(new Set());
  const credentialMutationMarkerAttemptsRef = useRef<Map<string, string>>(new Map());
  const credentialMutationMarkerExhaustedRef = useRef<Map<string, string>>(new Map());
  const credentialMutationMarkerSynchronizationsRef = useRef<Map<string, Promise<boolean>>>(
    new Map()
  );
  const isMountedRef = useRef(true);
  const directReauthSynchronizationsRef = useRef<Map<string, Promise<boolean>>>(new Map());
  const synchronizePendingAccountDirectReauthsRef = useRef<
    (options?: { reload?: boolean }) => Promise<boolean>
  >(async () => false);
  const synchronizedInspectionMutationKeysRef = useRef<Set<string>>(new Set());
  const synchronizingInspectionMutationsRef = useRef<Map<string, Promise<boolean>>>(new Map());
  const pendingInspectionMutationSnapshotsRef = useRef<Map<string, CredentialInspectionSnapshot>>(
    new Map()
  );
  const capturePendingInspectionEvidenceBaselineRef = useRef<
    (snapshot: CredentialInspectionSnapshot) => void
  >(() => undefined);
  const capturePendingHeaderEvidenceBaselineRef = useRef<
    (response: UsageHeaderSnapshotsResponse) => void
  >(() => undefined);
  const capturePendingActionEvidenceBaselineRef = useRef<
    (items: readonly AccountActionCandidate[]) => void
  >(() => undefined);
  const capturePendingCooldownEvidenceBaselineRef = useRef<
    (items: readonly QuotaCooldownInfo[]) => void
  >(() => undefined);
  const invalidateProviderCredentialEvidenceRef = useRef<
    (
      provider: string,
      createdAtMs: number,
      options?: {
        credentialFiles?: readonly AuthFileItem[];
        inventoryFiles?: readonly AuthFileItem[];
        supersedeRequests?: boolean;
        scope?: 'provider' | 'credential';
      }
    ) => AuthFileItem[]
  >(() => []);
  const lastWorkspaceNavigationRef = useRef<string | null>(null);
  // Searches this page wrote itself, in order, until the router reports them back.
  const pendingWorkspaceSearchesRef = useRef<string[]>([]);
  const syncingWorkspaceLocationRef = useRef(false);
  const hasProcessedInitialWorkspaceLocationRef = useRef(false);
  const currentHashHistoryStateRef = useRef<unknown>(
    typeof window === 'undefined' ? null : window.history?.state
  );
  const pendingExternalHashNavigationRef = useRef('');
  const quotaRequestVersionsRef = useRef<Map<string, number>>(new Map());
  const resettingQuotaKeysRef = useRef<Set<string>>(new Set());
  const codexResetCreditDetailRequestsRef = useRef<
    Map<string, CodexResetCreditRequestEntry>
  >(new Map());
  const codexResetCreditAutoFetchAttemptedSignaturesRef = useRef<Set<string>>(new Set());
  const identityCopyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const accountSortDropdownRef = useRef<HTMLDivElement | null>(null);
  const accountSortTriggerRef = useRef<HTMLButtonElement | null>(null);
  const accountSortOptionRefs = useRef<Map<AccountSortFieldValue, HTMLButtonElement | null>>(
    new Map()
  );
  const detailDrawerBodyRef = useRef<HTMLDivElement | null>(null);
  const detailAnchorRef = useRef<string | null>(null);
  const [detailAnchor, setDetailAnchor] = useState<{ id: string; timestamp: number } | null>(null);
  const selectedRowKeyRef = useRef(selectedRowKey);
  const headerSnapshotContextRef = useRef({
    managerServiceBase: featureAvailability.managerServiceBase,
    managementKey,
    connectionFingerprint,
    checking: featureAvailability.checking,
    requestMonitoringAvailable: featureAvailability.requestMonitoringAvailable,
  });
  const connectionEpochRef = useRef(0);
  const activeResetBusyOwnerByKeyRef = useRef<Map<string, string>>(new Map());
  const activeResetTransactionCleanupRef = useRef<
    Map<
      string,
      {
        transactionId: string;
        cleanup: (reason: 'unmounted' | 'connection_changed') => void;
      }
    >
  >(new Map());

  useEffect(() => {
    isMountedRef.current = true;
    const resetCleanupMap = activeResetTransactionCleanupRef.current;
    return () => {
      isMountedRef.current = false;
      for (const entry of Array.from(resetCleanupMap.values())) {
        entry.cleanup('unmounted');
      }
      resetCleanupMap.clear();
    };
  }, []);

  useLayoutEffect(() => {
    const previousConnectionFingerprint = oauthEditorConnectionFingerprintRef.current;
    oauthEditorConnectionFingerprintRef.current = connectionFingerprint;
    if (previousConnectionFingerprint === connectionFingerprint) return;
    connectionEpochRef.current += 1;
    for (const entry of Array.from(activeResetTransactionCleanupRef.current.values())) {
      entry.cleanup('connection_changed');
    }
    activeResetTransactionCleanupRef.current.clear();
    setOauthExcludedEditorProvider(null);
    setOauthModelAliasEditorProvider(null);
    setAuthJsonPasteOpen(false);
    setCodexReauthTarget(null);
    codexReauthBaselineRef.current = null;
    inspectionCodexReauthBaselineRef.current = null;
    credentialMutationMarkerAttemptsRef.current.clear();
    credentialMutationMarkerExhaustedRef.current.clear();
    quotaRefreshGenerationRef.current += 1;
    quotaRefreshBatchRef.current = null;
    manualQuotaRefreshingKeysRef.current.clear();
    setManualQuotaRefreshingKeys(new Set());
    codexResetCreditDetailRequestsRef.current.clear();
    codexResetCreditAutoFetchAttemptedSignaturesRef.current.clear();
    quotaRequestVersionsRef.current.forEach((version, key) => {
      quotaRequestVersionsRef.current.set(key, version + 1);
    });
    setQuotaRefreshing(false);
  }, [connectionFingerprint]);

  useLayoutEffect(() => {
    setCredentialEvidenceBoundarySessionState((current) =>
      current.scopeKey === credentialEvidenceScopeKey
        ? current
        : {
            scopeKey: credentialEvidenceScopeKey,
            ...loadAccountCredentialEvidenceBoundaryState(credentialEvidenceScopeKey),
          }
    );
  }, [credentialEvidenceScopeKey]);

  useLayoutEffect(() => {
    if (
      !credentialEvidenceScopeKey ||
      credentialEvidenceBoundarySessionState.scopeKey !== credentialEvidenceScopeKey
    ) {
      return;
    }
    saveAccountCredentialEvidenceBoundaryState(credentialEvidenceScopeKey, {
      evidence: credentialEvidenceBoundarySessionState.evidence,
      status: credentialEvidenceBoundarySessionState.status,
    });
  }, [credentialEvidenceBoundarySessionState, credentialEvidenceScopeKey]);

  useLayoutEffect(() => {
    if (
      featureAvailability.checking ||
      managerStorageAvailable ||
      (operationalFilter !== 'cooldown' && operationalFilter !== 'automation')
    ) {
      return;
    }
    setOperationalFilter('all');
  }, [featureAvailability.checking, managerStorageAvailable, operationalFilter]);

  const loadQuotaCooldowns = useCallback(
    async (options: { throwOnError?: boolean } = {}) => {
      const requestId = quotaCooldownRequestIdRef.current + 1;
      quotaCooldownRequestIdRef.current = requestId;
      if (!featureAvailability.managerServiceBase) {
        quotaCooldownsRef.current = new Map();
        setQuotaCooldowns((current) => (current.size === 0 ? current : new Map()));
        return;
      }

      try {
        const items = await usageServiceApi.getActiveQuotaCooldowns(
          featureAvailability.managerServiceBase,
          managementKey
        );
        if (quotaCooldownRequestIdRef.current !== requestId) {
          if (options.throwOnError) throw new Error(t('notification.load_failed'));
          return;
        }
        quotaCooldownsLoadedRef.current = true;
        capturePendingCooldownEvidenceBaselineRef.current(items);
        const next = new Map<string, QuotaCooldownInfo>();
        for (const item of items) {
          if (!item.authFileName) continue;
          const key = getAuthFileCodexInspectionKeyForIdentity({
            fileName: item.authFileName,
            provider: item.provider,
            authIndex: item.authIndex ?? null,
            accountSnapshot: item.accountSnapshot,
          });
          const existing = next.get(key);
          if (!existing || (item.recoverAtMs ?? 0) > (existing.recoverAtMs ?? 0)) {
            next.set(key, item);
          }
        }
        quotaCooldownsRef.current = next;
        setQuotaCooldowns(next);
      } catch (error) {
        // Cooldown badges are a derived hint; keep the last known state on transient failures.
        if (options.throwOnError) throw error;
      }
    },
    [featureAvailability.managerServiceBase, managementKey, t]
  );

  const loadSharedHeaderSnapshots = useHeaderSnapshotsLoader({
    serviceBase:
      !featureAvailability.checking && featureAvailability.requestMonitoringAvailable
        ? featureAvailability.managerServiceBase
        : '',
    managementKey,
    requestGenerationRef: headerSnapshotRequestGenerationRef,
    onResponse: (response) => capturePendingHeaderEvidenceBaselineRef.current(response),
  });
  const loadHeaderSnapshots = useCallback(async () => {
    if (featureAvailability.checking) return;
    try {
      await loadSharedHeaderSnapshots();
    } finally {
      if (headerSnapshotLoadKeyRef.current === headerSnapshotLoadKey) {
        setHeaderSnapshotLoadedKey(headerSnapshotLoadKey);
      }
    }
  }, [featureAvailability.checking, headerSnapshotLoadKey, loadSharedHeaderSnapshots]);

  const loadAccountActionCandidates = useCallback(
    async (options: { throwOnError?: boolean } = {}) => {
      const requestId = accountActionCandidatesReqIdRef.current + 1;
      accountActionCandidatesReqIdRef.current = requestId;

      if (featureAvailability.checking || !featureAvailability.managerServiceBase) {
        accountActionCandidatesRef.current = [];
        setAccountActionCandidates([]);
        setAccountActionCandidatesLoading(false);
        setAccountActionCandidatesError('');
        return;
      }

      setAccountActionCandidatesLoading(true);
      setAccountActionCandidatesError('');
      try {
        const response = await usageServiceApi.listAccountActionCandidates(
          featureAvailability.managerServiceBase,
          managementKey,
          'pending',
          500
        );
        if (accountActionCandidatesReqIdRef.current !== requestId) {
          if (options.throwOnError) throw new Error(t('notification.load_failed'));
          return;
        }
        const items = response.items ?? [];
        accountActionCandidatesLoadedRef.current = true;
        capturePendingActionEvidenceBaselineRef.current(items);
        accountActionCandidatesRef.current = items;
        setAccountActionCandidates(items);
      } catch (err: unknown) {
        if (accountActionCandidatesReqIdRef.current !== requestId) {
          if (options.throwOnError) throw err;
          return;
        }
        setAccountActionCandidatesError(
          err instanceof Error ? err.message : t('notification.load_failed')
        );
        if (options.throwOnError) throw err;
      } finally {
        if (accountActionCandidatesReqIdRef.current === requestId) {
          setAccountActionCandidatesLoading(false);
        }
      }
    },
    [featureAvailability.checking, featureAvailability.managerServiceBase, managementKey, t]
  );

  const reloadInspectionCredentialArtifacts = useCallback(
    async (
      options: {
        requireSuccessfulReload?: boolean;
        loadCredentialsLast?: boolean;
      } = {}
    ): Promise<AuthFileItem[] | undefined> => {
      const credentialReloadOptions = options.requireSuccessfulReload
        ? { throwOnError: true }
        : undefined;
      const operationalReloads = [
        loadQuotaCooldowns({ throwOnError: options.requireSuccessfulReload }),
        loadAccountActionCandidates({ throwOnError: options.requireSuccessfulReload }),
      ];
      if (options.loadCredentialsLast) {
        await Promise.all(operationalReloads);
        return loadFiles(credentialReloadOptions);
      }
      const [reloadedFiles] = await Promise.all([
        loadFiles(credentialReloadOptions),
        ...operationalReloads,
      ]);
      return reloadedFiles;
    },
    [loadAccountActionCandidates, loadFiles, loadQuotaCooldowns]
  );

  const synchronizeExternalCredentialMutationMarkers = useCallback(
    async (options: { force?: boolean } = {}) => {
      const force = options.force === true;
      const synchronizationScopeKey = credentialEvidenceScopeKey;
      const markers = listAccountCredentialMutationMarkers(connectionFingerprint).filter(
        (marker) => {
          if (consumedCredentialMutationMarkerIdsRef.current.has(marker.id)) return false;
          if (force) return true;
          const currentEvidence = JSON.stringify(
            createAccountCredentialMutationBaseline(files, marker.provider)
          );
          const exhaustedEvidence = credentialMutationMarkerExhaustedRef.current.get(marker.id);
          return exhaustedEvidence !== `${synchronizationScopeKey}\u001e${currentEvidence}`;
        }
      );
      if (markers.length === 0) return false;
      const pendingSynchronization =
        credentialMutationMarkerSynchronizationsRef.current.get(synchronizationScopeKey);
      if (pendingSynchronization) return pendingSynchronization;

      const synchronization = (async () => {
        try {
          const markersByProvider = new Map<string, AccountCredentialMutationMarker[]>();
          markers.forEach((marker) => {
            const providerMarkers = markersByProvider.get(marker.provider) ?? [];
            providerMarkers.push(marker);
            markersByProvider.set(marker.provider, providerMarkers);
          });

          const retry = await runCredentialVisibilityRetry<AuthFileItem[]>({
            load: async () => {
              const reloadedFiles = await reloadInspectionCredentialArtifacts({
                requireSuccessfulReload: true,
                loadCredentialsLast: true,
              });
              if (!reloadedFiles) throw new Error(t('notification.refresh_failed'));
              return reloadedFiles;
            },
            isUnconfirmed: (reloadedFiles) =>
              markers.some(
                (marker) => !hasAccountCredentialMutationEvidence(marker, reloadedFiles)
              ),
            isActive: () =>
              isMountedRef.current &&
              activeCredentialEvidenceScopeKeyRef.current === synchronizationScopeKey,
          });
          if (
            retry.cancelled ||
            activeCredentialEvidenceScopeKeyRef.current !== synchronizationScopeKey ||
            !retry.value
          ) {
            return false;
          }
          const reloadedFiles = retry.value;
          const consumedIds: string[] = [];
          markersByProvider.forEach((providerMarkers, provider) => {
            const observedEvidence = JSON.stringify(
              createAccountCredentialMutationBaseline(reloadedFiles, provider)
            );
            const evidencedMarkers = providerMarkers.filter((marker) =>
              hasAccountCredentialMutationEvidence(marker, reloadedFiles)
            );
            providerMarkers
              .filter((marker) => !evidencedMarkers.includes(marker))
              .forEach((marker) => {
                credentialMutationMarkerAttemptsRef.current.set(marker.id, observedEvidence);
                if (retry.exhausted) {
                  credentialMutationMarkerExhaustedRef.current.set(
                    marker.id,
                    `${synchronizationScopeKey}\u001e${observedEvidence}`
                  );
                }
              });
            const sortedEvidencedMarkers = [...evidencedMarkers].sort(
              (left, right) =>
                left.createdAtMs - right.createdAtMs || left.id.localeCompare(right.id)
            );
            if (sortedEvidencedMarkers.length === 0) return;
            let providerConsumed = false;
            sortedEvidencedMarkers.forEach((marker) => {
              const markerFiles = marker.requireObservedMutation
                ? resolveAccountCredentialMutationFiles(marker, reloadedFiles)
                : reloadedFiles.filter((file) => normalizeAccountProvider(file) === provider);
              const affectedFilesBySelectionKey = new Map<string, AuthFileItem>();
              markerFiles.forEach((file) => {
                affectedFilesBySelectionKey.set(getAuthFileSelectionKey(file), file);
              });
              const targetFiles = invalidateProviderCredentialEvidenceRef.current(
                provider,
                marker.createdAtMs,
                {
                  credentialFiles: Array.from(affectedFilesBySelectionKey.values()),
                  inventoryFiles: reloadedFiles,
                  supersedeRequests: false,
                  scope: marker.requireObservedMutation ? 'credential' : 'provider',
                }
              );
              if (targetFiles.length === 0) return;
              consumedIds.push(marker.id);
              credentialMutationMarkerAttemptsRef.current.delete(marker.id);
              credentialMutationMarkerExhaustedRef.current.delete(marker.id);
              providerConsumed = true;
            });
            if (!providerConsumed) return;
            publishAccountCredentialMutationRevision({
              connectionFingerprint,
              provider,
              kind: 'oauth',
            });
          });
          if (consumedIds.length === 0) return false;
          consumedIds.forEach((id) => consumedCredentialMutationMarkerIdsRef.current.add(id));
          acknowledgeAccountCredentialMutationMarkers(consumedIds);
          return true;
        } catch {
          // Keep the marker for a future explicit refresh when auth-files is unavailable.
          return false;
        } finally {
          credentialMutationMarkerSynchronizationsRef.current.delete(synchronizationScopeKey);
        }
      })();
      credentialMutationMarkerSynchronizationsRef.current.set(
        synchronizationScopeKey,
        synchronization
      );
      return synchronization;
    },
    [
      connectionFingerprint,
      credentialEvidenceScopeKey,
      files,
      reloadInspectionCredentialArtifacts,
      t,
    ]
  );

  const getInspectionCredentialMutationScopedKey = useCallback(
    (
      snapshot: CredentialInspectionSnapshot | null | undefined,
      requireLatestCompletedRun: boolean
    ) => {
      if (!snapshot) return null;
      const mutationKey = getServerCredentialMutationSyncKey(snapshot, {
        requireLatestCompletedRun,
      });
      if (!mutationKey) return null;
      return [credentialEvidenceScopeKey, mutationKey].join('\u001e');
    },
    [credentialEvidenceScopeKey]
  );

  const synchronizeInspectionCredentialMutations = useCallback(
    async (
      snapshot: CredentialInspectionSnapshot | null | undefined,
      requireLatestCompletedRun: boolean,
      onAttemptReload?: () => void
    ) => {
      const synchronizationScopeKey = credentialEvidenceScopeKey;
      if (activeCredentialEvidenceScopeKeyRef.current !== synchronizationScopeKey) return false;
      const scopedKey = getInspectionCredentialMutationScopedKey(
        snapshot,
        requireLatestCompletedRun
      );
      if (!scopedKey) {
        return false;
      }
      if (!requireLatestCompletedRun && snapshot) {
        pendingInspectionMutationSnapshotsRef.current.set(scopedKey, snapshot);
      }
      if (synchronizedInspectionMutationKeysRef.current.has(scopedKey)) {
        pendingInspectionMutationSnapshotsRef.current.delete(scopedKey);
        return false;
      }
      const pending = synchronizingInspectionMutationsRef.current.get(scopedKey);
      if (pending) {
        onAttemptReload?.();
        return pending;
      }

      const coveredPendingSnapshots = new Map(pendingInspectionMutationSnapshotsRef.current);
      onAttemptReload?.();
      const synchronization = (async () => {
        try {
          await reloadInspectionCredentialArtifacts({ requireSuccessfulReload: true });
          if (activeCredentialEvidenceScopeKeyRef.current !== synchronizationScopeKey) {
            return false;
          }
          synchronizedInspectionMutationKeysRef.current.add(scopedKey);
          coveredPendingSnapshots.forEach((pendingSnapshot, pendingKey) => {
            if (pendingInspectionMutationSnapshotsRef.current.get(pendingKey) !== pendingSnapshot) {
              return;
            }
            synchronizedInspectionMutationKeysRef.current.add(pendingKey);
            pendingInspectionMutationSnapshotsRef.current.delete(pendingKey);
          });
          return true;
        } catch {
          return false;
        } finally {
          synchronizingInspectionMutationsRef.current.delete(scopedKey);
        }
      })();
      synchronizingInspectionMutationsRef.current.set(scopedKey, synchronization);
      return synchronization;
    },
    [
      credentialEvidenceScopeKey,
      getInspectionCredentialMutationScopedKey,
      reloadInspectionCredentialArtifacts,
    ]
  );

  const retryPendingInspectionCredentialMutations = useCallback(
    async (onAttemptReload?: () => void) => {
      const pendingSnapshot = Array.from(
        pendingInspectionMutationSnapshotsRef.current.entries()
      ).find(([key]) => key.startsWith(`${credentialEvidenceScopeKey}\u001e`))?.[1];
      if (!pendingSnapshot) return false;
      return synchronizeInspectionCredentialMutations(pendingSnapshot, false, onAttemptReload);
    },
    [credentialEvidenceScopeKey, synchronizeInspectionCredentialMutations]
  );

  const synchronizeInspectionSummaryAndMutations = useCallback(async () => {
    const refreshScopeKey = credentialEvidenceScopeKey;
    const snapshot = await loadInspectionSummary();
    if (activeCredentialEvidenceScopeKeyRef.current !== refreshScopeKey) {
      return { attemptedCredentialReload: false };
    }
    if (snapshot) capturePendingInspectionEvidenceBaselineRef.current(snapshot);
    let attemptedCredentialReload = false;
    const markCredentialReloadAttempted = () => {
      attemptedCredentialReload = true;
    };
    const synchronizedLatest = await synchronizeInspectionCredentialMutations(
      snapshot,
      true,
      markCredentialReloadAttempted
    );
    if (!synchronizedLatest) {
      await retryPendingInspectionCredentialMutations(markCredentialReloadAttempted);
    }
    return { attemptedCredentialReload };
  }, [
    credentialEvidenceScopeKey,
    loadInspectionSummary,
    retryPendingInspectionCredentialMutations,
    synchronizeInspectionCredentialMutations,
  ]);

  const loadInspectionSummaryAndSynchronize = useCallback(async () => {
    await synchronizeInspectionSummaryAndMutations();
  }, [synchronizeInspectionSummaryAndMutations]);

  useLayoutEffect(() => {
    const prev = headerSnapshotContextRef.current;
    const connectionScopeChanged =
      prev.managerServiceBase !== featureAvailability.managerServiceBase ||
      prev.managementKey !== managementKey ||
      prev.connectionFingerprint !== connectionFingerprint;
    const monitoringCapabilityChanged =
      prev.requestMonitoringAvailable !== featureAvailability.requestMonitoringAvailable;
    const checkingChanged = prev.checking !== featureAvailability.checking;
    if (!connectionScopeChanged && !monitoringCapabilityChanged && !checkingChanged) {
      return;
    }
    headerSnapshotContextRef.current = {
      managerServiceBase: featureAvailability.managerServiceBase,
      managementKey,
      connectionFingerprint,
      checking: featureAvailability.checking,
      requestMonitoringAvailable: featureAvailability.requestMonitoringAvailable,
    };
    // A checking-only transition invalidates in-flight history requests, but
    // must not discard the last verified history or quota-window presentation.
    // Actual connection/capability changes still clear the scoped snapshots.
    if (!connectionScopeChanged && !monitoringCapabilityChanged) {
      accountHistoryAutoAbortRef.current?.abort();
      accountHistoryAutoAbortRef.current = null;
      accountHistoryTargetAbortRef.current?.abort();
      accountHistoryTargetAbortRef.current = null;
      accountHistoryRefreshRequestIdRef.current += 1;
      accountHistoryRefreshPromiseRef.current = null;
      accountHistoryAutoLoadKeyRef.current = null;
      accountHistoryAutoRequestContextKeyRef.current = null;
      setHistoryRefreshing(false);
      return;
    }
    quotaCooldownRequestIdRef.current += 1;
    accountHistoryAutoAbortRef.current?.abort();
    accountHistoryAutoAbortRef.current = null;
    accountHistoryTargetAbortRef.current?.abort();
    accountHistoryTargetAbortRef.current = null;
    accountHistoryRefreshRequestIdRef.current += 1;
    accountHistoryRefreshPromiseRef.current = null;
    accountHistoryRequestVersionsRef.current.clear();
    accountHistoryPendingRequestsRef.current.clear();
    accountHistoryAutoLoadKeyRef.current = null;
    accountHistoryAutoRequestContextKeyRef.current = null;
    accountActionCandidatesReqIdRef.current += 1;
    accountActionCandidatesLoadedRef.current = false;
    quotaCooldownsLoadedRef.current = false;
    if (connectionScopeChanged) {
      synchronizedInspectionMutationKeysRef.current.clear();
      synchronizingInspectionMutationsRef.current.clear();
      pendingInspectionMutationSnapshotsRef.current.clear();
      directReauthSynchronizationsRef.current.clear();
    }
    accountWindowUsageReqIdRef.current += 1;
    accountWindowUsageAbortRef.current?.abort();
    accountWindowUsageAbortRef.current = null;
    accountActionCandidatesRef.current = [];
    accountWindowUsageAutoLoadKeyRef.current = null;
    usageValuesRequestIdRef.current += 1;
    usageValuesAutoLoadKeyRef.current = null;
    detailEventsRequestIdRef.current += 1;
    detailEventsAutoLoadKeyRef.current = null;
    quotaCooldownsRef.current = new Map();
    setQuotaCooldowns(new Map());
    setAccountActionCandidates([]);
    setHeaderSnapshotLoadedKey('');
    setAccountHistoryByRowKey((current) => (current.size === 0 ? current : new Map()));
    setAccountHistoryLoading(false);
    setAccountHistoryErrorsByRowKey((current) => (current.size === 0 ? current : new Map()));
    setHistoryRefreshing(false);
    setQuotaSnapshotWindowsByRowKey((current) => (current.size === 0 ? current : new Map()));
    setAccountWindowUsageByKey((current) => (current.size === 0 ? current : new Map()));
    setListWindowUsageByKey((current) => (current.size === 0 ? current : new Map()));
    setAccountWindowUsageQueryContext(null);
    setAccountWindowUsageError('');
    setUsageRows([]);
    setDetailEventsRowKey(null);
    setDetailEvents([]);
    setDetailEventsSummary(null);
    setDetailEventsRecentFailure(null);
    setDetailEventsTotalCount(0);
    setDetailEventsHasMore(false);
    setDetailEventsNextBeforeMs(null);
    setDetailEventsNextBeforeId(null);
    setDetailEventsLoading(false);
    setDetailEventsRefreshing(false);
    setDetailEventsAppending(false);
    setDetailEventsError('');
    setSuppressedInspectionResultKeys(readCompletedAccountReauthResultKeys(connectionFingerprint));
  }, [
    connectionFingerprint,
    featureAvailability.checking,
    featureAvailability.managerServiceBase,
    featureAvailability.requestMonitoringAvailable,
    managementKey,
  ]);

  useEffect(
    () => () => {
      accountHistoryAutoAbortRef.current?.abort();
      accountHistoryTargetAbortRef.current?.abort();
      accountWindowUsageAbortRef.current?.abort();
    },
    []
  );

  const loadOauthExcluded = oauthState.loadExcluded;
  const loadOauthModelAlias = oauthState.loadModelAlias;
  const refreshOauthWorkspace = useCallback(async () => {
    await Promise.all([loadOauthExcluded(), loadOauthModelAlias()]);
  }, [loadOauthExcluded, loadOauthModelAlias]);
  const refreshAccountsWorkspace = useCallback(async () => {
    const refreshScopeKey = credentialEvidenceScopeKey;
    const synchronizedDirectReauth = await synchronizePendingAccountDirectReauthsRef.current();
    if (activeCredentialEvidenceScopeKeyRef.current !== refreshScopeKey) return;
    const synchronizedExternalArtifacts = await synchronizeExternalCredentialMutationMarkers({
      force: true,
    });
    if (activeCredentialEvidenceScopeKeyRef.current !== refreshScopeKey) return;
    const snapshot = await loadInspectionSummary();
    if (activeCredentialEvidenceScopeKeyRef.current !== refreshScopeKey) return;
    if (snapshot) capturePendingInspectionEvidenceBaselineRef.current(snapshot);
    const synchronizedInspectionArtifacts = await synchronizeInspectionCredentialMutations(
      snapshot,
      true
    );
    const synchronizedPendingArtifacts = synchronizedInspectionArtifacts
      ? false
      : await retryPendingInspectionCredentialMutations();
    if (activeCredentialEvidenceScopeKeyRef.current !== refreshScopeKey) return;
    await Promise.all([
      synchronizedInspectionArtifacts || synchronizedPendingArtifacts
        ? Promise.resolve()
        : synchronizedDirectReauth || synchronizedExternalArtifacts
          ? Promise.resolve()
          : loadFiles(),
      loadHeaderSnapshots(),
    ]);
    setAccountHistoryAutoRefreshRevision((current) => current + 1);
  }, [
    credentialEvidenceScopeKey,
    loadFiles,
    loadHeaderSnapshots,
    loadInspectionSummary,
    retryPendingInspectionCredentialMutations,
    synchronizeExternalCredentialMutationMarkers,
    synchronizeInspectionCredentialMutations,
  ]);
  const refreshActiveWorkspace = useAccountsWorkspaceRefresh(activeView, {
    refreshAccounts: refreshAccountsWorkspace,
    refreshHealth: loadInspectionSummaryAndSynchronize,
    refreshOauth: refreshOauthWorkspace,
  });

  const canLoadHeaderSnapshots =
    activeView === 'accounts' &&
    !featureAvailability.checking &&
    featureAvailability.requestMonitoringAvailable &&
    Boolean(featureAvailability.managerServiceBase);
  const canLoadInspectionSummary =
    activeView === 'accounts' &&
    managerStorageAvailable &&
    featureAvailability.serverCodexInspectionAvailable;
  const canPassivelyRefreshAuthFiles =
    activeView === 'accounts' &&
    connectionStatus === 'connected' &&
    Boolean(connectionFingerprint) &&
    Boolean(apiBase.trim()) &&
    Boolean(managementKey.trim());
  const canPassivelyRefreshAccounts =
    canLoadHeaderSnapshots || canLoadInspectionSummary || canPassivelyRefreshAuthFiles;
  const canPassivelyRefreshAuthFilesRef = useRef(canPassivelyRefreshAuthFiles);
  canPassivelyRefreshAuthFilesRef.current = canPassivelyRefreshAuthFiles;
  const refreshPassiveAccountsEvidence = useCallback(async () => {
    const refreshScopeKey = credentialEvidenceScopeKey;
    const refreshId = ++passiveAccountsRefreshIdRef.current;
    const isCurrentPassiveRefresh = () =>
      activeCredentialEvidenceScopeKeyRef.current === refreshScopeKey &&
      passiveAccountsRefreshIdRef.current === refreshId;
    const headerRefresh = canLoadHeaderSnapshots ? loadHeaderSnapshots() : Promise.resolve();
    const inspectionResult = canLoadInspectionSummary
      ? await synchronizeInspectionSummaryAndMutations().catch(() => ({
          attemptedCredentialReload: false,
        }))
      : { attemptedCredentialReload: false };
    const authFilesRefresh =
      canPassivelyRefreshAuthFilesRef.current &&
      !inspectionResult.attemptedCredentialReload &&
      isCurrentPassiveRefresh()
        ? loadFiles({ silent: true })
        : Promise.resolve();
    await Promise.all([headerRefresh, authFilesRefresh]);
    if (!isCurrentPassiveRefresh()) return;
    if (canLoadHeaderSnapshots || canLoadInspectionSummary) {
      setAccountHistoryAutoRefreshRevision((current) => current + 1);
    }
  }, [
    canLoadHeaderSnapshots,
    canLoadInspectionSummary,
    credentialEvidenceScopeKey,
    loadFiles,
    loadHeaderSnapshots,
    synchronizeInspectionSummaryAndMutations,
  ]);

  useHeaderRefresh(refreshActiveWorkspace);

  useEffect(() => {
    void loadFiles();
  }, [connectionFingerprint, loadFiles]);

  useEffect(() => {
    if (!connectionFingerprint || loading || error) return;
    void synchronizePendingAccountDirectReauthsRef.current({ reload: false });
  }, [connectionFingerprint, error, files, loading]);

  useEffect(() => {
    if (!connectionFingerprint || loading || error) return;
    void synchronizeExternalCredentialMutationMarkers();
  }, [connectionFingerprint, error, files, loading, synchronizeExternalCredentialMutationMarkers]);

  useEffect(() => {
    if (loading || error) return;
    setCredentialEvidenceBoundaries((current) =>
      releaseObservedRawStatusBoundaries(current, files)
    );
    setCredentialStatusBoundaries((current) => releaseObservedRawStatusBoundaries(current, files));
  }, [error, files, loading, setCredentialEvidenceBoundaries, setCredentialStatusBoundaries]);

  useEffect(() => {
    if (activeView === 'accounts') return;
    void refreshActiveWorkspace();
  }, [activeView, connectionFingerprint, refreshActiveWorkspace]);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const updateVisibility = () => setDocumentVisible(document.visibilityState !== 'hidden');
    document.addEventListener('visibilitychange', updateVisibility);
    return () => document.removeEventListener('visibilitychange', updateVisibility);
  }, []);

  useEffect(() => {
    const regainedVisibility = documentVisible && !previousDocumentVisibleRef.current;
    previousDocumentVisibleRef.current = documentVisible;
    if (!regainedVisibility || activeView !== 'accounts' || !canPassivelyRefreshAccounts) return;
    void refreshPassiveAccountsEvidence();
  }, [activeView, canPassivelyRefreshAccounts, documentVisible, refreshPassiveAccountsEvidence]);

  useInterval(
    () => {
      void refreshPassiveAccountsEvidence();
    },
    activeView === 'accounts' && documentVisible && canPassivelyRefreshAccounts
      ? PASSIVE_ACCOUNTS_EVIDENCE_REFRESH_MS
      : null
  );

  useEffect(() => {
    if (!canPassivelyRefreshAccounts) {
      passiveAccountsRefreshIdRef.current += 1;
    }
    return () => {
      passiveAccountsRefreshIdRef.current += 1;
    };
  }, [canPassivelyRefreshAccounts]);

  useEffect(
    () => () => {
      if (identityCopyTimerRef.current !== null) {
        clearTimeout(identityCopyTimerRef.current);
      }
    },
    []
  );

  useEffect(() => {
    if (!isAccountSortDropdownOpen || typeof document === 'undefined') return;

    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as Node;
      if (!accountSortDropdownRef.current?.contains(target)) {
        setIsAccountSortDropdownOpen(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isAccountSortDropdownOpen]);

  useEffect(() => {
    if (!isAccountSortDropdownOpen || highlightedAccountSortIndex < 0) return;
    const highlightedOption = ACCOUNT_SORT_FIELD_OPTIONS[highlightedAccountSortIndex];
    if (!highlightedOption) return;
    accountSortOptionRefs.current.get(highlightedOption.value)?.focus();
  }, [highlightedAccountSortIndex, isAccountSortDropdownOpen]);

  const handleSavePastedAuthJson = useCallback(
    async (type: AuthJsonInputType, fileName: string, jsonText: string) => {
      const saveConnectionFingerprint = connectionFingerprint;
      await savePastedAuthJson(type, fileName, jsonText);
      if (oauthEditorConnectionFingerprintRef.current !== saveConnectionFingerprint) return;
      setAuthJsonPasteOpen(false);
    },
    [connectionFingerprint, savePastedAuthJson]
  );

  const credentialFileNameCounts = useMemo(
    () =>
      files.reduce((counts, file) => {
        counts.set(file.name, (counts.get(file.name) ?? 0) + 1);
        return counts;
      }, new Map<string, number>()),
    [files]
  );

  const buildCurrentCredentialEvidenceBoundary = useCallback(
    ({
      targetFiles,
      inventoryFiles = files,
      fallbackFileNames = [],
      sourceFileNames = [],
      localAtMs = Date.now(),
      authenticationAtMs = 0,
      actionCandidateItems,
      quotaCooldownItems,
    }: {
      targetFiles: AuthFileItem[];
      inventoryFiles?: readonly AuthFileItem[];
      fallbackFileNames?: string[];
      sourceFileNames?: string[];
      localAtMs?: number;
      authenticationAtMs?: number;
      actionCandidateItems?: readonly AccountActionCandidate[];
      quotaCooldownItems?: Iterable<QuotaCooldownInfo>;
    }): AccountCredentialEvidenceBoundary => {
      const currentInspectionSnapshot = inspectionSnapshotRef.current;
      const currentInspectionResults = currentInspectionSnapshot?.results ?? [];
      const inventoryFileNameCounts = inventoryFiles.reduce((counts, file) => {
        counts.set(file.name, (counts.get(file.name) ?? 0) + 1);
        return counts;
      }, new Map<string, number>());
      const currentInspectionBySelectionKey = buildAccountInspectionBySelectionKey(
        [...inventoryFiles],
        currentInspectionResults
      );
      const currentHeaderLookup = buildUsageHeaderSnapshotLookup(headerSnapshots);
      const fallbackNames = new Set(fallbackFileNames.map((name) => name.trim()).filter(Boolean));
      const sourceNames = new Set(sourceFileNames.map((name) => name.trim()).filter(Boolean));
      const targetIdentityKeys = new Set(targetFiles.map(getAuthFileCodexInspectionKeyForFile));
      const uniqueTargetFileNames = new Set(
        targetFiles
          .filter((file) => inventoryFileNameCounts.get(file.name) === 1)
          .map((file) => file.name)
      );
      const getFilenameOnlyIdentityKey = (fileName: string) =>
        getAuthFileCodexInspectionKeyForIdentity({ fileName });
      let inspectionAtMs = 0;
      let headerAtMs = 0;
      let actionAtMs = 0;
      let authenticationActionAtMs = 0;
      let quotaActionAtMs = 0;
      let cooldownAtMs = 0;
      let rawStatusAtMs = 0;
      const rawStatusMessages = new Set<string>();
      const rawStatusCodes = new Set<number>();
      const currentActionCandidates = actionCandidateItems ?? accountActionCandidatesRef.current;
      const currentQuotaCooldowns = quotaCooldownItems ?? quotaCooldownsRef.current.values();

      targetFiles.forEach((file) => {
        const inspection = currentInspectionBySelectionKey.get(getAuthFileSelectionKey(file));
        inspectionAtMs = Math.max(inspectionAtMs, inspection?.createdAtMs ?? 0);
        const headerSnapshot = getHighConfidenceUsageHeaderSnapshotForAuthFile(
          currentHeaderLookup,
          file
        );
        headerAtMs = Math.max(headerAtMs, headerSnapshot?.timestamp_ms ?? 0);
        const rawStatusMessage = readAccountRawStatusMessage(file);
        if (rawStatusMessage) rawStatusMessages.add(rawStatusMessage);
        getAuthFileCredentialStatusCodes(file).forEach((statusCode) =>
          rawStatusCodes.add(statusCode)
        );
        rawStatusAtMs = Math.max(rawStatusAtMs, readAuthFileUpdatedAtMs(file) ?? 0);
      });

      if (fallbackNames.size > 0 || sourceNames.size > 0) {
        currentInspectionResults.forEach((result) => {
          const fileName = result.fileName.trim();
          const identityKey = getAuthFileCodexInspectionKeyForIdentity({
            fileName,
            runtimeId: result.runtimeId,
            provider: result.provider,
            authIndex: result.authIndex,
            accountId: result.accountId,
            accountSnapshot: result.accountSnapshot,
          });
          if (
            !sourceNames.has(fileName) &&
            (!fallbackNames.has(fileName) || identityKey !== getFilenameOnlyIdentityKey(fileName))
          ) {
            return;
          }
          inspectionAtMs = Math.max(inspectionAtMs, result.createdAtMs);
        });
        headerSnapshots.forEach((snapshot) => {
          const fileName = snapshot.auth_file_snapshot?.trim() ?? '';
          const authIndex =
            snapshot.auth_index === null || snapshot.auth_index === undefined
              ? ''
              : String(snapshot.auth_index).trim();
          if (!sourceNames.has(fileName) && (!fallbackNames.has(fileName) || authIndex)) return;
          headerAtMs = Math.max(headerAtMs, snapshot.timestamp_ms);
        });
        inventoryFiles.forEach((file) => {
          const isUniqueFallbackFile =
            fallbackNames.has(file.name) && inventoryFileNameCounts.get(file.name) === 1;
          if (!sourceNames.has(file.name) && !isUniqueFallbackFile) return;
          const rawStatusMessage = readAccountRawStatusMessage(file);
          if (rawStatusMessage) rawStatusMessages.add(rawStatusMessage);
          getAuthFileCredentialStatusCodes(file).forEach((statusCode) =>
            rawStatusCodes.add(statusCode)
          );
          rawStatusAtMs = Math.max(rawStatusAtMs, readAuthFileUpdatedAtMs(file) ?? 0);
        });
      }

      currentActionCandidates.forEach((candidate) => {
        const fileName = candidate.authFileName.trim();
        const identityKey = getAccountOperationalItemIdentityKey(candidate);
        const matchesTarget =
          targetIdentityKeys.has(identityKey) ||
          (uniqueTargetFileNames.has(fileName) &&
            identityKey === getFilenameOnlyIdentityKey(fileName));
        const matchesFallback =
          fallbackNames.has(fileName) && identityKey === getFilenameOnlyIdentityKey(fileName);
        if (!sourceNames.has(fileName) && !matchesTarget && !matchesFallback) return;
        const candidateAtMs = Math.max(
          candidate.updatedAtMs,
          candidate.lastSeenAtMs,
          candidate.createdAtMs
        );
        actionAtMs = Math.max(actionAtMs, candidateAtMs);
        const actionType = candidate.actionType.trim().toLowerCase();
        if (actionType === 'reauth' || actionType === 'delete') {
          authenticationActionAtMs = Math.max(authenticationActionAtMs, candidateAtMs);
        } else if (actionType === 'disable' || actionType === 'enable') {
          quotaActionAtMs = Math.max(quotaActionAtMs, candidateAtMs);
        }
      });
      for (const cooldown of currentQuotaCooldowns) {
        const fileName = cooldown.authFileName.trim();
        const identityKey = getAccountOperationalItemIdentityKey(cooldown);
        const matchesTarget =
          targetIdentityKeys.has(identityKey) ||
          (uniqueTargetFileNames.has(fileName) &&
            identityKey === getFilenameOnlyIdentityKey(fileName));
        const matchesFallback =
          fallbackNames.has(fileName) && identityKey === getFilenameOnlyIdentityKey(fileName);
        if (!sourceNames.has(fileName) && !matchesTarget && !matchesFallback) continue;
        cooldownAtMs = Math.max(
          cooldownAtMs,
          cooldown.disabledAtMs ?? 0,
          cooldown.createdAtMs ?? 0
        );
      }

      return {
        localAtMs,
        inspectionAtMs,
        inspectionBaselinePending: currentInspectionSnapshot === null,
        headerAtMs,
        headerBaselinePending:
          !featureAvailability.checking &&
          featureAvailability.requestMonitoringAvailable &&
          Boolean(featureAvailability.managerServiceBase) &&
          headerSnapshotsLoadedAtMs <= 0,
        actionAtMs,
        actionBaselinePending: managerStorageAvailable && !accountActionCandidatesLoadedRef.current,
        authenticationActionAtMs,
        authenticationActionBaselinePending: false,
        quotaActionAtMs,
        quotaActionBaselinePending: false,
        cooldownAtMs,
        cooldownBaselinePending: managerStorageAvailable && !quotaCooldownsLoadedRef.current,
        fallbackInspectionAtMs: 0,
        fallbackHeaderAtMs: 0,
        fallbackActionAtMs: 0,
        fallbackCooldownAtMs: 0,
        authenticationAtMs,
        rawStatusAtMs,
        rawStatusMessages: Array.from(rawStatusMessages),
        rawStatusCodes: Array.from(rawStatusCodes),
      };
    },
    [
      featureAvailability.checking,
      featureAvailability.managerServiceBase,
      featureAvailability.requestMonitoringAvailable,
      files,
      headerSnapshots,
      headerSnapshotsLoadedAtMs,
      managerStorageAvailable,
    ]
  );

  const invalidateCodexCredentialEvidenceForSourceFiles = useCallback(
    (fileNames: string[]): void => {
      const names = new Set(fileNames.map((name) => name.trim()).filter(Boolean));
      if (names.size === 0) return;
      headerSnapshotRequestGenerationRef.current += 1;
      invalidateInspectionSummaryRequest();
      quotaCooldownRequestIdRef.current += 1;
      accountActionCandidatesReqIdRef.current += 1;
      setAccountActionCandidatesLoading(false);
      const matchedFiles = files.filter((file) => names.has(file.name));
      const invalidatedAtMs = Date.now();
      const boundaryEntries: Array<readonly [string, AccountCredentialEvidenceBoundary]> = [
        ...Array.from(
          names,
          (name) =>
            [
              getCredentialEvidenceSourceFileBoundaryKey(name),
              mirrorAccountCredentialEvidenceBoundaryToFallback(
                buildCurrentCredentialEvidenceBoundary({
                  targetFiles: [],
                  sourceFileNames: [name],
                  localAtMs: invalidatedAtMs,
                })
              ),
            ] as const
        ),
        ...matchedFiles.map(
          (file) =>
            [
              getAuthFileSelectionKey(file),
              buildCurrentCredentialEvidenceBoundary({
                targetFiles: [file],
                localAtMs: invalidatedAtMs,
              }),
            ] as const
        ),
      ];
      setCredentialEvidenceBoundaries((current) =>
        upsertAccountCredentialEvidenceBoundaries(current, boundaryEntries)
      );

      const requestKeys = new Set<string>();
      matchedFiles.forEach((file) => {
        if (normalizeAccountProvider(file) !== CODEX_CONFIG.type) return;
        requestKeys.add(CODEX_CONFIG.getStoreKey?.(file) ?? file.name);
        requestKeys.add(file.name);
      });
      requestKeys.forEach((key) => {
        beginAccountQuotaRequest(quotaRequestVersionsRef.current, `${CODEX_CONFIG.type}:${key}`);
      });
      setCodexQuota((current) => {
        let changed = false;
        const next = { ...current };
        Object.entries(current).forEach(([key, state]) => {
          const scopedName = state.authFileName?.trim() ?? '';
          if (!names.has(key) && (!scopedName || !names.has(scopedName)) && !requestKeys.has(key)) {
            return;
          }
          delete next[key];
          changed = true;
        });
        return changed ? next : current;
      });
    },
    [
      buildCurrentCredentialEvidenceBoundary,
      files,
      invalidateInspectionSummaryRequest,
      setCredentialEvidenceBoundaries,
      setCodexQuota,
    ]
  );

  const invalidateCodexCredentialEvidenceForSelectionKeys = useCallback(
    (selectionKeys: string[]): void => {
      const keys = new Set(selectionKeys.filter((key) => key.length > 0));
      if (keys.size === 0) return;
      headerSnapshotRequestGenerationRef.current += 1;
      invalidateInspectionSummaryRequest();
      quotaCooldownRequestIdRef.current += 1;
      accountActionCandidatesReqIdRef.current += 1;
      setAccountActionCandidatesLoading(false);
      const matchedFiles = files.filter((file) => keys.has(getAuthFileSelectionKey(file)));
      const invalidatedAtMs = Date.now();
      const relevantFileNames = new Set(
        Array.from(keys, getAuthFileNameFromSelectionKey)
          .map((name) => name.trim())
          .filter(Boolean)
      );
      matchedFiles.forEach((file) => relevantFileNames.add(file.name));
      const fallbackBoundariesByFileName = new Map(
        Array.from(relevantFileNames, (fileName) => [
          fileName,
          toFallbackAccountCredentialEvidenceBoundary(
            buildCurrentCredentialEvidenceBoundary({
              targetFiles: [],
              fallbackFileNames: [fileName],
              localAtMs: invalidatedAtMs,
            })
          ),
        ])
      );
      const exactBoundariesBySelectionKey = new Map<string, AccountCredentialEvidenceBoundary>();
      const replacementBoundariesByFileName = new Map<string, AccountCredentialEvidenceBoundary>();
      matchedFiles.forEach((file) => {
        const replacementBoundary = mergeAccountCredentialEvidenceBoundaries(
          buildCurrentCredentialEvidenceBoundary({
            targetFiles: [file],
            localAtMs: invalidatedAtMs,
          }),
          fallbackBoundariesByFileName.get(file.name)
        );
        exactBoundariesBySelectionKey.set(getAuthFileSelectionKey(file), replacementBoundary);
        replacementBoundariesByFileName.set(
          file.name,
          mergeAccountCredentialEvidenceBoundaries(
            replacementBoundariesByFileName.get(file.name),
            replacementBoundary
          )
        );
      });
      setCredentialEvidenceBoundaries((current) =>
        upsertAccountCredentialEvidenceBoundaries(
          current,
          Array.from(keys, (key) => {
            const fileName = getAuthFileNameFromSelectionKey(key).trim();
            return [
              key,
              exactBoundariesBySelectionKey.get(key) ??
                replacementBoundariesByFileName.get(fileName) ??
                fallbackBoundariesByFileName.get(fileName) ??
                EMPTY_ACCOUNT_CREDENTIAL_EVIDENCE_BOUNDARY,
            ] as const;
          })
        )
      );

      const invalidatedSelectionKeys = new Set(
        matchedFiles.map((file) => getAuthFileSelectionKey(file))
      );
      const invalidatedStoreKeys = new Set(
        matchedFiles.map((file) => CODEX_CONFIG.getStoreKey?.(file) ?? file.name)
      );
      const preservedFiles = files.filter(
        (file) =>
          relevantFileNames.has(file.name) &&
          !invalidatedSelectionKeys.has(getAuthFileSelectionKey(file))
      );
      invalidatedStoreKeys.forEach((storeKey) => {
        beginAccountQuotaRequest(
          quotaRequestVersionsRef.current,
          `${CODEX_CONFIG.type}:${storeKey}`
        );
      });
      setCodexQuota((current) =>
        pruneCodexQuotaStatesForCredentialMutation(current, {
          affectedFileNames: relevantFileNames,
          invalidatedStoreKeys,
          preservedFiles,
        })
      );
    },
    [
      buildCurrentCredentialEvidenceBoundary,
      files,
      invalidateInspectionSummaryRequest,
      setCredentialEvidenceBoundaries,
      setCodexQuota,
    ]
  );

  const invalidateCodexCredentialStatusForSelectionKeys = useCallback(
    (
      selectionKeys: string[],
      options: {
        supersedeActionEvidence?: boolean;
        supersedeAuthenticationActionEvidence?: boolean;
        supersedeQuotaActionEvidence?: boolean;
        supersedeCooldownEvidence?: boolean;
      } = {}
    ): void => {
      const keys = new Set(selectionKeys.filter((key) => key.length > 0));
      if (keys.size === 0) return;
      invalidateInspectionSummaryRequest();
      if (
        options.supersedeActionEvidence ||
        options.supersedeAuthenticationActionEvidence ||
        options.supersedeQuotaActionEvidence
      ) {
        accountActionCandidatesReqIdRef.current += 1;
        setAccountActionCandidatesLoading(false);
      }
      if (options.supersedeCooldownEvidence) {
        quotaCooldownRequestIdRef.current += 1;
      }
      const invalidatedAtMs = Date.now();
      const matchedFiles = files.filter((file) => keys.has(getAuthFileSelectionKey(file)));
      const statusBoundariesBySelectionKey = new Map(
        matchedFiles.map((file) => {
          const currentBoundary = buildCurrentCredentialEvidenceBoundary({
            targetFiles: [file],
            localAtMs: invalidatedAtMs,
          });
          return [
            getAuthFileSelectionKey(file),
            {
              ...currentBoundary,
              headerAtMs: 0,
              headerBaselinePending: false,
              actionAtMs: options.supersedeActionEvidence ? currentBoundary.actionAtMs : 0,
              actionBaselinePending:
                options.supersedeActionEvidence === true &&
                currentBoundary.actionBaselinePending === true,
              authenticationActionAtMs: options.supersedeAuthenticationActionEvidence
                ? currentBoundary.authenticationActionAtMs
                : 0,
              authenticationActionBaselinePending:
                options.supersedeAuthenticationActionEvidence === true &&
                currentBoundary.actionBaselinePending === true,
              quotaActionAtMs: options.supersedeQuotaActionEvidence
                ? currentBoundary.quotaActionAtMs
                : 0,
              quotaActionBaselinePending:
                options.supersedeQuotaActionEvidence === true &&
                currentBoundary.actionBaselinePending === true,
              cooldownAtMs: options.supersedeCooldownEvidence ? currentBoundary.cooldownAtMs : 0,
              cooldownBaselinePending:
                options.supersedeCooldownEvidence === true &&
                currentBoundary.cooldownBaselinePending === true,
              fallbackInspectionAtMs: 0,
              fallbackInspectionBaselinePending: false,
              fallbackHeaderAtMs: 0,
              fallbackHeaderBaselinePending: false,
              fallbackActionAtMs: 0,
              fallbackActionBaselinePending: false,
              fallbackCooldownAtMs: 0,
              fallbackCooldownBaselinePending: false,
            },
          ] as const;
        })
      );
      setCredentialStatusBoundaries((current) => {
        const next = new Map(current);
        keys.forEach((key) => {
          const statusBoundary =
            statusBoundariesBySelectionKey.get(key) ?? EMPTY_ACCOUNT_CREDENTIAL_EVIDENCE_BOUNDARY;
          next.set(key, {
            ...mergeAccountCredentialEvidenceBoundaries(current.get(key), statusBoundary),
            rawStatusAtMs: statusBoundary.rawStatusAtMs,
            rawStatusMessages: statusBoundary.rawStatusMessages,
            rawStatusCodes: statusBoundary.rawStatusCodes,
          });
        });
        return next;
      });
    },
    [
      buildCurrentCredentialEvidenceBoundary,
      files,
      invalidateInspectionSummaryRequest,
      setCredentialStatusBoundaries,
    ]
  );

  const invalidateProviderCredentialEvidence = useCallback(
    (
      provider: string,
      createdAtMs: number,
      options: {
        credentialFiles?: readonly AuthFileItem[];
        inventoryFiles?: readonly AuthFileItem[];
        supersedeRequests?: boolean;
        scope?: 'provider' | 'credential';
      } = {}
    ): AuthFileItem[] => {
      const normalizedProvider = provider.trim().toLowerCase().replace(/_/g, '-');
      if (!normalizedProvider) return [];
      const scope = options.scope ?? 'provider';
      const credentialFiles = options.credentialFiles ?? files;
      const inventoryFiles = options.inventoryFiles ?? files;
      const supersedeRequests = options.supersedeRequests !== false;
      const targetFiles =
        scope === 'credential' && !options.credentialFiles
          ? []
          : credentialFiles.filter((file) => normalizeAccountProvider(file) === normalizedProvider);
      if (targetFiles.length === 0) return [];
      const targetSelectionKeys = new Set(targetFiles.map((file) => getAuthFileSelectionKey(file)));
      const preservedFiles =
        scope === 'credential'
          ? inventoryFiles.filter(
              (file) =>
                normalizeAccountProvider(file) === normalizedProvider &&
                !targetSelectionKeys.has(getAuthFileSelectionKey(file))
            )
          : [];
      const providerBoundary = buildProviderCredentialMutationBoundary(createdAtMs);
      const rawStatusBoundaryEntries = targetFiles.flatMap((file) => {
        const boundary = buildCredentialMutationRawStatusBoundary(file, createdAtMs);
        return boundary ? ([[getAuthFileSelectionKey(file), boundary]] as const) : [];
      });
      const credentialBoundaryEntries =
        scope === 'credential'
          ? targetFiles.map((file) => [getAuthFileSelectionKey(file), providerBoundary] as const)
          : [];
      const boundaryEntries: Array<readonly [string, AccountCredentialEvidenceBoundary]> = [
        ...(scope === 'provider'
          ? [
              [
                getCredentialEvidenceProviderBoundaryKey(normalizedProvider),
                providerBoundary,
              ] as const,
            ]
          : credentialBoundaryEntries),
        ...rawStatusBoundaryEntries,
      ];
      setCredentialEvidenceBoundaries((current) =>
        upsertAccountCredentialEvidenceBoundaries(current, boundaryEntries)
      );

      if (supersedeRequests && scope === 'provider') {
        headerSnapshotRequestGenerationRef.current += 1;
        invalidateInspectionSummaryRequest();
        accountActionCandidatesReqIdRef.current += 1;
        quotaCooldownRequestIdRef.current += 1;
        setAccountActionCandidatesLoading(false);
      }

      if (normalizedProvider === CODEX_CONFIG.type) {
        const affectedFileNames = new Set(targetFiles.map((file) => file.name));
        const invalidatedStoreKeys = new Set(
          targetFiles.map((file) => CODEX_CONFIG.getStoreKey?.(file) ?? file.name)
        );
        if (supersedeRequests) {
          invalidatedStoreKeys.forEach((storeKey) => {
            beginAccountQuotaRequest(
              quotaRequestVersionsRef.current,
              `${CODEX_CONFIG.type}:${storeKey}`
            );
          });
        }
        setCodexQuota((current) =>
          pruneCodexQuotaStatesForCredentialMutation(current, {
            affectedFileNames,
            invalidatedStoreKeys,
            preservedFiles,
            preserveEvidenceAfterMs: createdAtMs,
          })
        );
        return targetFiles;
      }

      const prune = <
        TState extends {
          authFileName?: string;
          authFileKey?: string;
          fetchedAtMs?: number;
          failedAtMs?: number;
        },
        TData,
      >(
        config: QuotaConfig<TState, TData>,
        setQuota: QuotaSetter<TState>
      ) => {
        if (supersedeRequests) {
          targetFiles.forEach((file) => {
            const storeKey = config.getStoreKey?.(file) ?? file.name;
            beginAccountQuotaRequest(quotaRequestVersionsRef.current, `${config.type}:${storeKey}`);
          });
        }
        setQuota((current) =>
          pruneCredentialQuotaStatesForProviderMutation(
            current,
            targetFiles,
            (file) => config.getStoreKey?.(file) ?? file.name,
            createdAtMs,
            preservedFiles
          )
        );
      };
      switch (normalizedProvider) {
        case CLAUDE_CONFIG.type:
          prune(CLAUDE_CONFIG, setClaudeQuota);
          break;
        case ANTIGRAVITY_CONFIG.type:
          prune(ANTIGRAVITY_CONFIG, setAntigravityQuota);
          break;
        case KIMI_CONFIG.type:
          prune(KIMI_CONFIG, setKimiQuota);
          break;
        case XAI_CONFIG.type:
          prune(XAI_CONFIG, setXaiQuota);
          break;
        case DEVIN_CONFIG.type:
          prune(DEVIN_CONFIG, setDevinQuota);
          break;
        case META_CONFIG.type:
          prune(META_CONFIG, setMetaQuota);
          break;
        default:
          break;
      }
      return targetFiles;
    },
    [
      files,
      invalidateInspectionSummaryRequest,
      setAntigravityQuota,
      setClaudeQuota,
      setCredentialEvidenceBoundaries,
      setCodexQuota,
      setDevinQuota,
      setKimiQuota,
      setMetaQuota,
      setXaiQuota,
    ]
  );
  invalidateProviderCredentialEvidenceRef.current = invalidateProviderCredentialEvidence;

  const capturePendingInspectionEvidenceBaseline = useCallback(
    (snapshot: CredentialInspectionSnapshot): void => {
      const index = buildAccountCredentialEvidenceBaselineIndex(
        files,
        snapshot.results.map((result) => ({
          fileName: result.fileName,
          identityKey: getAuthFileCodexInspectionKeyForIdentity({
            fileName: result.fileName,
            runtimeId: result.runtimeId,
            provider: result.provider,
            authIndex: result.authIndex,
            accountId: result.accountId,
            accountSnapshot: result.accountSnapshot,
          }),
          atMs: result.createdAtMs,
        })),
        snapshot.completedAtMs
      );
      const capture = (current: Map<string, AccountCredentialEvidenceBoundary>) =>
        capturePendingAccountCredentialEvidenceBaseline(current, 'inspection', index);
      setCredentialEvidenceBoundaries(capture);
      setCredentialStatusBoundaries(capture);
    },
    [files, setCredentialEvidenceBoundaries, setCredentialStatusBoundaries]
  );
  capturePendingInspectionEvidenceBaselineRef.current = capturePendingInspectionEvidenceBaseline;

  const capturePendingHeaderEvidenceBaseline = useCallback(
    (response: UsageHeaderSnapshotsResponse): void => {
      const baseIndex = buildAccountCredentialEvidenceBaselineIndex(
        files,
        response.items.map((item) => {
          const fileName = item.auth_file_snapshot?.trim() ?? '';
          return {
            fileName,
            identityKey: getAuthFileCodexInspectionKeyForIdentity({
              fileName,
              provider: item.auth_provider_snapshot,
              authIndex: item.auth_index,
              accountSnapshot: item.account_snapshot,
            }),
            atMs: item.timestamp_ms,
          };
        }),
        Math.max(response.generated_at_ms, response.to_ms)
      );
      const exactBySelectionKey = new Map(baseIndex.exactBySelectionKey);
      const lookup = buildUsageHeaderSnapshotLookup(response.items);
      files.forEach((file) => {
        const item = getHighConfidenceUsageHeaderSnapshotForAuthFile(lookup, file);
        if (!item) return;
        updateCredentialEvidenceTimestamp(
          exactBySelectionKey,
          getAuthFileSelectionKey(file),
          item.timestamp_ms
        );
      });
      const index = { ...baseIndex, exactBySelectionKey };
      const capture = (current: Map<string, AccountCredentialEvidenceBoundary>) =>
        capturePendingAccountCredentialEvidenceBaseline(current, 'header', index);
      setCredentialEvidenceBoundaries(capture);
      setCredentialStatusBoundaries(capture);
    },
    [files, setCredentialEvidenceBoundaries, setCredentialStatusBoundaries]
  );
  capturePendingHeaderEvidenceBaselineRef.current = capturePendingHeaderEvidenceBaseline;

  const capturePendingActionEvidenceBaseline = useCallback(
    (items: readonly AccountActionCandidate[]): void => {
      const toTimestampItems = (source: readonly AccountActionCandidate[]) =>
        source.map((item) => ({
          fileName: item.authFileName,
          identityKey: getAccountOperationalItemIdentityKey(item),
          atMs: Math.max(item.updatedAtMs, item.lastSeenAtMs, item.createdAtMs),
        }));
      const index = buildAccountCredentialEvidenceBaselineIndex(files, toTimestampItems(items));
      const authenticationIndex = buildAccountCredentialEvidenceBaselineIndex(
        files,
        toTimestampItems(
          items.filter((item) =>
            ['reauth', 'delete'].includes(item.actionType.trim().toLowerCase())
          )
        )
      );
      const quotaIndex = buildAccountCredentialEvidenceBaselineIndex(
        files,
        toTimestampItems(
          items.filter((item) =>
            ['disable', 'enable'].includes(item.actionType.trim().toLowerCase())
          )
        )
      );
      const capture = (current: Map<string, AccountCredentialEvidenceBoundary>) =>
        capturePendingAccountCredentialEvidenceBaseline(current, 'action', index);
      setCredentialEvidenceBoundaries(capture);
      setCredentialStatusBoundaries((current) => {
        const captured = capture(current);
        let next: Map<string, AccountCredentialEvidenceBoundary> | null = null;
        captured.forEach((boundary, key) => {
          if (
            boundary.authenticationActionBaselinePending !== true &&
            boundary.quotaActionBaselinePending !== true
          ) {
            return;
          }
          const updated = { ...boundary };
          if (boundary.authenticationActionBaselinePending === true) {
            const baseline = resolveAccountCredentialEvidenceBaseline(key, authenticationIndex);
            updated.authenticationActionAtMs = Math.max(
              updated.authenticationActionAtMs,
              baseline.atMs,
              baseline.fallbackAtMs
            );
            updated.authenticationActionBaselinePending = false;
          }
          if (boundary.quotaActionBaselinePending === true) {
            const baseline = resolveAccountCredentialEvidenceBaseline(key, quotaIndex);
            updated.quotaActionAtMs = Math.max(
              updated.quotaActionAtMs,
              baseline.atMs,
              baseline.fallbackAtMs
            );
            updated.quotaActionBaselinePending = false;
          }
          if (!next) next = new Map(captured);
          next.set(key, updated);
        });
        return next ?? captured;
      });
    },
    [files, setCredentialEvidenceBoundaries, setCredentialStatusBoundaries]
  );
  capturePendingActionEvidenceBaselineRef.current = capturePendingActionEvidenceBaseline;

  const capturePendingCooldownEvidenceBaseline = useCallback(
    (items: readonly QuotaCooldownInfo[]): void => {
      const index = buildAccountCredentialEvidenceBaselineIndex(
        files,
        items.map((item) => ({
          fileName: item.authFileName,
          identityKey: getAccountOperationalItemIdentityKey(item),
          atMs: Math.max(item.disabledAtMs ?? 0, item.createdAtMs ?? 0),
        }))
      );
      const capture = (current: Map<string, AccountCredentialEvidenceBoundary>) =>
        capturePendingAccountCredentialEvidenceBaseline(current, 'cooldown', index);
      setCredentialEvidenceBoundaries(capture);
      setCredentialStatusBoundaries(capture);
    },
    [files, setCredentialEvidenceBoundaries, setCredentialStatusBoundaries]
  );
  capturePendingCooldownEvidenceBaselineRef.current = capturePendingCooldownEvidenceBaseline;

  useLayoutEffect(() => {
    if (inspectionSnapshot) capturePendingInspectionEvidenceBaseline(inspectionSnapshot);
  }, [capturePendingInspectionEvidenceBaseline, inspectionSnapshot]);

  credentialMutationHandlerRef.current = (mutation) => {
    if (mutation.kind === 'source-files-changed') {
      invalidateCodexCredentialEvidenceForSourceFiles(mutation.fileNames);
      return;
    }
    if (mutation.kind === 'credential-refreshed') {
      invalidateCodexCredentialEvidenceForSelectionKeys(mutation.selectionKeys);
      publishAccountCredentialMutationRevision({
        connectionFingerprint,
        provider: 'codex',
        kind: 'credential',
        credentialIdentity: mutation.selectionKeys[0],
      });
      return;
    }
    invalidateCodexCredentialStatusForSelectionKeys(mutation.selectionKeys);
  };

  const invalidateCodexCredentialEvidenceForMatchedFile = useCallback(
    (
      baseline: AccountDirectReauthBaseline,
      matchedFile: AuthFileItem,
      inventoryFiles: readonly AuthFileItem[],
      options: { authenticationAtMs?: number; invalidatedAtMs?: number } = {}
    ): CodexCredentialEvidenceInvalidation => {
      headerSnapshotRequestGenerationRef.current += 1;
      invalidateInspectionSummaryRequest();
      quotaCooldownRequestIdRef.current += 1;
      accountActionCandidatesReqIdRef.current += 1;
      setAccountActionCandidatesLoading(false);
      const selectionKey = getAuthFileSelectionKey(matchedFile);
      const boundaryKeys = [
        selectionKey,
        getCredentialEvidenceUniqueFileNameBoundaryKey(matchedFile.name),
      ];
      const invalidatedAtMs = options.invalidatedAtMs ?? Date.now();
      const authenticationAtMs = options.authenticationAtMs ?? 0;
      const canUseCredentialAuthenticationFallback =
        inventoryFiles.filter((file) => file.name === matchedFile.name).length === 1;
      const selectionBoundary = keepAuthenticationRecoveryBoundary(
        buildCurrentCredentialEvidenceBoundary({
          targetFiles: [matchedFile],
          inventoryFiles,
          localAtMs: invalidatedAtMs,
          authenticationAtMs,
        })
      );
      const uniqueFileNameEvidence = buildCurrentCredentialEvidenceBoundary({
        targetFiles: [],
        inventoryFiles,
        fallbackFileNames: [matchedFile.name],
        localAtMs: invalidatedAtMs,
        authenticationAtMs: canUseCredentialAuthenticationFallback ? authenticationAtMs : 0,
      });
      const uniqueFileNameBoundary =
        toFallbackAccountCredentialEvidenceBoundary(uniqueFileNameEvidence);
      setCredentialEvidenceBoundaries((current) =>
        upsertAccountCredentialEvidenceBoundaries(current, [
          [boundaryKeys[0], selectionBoundary],
          [boundaryKeys[1], uniqueFileNameBoundary],
        ])
      );

      const storeKey = CODEX_CONFIG.getStoreKey?.(matchedFile) ?? matchedFile.name;
      const previousStoreKey = getBaselineCodexQuotaStoreKey(baseline);
      new Set([previousStoreKey, storeKey]).forEach((key) => {
        if (key) {
          beginAccountQuotaRequest(quotaRequestVersionsRef.current, `${CODEX_CONFIG.type}:${key}`);
        }
      });
      const preservedFiles = inventoryFiles.filter((file) => file.name === matchedFile.name);
      setCodexQuota((current) => {
        const migrated = migrateConfirmedReauthCodexQuotaState(current, {
          baseline,
          confirmedFile: matchedFile,
          inventoryFiles,
          authenticationAtMs,
        });
        const sanitized = Object.entries(migrated).reduce<Record<string, CodexQuotaState>>(
          (next, [key, state]) => {
            if (
              authenticationAtMs <= 0 ||
              getAuthFileScopedCodexQuota(matchedFile, state) !== state
            ) {
              next[key] = state;
              return next;
            }
            next[key] =
              sanitizeSupersededAuthQuotaState(state, authenticationAtMs, {
                allowUnknownFailureTimestamp: true,
              }) ?? state;
            return next;
          },
          {}
        );
        return pruneCodexQuotaStatesForCredentialMutation(sanitized, {
          affectedFileNames: new Set([matchedFile.name]),
          preservedFiles,
        });
      });
      return { file: matchedFile, invalidatedAtMs };
    },
    [
      buildCurrentCredentialEvidenceBoundary,
      invalidateInspectionSummaryRequest,
      setCredentialEvidenceBoundaries,
      setCodexQuota,
    ]
  );

  const captureReloadedCodexOperationalEvidence = useCallback(
    (
      invalidation: CodexCredentialEvidenceInvalidation | null,
      inventoryFiles: readonly AuthFileItem[] = files
    ): void => {
      if (!invalidation) return;
      const { file, invalidatedAtMs } = invalidation;
      const actionCandidateItems = accountActionCandidatesRef.current;
      const quotaCooldownItems = Array.from(quotaCooldownsRef.current.values());
      const exactEvidence = buildCurrentCredentialEvidenceBoundary({
        targetFiles: [file],
        inventoryFiles,
        localAtMs: invalidatedAtMs,
        actionCandidateItems,
        quotaCooldownItems,
      });
      const fallbackEvidence = buildCurrentCredentialEvidenceBoundary({
        targetFiles: [],
        inventoryFiles,
        fallbackFileNames: [file.name],
        localAtMs: invalidatedAtMs,
        actionCandidateItems,
        quotaCooldownItems,
      });
      const exactBoundary: AccountCredentialEvidenceBoundary = {
        ...EMPTY_ACCOUNT_CREDENTIAL_EVIDENCE_BOUNDARY,
        actionAtMs: exactEvidence.actionAtMs,
        cooldownAtMs: exactEvidence.cooldownAtMs,
      };
      const fallbackBoundary: AccountCredentialEvidenceBoundary = {
        ...EMPTY_ACCOUNT_CREDENTIAL_EVIDENCE_BOUNDARY,
        fallbackActionAtMs: fallbackEvidence.actionAtMs,
        fallbackCooldownAtMs: fallbackEvidence.cooldownAtMs,
      };
      setCredentialEvidenceBoundaries((current) =>
        upsertAccountCredentialEvidenceBoundaries(current, [
          [getAuthFileSelectionKey(file), exactBoundary],
          [getCredentialEvidenceUniqueFileNameBoundaryKey(file.name), fallbackBoundary],
        ])
      );
    },
    [buildCurrentCredentialEvidenceBoundary, files, setCredentialEvidenceBoundaries]
  );

  const completeConfirmedAccountDirectReauth = useCallback(
    (
      baseline: AccountDirectReauthBaseline,
      confirmedFile: AuthFileItem,
      inventoryFiles: readonly AuthFileItem[],
      pendingId?: string
    ): void => {
      const completedAtMs = Date.now();
      if (baseline.resultKeys.length > 0) {
        recordCompletedAccountReauthSession({
          connectionFingerprint,
          oauthProvider: 'codex',
          resultKeys: baseline.resultKeys,
          completedAtMs,
        });
        setSuppressedInspectionResultKeys((current) => {
          const next = new Set(current);
          baseline.resultKeys.forEach((key) => next.add(key));
          return next;
        });
      }
      if (pendingId) acknowledgePendingAccountDirectReauths([pendingId]);
      const invalidation = invalidateCodexCredentialEvidenceForMatchedFile(
        baseline,
        confirmedFile,
        inventoryFiles,
        { authenticationAtMs: completedAtMs, invalidatedAtMs: completedAtMs }
      );
      captureReloadedCodexOperationalEvidence(invalidation, inventoryFiles);
      publishAccountCredentialMutationRevision({
        connectionFingerprint,
        provider: 'codex',
        kind: 'reauth',
        credentialIdentity: getAuthFileSelectionKey(confirmedFile),
      });
    },
    [
      captureReloadedCodexOperationalEvidence,
      connectionFingerprint,
      invalidateCodexCredentialEvidenceForMatchedFile,
    ]
  );

  const reconcilePendingAccountDirectReauthsWithRetry = useCallback(
    async (
      pendingItems: readonly PendingAccountDirectReauth[],
      options: { reload?: boolean } = {}
    ): Promise<AccountDirectReauthReconciliationBatch | null> => {
      if (pendingItems.length === 0) return { files, reconciliations: new Map() };
      const synchronizationScopeKey = credentialEvidenceScopeKey;
      let firstAttempt = true;
      const retry = await runCredentialVisibilityRetry<AuthFileItem[]>({
        load: async () => {
          const loadedFiles =
            firstAttempt && options.reload === false
              ? files
              : firstAttempt
                ? await reloadInspectionCredentialArtifacts({ requireSuccessfulReload: true })
                : await loadFiles({ throwOnError: true });
          firstAttempt = false;
          if (!loadedFiles) throw new Error(t('notification.refresh_failed'));
          return loadedFiles;
        },
        isUnconfirmed: (loadedFiles) =>
          pendingItems.some(
            (pending) =>
              Boolean(pending.target.accountId) &&
              reconcileAccountDirectReauth(pending, loadedFiles).status === 'unconfirmed'
          ),
        isActive: () =>
          isMountedRef.current &&
          activeCredentialEvidenceScopeKeyRef.current === synchronizationScopeKey,
      });
      if (
        retry.cancelled ||
        !isMountedRef.current ||
        activeCredentialEvidenceScopeKeyRef.current !== synchronizationScopeKey
      ) {
        return null;
      }
      if (retry.error) {
        throw retry.error;
      }
      const reconciliations = new Map<string, AccountDirectReauthReconciliation>();
      pendingItems.forEach((pending) => {
        reconciliations.set(
          pending.id,
          retry.value
            ? reconcileAccountDirectReauth(pending, retry.value)
            : { status: 'unconfirmed' }
        );
      });
      return { files: retry.value ?? files, reconciliations };
    },
    [credentialEvidenceScopeKey, files, loadFiles, reloadInspectionCredentialArtifacts, t]
  );

  const synchronizePendingAccountDirectReauths = useCallback(
    async (options: { reload?: boolean } = {}): Promise<boolean> => {
      const pendingItems = listPendingAccountDirectReauths(connectionFingerprint);
      if (pendingItems.length === 0) return false;
      const synchronizationScopeKey = credentialEvidenceScopeKey;
      const existing = directReauthSynchronizationsRef.current.get(synchronizationScopeKey);
      if (existing) return existing;

      const synchronization = (async () => {
        try {
          const reconciliationBatch = await reconcilePendingAccountDirectReauthsWithRetry(
            pendingItems,
            options
          );
          if (!reconciliationBatch) return false;

          let synchronized = false;
          pendingItems.forEach((pending) => {
            const reconciliation = reconciliationBatch.reconciliations.get(pending.id) ?? {
              status: 'unconfirmed',
            };
            if (reconciliation.status === 'confirmed') {
              completeConfirmedAccountDirectReauth(
                pending,
                reconciliation.file,
                reconciliationBatch.files,
                pending.id
              );
              synchronized = true;
              return;
            }
            if (
              reconciliation.status === 'identity-changed' ||
              reconciliation.status === 'ambiguous'
            ) {
              acknowledgePendingAccountDirectReauths([pending.id]);
              showNotification(
                t(
                  reconciliation.status === 'identity-changed'
                    ? 'codex_reauth.identity_changed'
                    : 'codex_reauth.identity_ambiguous'
                ),
                'warning'
              );
            }
          });
          return synchronized;
        } catch {
          return false;
        } finally {
          directReauthSynchronizationsRef.current.delete(synchronizationScopeKey);
        }
      })();
      directReauthSynchronizationsRef.current.set(synchronizationScopeKey, synchronization);
      return synchronization;
    },
    [
      completeConfirmedAccountDirectReauth,
      connectionFingerprint,
      credentialEvidenceScopeKey,
      reconcilePendingAccountDirectReauthsWithRetry,
      showNotification,
      t,
    ]
  );
  synchronizePendingAccountDirectReauthsRef.current = synchronizePendingAccountDirectReauths;

  const handleCodexReauthSuccess = useCallback(async () => {
    const baseline = codexReauthBaselineRef.current;
    if (!baseline) throw new Error(t('notification.refresh_failed'));
    const pending = recordPendingAccountDirectReauth({ connectionFingerprint, baseline });
    if (!pending) throw new Error(t('notification.refresh_failed'));
    const reconciliationBatch = await reconcilePendingAccountDirectReauthsWithRetry([pending], {
      reload: true,
    });
    if (!reconciliationBatch) return;
    const reconciliation =
      reconciliationBatch.reconciliations.get(pending.id) ?? ({ status: 'unconfirmed' } as const);
    if (reconciliation.status === 'confirmed') {
      completeConfirmedAccountDirectReauth(
        pending,
        reconciliation.file,
        reconciliationBatch.files,
        pending.id
      );
      return;
    }
    if (reconciliation.status !== 'unconfirmed') {
      acknowledgePendingAccountDirectReauths([pending.id]);
    }
    const code =
      reconciliation.status === 'identity-changed'
        ? 'identity_changed'
        : reconciliation.status === 'ambiguous'
          ? 'identity_ambiguous'
          : 'identity_unconfirmed';
    throw new CodexReauthReconciliationError(code, t(`codex_reauth.${code}`));
  }, [
    completeConfirmedAccountDirectReauth,
    connectionFingerprint,
    reconcilePendingAccountDirectReauthsWithRetry,
    t,
  ]);

  const handleReauthAccount = useCallback(
    (file: AuthFileItem) => {
      const action = resolveAccountReauthAction(file);
      if (action.kind === 'codex-dialog') {
        const target = createCodexReauthTargetFromAuthFile(file);
        const targetIdentityKey = getAuthFileCodexInspectionKeyForFile(file);
        const baseline = createAccountDirectReauthBaseline({
          target,
          file,
          files,
          resultKeys: getHandledAccountInspectionResultKeys(
            inspectionResults,
            targetIdentityKey,
            file.name,
            files
          ),
        });
        if (!baseline) {
          showNotification(t('notification.refresh_failed'), 'error');
          return;
        }
        codexReauthBaselineRef.current = baseline;
        setCodexReauthTarget(target);
        return;
      }
      if (action.kind === 'navigate') {
        const targetIdentityKey = getAuthFileCodexInspectionKeyForFile(file);
        const handledResultKeys = getHandledAccountInspectionResultKeys(
          inspectionResults,
          targetIdentityKey,
          file.name,
          files
        );
        const sessionId = beginAccountOAuthReauthSession({
          connectionFingerprint,
          oauthProvider: action.oauthProvider,
          resultKeys: handledResultKeys,
        });
        navigate(
          sessionId ? buildAccountOAuthReauthPath(action.oauthProvider, sessionId) : action.path
        );
        return;
      }
      showNotification(
        t('accounts.reauth_unsupported', {
          defaultValue: '该 Provider 暂不支持从凭证工作区重新认证：{{provider}}',
          provider: action.provider,
        }),
        'info'
      );
    },
    [connectionFingerprint, files, inspectionResults, navigate, showNotification, t]
  );

  const accountHistoryIdentityByRowKey = useMemo(
    () => new Map(files.map((file) => [
      getAuthFileSelectionKey(file),
      JSON.stringify(resolveCredentialIdentity(file)),
    ])),
    [files]
  );
  const verifiedAccountHistoryByRowKey = useMemo(() => {
    const current = new Map<string, MonitoringAccountHistoryItem>();
    accountHistoryByRowKey.forEach((scoped, selectionKey) => {
      if (scoped.identitySignature === accountHistoryIdentityByRowKey.get(selectionKey)) {
        current.set(selectionKey, scoped.item);
      }
    });
    return current;
  }, [accountHistoryByRowKey, accountHistoryIdentityByRowKey]);
  const requestEvidenceBySelectionKey = useMemo(() => {
    const evidenceMap = new Map<string, AccountRequestEvidenceInput>();
    verifiedAccountHistoryByRowKey.forEach((history, selectionKey) => {
      evidenceMap.set(selectionKey, {
        latestRequest: history.latest_request ?? null,
        recentRequests: history.recent_requests ?? [],
      });
    });
    return evidenceMap;
  }, [verifiedAccountHistoryByRowKey]);
  const headerSnapshotLookup = useMemo(
    () => buildUsageHeaderSnapshotLookup(headerSnapshots),
    [headerSnapshots]
  );
  const credentialEvidenceBoundariesBySelectionKey = useMemo(() => {
    const boundaries = new Map<string, AccountCredentialEvidenceBoundary>();
    files.forEach((file) => {
      boundaries.set(
        getAuthFileSelectionKey(file),
        getCredentialEvidenceBoundaryForFile(
          file,
          credentialEvidenceBoundaries,
          credentialFileNameCounts
        )
      );
    });
    return boundaries;
  }, [credentialEvidenceBoundaries, credentialFileNameCounts, files]);
  const effectiveInspectionResults = useMemo(
    () =>
      filterSuppressedAccountInspectionResults(inspectionResults, suppressedInspectionResultKeys),
    [inspectionResults, suppressedInspectionResultKeys]
  );
  const accountInspectionBySelectionKey = useMemo(
    () =>
      buildAccountInspectionBySelectionKey(
        files,
        effectiveInspectionResults,
        credentialEvidenceBoundariesBySelectionKey
      ),
    [credentialEvidenceBoundariesBySelectionKey, effectiveInspectionResults, files]
  );
  const getActiveCodexQuota = useCallback(
    (file: AuthFileItem): CodexQuotaState | undefined => {
      if (normalizeAccountProvider(file) !== CODEX_CONFIG.type) return undefined;
      const storeKey = CODEX_CONFIG.getStoreKey?.(file) ?? file.name;
      return (
        getAuthFileScopedCodexQuota(file, codexQuota[storeKey]) ??
        getAuthFileScopedCodexQuota(file, codexQuota[file.name])
      );
    },
    [codexQuota]
  );
  const getCredentialEvidenceBoundary = useCallback(
    (file: AuthFileItem): AccountCredentialEvidenceBoundary =>
      getCredentialEvidenceBoundaryForFile(
        file,
        credentialEvidenceBoundaries,
        credentialFileNameCounts
      ),
    [credentialEvidenceBoundaries, credentialFileNameCounts]
  );
  const getFreshCodexHeaderSnapshot = useCallback(
    (file: AuthFileItem): UsageHeaderSnapshot | undefined => {
      const headerSnapshot = getHighConfidenceUsageHeaderSnapshotForAuthFile(
        headerSnapshotLookup,
        file
      );
      if (isUsageHeaderQuotaSnapshotExpired(headerSnapshot, headerSnapshotGeneratedAtMs)) {
        return undefined;
      }
      const evidenceBoundary = getCredentialEvidenceBoundary(file);
      const usesFileNameFallback =
        normalizeAuthIndex(file['auth_index'] ?? file.authIndex) === null;
      if (
        evidenceBoundary.headerBaselinePending === true ||
        (usesFileNameFallback && evidenceBoundary.fallbackHeaderBaselinePending === true)
      ) {
        return undefined;
      }
      const headerBoundaryAtMs = Math.max(
        evidenceBoundary.headerAtMs,
        usesFileNameFallback ? evidenceBoundary.fallbackHeaderAtMs : 0
      );
      if (!headerSnapshot || headerSnapshot.timestamp_ms <= headerBoundaryAtMs) {
        return undefined;
      }
      const credentialRefreshAtMs = readAuthFileCredentialRefreshAtMs(file) ?? 0;
      if (
        credentialRefreshAtMs > 0 &&
        headerSnapshot.timestamp_ms <= credentialRefreshAtMs &&
        isObservedCodexAuthenticationError(
          getHeaderSnapshotErrorKind(headerSnapshot),
          getHeaderSnapshotErrorCode(headerSnapshot)
        )
      ) {
        return sanitizeSupersededAuthHeaderSnapshot(headerSnapshot, credentialRefreshAtMs);
      }
      return headerSnapshot;
    },
    [getCredentialEvidenceBoundary, headerSnapshotGeneratedAtMs, headerSnapshotLookup]
  );
  const getLatestPositiveRequestAtMs = useCallback(
    (file: AuthFileItem): number | null => {
      const requestEvidence = resolveAccountRequestHealthEvidence(
        requestEvidenceBySelectionKey.get(getAuthFileSelectionKey(file))
      );
      const requestCredentialEvidence = getAccountRequestCredentialEvidence(requestEvidence);
      return requestCredentialEvidence?.direction === 'positive'
        ? requestCredentialEvidence.request.timestamp_ms
        : null;
    },
    [requestEvidenceBySelectionKey]
  );
  const getEffectiveCodexHeaderSnapshot = useCallback(
    (file: AuthFileItem): UsageHeaderSnapshot | undefined => {
      const selectionKey = getAuthFileSelectionKey(file);
      const authenticationBoundaryAtMs = Math.max(
        getCredentialEvidenceBoundary(file).authenticationAtMs,
        credentialStatusBoundaries.get(selectionKey)?.authenticationAtMs ?? 0
      );
      const authenticationAtMs = Math.max(
        getAccountCredentialEvidenceCutoffs({
          providerQuota: getActiveCodexQuota(file),
          inspection: accountInspectionBySelectionKey.get(selectionKey),
          authenticationBoundaryAtMs,
          credentialRefreshAtMs: readAuthFileCredentialRefreshAtMs(file) ?? 0,
        }).authenticationAtMs,
        getLatestPositiveRequestAtMs(file) ?? 0
      );
      return sanitizeSupersededAuthHeaderSnapshot(
        getFreshCodexHeaderSnapshot(file),
        authenticationAtMs > 0 ? authenticationAtMs : undefined
      );
    },
    [
      accountInspectionBySelectionKey,
      credentialStatusBoundaries,
      getActiveCodexQuota,
      getCredentialEvidenceBoundary,
      getFreshCodexHeaderSnapshot,
      getLatestPositiveRequestAtMs,
    ]
  );
  const getDisplayCodexHeaderSnapshot = useCallback(
    (file: AuthFileItem): UsageHeaderSnapshot | undefined => {
      const activeQuota = getActiveCodexQuota(file);
      return getFreshAuthFileCodexStatusSources(
        file,
        activeQuota,
        undefined,
        getEffectiveCodexHeaderSnapshot(file),
        getLatestPositiveRequestAtMs(file),
        headerSnapshotGeneratedAtMs
      ).headerSnapshot;
    },
    [
      getActiveCodexQuota,
      getEffectiveCodexHeaderSnapshot,
      getLatestPositiveRequestAtMs,
      headerSnapshotGeneratedAtMs,
    ]
  );
  const getFreshCodexHeaderQuota = useCallback(
    (file: AuthFileItem): CodexQuotaState | undefined =>
      buildObservedCodexQuotaState(
        file,
        getDisplayCodexHeaderSnapshot(file),
        t,
        headerSnapshotGeneratedAtMs
      ),
    [getDisplayCodexHeaderSnapshot, headerSnapshotGeneratedAtMs, t]
  );
  const getDisplayCodexQuota = useCallback(
    (file: AuthFileItem): CodexQuotaState | undefined => {
      if (normalizeAccountProvider(file) !== CODEX_CONFIG.type) return undefined;
      const selectionKey = getAuthFileSelectionKey(file);
      const headerQuota = getFreshCodexHeaderQuota(file);
      const inspection = accountInspectionBySelectionKey.get(selectionKey);
      const inspectionQuota = buildInspectionCodexQuotaState(
        file,
        inspection
          ? stripSupersededAccountInspectionStatus(
              inspection,
              credentialStatusBoundaries.get(selectionKey)?.inspectionAtMs ?? 0
            )
          : undefined
      );
      const boundary = getCredentialEvidenceBoundary(file);
      const authenticationBoundaryAtMs = Math.max(
        boundary.authenticationAtMs,
        credentialStatusBoundaries.get(selectionKey)?.authenticationAtMs ?? 0
      );
      const reconciled = reconcileCodexQuotaEvidence({
        providerQuota: getActiveCodexQuota(file),
        headerQuota,
        inspectionQuota,
        authenticationBoundaryAtMs,
        credentialRefreshAtMs: readAuthFileCredentialRefreshAtMs(file) ?? 0,
      });
      return (
        reconciled ??
        (boundary.localAtMs > 0 ||
        boundary.inspectionAtMs > 0 ||
        boundary.headerAtMs > 0 ||
        authenticationBoundaryAtMs > 0
          ? { status: 'idle', windows: [] }
          : undefined)
      );
    },
    [
      accountInspectionBySelectionKey,
      credentialStatusBoundaries,
      getActiveCodexQuota,
      getCredentialEvidenceBoundary,
      getFreshCodexHeaderQuota,
    ]
  );
  const getDisplayCodexResetEvidenceQuota = useCallback(
    (row: AccountRow): CodexQuotaState | undefined =>
      mergeCodexResetCreditsFromQuotaSnapshots(
        getDisplayCodexQuota(row.raw),
        quotaSnapshotWindowsByRowKey.get(row.selectionKey) ?? []
      ),
    [getDisplayCodexQuota, quotaSnapshotWindowsByRowKey]
  );
  const getQuotaSnapshotObservation = useCallback(
    (row: AccountRow): AccountQuotaSnapshotObservationInput | undefined => {
      let fetchedAtMs: number | undefined;
      let inventoryMode: AccountQuotaSnapshotObservationInput['inventory_mode'] = 'complete';
      switch (row.provider) {
        case CODEX_CONFIG.type: {
          const state = getActiveCodexQuota(row.raw);
          if (
            state?.status === 'success' &&
            (getCodexQuotaEvidenceAtMs(state) ?? 0) >
              getCredentialEvidenceBoundary(row.raw).localAtMs &&
            (state.quotaInventoryObserved === true || state.windows.length > 0)
          ) {
            fetchedAtMs = state.fetchedAtMs;
            if (state.quotaInventoryObserved !== true) inventoryMode = 'partial';
            break;
          }
          break;
        }
        case CLAUDE_CONFIG.type: {
          const state = getCredentialScopedQuotaState(baseQuotaStores.claudeQuota, row.raw);
          if (
            state?.status === 'success' &&
            (state.quotaInventoryObserved === true || state.windows.length > 0)
          ) {
            fetchedAtMs = state.fetchedAtMs;
            if (state.quotaInventoryObserved !== true) inventoryMode = 'partial';
          }
          break;
        }
        case ANTIGRAVITY_CONFIG.type: {
          const state = getCredentialScopedQuotaState(baseQuotaStores.antigravityQuota, row.raw);
          if (
            state?.status === 'success' &&
            (state.quotaInventoryObserved === true || state.groups.length > 0)
          ) {
            fetchedAtMs = state.fetchedAtMs;
            if (state.quotaInventoryObserved !== true) inventoryMode = 'partial';
          }
          break;
        }
        case KIMI_CONFIG.type: {
          const state = getCredentialScopedQuotaState(baseQuotaStores.kimiQuota, row.raw);
          if (
            state?.status === 'success' &&
            (state.quotaInventoryObserved === true || state.rows.length > 0)
          ) {
            fetchedAtMs = state.fetchedAtMs;
            if (state.quotaInventoryObserved !== true) inventoryMode = 'partial';
          }
          break;
        }
        case XAI_CONFIG.type: {
          const state = getCredentialScopedQuotaState(baseQuotaStores.xaiQuota, row.raw);
          if (state?.status === 'success' && state.billing && !state.billing.officialApiHealth) {
            fetchedAtMs = state.fetchedAtMs;
            if (state.billing.partial !== false) inventoryMode = 'partial';
          }
          break;
        }
        case DEVIN_CONFIG.type: {
          const state = getCredentialScopedQuotaState(baseQuotaStores.devinQuota, row.raw);
          if (state?.status === 'success' && state.windows.length > 0) {
            fetchedAtMs = state.fetchedAtMs ?? state.observedAtMs ?? undefined;
          }
          break;
        }
        case META_CONFIG.type: {
          const state = getCredentialScopedQuotaState(baseQuotaStores.metaQuota, row.raw);
          if (state?.status === 'success' && state.windows.length > 0) {
            fetchedAtMs = state.fetchedAtMs ?? state.observedAtMs ?? undefined;
            if (!state.quotaInventoryObserved) {
              inventoryMode = 'partial';
            }
          }
          break;
        }
        default:
          return undefined;
      }
      if (typeof fetchedAtMs !== 'number' || !Number.isFinite(fetchedAtMs) || fetchedAtMs <= 0) {
        return undefined;
      }
      return {
        source: 'api_query',
        source_observation_id: `accounts-provider-query:${Math.trunc(fetchedAtMs)}`,
        observed_at_ms: Math.trunc(fetchedAtMs),
        inventory_scope_key:
          row.provider === CODEX_CONFIG.type
            ? 'codex:rate-limits'
            : `${row.provider}:quota-windows`,
        inventory_mode: inventoryMode,
      };
    },
    [baseQuotaStores, getActiveCodexQuota, getCredentialEvidenceBoundary]
  );
  const getCodexHeaderQuotaSnapshotObservation = useCallback(
    (row: AccountRow): AccountQuotaSnapshotObservationInput | undefined => {
      if (row.provider !== CODEX_CONFIG.type) return undefined;
      const activeQuota = getActiveCodexQuota(row.raw);
      if (
        activeQuota?.status === 'error' &&
        activeQuota.errorStatus === 401 &&
        (getCodexQuotaEvidenceAtMs(activeQuota) ?? 0) >
          getCredentialEvidenceBoundary(row.raw).localAtMs
      ) {
        return undefined;
      }
      const headerSnapshot = getDisplayCodexHeaderSnapshot(row.raw);
      if (
        !headerSnapshot ||
        !hasUsageHeaderQuotaSignal(headerSnapshot) ||
        !Number.isFinite(headerSnapshot.timestamp_ms) ||
        headerSnapshot.timestamp_ms <= 0
      ) {
        return undefined;
      }
      const imageQuota = isCodexImageQuotaLimit(
        getHeaderSnapshotQuotaMetadata(headerSnapshot)?.active_limit
      );
      if (
        !imageQuota &&
        activeQuota?.status === 'success' &&
        activeQuota.quotaInventoryObserved === true &&
        typeof activeQuota.fetchedAtMs === 'number' &&
        Number.isFinite(activeQuota.fetchedAtMs) &&
        headerSnapshot.timestamp_ms <= activeQuota.fetchedAtMs
      ) {
        return undefined;
      }
      return {
        source: 'response_header',
        source_observation_id: headerSnapshot.event_hash,
        observed_at_ms: Math.trunc(headerSnapshot.timestamp_ms),
        inventory_scope_key: imageQuota ? 'codex:imagegen' : 'codex:rate-limits',
        inventory_mode: 'partial',
      };
    },
    [getActiveCodexQuota, getCredentialEvidenceBoundary, getDisplayCodexHeaderSnapshot]
  );
  const freshAccountInspectionBySelectionKey = useMemo(() => {
    const fresh = new Map(accountInspectionBySelectionKey);
    files.forEach((file) => {
      const selectionKey = getAuthFileSelectionKey(file);
      const inspection = fresh.get(selectionKey);
      if (!inspection) return;
      if (
        inspection.createdAtMs <=
        (credentialStatusBoundaries.get(selectionKey)?.inspectionAtMs ?? 0)
      ) {
        fresh.delete(selectionKey);
        return;
      }
      const providerQuota = getActiveCodexQuota(file);
      const headerQuota = getFreshCodexHeaderQuota(file);
      const cutoffs = getAccountCredentialEvidenceCutoffs({
        providerQuota,
        headerQuota,
        credentialRefreshAtMs: readAuthFileCredentialRefreshAtMs(file) ?? 0,
      });
      const provider401AtMs =
        providerQuota?.status === 'error' && providerQuota.errorStatus === 401
          ? getCodexQuotaEvidenceAtMs(providerQuota)
          : null;
      if (Math.max(cutoffs.authenticationAtMs, provider401AtMs ?? 0) >= inspection.createdAtMs) {
        fresh.delete(selectionKey);
      }
    });
    return fresh;
  }, [
    accountInspectionBySelectionKey,
    credentialStatusBoundaries,
    files,
    getActiveCodexQuota,
    getFreshCodexHeaderQuota,
  ]);
  const accountQuotaOverrides = useMemo(() => {
    const codexQuotaBySelectionKey = new Map<string, CodexQuotaState>();
    const codexHeaderSnapshotBySelectionKey = new Map<string, UsageHeaderSnapshot>();
    files.forEach((file) => {
      const selectionKey = getAuthFileSelectionKey(file);
      const headerSnapshot = getDisplayCodexHeaderSnapshot(file);
      if (headerSnapshot) {
        codexHeaderSnapshotBySelectionKey.set(selectionKey, headerSnapshot);
      }
      const quota = getDisplayCodexQuota(file);
      if (quota) {
        codexQuotaBySelectionKey.set(selectionKey, quota);
      }
    });
    return { codexQuotaBySelectionKey, codexHeaderSnapshotBySelectionKey };
  }, [files, getDisplayCodexHeaderSnapshot, getDisplayCodexQuota]);

  const rows = useMemo(
    () =>
      buildAccountRows(
        files,
        baseQuotaStores,
        effectiveInspectionResults,
        accountQuotaOverrides,
        freshAccountInspectionBySelectionKey,
        credentialEvidenceBoundariesBySelectionKey,
        credentialStatusBoundaries
      ),
    [
      accountQuotaOverrides,
      baseQuotaStores,
      files,
      credentialEvidenceBoundariesBySelectionKey,
      credentialStatusBoundaries,
      effectiveInspectionResults,
      freshAccountInspectionBySelectionKey,
    ]
  );
  const codexStatusBySelectionKey = useMemo(() => {
    const statusMap = new Map<string, ReturnType<typeof getAuthFileCodexStatus>>();
    rows.forEach((row) => {
      if (row.provider !== CODEX_CONFIG.type && row.provider !== XAI_CONFIG.type) return;
      const rawActiveQuota =
        row.provider === CODEX_CONFIG.type ? getActiveCodexQuota(row.raw) : undefined;
      const effectiveHeaderSnapshot = getDisplayCodexHeaderSnapshot(row.raw);
      const newerSuccessfulRequestAtMs = getLatestPositiveRequestAtMs(row.raw);
      const requestHealthEvidence = resolveAccountRequestHealthEvidence(
        requestEvidenceBySelectionKey.get(row.selectionKey)
      );
      const sources = getFreshAuthFileCodexStatusSources(
        row.raw,
        rawActiveQuota,
        isAccountInspectionStatusEvidenceCurrent(row, requestHealthEvidence)
          ? toAuthFileCodexInspectionSnapshot(row)
          : undefined,
        effectiveHeaderSnapshot,
        newerSuccessfulRequestAtMs,
        headerSnapshotGeneratedAtMs
      );
      const statusQuota =
        row.provider === CODEX_CONFIG.type ? getDisplayCodexQuota(row.raw) : undefined;
      statusMap.set(
        row.selectionKey,
        getAuthFileCodexStatus(
          row.raw,
          statusQuota,
          sources.inspection,
          sources.headerSnapshot,
          headerSnapshotGeneratedAtMs,
          {
            ignoreRawStatusCode: row.rawCredentialStatusSuperseded,
            effectiveDisabled: row.disabled,
          }
        )
      );
    });
    return statusMap;
  }, [
    getActiveCodexQuota,
    getDisplayCodexQuota,
    getDisplayCodexHeaderSnapshot,
    getLatestPositiveRequestAtMs,
    headerSnapshotGeneratedAtMs,
    requestEvidenceBySelectionKey,
    rows,
  ]);
  const actionCandidatesByRowKey = useMemo(() => {
    const itemsByRowKey = buildAccountOperationalItemsByRowKey(
      rows,
      accountActionCandidates.filter((candidate) => candidate.status === 'pending')
    );
    rows.forEach((row) => {
      const evidenceBoundary = getCredentialEvidenceBoundary(row.raw);
      const statusBoundary = credentialStatusBoundaries.get(row.selectionKey);
      const cutoffs = getAccountCredentialEvidenceCutoffs({
        providerQuota:
          row.provider === CODEX_CONFIG.type ? getActiveCodexQuota(row.raw) : undefined,
        headerQuota:
          row.provider === CODEX_CONFIG.type ? getFreshCodexHeaderQuota(row.raw) : undefined,
        inspection: row.inspection,
        authenticationBoundaryAtMs: Math.max(
          evidenceBoundary.authenticationAtMs,
          statusBoundary?.authenticationAtMs ?? 0
        ),
        credentialRefreshAtMs: readAuthFileCredentialRefreshAtMs(row.raw) ?? 0,
      });
      const effectiveInspectionAction = getEffectiveAccountInspectionAction(row.inspection);
      const executedInspectionAction = row.inspection?.executedAction?.trim().toLowerCase() ?? '';
      const inspectionAction = executedInspectionAction || effectiveInspectionAction;
      const authenticationInspectionActionAtMs =
        row.inspection && (inspectionAction === 'reauth' || inspectionAction === 'delete')
          ? row.inspection.createdAtMs
          : 0;
      const quotaInspectionActionAtMs =
        row.inspection && (inspectionAction === 'disable' || inspectionAction === 'enable')
          ? row.inspection.createdAtMs
          : 0;
      itemsByRowKey.set(
        row.selectionKey,
        (itemsByRowKey.get(row.selectionKey) ?? []).filter((candidate) => {
          const candidateUsesFileNameFallback =
            getAccountOperationalItemIdentityKey(candidate) ===
            getAuthFileCodexInspectionKeyForIdentity({ fileName: candidate.authFileName });
          const fallbackActionAtMs = candidateUsesFileNameFallback
            ? evidenceBoundary.fallbackActionAtMs
            : 0;
          if (
            evidenceBoundary.actionBaselinePending === true ||
            statusBoundary?.actionBaselinePending === true ||
            (candidateUsesFileNameFallback &&
              (evidenceBoundary.fallbackActionBaselinePending === true ||
                statusBoundary?.fallbackActionBaselinePending === true))
          ) {
            return false;
          }
          const actionType = candidate.actionType.trim().toLowerCase();
          const isCredentialStateAction =
            actionType === 'reauth' ||
            actionType === 'delete' ||
            actionType === 'disable' ||
            actionType === 'enable';
          const authenticationAction = actionType === 'reauth' || actionType === 'delete';
          const quotaAction = actionType === 'disable' || actionType === 'enable';
          if (
            (authenticationAction &&
              statusBoundary?.authenticationActionBaselinePending === true) ||
            (quotaAction && statusBoundary?.quotaActionBaselinePending === true)
          ) {
            return false;
          }
          const statusActionAtMs = authenticationAction
            ? (statusBoundary?.authenticationActionAtMs ?? 0)
            : quotaAction
              ? (statusBoundary?.quotaActionAtMs ?? 0)
              : 0;
          let evidenceCutoffAtMs = 0;
          if (actionType === 'reauth' || actionType === 'delete') {
            evidenceCutoffAtMs = Math.max(
              cutoffs.authenticationAtMs,
              authenticationInspectionActionAtMs
            );
          } else if (actionType === 'disable' || actionType === 'enable') {
            evidenceCutoffAtMs = Math.max(cutoffs.healthyQuotaAtMs, quotaInspectionActionAtMs);
          }
          const cutoffAtMs = Math.max(
            evidenceCutoffAtMs,
            evidenceBoundary.actionAtMs,
            fallbackActionAtMs,
            isCredentialStateAction ? (statusBoundary?.actionAtMs ?? 0) : 0,
            statusActionAtMs
          );
          return !isEvidenceOlderThan(
            Math.max(candidate.updatedAtMs, candidate.lastSeenAtMs, candidate.createdAtMs),
            cutoffAtMs
          );
        })
      );
    });
    return itemsByRowKey;
  }, [
    accountActionCandidates,
    credentialStatusBoundaries,
    getActiveCodexQuota,
    getCredentialEvidenceBoundary,
    getFreshCodexHeaderQuota,
    rows,
  ]);
  const quotaCooldownsByRowKey = useMemo(() => {
    const itemsByRowKey = buildAccountOperationalItemsByRowKey(
      rows.filter((row) => row.provider === CODEX_CONFIG.type || row.provider === XAI_CONFIG.type),
      Array.from(quotaCooldowns.values())
    );
    rows.forEach((row) => {
      const evidenceBoundary = getCredentialEvidenceBoundary(row.raw);
      const statusBoundary = credentialStatusBoundaries.get(row.selectionKey);
      const cutoffs = getAccountCredentialEvidenceCutoffs({
        providerQuota:
          row.provider === CODEX_CONFIG.type ? getActiveCodexQuota(row.raw) : undefined,
        headerQuota:
          row.provider === CODEX_CONFIG.type ? getFreshCodexHeaderQuota(row.raw) : undefined,
        inspection: row.inspection,
        authenticationBoundaryAtMs: Math.max(
          evidenceBoundary.authenticationAtMs,
          statusBoundary?.authenticationAtMs ?? 0
        ),
        credentialRefreshAtMs: readAuthFileCredentialRefreshAtMs(row.raw) ?? 0,
      });
      itemsByRowKey.set(
        row.selectionKey,
        (itemsByRowKey.get(row.selectionKey) ?? []).filter((cooldown) => {
          if (row.provider === CODEX_CONFIG.type && classifyCodexCooldownIdentity(row.raw, cooldown) === 'conflicting') {
            return false;
          }
          const cooldownUsesFileNameFallback =
            getAccountOperationalItemIdentityKey(cooldown) ===
            getAuthFileCodexInspectionKeyForIdentity({ fileName: cooldown.authFileName });
          if (
            evidenceBoundary.cooldownBaselinePending === true ||
            statusBoundary?.cooldownBaselinePending === true ||
            (cooldownUsesFileNameFallback &&
              (evidenceBoundary.fallbackCooldownBaselinePending === true ||
                statusBoundary?.fallbackCooldownBaselinePending === true))
          ) {
            return false;
          }
          return !isEvidenceOlderThan(
            Math.max(cooldown.disabledAtMs ?? 0, cooldown.createdAtMs ?? 0),
            Math.max(
              // A live, owned record is actionable even after a healthy quota read.
              // Only a recovery or an explicit credential mutation supersedes it.
              row.provider === CODEX_CONFIG.type && cooldown.owner === CODEX_COOLDOWN_OWNER
                ? 0
                : cutoffs.healthyQuotaAtMs,
              evidenceBoundary.cooldownAtMs,
              cooldownUsesFileNameFallback ? evidenceBoundary.fallbackCooldownAtMs : 0,
              statusBoundary?.cooldownAtMs ?? 0
            )
          );
        })
      );
    });
    return itemsByRowKey;
  }, [
    credentialStatusBoundaries,
    getActiveCodexQuota,
    getCredentialEvidenceBoundary,
    getFreshCodexHeaderQuota,
    quotaCooldowns,
    rows,
  ]);
  const metrics = useMemo(
    () =>
      buildAccountMetrics(rows, {
        pendingActionsByRowKey: actionCandidatesByRowKey,
        quotaCooldownsByRowKey,
        requestEvidenceBySelectionKey,
      }),
    [actionCandidatesByRowKey, quotaCooldownsByRowKey, requestEvidenceBySelectionKey, rows]
  );
  const providerOptions = useMemo(() => getProviderOptions(rows), [rows]);
  const planOptions = useMemo(() => getPlanOptions(rows, t), [rows, t]);
  const planFilterValue = useMemo(
    () => getPlanOptionValue(rows, planFilter, t),
    [planFilter, rows, t]
  );
  const effectivePlanOptions = useMemo(() => {
    if (
      planFilterValue === 'all' ||
      planOptions.some((option) => option.value === planFilterValue)
    ) {
      return planOptions;
    }

    return [
      ...planOptions,
      {
        value: planFilterValue,
        label: getPlanOptionLabel(rows, planFilterValue, t),
      },
    ];
  }, [planFilterValue, planOptions, rows, t]);
  const recommendations = useMemo(
    () => buildAccountRecommendations(rows, requestEvidenceBySelectionKey),
    [requestEvidenceBySelectionKey, rows]
  );
  const recommendationBySelectionKey = useMemo(
    () => buildRecommendationBySelectionKey(recommendations),
    [recommendations]
  );
  const baseFilteredRows = useMemo(
    () =>
      filterAccountRows(rows, {
        provider: providerFilter,
        status: statusFilter,
        plan: planFilterValue,
        quotaBand: quotaBandFilter,
        search,
        codexStatusBySelectionKey,
        pendingActionsByRowKey: actionCandidatesByRowKey,
        quotaCooldownsByRowKey,
        requestEvidenceBySelectionKey,
      }),
    [
      actionCandidatesByRowKey,
      codexStatusBySelectionKey,
      planFilterValue,
      providerFilter,
      quotaCooldownsByRowKey,
      quotaBandFilter,
      requestEvidenceBySelectionKey,
      rows,
      search,
      statusFilter,
    ]
  );
  const filteredRows = useMemo(() => {
    const operationalRows = baseFilteredRows.filter((row) => {
      if (effectiveOperationalFilter === 'all') return true;
      if (effectiveOperationalFilter === 'reauth') {
        const recommendation = recommendationBySelectionKey.get(row.selectionKey);
        const codexStatus = codexStatusBySelectionKey.get(row.selectionKey);
        const requestEvidence = resolveAccountRequestHealthEvidence(
          requestEvidenceBySelectionKey.get(row.selectionKey)
        );
        const requestCredentialEvidence = isAccountRequestCredentialEvidenceCurrent(
          row,
          requestEvidence
        )
          ? getAccountRequestCredentialEvidence(requestEvidence)
          : null;
        const authenticationProblem = resolveAccountAuthenticationProblemEvidence(
          row,
          requestEvidence
        );
        return (
          recommendation?.action === 'reauth' ||
          authenticationProblem !== null ||
          (codexStatus?.needsReauth === true && requestCredentialEvidence?.direction !== 'positive')
        );
      }
      if (effectiveOperationalFilter === 'cooldown') {
        return (quotaCooldownsByRowKey.get(row.selectionKey)?.length ?? 0) > 0;
      }
      if (effectiveOperationalFilter === 'automation') {
        return (actionCandidatesByRowKey.get(row.selectionKey)?.length ?? 0) > 0;
      }
      return (
        recommendationBySelectionKey.get(row.selectionKey)?.reasonKey ===
        'accounts.recommend_reason_recovered'
      );
    });
    return applyAccountPinnedOrder(
      sortAccountRows(operationalRows, accountSort, requestEvidenceBySelectionKey),
      pinnedKeys
    );
  }, [
    accountSort,
    actionCandidatesByRowKey,
    baseFilteredRows,
    codexStatusBySelectionKey,
    effectiveOperationalFilter,
    pinnedKeys,
    quotaCooldownsByRowKey,
    recommendationBySelectionKey,
    requestEvidenceBySelectionKey,
  ]);

  const totalPages = Math.max(1, Math.ceil(filteredRows.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const pageRows = useMemo(
    () => filteredRows.slice((currentPage - 1) * pageSize, currentPage * pageSize),
    [currentPage, filteredRows, pageSize]
  );
  const paginationStartItem = filteredRows.length === 0 ? 0 : (currentPage - 1) * pageSize + 1;
  const paginationEndItem = Math.min(filteredRows.length, currentPage * pageSize);
  const pageAuthFiles = useMemo(() => pageRows.map((row) => row.raw), [pageRows]);
  const filteredAuthFiles = useMemo(() => filteredRows.map((row) => row.raw), [filteredRows]);
  const selectablePageRows = useMemo(() => pageRows.filter((row) => !row.runtimeOnly), [pageRows]);
  const selectableFilteredRows = useMemo(
    () => filteredRows.filter((row) => !row.runtimeOnly),
    [filteredRows]
  );
  const selectedRows = useMemo(
    () => rows.filter((row) => selectedFiles.has(row.selectionKey)),
    [rows, selectedFiles]
  );
  const selectedTargetFiles = useMemo(
    () => selectedRows.filter((row) => !row.runtimeOnly).map((row) => row.raw),
    [selectedRows]
  );
  const selectedFileNames = useMemo(
    () => Array.from(new Set(selectedTargetFiles.map((file) => file.name))),
    [selectedTargetFiles]
  );
  const selectedHasPartialSharedAuthFile = useMemo(
    () => hasPartialSharedAuthFileSelection(files, selectedFiles),
    [files, selectedFiles]
  );
  const selectedCodexRows = useMemo(
    () => selectedRows.filter((row) => !row.runtimeOnly && row.provider === CODEX_CONFIG.type),
    [selectedRows]
  );
  const selectedRow = useMemo(
    () => rows.find((row) => row.selectionKey === selectedRowKey) ?? null,
    [rows, selectedRowKey]
  );
  const accountHistoryTargets = useMemo(() => buildAccountHistoryTargetEntries(rows), [rows]);
  const selectedRowIdentitySignature = selectedRow
    ? accountHistoryIdentityByRowKey.get(selectedRow.selectionKey) ?? ''
    : '';
  const accountHistoryAutoContextKey = useMemo(
    () =>
      JSON.stringify({
        checking: featureAvailability.checking,
        connectionFingerprint,
        managerServiceBase: featureAvailability.managerServiceBase,
        managementKey,
        managerConnectionFingerprint,
        requestMonitoringAvailable: featureAvailability.requestMonitoringAvailable,
        targets: accountHistoryTargets.map((entry) => entry.target),
      }),
    [
      accountHistoryTargets,
      connectionFingerprint,
      featureAvailability.checking,
      featureAvailability.managerServiceBase,
      featureAvailability.requestMonitoringAvailable,
      managerConnectionFingerprint,
      managementKey,
    ]
  );
  const accountHistoryAutoLoadKey = `${accountHistoryAutoContextKey}\u0000${accountHistoryAutoRefreshRevision}`;
  const usageValuesAutoLoadKey = useMemo(
    () =>
      JSON.stringify({
        checking: featureAvailability.checking,
        connectionFingerprint,
        historyRevision: accountHistoryRefreshRevision,
        managerConnectionFingerprint,
        requestMonitoringAvailable: featureAvailability.requestMonitoringAvailable,
        selectedRowKey: selectedRow?.selectionKey ?? selectedRowKey,
      }),
    [
      accountHistoryRefreshRevision,
      connectionFingerprint,
      featureAvailability.checking,
      featureAvailability.requestMonitoringAvailable,
      managerConnectionFingerprint,
      selectedRow,
      selectedRowKey,
    ]
  );
  const detailEventsAutoLoadKey = useMemo(
    () =>
      JSON.stringify({
        checking: featureAvailability.checking,
        connectionFingerprint,
        managerConnectionFingerprint,
        requestMonitoringAvailable: featureAvailability.requestMonitoringAvailable,
        selectedRowKey: selectedRow?.selectionKey ?? selectedRowKey,
      }),
    [
      connectionFingerprint,
      featureAvailability.checking,
      featureAvailability.requestMonitoringAvailable,
      managerConnectionFingerprint,
      selectedRow,
      selectedRowKey,
    ]
  );
  const selectedSourceMemberCount = useMemo(() => {
    const fileName = selectedRow?.fileName.trim();
    if (!fileName) return 0;
    return files.filter((file) => String(file.name ?? '').trim() === fileName).length;
  }, [files, selectedRow?.fileName]);
  const disableControls = connectionStatus !== 'connected';
  const handleConfigurationSaved = useCallback(() => {
    if (!selectedRow) return;
    invalidateModels(selectedRow.raw);
    if (detailTab === 'models') {
      void refreshModels(selectedRow.raw);
    }
  }, [detailTab, invalidateModels, refreshModels, selectedRow]);
  const configurationEditor = useAuthFileConfigurationEditor({
    file: selectedRow && !selectedRow.runtimeOnly ? selectedRow.raw : null,
    enabled:
      activeView === 'accounts' &&
      (detailTab === 'config' || detailTab === 'models') &&
      Boolean(selectedRow),
    disableControls,
    sourceMemberCount: selectedSourceMemberCount,
    connectionKey: connectionFingerprint,
    requestScope: authFilesRequestScope,
    reconcileSource: reconcileAuthFileSource,
    onSaved: handleConfigurationSaved,
  });
  const configurationDirty = configurationEditor.dirty;
  const configurationReload = configurationEditor.reload;
  const configurationSaving = configurationEditor.state?.saving === true;
  const handleAccountModelsRefresh = useCallback(async () => {
    if (!selectedRow) return;
    await Promise.all([
      refreshModels(selectedRow.raw),
      loadOauthExcluded(),
      loadOauthModelAlias(),
      ...(!configurationDirty && !configurationSaving && !selectedRow.runtimeOnly
        ? [configurationReload()]
        : []),
    ]);
  }, [
    configurationDirty,
    configurationReload,
    configurationSaving,
    loadOauthExcluded,
    loadOauthModelAlias,
    refreshModels,
    selectedRow,
  ]);
  const shouldBlockConfigurationNavigation = useCallback<BlockerFunction>(
    ({ currentLocation, nextLocation }) => {
      if (!configurationEditor.dirty && !configurationSaving) return false;
      if (currentLocation.pathname !== nextLocation.pathname) return true;

      const current = readAccountsWorkspaceUrlState(
        currentLocation.search,
        DEFAULT_ACCOUNTS_WORKSPACE_UI_STATE
      );
      const next = readAccountsWorkspaceUrlState(
        nextLocation.search,
        DEFAULT_ACCOUNTS_WORKSPACE_UI_STATE
      );
      return !(
        current.view === 'accounts' &&
        next.view === 'accounts' &&
        Boolean(current.account) &&
        current.account === next.account &&
        isConfigurationDetailTab(current.detailTab) &&
        isConfigurationDetailTab(next.detailTab)
      );
    },
    [configurationEditor.dirty, configurationSaving]
  );
  const handleRouterNavigationConfirm = useCallback((): boolean => {
    if (configurationSaving) {
      showNotification(t('accounts.config_save_in_progress'), 'info');
      return false;
    }
    configurationEditor.reset();
    return true;
  }, [configurationEditor, configurationSaving, showNotification, t]);
  const { allowNextNavigation, allowNavigationTo } = useUnsavedChangesGuard({
    enabled: activeView === 'accounts' && (detailTab === 'config' || detailTab === 'models'),
    shouldBlock: shouldBlockConfigurationNavigation,
    onConfirmNavigation: handleRouterNavigationConfirm,
    dialog: {
      title: t('common.unsaved_changes_title'),
      message: t('common.unsaved_changes_message'),
      confirmText: t('common.leave'),
      cancelText: t('common.stay'),
      variant: 'danger',
    },
  });
  const discardConfigurationRequestRef = useRef<Promise<boolean> | null>(null);
  const confirmConfigurationDiscard = useCallback(
    (resetDraftOnConfirm = true): Promise<boolean> => {
      if (configurationEditor.state?.saving) {
        showNotification(t('accounts.config_save_in_progress'), 'info');
        return Promise.resolve(false);
      }
      if (!configurationEditor.dirty) return Promise.resolve(true);
      if (discardConfigurationRequestRef.current) {
        return Promise.resolve(false);
      }

      const request = new Promise<boolean>((resolve) => {
        showConfirmation({
          title: t('common.unsaved_changes_title'),
          message: t('common.unsaved_changes_message'),
          confirmText: t('common.leave'),
          cancelText: t('common.stay'),
          variant: 'danger',
          onConfirm: () => {
            if (resetDraftOnConfirm) configurationEditor.reset();
            resolve(true);
          },
          onCancel: () => resolve(false),
        });
      });
      discardConfigurationRequestRef.current = request;
      void request.finally(() => {
        if (discardConfigurationRequestRef.current === request) {
          discardConfigurationRequestRef.current = null;
        }
      });
      return request;
    },
    [configurationEditor, showConfirmation, showNotification, t]
  );
  const handleAccountDelete = useCallback(
    async (item: AuthFileItem) => {
      const deletesOpenCredential = getAuthFileSelectionKey(item) === selectedRowKey;
      if (deletesOpenCredential && !(await confirmConfigurationDiscard(false))) return;
      handleDelete(item);
    },
    [confirmConfigurationDiscard, handleDelete, selectedRowKey]
  );
  const hasSelectedAccountDetail = activeView === 'accounts' && Boolean(selectedRowKey);
  const needsInspectionSummary = canLoadInspectionSummary;
  const needsQuotaCooldowns =
    managerStorageAvailable &&
    activeView === 'accounts' &&
    (effectiveOperationalFilter === 'cooldown' ||
      (hasSelectedAccountDetail && (detailTab === 'overview' || detailTab === 'quota')));
  const needsActionCandidates =
    managerStorageAvailable &&
    activeView === 'accounts' &&
    (effectiveOperationalFilter === 'automation' ||
      (hasSelectedAccountDetail && (detailTab === 'overview' || detailTab === 'diagnostics')));
  const needsHeaderSnapshots =
    canLoadHeaderSnapshots && headerSnapshotLoadedKey !== headerSnapshotLoadKey;

  useEffect(() => {
    if (
      !needsQuotaCooldowns ||
      credentialMutationMarkerSynchronizationsRef.current.has(credentialEvidenceScopeKey)
    ) {
      return;
    }
    void loadQuotaCooldowns();
  }, [credentialEvidenceScopeKey, loadQuotaCooldowns, needsQuotaCooldowns]);

  useEffect(() => {
    if (
      !needsActionCandidates ||
      credentialMutationMarkerSynchronizationsRef.current.has(credentialEvidenceScopeKey)
    ) {
      return;
    }
    void loadAccountActionCandidates();
  }, [credentialEvidenceScopeKey, loadAccountActionCandidates, needsActionCandidates]);

  useEffect(() => {
    if (!needsHeaderSnapshots) return;
    void loadHeaderSnapshots();
  }, [loadHeaderSnapshots, needsHeaderSnapshots]);

  useEffect(() => {
    if (!needsInspectionSummary) return;
    void loadInspectionSummaryAndSynchronize();
  }, [loadInspectionSummaryAndSynchronize, needsInspectionSummary]);

  useEffect(() => {
    if (activeView !== 'accounts' || detailTab !== 'models' || !selectedRow) {
      modelsLoadKeyRef.current = '';
      return;
    }

    const loadKey = `${connectionFingerprint ?? ''}\u0000${selectedRow.selectionKey}`;
    if (modelsLoadKeyRef.current === loadKey) return;
    modelsLoadKeyRef.current = loadKey;
    void showModels(selectedRow.raw);
  }, [activeView, connectionFingerprint, detailTab, selectedRow, showModels]);

  useEffect(() => {
    if (activeView !== 'accounts' || detailTab !== 'models' || !selectedRow) {
      modelRulesLoadKeyRef.current = '';
      return;
    }

    const loadKey = `${connectionFingerprint}\u0000models`;
    if (modelRulesLoadKeyRef.current === loadKey) return;
    modelRulesLoadKeyRef.current = loadKey;
    void Promise.all([loadOauthExcluded(), loadOauthModelAlias()]);
  }, [
    activeView,
    connectionFingerprint,
    detailTab,
    loadOauthExcluded,
    loadOauthModelAlias,
    selectedRow,
  ]);

  const handleAccountCardClick = useCallback(
    (row: AccountRow) => {
      if (isSelectionMode) {
        if (!row.runtimeOnly) {
          toggleSelect(row.selectionKey);
        }
      }
    },
    [isSelectionMode, toggleSelect]
  );
  const cancelSelectionMode = useCallback(() => {
    deselectAll();
    setIsSelectionMode(false);
  }, [deselectAll]);
  const getDisplayText = useCallback(
    (value: string) => (accountDisplayMode === 'full' ? value : maskQuotaAccountText(value)),
    [accountDisplayMode]
  );
  const getDisplayAccount = useCallback(
    (row: AccountRow) => getDisplayText(row.accountLabel),
    [getDisplayText]
  );
  const getDisplayFileName = useCallback(
    (fileName: string) => getDisplayText(fileName),
    [getDisplayText]
  );
  const translateQuotaWindowLabel = useCallback(
    (
      label: string | undefined,
      labelKey?: string,
      labelParams?: Record<string, string | number>
    ) => {
      if (!labelKey) return label || t('accounts.col_quota');
      return t(labelKey, {
        defaultValue: label || labelKey,
        ...labelParams,
      });
    },
    [t]
  );
  const buildQuotaDisplayWindows = useCallback(
    (row: AccountRow): AccountQuotaDisplayWindow[] => {
      return buildAccountQuotaDisplayWindows(row, {
        stores: baseQuotaStores,
        getDisplayCodexQuota,
        translateQuotaWindowLabel,
        t,
      });
    },
    [baseQuotaStores, getDisplayCodexQuota, t, translateQuotaWindowLabel]
  );
  const buildCodexSnapshotDefinitions = useCallback(
    (row: AccountRow, quota: CodexQuotaState | undefined): AccountQuotaWindowDefinition[] =>
      buildAccountQuotaWindowDefinitions(
        buildAccountQuotaDisplayWindows(row, {
          stores: baseQuotaStores,
          getDisplayCodexQuota: () => quota,
          translateQuotaWindowLabel,
          t,
        })
      ).filter((definition) => definition.provider === CODEX_CONFIG.type),
    [baseQuotaStores, t, translateQuotaWindowLabel]
  );
  const quotaDisplayWindowsByRowKey = useMemo(() => {
    const result = new Map<string, AccountQuotaDisplayWindow[]>();
    pageRows.forEach((row) => {
      result.set(row.selectionKey, buildQuotaDisplayWindows(row));
    });
    if (selectedRow && !result.has(selectedRow.selectionKey)) {
      result.set(selectedRow.selectionKey, buildQuotaDisplayWindows(selectedRow));
    }
    return result;
  }, [buildQuotaDisplayWindows, pageRows, selectedRow]);
  const quotaWindowDefinitionsByRowKey = useMemo(() => {
    const result = new Map<string, AccountQuotaWindowDefinition[]>();
    quotaDisplayWindowsByRowKey.forEach((windows, rowKey) => {
      result.set(rowKey, buildAccountQuotaWindowDefinitions(windows));
    });
    return result;
  }, [quotaDisplayWindowsByRowKey]);
  const effectiveQuotaWindowDefinitionsByRowKey = useMemo(() => {
    const result = new Map<string, AccountQuotaWindowDefinition[]>();
    quotaWindowDefinitionsByRowKey.forEach((definitions, rowKey) => {
      const provider = selectedRow?.selectionKey === rowKey ? selectedRow.provider : undefined;
      result.set(
        rowKey,
        mergeAccountQuotaSnapshotWindows(
          definitions,
          quotaSnapshotWindowsByRowKey.get(rowKey) ?? [],
          {
            provider,
            getLabel: (snapshot) => resolveAccountQuotaSnapshotLabel(snapshot, provider, t),
          }
        )
      );
    });
    return result;
  }, [quotaSnapshotWindowsByRowKey, quotaWindowDefinitionsByRowKey, selectedRow, t]);
  const accountWindowUsageTargets = useMemo(() => {
    if (!selectedRow) return [];
    const windowsByRowKey = new Map<string, AccountQuotaWindowDefinition[]>();
    windowsByRowKey.set(
      selectedRow.selectionKey,
      effectiveQuotaWindowDefinitionsByRowKey.get(selectedRow.selectionKey) ??
        buildAccountQuotaWindowDefinitions(buildQuotaDisplayWindows(selectedRow))
    );
    const asOfMs =
      accountWindowUsageQueryContext?.rowKey === selectedRow.selectionKey &&
      accountWindowUsageQueryContext?.identitySignature === selectedRowIdentitySignature
        ? accountWindowUsageQueryContext.asOfMs
        : undefined;
    return buildAccountWindowUsageTargetEntries([selectedRow], windowsByRowKey, asOfMs);
  }, [
    accountWindowUsageQueryContext,
    buildQuotaDisplayWindows,
    effectiveQuotaWindowDefinitionsByRowKey,
    selectedRow,
    selectedRowIdentitySignature,
  ]);
  const matchingAccountWindowUsageByKey = useMemo(
    () =>
      accountWindowUsageQueryContext?.identitySignature === selectedRowIdentitySignature
        ? filterAccountWindowUsageByTargetRanges(accountWindowUsageTargets, accountWindowUsageByKey)
        : new Map<string, MonitoringAccountWindowUsageItem>(),
    [
      accountWindowUsageByKey,
      accountWindowUsageQueryContext,
      accountWindowUsageTargets,
      selectedRowIdentitySignature,
    ]
  );
  const selectedHeaderSnapshotRevision = useMemo(() => {
    if (selectedRow?.provider !== CODEX_CONFIG.type) return '';
    const snapshot = getEffectiveCodexHeaderSnapshot(selectedRow.raw);
    return snapshot ? `${snapshot.event_hash}\u0000${snapshot.timestamp_ms}` : '';
  }, [getEffectiveCodexHeaderSnapshot, selectedRow]);
  const accountWindowUsageAutoLoadKey = useMemo(
    () =>
      JSON.stringify({
        checking: featureAvailability.checking,
        managerConnectionFingerprint,
        requestMonitoringAvailable: featureAvailability.requestMonitoringAvailable,
        selectedRowKey: selectedRow?.selectionKey ?? selectedRowKey,
        selectedRowIdentitySignature,
        selectedHeaderSnapshotRevision,
        historyRevision: accountHistoryRefreshRevision,
        historyAutoRevision: accountHistoryAutoRefreshRevision,
        quotaRevision: accountQuotaRefreshRevision,
      }),
    [
      accountHistoryAutoRefreshRevision,
      accountHistoryRefreshRevision,
      accountQuotaRefreshRevision,
      featureAvailability.checking,
      featureAvailability.requestMonitoringAvailable,
      managerConnectionFingerprint,
      selectedRow,
      selectedHeaderSnapshotRevision,
      selectedRowIdentitySignature,
      selectedRowKey,
    ]
  );
  const listQuotaWindowsByRowKey = useMemo(() => {
    const result = new Map<string, AccountQuotaWindowDefinition[]>();
    for (const row of pageRows) {
      const quotaWindows =
        quotaDisplayWindowsByRowKey.get(row.selectionKey) ??
        buildQuotaDisplayWindows(row);
      const mainListWindows = selectAccountQuotaMainListWindows(
        row,
        quotaWindows,
        getMainListQuotaWindowLimit(effectiveLayoutMode, row)
      );
      const existingDefinitions = quotaWindowDefinitionsByRowKey.get(row.selectionKey);
      let definitions: AccountQuotaWindowDefinition[];
      if (existingDefinitions && existingDefinitions.length > 0) {
        const selectedKeys = new Set(mainListWindows.map((w) => w.key));
        definitions = existingDefinitions.filter(
          (d) => selectedKeys.has(d.display?.key) || selectedKeys.has(d.key)
        );
      } else {
        definitions = buildAccountQuotaWindowDefinitions(mainListWindows);
      }
      result.set(row.selectionKey, definitions);
    }
    return result;
  }, [
    buildQuotaDisplayWindows,
    pageRows,
    quotaDisplayWindowsByRowKey,
    quotaWindowDefinitionsByRowKey,
    effectiveLayoutMode,
  ]);
  // The auth index can stay unchanged while the credential account changes.
  // Only reuse a window-usage snapshot for the exact identity it queried.
  const listWindowUsageIdentityByRowKey = useMemo(
    () => new Map(buildAccountHistoryTargetEntries(pageRows).map((entry) => [
      entry.rowKey,
      JSON.stringify(entry.target),
    ])),
    [pageRows]
  );
  const listWindowUsageIdentitySignature = JSON.stringify(
    Array.from(listWindowUsageIdentityByRowKey)
  );
  const isListQueryContextMatching = useMemo(() => {
    if (!listWindowUsageQueryContext) return false;
    if (listWindowUsageQueryContext.pageKeys.length !== pageRows.length) return false;
    return pageRows.every(
      (row, idx) => listWindowUsageQueryContext.pageKeys[idx] === row.selectionKey
    );
  }, [listWindowUsageQueryContext, pageRows]);
  const listWindowUsageTargets = useMemo(() => {
    if (pageRows.length === 0) return [];
    const asOfMs = isListQueryContextMatching
      ? listWindowUsageQueryContext!.asOfMs
      : undefined;
    return buildAccountWindowUsageTargetEntries(pageRows, listQuotaWindowsByRowKey, asOfMs);
  }, [isListQueryContextMatching, listQuotaWindowsByRowKey, listWindowUsageQueryContext, pageRows]);
  const matchingListWindowUsageByKey = useMemo(
    () =>
      isListQueryContextMatching
        ? filterAccountWindowUsageByTargetRanges(
            listWindowUsageTargets.filter(
              (entry) => listWindowUsageQueryContext!.identityByRowKey.get(entry.rowKey) ===
                listWindowUsageIdentityByRowKey.get(entry.rowKey)
            ),
            listWindowUsageByKey
          )
        : new Map<string, MonitoringAccountWindowUsageItem>(),
    [
      isListQueryContextMatching,
      listWindowUsageByKey,
      listWindowUsageIdentityByRowKey,
      listWindowUsageQueryContext,
      listWindowUsageTargets,
    ]
  );
  const listWindowUsageDefinitionsSignature = useMemo(() => {
    const payload = pageRows.map((row) => {
      const definitions = listQuotaWindowsByRowKey.get(row.selectionKey) ?? [];
      return {
        rowKey: row.selectionKey,
        definitions: definitions.map((def) => ({
          key: def.key,
          providerWindowId: def.providerWindowId,
          windowMode: def.windowMode,
          modelScope: def.modelScope,
          boundaryAccuracy: def.boundaryAccuracy,
          cycleStartMs: def.cycleStartMs,
          cycleEndMs: def.cycleEndMs,
          durationSeconds: def.durationSeconds,
          stale: def.stale,
          availability: def.availability,
          currentCycle: def.currentCycle
            ? {
                id: def.currentCycle.id,
                activationId: def.currentCycle.activationId,
                state: def.currentCycle.state,
                actualStartMs: def.currentCycle.actualStartMs,
                actualEndMs: def.currentCycle.actualEndMs,
                scheduledStartMs: def.currentCycle.scheduledStartMs,
                scheduledEndMs: def.currentCycle.scheduledEndMs,
                boundaryAccuracy: def.currentCycle.boundaryAccuracy,
              }
            : null,
          previousCycle: def.previousCycle
            ? {
                id: def.previousCycle.id,
                activationId: def.previousCycle.activationId,
                state: def.previousCycle.state,
                actualStartMs: def.previousCycle.actualStartMs,
                actualEndMs: def.previousCycle.actualEndMs,
                scheduledStartMs: def.previousCycle.scheduledStartMs,
                scheduledEndMs: def.previousCycle.scheduledEndMs,
                boundaryAccuracy: def.previousCycle.boundaryAccuracy,
              }
            : null,
        })),
      };
    });
    return JSON.stringify(payload);
  }, [listQuotaWindowsByRowKey, pageRows]);
  const listWindowUsageAutoContextKey = useMemo(
    () =>
      JSON.stringify({
        checking: featureAvailability.checking,
        managerConnectionFingerprint,
        requestMonitoringAvailable: featureAvailability.requestMonitoringAvailable,
        pageKeys: pageRows.map((r) => r.selectionKey),
        identitySignature: listWindowUsageIdentitySignature,
        definitionsSignature: listWindowUsageDefinitionsSignature,
      }),
    [
      featureAvailability.checking,
      featureAvailability.requestMonitoringAvailable,
      listWindowUsageDefinitionsSignature,
      listWindowUsageIdentitySignature,
      managerConnectionFingerprint,
      pageRows,
    ]
  );
  const listWindowUsageAutoLoadKey = `${listWindowUsageAutoContextKey}\u0000${accountHistoryAutoRefreshRevision}\u0000${listWindowUsageRefreshRevision}`;
  const accountDisplayHint = t(
    accountDisplayMode === 'masked'
      ? 'accounts.show_full_credentials_hint'
      : 'accounts.show_masked_credentials_hint'
  );
  const AccountDisplayIcon = accountDisplayMode === 'masked' ? IconEyeOff : IconEye;
  const oauthPreviewProviders = useMemo(
    () =>
      getOAuthRulePreviewProviders({
        providers: providerOptions,
        excluded: oauthState.excluded,
        aliases: oauthState.modelAlias,
      }),
    [oauthState.excluded, oauthState.modelAlias, providerOptions]
  );
  const oauthPreviewProviderOptions = useMemo(
    () => [
      { value: '', label: t('accounts.oauth_preview_provider_all') },
      ...oauthPreviewProviders.map((provider) => ({
        value: provider,
        label: getProviderLabel(provider, t),
      })),
    ],
    [oauthPreviewProviders, t]
  );
  const oauthPreviewRows = useMemo(
    () =>
      buildOAuthRulePreviewRows({
        providers: providerOptions,
        excluded: oauthState.excluded,
        aliases: oauthState.modelAlias,
        inputModel: oauthPreviewModel,
      }),
    [oauthPreviewModel, oauthState.excluded, oauthState.modelAlias, providerOptions]
  );
  const { affectedRows: oauthAffectedPreviewRows, directRows: oauthDirectPreviewRows } = useMemo(
    () => partitionOAuthRulePreviewRows(oauthPreviewRows, oauthPreviewProvider),
    [oauthPreviewProvider, oauthPreviewRows]
  );

  useEffect(() => {
    setPage(1);
  }, [
    operationalFilter,
    pageSize,
    planFilter,
    providerFilter,
    quotaBandFilter,
    search,
    statusFilter,
  ]);

  useEffect(() => {
    writeAccountsWorkspaceUiState({
      search,
      providerFilter,
      statusFilter,
      planFilter,
      quotaBandFilter,
      operationalFilter,
      accountSort,
      pageSize,
      accountDisplayMode,
      layoutMode,
    });
  }, [
    accountDisplayMode,
    accountSort,
    layoutMode,
    operationalFilter,
    pageSize,
    planFilter,
    providerFilter,
    quotaBandFilter,
    search,
    statusFilter,
  ]);

  const workspaceUrlState = useMemo(
    () => ({
      search,
      providerFilter,
      statusFilter,
      planFilter,
      quotaBandFilter,
      operationalFilter,
      accountSort,
      pageSize,
      accountDisplayMode,
      layoutMode,
      view: activeView,
      healthMode,
      account: selectedRowKey,
      detailTab,
      editor:
        oauthExcludedEditorProvider !== null
          ? ('excluded' as const)
          : oauthModelAliasEditorProvider !== null
            ? ('alias' as const)
            : null,
      editorProvider: oauthExcludedEditorProvider ?? oauthModelAliasEditorProvider ?? '',
    }),
    [
      accountDisplayMode,
      accountSort,
      activeView,
      detailTab,
      healthMode,
      layoutMode,
      oauthExcludedEditorProvider,
      oauthModelAliasEditorProvider,
      operationalFilter,
      pageSize,
      planFilter,
      providerFilter,
      quotaBandFilter,
      search,
      selectedRowKey,
      statusFilter,
    ]
  );

  const openAccountDetail = useCallback(
    async (row: AccountRow, tab: DetailTab = 'overview', anchor?: string) => {
      const preservesConfigurationDraft =
        row.selectionKey === selectedRowKey &&
        (detailTab === 'config' || detailTab === 'models') &&
        (tab === 'config' || tab === 'models');
      const hadDirtyConfiguration = configurationEditor.dirty;
      if (!preservesConfigurationDraft && !(await confirmConfigurationDiscard())) return;
      if (
        hadDirtyConfiguration &&
        (!preservesConfigurationDraft || row.selectionKey !== selectedRowKey || tab !== detailTab)
      ) {
        allowNextNavigation();
      }

      if (anchor) {
        detailAnchorRef.current = anchor;
        setDetailAnchor({ id: anchor, timestamp: Date.now() });
      } else {
        detailAnchorRef.current = null;
        setDetailAnchor(null);
      }

      const searchValue = writeAccountsWorkspaceUrlSearch(
        location.search,
        {
          ...workspaceUrlState,
          view: 'accounts',
          account: row.selectionKey,
          detailTab: tab,
        },
        DEFAULT_ACCOUNTS_WORKSPACE_UI_STATE
      );
      setSelectedRowKey(row.selectionKey);
      setDetailTab(tab);
      if (searchValue !== location.search) {
        lastWorkspaceNavigationRef.current = searchValue;
        pendingWorkspaceSearchesRef.current.push(searchValue);
        navigate({ pathname: location.pathname, search: searchValue }, { replace: true });
      }
    },
    [
      allowNextNavigation,
      configurationEditor.dirty,
      confirmConfigurationDiscard,
      detailTab,
      location.pathname,
      location.search,
      navigate,
      selectedRowKey,
      workspaceUrlState,
    ]
  );

  const closeAccountDetail = useCallback(() => {
    detailAnchorRef.current = null;
    setDetailAnchor(null);
    setSelectedRowKey(null);
    setDetailTab('overview');
    const searchValue = writeAccountsWorkspaceUrlSearch(
      location.search,
      { ...workspaceUrlState, account: null, detailTab: 'overview' },
      DEFAULT_ACCOUNTS_WORKSPACE_UI_STATE
    );
    lastWorkspaceNavigationRef.current = searchValue;
    pendingWorkspaceSearchesRef.current.push(searchValue);
    allowNextNavigation();
    navigate({ pathname: location.pathname, search: searchValue }, { replace: true });
  }, [allowNextNavigation, location.pathname, location.search, navigate, workspaceUrlState]);

  const applyWorkspaceUrlState = useCallback(
    (searchValue: string, fallback: AccountsWorkspaceUiState) => {
      const next = readAccountsWorkspaceUrlState(searchValue, fallback);
      const requestedView = new URLSearchParams(searchValue).get('view');
      syncingWorkspaceLocationRef.current = !requestedView || requestedView === next.view;
      lastWorkspaceNavigationRef.current = null;
      setActiveView(next.view);
      setHealthMode(next.healthMode);
      setSearch(next.search);
      setProviderFilter(next.providerFilter);
      setStatusFilter(next.statusFilter);
      setPlanFilter(next.planFilter);
      setQuotaBandFilter(next.quotaBandFilter);
      setOperationalFilter(next.operationalFilter);
      setAccountSort(next.accountSort);
      setPageSize(next.pageSize);
      setAccountDisplayMode(next.accountDisplayMode);
      setLayoutMode(next.layoutMode);
      setSelectedRowKey(next.account);
      setDetailTab(next.detailTab);
      setOauthExcludedEditorProvider(next.editor === 'excluded' ? next.editorProvider : null);
      setOauthModelAliasEditorProvider(next.editor === 'alias' ? next.editorProvider : null);
    },
    []
  );

  useEffect(() => {
    const pendingSearches = pendingWorkspaceSearchesRef.current;
    const echoIndex = pendingSearches.indexOf(location.search);
    if (echoIndex >= 0) {
      // A URL this page wrote from its own state. The state may already be newer
      // (fast typing), so re-applying this older URL would drop the latest input.
      pendingSearches.splice(0, echoIndex + 1);
      return;
    }
    pendingSearches.length = 0;
    const fallback = hasProcessedInitialWorkspaceLocationRef.current
      ? DEFAULT_ACCOUNTS_WORKSPACE_UI_STATE
      : initialWorkspaceUiState.current;
    hasProcessedInitialWorkspaceLocationRef.current = true;
    applyWorkspaceUrlState(location.search, fallback);
  }, [applyWorkspaceUrlState, location.search]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    currentHashHistoryStateRef.current = window.history?.state;
  }, [location.hash, location.pathname, location.search]);

  useEffect(() => {
    if (syncingWorkspaceLocationRef.current) {
      syncingWorkspaceLocationRef.current = false;
      return;
    }
    const nextSearch = writeAccountsWorkspaceUrlSearch(
      location.search,
      workspaceUrlState,
      DEFAULT_ACCOUNTS_WORKSPACE_UI_STATE
    );
    if (nextSearch === location.search) {
      lastWorkspaceNavigationRef.current = null;
      return;
    }
    if (lastWorkspaceNavigationRef.current === nextSearch) return;
    lastWorkspaceNavigationRef.current = nextSearch;
    pendingWorkspaceSearchesRef.current.push(nextSearch);
    navigate({ pathname: location.pathname, search: nextSearch }, { replace: true });
  }, [location.pathname, location.search, navigate, workspaceUrlState]);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const syncWorkspaceFromHash = () => {
      if (configurationEditor.dirty || configurationEditor.state?.saving) return;
      applyWorkspaceUrlState(
        readAccountsSearchFromHash(window.location.hash),
        DEFAULT_ACCOUNTS_WORKSPACE_UI_STATE
      );
    };
    window.addEventListener('hashchange', syncWorkspaceFromHash);
    return () => window.removeEventListener('hashchange', syncWorkspaceFromHash);
  }, [applyWorkspaceUrlState, configurationEditor.dirty, configurationEditor.state?.saving]);

  useEffect(() => {
    if (
      typeof window === 'undefined' ||
      !window.history ||
      typeof window.history.replaceState !== 'function'
    ) {
      return undefined;
    }

    const interceptExternalHashNavigation = (event: Event) => {
      const historyState = window.history.state as { idx?: unknown } | null;
      if (typeof historyState?.idx === 'number') return;

      const targetHash = window.location.hash;
      const currentHash = `#${location.pathname}${location.search}${location.hash || ''}`;
      if (!targetHash || targetHash === currentHash) return;

      event.stopImmediatePropagation();
      window.history.replaceState(currentHashHistoryStateRef.current, '', currentHash);

      const target = targetHash.startsWith('#') ? targetHash.slice(1) || '/' : targetHash;
      if (pendingExternalHashNavigationRef.current) return;
      pendingExternalHashNavigationRef.current = target;
      const finish = () => {
        if (pendingExternalHashNavigationRef.current === target) {
          pendingExternalHashNavigationRef.current = '';
        }
      };
      const navigateToTarget = () => {
        allowNavigationTo(target);
        navigate(target, { replace: true });
      };

      if (!configurationEditor.dirty && !configurationSaving) {
        navigateToTarget();
        finish();
        return;
      }

      void confirmConfigurationDiscard()
        .then((allowed) => {
          if (allowed) navigateToTarget();
        })
        .finally(finish);
    };

    window.addEventListener('popstate', interceptExternalHashNavigation, true);
    window.addEventListener('hashchange', interceptExternalHashNavigation, true);
    return () => {
      window.removeEventListener('popstate', interceptExternalHashNavigation, true);
      window.removeEventListener('hashchange', interceptExternalHashNavigation, true);
    };
  }, [
    allowNavigationTo,
    configurationEditor.dirty,
    configurationSaving,
    confirmConfigurationDiscard,
    location.hash,
    location.pathname,
    location.search,
    navigate,
  ]);

  const changeActiveView = useCallback(
    async (view: AccountsView) => {
      const hadDirtyConfiguration = configurationEditor.dirty;
      if (!(await confirmConfigurationDiscard())) return;
      setActiveView(view);
      const searchValue = writeAccountsWorkspaceUrlSearch(
        location.search,
        { ...workspaceUrlState, view },
        DEFAULT_ACCOUNTS_WORKSPACE_UI_STATE
      );
      lastWorkspaceNavigationRef.current = searchValue;
      pendingWorkspaceSearchesRef.current.push(searchValue);
      if (hadDirtyConfiguration) allowNextNavigation();
      navigate(
        {
          pathname: location.pathname,
          search: searchValue,
        },
        { replace: false }
      );
    },
    [
      allowNextNavigation,
      configurationEditor.dirty,
      confirmConfigurationDiscard,
      location.pathname,
      location.search,
      navigate,
      workspaceUrlState,
    ]
  );

  const changeHealthMode = useCallback(
    (mode: CredentialHealthInspectionMode) => {
      setHealthMode(mode);
      const searchValue = writeAccountsWorkspaceUrlSearch(
        location.search,
        { ...workspaceUrlState, healthMode: mode },
        DEFAULT_ACCOUNTS_WORKSPACE_UI_STATE
      );
      lastWorkspaceNavigationRef.current = searchValue;
      pendingWorkspaceSearchesRef.current.push(searchValue);
      navigate({ pathname: location.pathname, search: searchValue }, { replace: true });
    },
    [location.pathname, location.search, navigate, workspaceUrlState]
  );

  const handleInspectionCodexReauthStart = useCallback(
    (target: CodexReauthTarget): boolean => {
      const targetIdentityKey = getAuthFileCodexInspectionKeyForIdentity({
        fileName: target.fileName ?? '',
        runtimeId: target.runtimeId,
        provider: target.provider,
        authIndex: target.authIndex ?? null,
        accountId: target.accountId,
        accountSnapshot: target.accountSnapshot,
      });
      const targetFile = files.find(
        (file) => getAuthFileCodexInspectionKeyForFile(file) === targetIdentityKey
      );
      if (!targetFile) {
        inspectionCodexReauthBaselineRef.current = null;
        showNotification(t('notification.refresh_failed'), 'error');
        return false;
      }
      const baseline = createAccountDirectReauthBaseline({
        target,
        file: targetFile,
        files,
        resultKeys: getHandledAccountInspectionResultKeys(
          inspectionResults,
          targetIdentityKey,
          target.fileName ?? '',
          files
        ),
      });
      if (!baseline) {
        inspectionCodexReauthBaselineRef.current = null;
        showNotification(t('notification.refresh_failed'), 'error');
        return false;
      }
      inspectionCodexReauthBaselineRef.current = {
        scopeKey: credentialEvidenceScopeKey,
        target,
        baseline,
      };
      return true;
    },
    [credentialEvidenceScopeKey, files, inspectionResults, showNotification, t]
  );

  const handleInspectionCredentialsChanged = useCallback(
    async (target?: CodexReauthTarget | null, snapshot?: CredentialInspectionSnapshot | null) => {
      const callbackScopeKey = credentialEvidenceScopeKey;
      if (activeCredentialEvidenceScopeKeyRef.current !== callbackScopeKey) return;
      if (target) {
        const captured = inspectionCodexReauthBaselineRef.current;
        if (!captured || captured.scopeKey !== callbackScopeKey || captured.target !== target) {
          throw new Error(t('notification.refresh_failed'));
        }
        inspectionCodexReauthBaselineRef.current = null;
        const pending = recordPendingAccountDirectReauth({
          connectionFingerprint,
          baseline: captured.baseline,
        });
        if (!pending) throw new Error(t('notification.refresh_failed'));
        const reconciliationBatch = await reconcilePendingAccountDirectReauthsWithRetry([pending], {
          reload: true,
        });
        if (!reconciliationBatch) return;
        const reconciliation =
          reconciliationBatch.reconciliations.get(pending.id) ??
          ({ status: 'unconfirmed' } as const);
        if (reconciliation.status === 'confirmed') {
          completeConfirmedAccountDirectReauth(
            pending,
            reconciliation.file,
            reconciliationBatch.files,
            pending.id
          );
          return;
        }
        if (reconciliation.status !== 'unconfirmed') {
          acknowledgePendingAccountDirectReauths([pending.id]);
        }
        const code =
          reconciliation.status === 'identity-changed'
            ? 'identity_changed'
            : reconciliation.status === 'ambiguous'
              ? 'identity_ambiguous'
              : 'identity_unconfirmed';
        throw new CodexReauthReconciliationError(code, t(`codex_reauth.${code}`));
        return;
      }
      if (snapshot) {
        const scopedKey = getInspectionCredentialMutationScopedKey(snapshot, false);
        if (!scopedKey) return;
        const synchronized = await synchronizeInspectionCredentialMutations(snapshot, false);
        if (activeCredentialEvidenceScopeKeyRef.current !== callbackScopeKey) return;
        if (synchronized || synchronizedInspectionMutationKeysRef.current.has(scopedKey)) return;
        if (pendingInspectionMutationSnapshotsRef.current.has(scopedKey)) {
          throw new Error(t('notification.refresh_failed'));
        }
        return;
      }
      await reloadInspectionCredentialArtifacts({ requireSuccessfulReload: true });
    },
    [
      completeConfirmedAccountDirectReauth,
      connectionFingerprint,
      credentialEvidenceScopeKey,
      getInspectionCredentialMutationScopedKey,
      reloadInspectionCredentialArtifacts,
      reconcilePendingAccountDirectReauthsWithRetry,
      synchronizeInspectionCredentialMutations,
      t,
    ]
  );

  const handleInspectionSnapshotChange = useCallback(
    (snapshot: CredentialInspectionSnapshot) => {
      if (activeCredentialEvidenceScopeKeyRef.current !== credentialEvidenceScopeKey) return;
      capturePendingInspectionEvidenceBaselineRef.current(snapshot);
      const currentSnapshot = inspectionSnapshotRef.current;
      if (!currentSnapshot || snapshot.completedAtMs >= currentSnapshot.completedAtMs) {
        inspectionSnapshotRef.current = snapshot;
      }
      applyInspectionSnapshot(snapshot);
      void synchronizeInspectionCredentialMutations(snapshot, true);
    },
    [applyInspectionSnapshot, credentialEvidenceScopeKey, synchronizeInspectionCredentialMutations]
  );

  const handleOpenInspectionCredential = useCallback(
    async (target: CredentialInspectionTarget) => {
      const targetRow = findAccountRowForInspectionTarget(rows, target);
      if (!targetRow) {
        showNotification(t('accounts.inspection_credential_not_found'), 'warning');
        return;
      }
      const hadDirtyConfiguration = configurationEditor.dirty;
      if (!(await confirmConfigurationDiscard())) return;

      setActiveView('accounts');
      setSelectedRowKey(targetRow.selectionKey);
      setDetailTab('diagnostics');
      const searchValue = writeAccountsWorkspaceUrlSearch(
        location.search,
        {
          ...workspaceUrlState,
          view: 'accounts',
          account: targetRow.selectionKey,
          detailTab: 'diagnostics',
        },
        DEFAULT_ACCOUNTS_WORKSPACE_UI_STATE
      );
      lastWorkspaceNavigationRef.current = searchValue;
      pendingWorkspaceSearchesRef.current.push(searchValue);
      if (hadDirtyConfiguration) allowNextNavigation();
      navigate({ pathname: location.pathname, search: searchValue }, { replace: false });
    },
    [
      allowNextNavigation,
      configurationEditor.dirty,
      confirmConfigurationDiscard,
      location.pathname,
      location.search,
      navigate,
      rows,
      showNotification,
      t,
      workspaceUrlState,
    ]
  );

  useEffect(() => {
    if (!selectedRowKey) {
      setDetailTab('overview');
    }
  }, [selectedRowKey]);

  useLayoutEffect(() => {
    selectedRowKeyRef.current = selectedRowKey;
    accountHistoryTargetAbortRef.current?.abort();
    accountHistoryTargetAbortRef.current = null;
    accountHistoryRefreshRequestIdRef.current += 1;
    accountHistoryRefreshPromiseRef.current = null;
    setHistoryRefreshing(false);
    usageValuesRequestIdRef.current += 1;
    usageValuesAutoLoadKeyRef.current = null;
    accountWindowUsageAutoLoadKeyRef.current = null;
    setAccountWindowUsageQueryContext(null);
    detailEventsRequestIdRef.current += 1;
    detailEventsAutoLoadKeyRef.current = null;
    setDetailEventsLoading(false);
    setDetailEventsAppending(false);
  }, [selectedRowKey]);

  const getObservedCreditStatusForPendingIntent = useCallback(
    (
      status: CodexResetUnknownReconciliationResult['status'],
      matchedStatus?: string | null
    ): CodexResetObservedCreditStatus => {
      switch (status) {
        case 'still_available_unverified':
          return 'available';
        case 'target_redeeming':
          return 'redeeming';
        case 'target_redeemed':
          return 'redeemed';
        case 'target_expired':
        case 'target_no_longer_available':
          return 'missing';
        case 'unresolved_unknown': {
          const normalized = matchedStatus?.trim().toLowerCase();
          if (normalized === 'available') return 'available';
          if (normalized === 'redeeming') return 'redeeming';
          if (normalized === 'redeemed') return 'redeemed';
          return 'unknown';
        }
      }
    },
    []
  );

  const reconcileStoredCodexResetPendingIntent = useCallback(
    (
      targetFile: AuthFileItem,
      targetStoreKey: string,
      targetConnectionFingerprint: string,
      observation: CodexResetCreditsData | null | undefined
    ): CodexResetUnknownReconciliationResult | null => {
      if (!observation) return null;
      const expectedAccountId = resolveCodexChatgptAccountId(targetFile);
      const lockKey = buildCodexResetCreditLockKey({
        connectionFingerprint: targetConnectionFingerprint,
        accountId: expectedAccountId,
        storeKey: targetStoreKey,
      });
      const pending = getCodexResetPendingIntent(lockKey);
      if (!pending) return null;
      const nowMs = Date.now();
      const reconciliation = reconcileCodexResetUnknownOutcome({
        targetCreditId: pending.creditId,
        targetExpiresAtMs: pending.expiresAtMs,
        verification: observation,
        expectedAccountId,
        nowMs,
      });
      if (isTerminalCodexResetReconciliationStatus(reconciliation.status)) {
        clearCodexResetPendingIntent(lockKey, pending.transactionId);
        return reconciliation;
      }
      const lastObservedCreditStatus = getObservedCreditStatusForPendingIntent(
        reconciliation.status,
        reconciliation.matchedObservation?.status
      );
      if (reconciliation.status === 'target_redeeming') {
        updateCodexResetPendingIntent(lockKey, pending.transactionId, {
          status: 'target_redeeming',
          updatedAtMs: nowMs,
          lastCheckedAtMs: nowMs,
          lastObservedCreditStatus,
        });
      } else if (reconciliation.status === 'still_available_unverified') {
        updateCodexResetPendingIntent(lockKey, pending.transactionId, {
          status: 'still_available_unverified',
          updatedAtMs: nowMs,
          lastCheckedAtMs: nowMs,
          lastObservedCreditStatus,
        });
      } else {
        updateCodexResetPendingIntent(lockKey, pending.transactionId, {
          updatedAtMs: nowMs,
          lastCheckedAtMs: nowMs,
          lastObservedCreditStatus,
        });
      }
      return reconciliation;
    },
    [getObservedCreditStatusForPendingIntent]
  );

  const loadCodexResetCreditDetails = useCallback(
    (
      row: AccountRow,
      options?: { allowClearUnknownGuard?: boolean }
    ): Promise<CodexResetCreditsData | null> => {
      const allowClearUnknownGuard = options?.allowClearUnknownGuard === true;
      const storeKey = CODEX_CONFIG.getStoreKey?.(row.raw) ?? row.fileName;
      const existing = codexResetCreditDetailRequestsRef.current.get(storeKey);
      if (existing?.isCurrent()) {
        if (allowClearUnknownGuard) {
          return existing.promise.then((data) => {
            if (data) {
              reconcileStoredCodexResetPendingIntent(
                row.raw,
                storeKey,
                connectionFingerprint,
                data
              );
            }
            return data;
          });
        }
        return existing.promise;
      }
      if (existing) {
        codexResetCreditDetailRequestsRef.current.delete(storeKey);
      }

      const cacheGeneration = captureQuotaCacheGeneration();
      const quotaGenerationAtStart = quotaRequestVersionsRef.current.get(
        `${CODEX_CONFIG.type}:${storeKey}`
      ) ?? 0;
      const requestGate = beginAccountQuotaRequest(
        quotaRequestVersionsRef.current,
        CODEX_CONFIG.type + ':reset-credits:' + storeKey
      );
      const capturedConnectionFingerprint = connectionFingerprint;
      const isCurrentRequest = () =>
        requestGate() &&
        oauthEditorConnectionFingerprintRef.current === capturedConnectionFingerprint &&
        captureQuotaCacheGeneration() === cacheGeneration;

      const requestPromise: Promise<CodexResetCreditsData | null> = (async () => {
        try {
          const data = await fetchCodexResetCredits(row.raw, t, authFilesRequestScope);
          if (!isCurrentRequest()) {
            return null;
          }
          if (!data.error && hasCodexResetCreditsAccountMismatch(row.raw, data)) {
            return data;
          }
          const committed = commitIfQuotaCacheCurrent(cacheGeneration, () => {
            setCodexQuota((prev) => {
              const active = getScopedQuotaState(CODEX_CONFIG, prev, row.raw);
              if (data.error) {
                if (!active) return prev;
                return {
                  ...prev,
                  [storeKey]: {
                    ...active,
                    rateLimitResetCreditsError: data.error,
                  },
                };
              }
              const base: CodexQuotaState =
                active ?? {
                  status: 'success',
                  windows: [],
                  ...buildQuotaCredentialIdentity(row.raw),
                };
              const resolvedCount = resolveCodexResetCreditsObservationCount(
                data.availableCount,
                data.credits,
                data.creditsObserved
              );
              const incoming: CodexResetCreditsMergeInput = {
                rateLimitResetCreditsAvailableCount: resolvedCount,
                resetCreditsCountSource: 'dedicated',
                rateLimitResetCredits: data.credits,
                rateLimitResetCreditsError: null,
                resetCreditsEvidenceAtMs: data.resetCreditsEvidenceAtMs,
                resetCreditsCountEvidenceAtMs: data.resetCreditsCountEvidenceAtMs,
                resetCreditsDetailEvidenceAtMs: data.creditsObserved
                  ? (data.resetCreditsDetailEvidenceAtMs ?? data.observedAtMs ?? Date.now())
                  : null,
                observedAtMs: data.observedAtMs,
              };
              const merged = mergeCodexResetCreditsEvidence(base, incoming, {
                isFullDetailObservation: data.creditsObserved,
              });

              if (!data.creditsObserved) {
                const resultingCount = merged.rateLimitResetCreditsAvailableCount;
                const resultingEvidence =
                  merged.resetCreditsCountEvidenceAtMs ?? data.observedAtMs ?? Date.now();
                const resultingSig = buildCodexResetCreditAutoFetchSignature(
                  row.selectionKey,
                  {
                    rateLimitResetCreditsAvailableCount: resultingCount,
                    resetCreditsCountEvidenceAtMs: resultingEvidence,
                    resetCreditsDetailEvidenceAtMs: merged.resetCreditsDetailEvidenceAtMs,
                    resetCreditsDetailStale: merged.resetCreditsDetailStale,
                  }
                );
                codexResetCreditAutoFetchAttemptedSignaturesRef.current.add(resultingSig);
              }

              return {
                ...prev,
                [storeKey]: {
                  ...base,
                  rateLimitResetCreditsAvailableCount: merged.rateLimitResetCreditsAvailableCount,
                  resetCreditsCountSource: merged.resetCreditsCountSource,
                  rateLimitResetCredits: merged.rateLimitResetCredits,
                  rateLimitResetCreditsError: merged.rateLimitResetCreditsError,
                  resetCreditsEvidenceAtMs: merged.resetCreditsEvidenceAtMs,
                  resetCreditsCountEvidenceAtMs: merged.resetCreditsCountEvidenceAtMs,
                  resetCreditsDetailEvidenceAtMs: merged.resetCreditsDetailEvidenceAtMs,
                  resetCreditsDetailStale: merged.resetCreditsDetailStale,
                },
              };
            });
          });
          if (committed && allowClearUnknownGuard) {
            reconcileStoredCodexResetPendingIntent(
              row.raw,
              storeKey,
              capturedConnectionFingerprint,
              data
            );
          }
          return committed ? data : null;
        } catch (err: unknown) {
          if (!isCurrentRequest()) {
            return null;
          }
          const message = err instanceof Error ? err.message : t('common.unknown_error');
          const committed = commitIfQuotaCacheCurrent(cacheGeneration, () => {
            setCodexQuota((prev) => {
              const active = getScopedQuotaState(CODEX_CONFIG, prev, row.raw);
              if (!active) return prev;
              return {
                ...prev,
                [storeKey]: {
                  ...active,
                  rateLimitResetCreditsError: message,
                },
              };
            });
          });
          return committed
            ? {
                availableCount: null,
                credits: [],
                rawCredits: [],
                payloadAccountId: null,
                isRealtime: false,
                creditsObserved: false,
                error: message,
              }
            : null;
        }
      })();

      const entry: CodexResetCreditRequestEntry = {
        promise: requestPromise,
        isCurrent: isCurrentRequest,
        quotaGenerationAtStart,
      };
      codexResetCreditDetailRequestsRef.current.set(storeKey, entry);
      void requestPromise.finally(() => {
        if (codexResetCreditDetailRequestsRef.current.get(storeKey) === entry) {
          codexResetCreditDetailRequestsRef.current.delete(storeKey);
        }
      });
      return requestPromise;
    },
    [authFilesRequestScope, connectionFingerprint, reconcileStoredCodexResetPendingIntent, setCodexQuota, t]
  );

  useEffect(() => {
    if (!selectedRowKey) {
      codexResetCreditAutoFetchAttemptedSignaturesRef.current.clear();
    }
  }, [selectedRowKey]);

  useEffect(() => {
    if (activeView !== 'accounts') return;
    if (detailTab !== 'quota') return;
    if (!selectedRow || selectedRow.provider !== CODEX_CONFIG.type) return;
    const selectedStoreKey = CODEX_CONFIG.getStoreKey?.(selectedRow.raw) ?? selectedRow.fileName;
    const pendingLockKey = buildCodexResetCreditLockKey({
      connectionFingerprint,
      accountId: resolveCodexChatgptAccountId(selectedRow.raw),
      storeKey: selectedStoreKey,
    });
    if (getCodexResetPendingIntent(pendingLockKey)) return;

    const displayQuota = getDisplayCodexResetEvidenceQuota(selectedRow);
    if (!shouldAutoFetchCodexResetCreditDetails(displayQuota)) return;
    const signature = buildCodexResetCreditAutoFetchSignature(
      selectedRow.selectionKey,
      displayQuota
    );
    if (codexResetCreditAutoFetchAttemptedSignaturesRef.current.has(signature)) {
      return;
    }
    codexResetCreditAutoFetchAttemptedSignaturesRef.current.add(signature);

    void loadCodexResetCreditDetails(selectedRow).then((result) => {
      if (result && !result.creditsObserved) {
        const resultingCount =
          resolveCodexResetCreditsObservationCount(
            result.availableCount,
            result.credits,
            result.creditsObserved
          ) ?? displayQuota?.rateLimitResetCreditsAvailableCount;
        const resultingEvidence =
          result.resetCreditsCountEvidenceAtMs ??
          result.observedAtMs ??
          resolveCodexResetCreditsCountEvidenceAtMs(displayQuota);
        const resultingSig = buildCodexResetCreditAutoFetchSignature(
          selectedRow.selectionKey,
          {
            rateLimitResetCreditsAvailableCount: resultingCount,
            resetCreditsCountEvidenceAtMs: resultingEvidence,
            resetCreditsDetailEvidenceAtMs:
              resolveCodexResetCreditsDetailEvidenceAtMs(displayQuota),
            resetCreditsDetailStale: displayQuota?.resetCreditsDetailStale,
          }
        );
        codexResetCreditAutoFetchAttemptedSignaturesRef.current.add(resultingSig);
      }
    });
  }, [
    activeView,
    connectionFingerprint,
    detailTab,
    getDisplayCodexResetEvidenceQuota,
    loadCodexResetCreditDetails,
    selectedRow,
  ]);

  useLayoutEffect(() => {
    if (detailDrawerBodyRef.current) {
      if (detailAnchorRef.current) {
        return;
      }
      detailDrawerBodyRef.current.scrollTop = 0;
    }
  }, [detailTab, selectedRowKey]);

  useEffect(() => {
    if (!detailAnchor || !selectedRowKey) return;
    if (detailTab !== 'quota') return;
    if (selectedRow?.provider === CODEX_CONFIG.type && detailAnchor.id === 'reset-records') {
      void loadCodexResetCreditDetails(selectedRow, { allowClearUnknownGuard: true });
    }

    let cancelled = false;
    let attempts = 0;

    const tryScroll = () => {
      if (cancelled) return;
      const container = detailDrawerBodyRef.current;
      if (!container) {
        if (++attempts < 10) {
          setTimeout(tryScroll, 40);
        }
        return;
      }
      const target = container.querySelector<HTMLElement>(
        '[data-account-quota-reset-records="true"], [data-quota-evidence-panel="reset"], #quota-reset-records'
      );
      if (target) {
        target.scrollIntoView({ behavior: 'smooth', block: 'start' });
        detailAnchorRef.current = null;
        setDetailAnchor(null);
      } else if (++attempts < 10) {
        setTimeout(tryScroll, 40);
      } else {
        container.scrollTo({ top: container.scrollHeight, behavior: 'smooth' });
        detailAnchorRef.current = null;
        setDetailAnchor(null);
      }
    };

    const timer = setTimeout(tryScroll, 40);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [detailAnchor, detailTab, loadCodexResetCreditDetails, selectedRow, selectedRowKey]);

  useEffect(() => {
    if (loading || error || !selectedRowKey || selectedRow) return;
    setSelectedRowKey(null);
    setDetailTab('overview');
  }, [error, loading, selectedRow, selectedRowKey]);

  const loadAccountWindowUsage = useCallback(async () => {
    const requestId = accountWindowUsageReqIdRef.current + 1;
    accountWindowUsageReqIdRef.current = requestId;
    accountWindowUsageAbortRef.current?.abort();
    accountWindowUsageAbortRef.current = null;

    if (featureAvailability.checking || !managerStorageAvailable || !selectedRow) {
      setAccountWindowUsageByKey(new Map());
      setAccountWindowUsageQueryContext(null);
      setAccountWindowUsageError('');
      return;
    }

    const controller = new AbortController();
    accountWindowUsageAbortRef.current = controller;
    const queryAsOfMs = Date.now();
    const initialDefinitions =
      effectiveQuotaWindowDefinitionsByRowKey.get(selectedRow.selectionKey) ??
      buildAccountQuotaWindowDefinitions(buildQuotaDisplayWindows(selectedRow));
    let entries = buildAccountWindowUsageTargetEntries(
      [selectedRow],
      new Map([[selectedRow.selectionKey, initialDefinitions]]),
      queryAsOfMs
    );
    const isCurrentRequest = () =>
      accountWindowUsageReqIdRef.current === requestId && !controller.signal.aborted;
    setAccountWindowUsageError('');
    try {
      const localDefinitions = quotaWindowDefinitionsByRowKey.get(selectedRow.selectionKey) ?? [];
      let writeEntries: AccountQuotaSnapshotWriteEntry[] = [];
      if (selectedRow.provider === CODEX_CONFIG.type) {
        const activeQuota = getActiveCodexQuota(selectedRow.raw);
        const apiObservation = getQuotaSnapshotObservation(selectedRow);
        if (apiObservation) {
          const apiDefinitions = buildCodexSnapshotDefinitions(selectedRow, activeQuota);
          writeEntries.push(
            ...buildAccountQuotaSnapshotWriteEntries(
              [selectedRow],
              new Map([[selectedRow.selectionKey, apiDefinitions]]),
              {
                getCodexQuota: () => activeQuota,
                getObservation: () => apiObservation,
              }
            )
          );
        }

        const headerObservation = getCodexHeaderQuotaSnapshotObservation(selectedRow);
        if (headerObservation) {
          const headerQuota = buildObservedCodexQuotaState(
            selectedRow.raw,
            getEffectiveCodexHeaderSnapshot(selectedRow.raw),
            t,
            headerSnapshotGeneratedAtMs
          );
          const headerDefinitions = buildCodexSnapshotDefinitions(selectedRow, headerQuota);
          writeEntries.push(
            ...buildAccountQuotaSnapshotWriteEntries(
              [selectedRow],
              new Map([[selectedRow.selectionKey, headerDefinitions]]),
              {
                getCodexQuota: () => headerQuota,
                getObservation: () => headerObservation,
              }
            )
          );
        }
      } else {
        writeEntries = buildAccountQuotaSnapshotWriteEntries(
          [selectedRow],
          new Map([[selectedRow.selectionKey, localDefinitions]]),
          { getObservation: getQuotaSnapshotObservation }
        );
      }
      if (writeEntries.length > 0) {
        try {
          await accountQuotaSnapshotApi.write(
            featureAvailability.managerServiceBase,
            managementKey,
            writeEntries,
            controller.signal
          );
        } catch {
          if (controller.signal.aborted) return;
          // Snapshot persistence is additive. A write failure must not block
          // reading previously persisted lifecycle evidence.
        }
      }
      const queryAccounts = buildAccountQuotaSnapshotQueryAccounts([selectedRow]);
      if (queryAccounts.length > 0) {
        try {
          const snapshotResponse = await accountQuotaSnapshotApi.query(
            featureAvailability.managerServiceBase,
            managementKey,
            queryAccounts,
            { includeInactive: true },
            controller.signal
          );
          if (!isCurrentRequest()) return;
          const snapshotWindows = snapshotResponse.items.find(
            (item) => item.row_key === selectedRow.selectionKey
          )?.windows;
          if (snapshotWindows) {
            setQuotaSnapshotWindowsByRowKey((current) => {
              const next = new Map(current);
              next.set(selectedRow.selectionKey, snapshotWindows);
              return next;
            });
            const mergedDefinitions = mergeAccountQuotaSnapshotWindows(
              localDefinitions,
              snapshotWindows,
              { provider: selectedRow.provider }
            );
            entries = buildAccountWindowUsageTargetEntries(
              [selectedRow],
              new Map([[selectedRow.selectionKey, mergedDefinitions]]),
              queryAsOfMs
            );
          }
        } catch {
          if (controller.signal.aborted) return;
          // Older Manager Server versions or transient query failures must not
          // block the existing usage query path.
        }
      }
      if (!featureAvailability.requestMonitoringAvailable) {
        if (!isCurrentRequest()) return;
        setAccountWindowUsageByKey(new Map());
        setAccountWindowUsageQueryContext(null);
        setAccountWindowUsageError('');
        return;
      }
      if (entries.length === 0) {
        if (!isCurrentRequest()) return;
        setAccountWindowUsageByKey(new Map());
        return;
      }
      const response = await monitoringAnalyticsApi.getAccountWindowUsage(
        featureAvailability.managerServiceBase,
        managementKey,
        {
          windows: entries.map((entry) => entry.target),
        },
        controller.signal
      );
      if (!isCurrentRequest()) return;
      setAccountWindowUsageQueryContext({
        rowKey: selectedRow.selectionKey,
        identitySignature: selectedRowIdentitySignature,
        asOfMs: queryAsOfMs,
      });
      setAccountWindowUsageByKey(buildAccountWindowUsageByKey(entries, response.items ?? []));
    } catch (err: unknown) {
      if (!isCurrentRequest()) return;
      setAccountWindowUsageError(
        err instanceof Error ? err.message : t('notification.load_failed')
      );
    } finally {
      if (accountWindowUsageReqIdRef.current === requestId) {
        if (accountWindowUsageAbortRef.current === controller) {
          accountWindowUsageAbortRef.current = null;
        }
      }
    }
  }, [
    buildCodexSnapshotDefinitions,
    buildQuotaDisplayWindows,
    effectiveQuotaWindowDefinitionsByRowKey,
    featureAvailability.checking,
    featureAvailability.managerServiceBase,
    featureAvailability.requestMonitoringAvailable,
    getActiveCodexQuota,
    getCodexHeaderQuotaSnapshotObservation,
    getEffectiveCodexHeaderSnapshot,
    getQuotaSnapshotObservation,
    headerSnapshotGeneratedAtMs,
    managementKey,
    managerStorageAvailable,
    quotaWindowDefinitionsByRowKey,
    selectedRow,
    selectedRowIdentitySignature,
    t,
  ]);

  const loadUsageValues = useCallback(async () => {
    if (!selectedRow) return;
    const requestId = usageValuesRequestIdRef.current + 1;
    usageValuesRequestIdRef.current = requestId;
    const commitRows = (rows: UsageValueRow[]) => {
      if (usageValuesRequestIdRef.current !== requestId) return;
      setUsageRows(rows);
    };
    const fallback = () => {
      commitRows(buildUsageValueRowsFromRecent([selectedRow]));
    };

    if (
      featureAvailability.checking ||
      !featureAvailability.requestMonitoringAvailable ||
      !featureAvailability.managerServiceBase ||
      !managementKey
    ) {
      fallback();
      return;
    }

    try {
      const toMs = Date.now();
      const authIndex = selectedRow.authIndex ? String(selectedRow.authIndex) : '';
      const response = await monitoringAnalyticsApi.getAnalytics(
        featureAvailability.managerServiceBase,
        managementKey,
        {
          from_ms: toMs - ACCOUNT_OVERVIEW_ACTIVITY_RANGE_MS,
          to_ms: toMs,
          now_ms: toMs,
          filters: {
            auth_files: [selectedRow.fileName],
            ...(authIndex ? { auth_indices: [authIndex] } : {}),
          },
          include: {
            summary: true,
            account_stats: true,
          },
        }
      );
      const stats: MonitoringAnalyticsAccountStatRow[] = response.account_stats ?? [];
      const monitoringRow = buildUsageValueRowFromMonitoringSummary(
        selectedRow,
        response.summary,
        stats
      );
      commitRows([monitoringRow]);
    } catch {
      fallback();
    }
  }, [
    featureAvailability.checking,
    featureAvailability.managerServiceBase,
    featureAvailability.requestMonitoringAvailable,
    managementKey,
    selectedRow,
  ]);

  useEffect(() => {
    if (activeView !== 'accounts' || detailTab !== 'overview' || !selectedRowKey) return;
    if (usageValuesAutoLoadKeyRef.current === usageValuesAutoLoadKey) return;
    usageValuesAutoLoadKeyRef.current = usageValuesAutoLoadKey;
    void loadUsageValues();
  }, [activeView, detailTab, loadUsageValues, selectedRowKey, usageValuesAutoLoadKey]);

  const loadAccountHistory = useCallback(
    async (
      targetEntries?: AccountHistoryTargetEntry[]
    ): Promise<Map<string, AccountHistoryLoadOutcome>> => {
      const entries = targetEntries ?? accountHistoryTargets;
      const mergeResult = targetEntries !== undefined;
      const controllerRef = mergeResult ? accountHistoryTargetAbortRef : accountHistoryAutoAbortRef;
      const managerServiceBase = featureAvailability.managerServiceBase;
      const outcomes = new Map<string, AccountHistoryLoadOutcome>();
      if (!mergeResult) {
        const activeRowKeys = new Set(entries.map((entry) => entry.rowKey));
        accountHistoryRequestVersionsRef.current = retainAccountHistoryRowKeys(
          accountHistoryRequestVersionsRef.current,
          activeRowKeys
        );
        setAccountHistoryByRowKey((current) => retainAccountHistoryRowKeys(current, activeRowKeys));
        setAccountHistoryErrorsByRowKey((current) =>
          retainAccountHistoryRowKeys(current, activeRowKeys)
        );
      }
      if (
        !mergeResult &&
        controllerRef.current &&
        accountHistoryAutoRequestContextKeyRef.current === accountHistoryAutoContextKey
      ) {
        return outcomes;
      }
      controllerRef.current?.abort();
      controllerRef.current = null;
      if (!mergeResult) {
        accountHistoryAutoRequestContextKeyRef.current = null;
      }

      if (
        featureAvailability.checking ||
        !featureAvailability.requestMonitoringAvailable ||
        !managerServiceBase ||
        !managementKey ||
        entries.length === 0
      ) {
        // A temporary monitoring capability check must not blank already loaded
        // history. Connection changes are cleared by the connection-scope effect.
        if (!mergeResult && entries.length === 0) {
          setAccountHistoryByRowKey((current) =>
            current.size === 0 ? current : new Map()
          );
        }
        setAccountHistoryLoading(accountHistoryPendingRequestsRef.current.size > 0);
        setAccountHistoryErrorsByRowKey((current) => {
          if (!mergeResult) return current.size === 0 ? current : new Map();
          const next = new Map(current);
          entries.forEach((entry) => next.delete(entry.rowKey));
          return next.size === current.size ? current : next;
        });
        return outcomes;
      }

      const controller = new AbortController();
      controllerRef.current = controller;
      if (!mergeResult) {
        accountHistoryAutoRequestContextKeyRef.current = accountHistoryAutoContextKey;
      }
      const requestToken = Symbol('account-history-request');
      accountHistoryPendingRequestsRef.current.add(requestToken);
      const requestVersions = new Map<string, symbol>();
      entries.forEach((entry) => {
        const version = Symbol(entry.rowKey);
        accountHistoryRequestVersionsRef.current.set(entry.rowKey, version);
        requestVersions.set(entry.rowKey, version);
      });
      setAccountHistoryLoading(true);
      setAccountHistoryErrorsByRowKey((current) => {
        const next = new Map(current);
        entries.forEach((entry) => next.delete(entry.rowKey));
        return next.size === current.size ? current : next;
      });
      try {
        const batches = buildAccountHistoryTargetBatches(entries);
        const batchResults = await mapWithConcurrency(
          batches,
          MAX_CONCURRENT_ACCOUNT_HISTORY_REQUESTS,
          async (batch) => {
            try {
              const response = await monitoringAnalyticsApi.getAccountHistory(
                managerServiceBase,
                managementKey,
                {
                  accounts: batch.map((entry) => entry.target),
                },
                controller.signal
              );
              return { batch, response, error: '' };
            } catch (err: unknown) {
              if (controller.signal.aborted) throw err;
              return {
                batch,
                response: null,
                error:
                  err instanceof Error && err.message ? err.message : t('notification.load_failed'),
              };
            }
          }
        );
        if (controller.signal.aborted) return outcomes;
        const nextHistory = new Map<string, MonitoringAccountHistoryItem>();
        const failedRows = new Map<string, string>();
        batchResults.forEach(({ batch, response, error }) => {
          if (!response) {
            batch.forEach((entry) => failedRows.set(entry.rowKey, error));
            return;
          }
          buildAccountHistoryByRowKey(batch, response.items, response.generated_at_ms).forEach(
            (item, rowKey) => nextHistory.set(rowKey, item)
          );
        });
        setAccountHistoryByRowKey((current) => {
          const merged = mergeResult
            ? new Map(current)
            : new Map<string, ScopedAccountHistory>();
          entries.forEach((entry) => {
            const requestVersion = requestVersions.get(entry.rowKey);
            if (accountHistoryRequestVersionsRef.current.get(entry.rowKey) !== requestVersion) {
              if (!mergeResult) {
                const currentItem = current.get(entry.rowKey);
                if (currentItem) merged.set(entry.rowKey, currentItem);
              }
              return;
            }
            if (failedRows.has(entry.rowKey)) {
              if (!mergeResult) {
                const currentItem = current.get(entry.rowKey);
                if (currentItem) merged.set(entry.rowKey, currentItem);
              }
              return;
            }
            merged.delete(entry.rowKey);
            const nextItem = nextHistory.get(entry.rowKey);
            if (nextItem) {
              merged.set(entry.rowKey, {
                item: nextItem,
                identitySignature: accountHistoryIdentityByRowKey.get(entry.rowKey) ?? '',
              });
            }
          });
          return merged;
        });
        setAccountHistoryErrorsByRowKey((current) => {
          const next = new Map(current);
          entries.forEach((entry) => {
            const requestVersion = requestVersions.get(entry.rowKey);
            if (accountHistoryRequestVersionsRef.current.get(entry.rowKey) !== requestVersion) {
              return;
            }
            const error = failedRows.get(entry.rowKey);
            if (error) {
              next.set(entry.rowKey, error);
            } else {
              next.delete(entry.rowKey);
            }
          });
          return next;
        });
        entries.forEach((entry) => {
          const requestVersion = requestVersions.get(entry.rowKey);
          if (accountHistoryRequestVersionsRef.current.get(entry.rowKey) !== requestVersion) {
            return;
          }
          const error = failedRows.get(entry.rowKey);
          outcomes.set(entry.rowKey, error ? { status: 'error', error } : { status: 'success' });
        });
        return outcomes;
      } catch (err: unknown) {
        const requestWasAborted = controller.signal.aborted;
        if (!requestWasAborted) controller.abort();
        if (requestWasAborted) return outcomes;
        const message =
          err instanceof Error && err.message ? err.message : t('notification.load_failed');
        entries.forEach((entry) => {
          const requestVersion = requestVersions.get(entry.rowKey);
          if (accountHistoryRequestVersionsRef.current.get(entry.rowKey) === requestVersion) {
            outcomes.set(entry.rowKey, { status: 'error', error: message });
          }
        });
        setAccountHistoryErrorsByRowKey((current) => {
          const next = new Map(current);
          entries.forEach((entry) => {
            const requestVersion = requestVersions.get(entry.rowKey);
            if (accountHistoryRequestVersionsRef.current.get(entry.rowKey) === requestVersion) {
              next.set(entry.rowKey, message);
            }
          });
          return next;
        });
        return outcomes;
      } finally {
        if (controllerRef.current === controller) {
          controllerRef.current = null;
          if (!mergeResult) {
            accountHistoryAutoRequestContextKeyRef.current = null;
          }
        }
        accountHistoryPendingRequestsRef.current.delete(requestToken);
        setAccountHistoryLoading(accountHistoryPendingRequestsRef.current.size > 0);
      }
    },
    [
      accountHistoryAutoContextKey,
      accountHistoryIdentityByRowKey,
      accountHistoryTargets,
      featureAvailability.checking,
      featureAvailability.managerServiceBase,
      featureAvailability.requestMonitoringAvailable,
      managementKey,
      t,
    ]
  );

  useEffect(() => {
    if (activeView !== 'accounts') {
      accountHistoryAutoLoadKeyRef.current = null;
      accountHistoryAutoAbortRef.current?.abort();
      accountHistoryAutoAbortRef.current = null;
      accountHistoryAutoRequestContextKeyRef.current = null;
      return;
    }
    if (accountHistoryAutoLoadKeyRef.current === accountHistoryAutoLoadKey) return;
    accountHistoryAutoLoadKeyRef.current = accountHistoryAutoLoadKey;
    void loadAccountHistory();
  }, [accountHistoryAutoLoadKey, activeView, loadAccountHistory]);

  const loadDetailEvents = useCallback(
    async (
      row: AccountRow,
      options: { append?: boolean; beforeMs?: number | null; beforeId?: number | null } = {}
    ) => {
      const append = options.append === true;
      const requestId = detailEventsRequestIdRef.current + 1;
      detailEventsRequestIdRef.current = requestId;
      const shouldCommit = () => detailEventsRequestIdRef.current === requestId;

      setDetailEventsRowKey(row.selectionKey);
      if (!append) {
        setDetailEvents([]);
        setDetailEventsSummary(null);
        setDetailEventsRecentFailure(null);
        setDetailEventsTotalCount(0);
        setDetailEventsHasMore(false);
        setDetailEventsNextBeforeMs(null);
        setDetailEventsNextBeforeId(null);
      }
      setDetailEventsError('');

      if (
        featureAvailability.checking ||
        !featureAvailability.requestMonitoringAvailable ||
        !featureAvailability.managerServiceBase ||
        !managementKey
      ) {
        setDetailEventsLoading(false);
        return;
      }

      if (append) setDetailEventsAppending(true);
      else setDetailEventsLoading(true);
      try {
        const toMs = Date.now();
        const authIndex = row.authIndex ? String(row.authIndex) : '';
        const response = await monitoringAnalyticsApi.getAnalytics(
          featureAvailability.managerServiceBase,
          managementKey,
          {
            from_ms: toMs - DETAIL_EVENTS_RANGE_MS,
            to_ms: toMs,
            now_ms: toMs,
            filters: {
              auth_files: [row.fileName],
              ...(authIndex ? { auth_indices: [authIndex] } : {}),
            },
            include: {
              summary: true,
              summary_profile: 'compact',
              summary_percentiles: true,
              recent_failures: 1,
              events_page: {
                limit: DETAIL_EVENTS_LIMIT,
                before_ms: options.beforeMs ?? null,
                before_id: options.beforeId ?? null,
              },
              granularity: 'day',
            },
          }
        );
        if (!shouldCommit()) return;
        const eventsPage = response.events;
        const nextItems = eventsPage?.items ?? [];
        setDetailEvents((current) => (append ? [...current, ...nextItems] : nextItems));
        setDetailEventsSummary((current) => response.summary ?? (append ? current : null));
        setDetailEventsRecentFailure(
          (current) => response.recent_failures?.[0] ?? (append ? current : null)
        );
        setDetailEventsTotalCount(
          (current) =>
            eventsPage?.total_count ?? (append ? current + nextItems.length : nextItems.length)
        );
        setDetailEventsHasMore(eventsPage?.has_more === true);
        setDetailEventsNextBeforeMs(
          typeof eventsPage?.next_before_ms === 'number' && eventsPage.next_before_ms > 0
            ? eventsPage.next_before_ms
            : null
        );
        setDetailEventsNextBeforeId(
          typeof eventsPage?.next_before_id === 'number' && eventsPage.next_before_id > 0
            ? eventsPage.next_before_id
            : null
        );
      } catch (err: unknown) {
        if (!shouldCommit()) return;
        setDetailEventsError(err instanceof Error ? err.message : t('notification.load_failed'));
      } finally {
        if (shouldCommit()) {
          if (append) setDetailEventsAppending(false);
          else setDetailEventsLoading(false);
        }
      }
    },
    [
      featureAvailability.checking,
      featureAvailability.managerServiceBase,
      featureAvailability.requestMonitoringAvailable,
      managementKey,
      t,
    ]
  );

  const refreshDetailEvents = useCallback(
    async (row: AccountRow) => {
      setDetailEventsRefreshing(true);
      try {
        await loadDetailEvents(row);
      } finally {
        setDetailEventsRefreshing(false);
      }
    },
    [loadDetailEvents]
  );

  useEffect(() => {
    if (detailTab !== 'diagnostics' || !selectedRow) return;
    if (detailEventsAutoLoadKeyRef.current === detailEventsAutoLoadKey) return;
    detailEventsAutoLoadKeyRef.current = detailEventsAutoLoadKey;
    void loadDetailEvents(selectedRow);
  }, [detailEventsAutoLoadKey, detailTab, loadDetailEvents, selectedRow]);


  const cooldownMutationBusy = configurationSaving || statusUpdating || batchFieldsUpdating;
  const cooldownContextRef = useRef({
    rows, requestEvidenceBySelectionKey, getFreshCodexHeaderSnapshot, cooldownMutationBusy,
  });
  useLayoutEffect(() => {
    cooldownContextRef.current = {
      rows, requestEvidenceBySelectionKey, getFreshCodexHeaderSnapshot, cooldownMutationBusy,
    };
  }, [rows, requestEvidenceBySelectionKey, getFreshCodexHeaderSnapshot, cooldownMutationBusy]);
  const cooldownScopeGenerationRef = useRef(0);
  useLayoutEffect(() => {
    cooldownScopeGenerationRef.current += 1;
  }, [connectionStatus, connectionFingerprint, featureAvailability.checking, managerConnectionFingerprint]);

  const [clearingCodexCooldownKeys, setClearingCodexCooldownKeys] = useState<Set<string>>(new Set());
  const clearingCodexCooldownKeysRef = useRef(new Map<string, symbol>());
  useLayoutEffect(() => {
    clearingCodexCooldownKeysRef.current.clear();
    setClearingCodexCooldownKeys(new Set());
  }, [connectionStatus, connectionFingerprint, featureAvailability.checking, managerConnectionFingerprint]);

  const readCodexCooldowns = useCallback((): Promise<QuotaCooldownInfo[]> => {
    const managerBase = featureAvailability.managerServiceBase;
    return managerStorageAvailable && managerBase
      ? usageServiceApi.getActiveQuotaCooldowns(managerBase, managementKey)
      : Promise.resolve([]);
  }, [featureAvailability.managerServiceBase, managementKey, managerStorageAvailable]);
  const readCodexCooldownBaseline = useCallback(
    () => readCodexCooldowns().catch(() => null), [readCodexCooldowns]
  );

  const getCooldownLockKeys = useCallback((row: AccountRow) => buildCodexResetCreditLockKeys({
    connectionFingerprint,
    accountId: resolveCodexChatgptAccountId(row.raw),
    storeKey: getQuotaCredentialStoreKey(row.raw),
  }), [connectionFingerprint]);
  const hasBlockedCooldownTransaction = useCallback((row: AccountRow, authIndex: string) => {
    const lockKeys = getCooldownLockKeys(row);
    return lockKeys.some((key) => isCodexResetCreditLocked(key)) ||
      hasCodexResetPendingIntentForCredential(connectionFingerprint, authIndex, lockKeys);
  }, [connectionFingerprint, getCooldownLockKeys]);

  // Account-level reset guards may change in another tab without any API call.
  const [, setCooldownGuardRevision] = useState(0);
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const refresh = (event: Event) => {
      if (event.type === 'storage') {
        const key = (event as StorageEvent).key;
        if (key && !key.startsWith('cpamp:codex-reset')) return;
      }
      setCooldownGuardRevision((current) => current + 1);
    };
    window.addEventListener('storage', refresh);
    window.addEventListener('focus', refresh);
    return () => {
      window.removeEventListener('storage', refresh);
      window.removeEventListener('focus', refresh);
    };
  }, []);

  const reloadCooldownState = useCallback(async (includeManager: boolean): Promise<boolean> => {
    const reads = await Promise.allSettled([
      loadFiles({ silent: true, throwOnError: true }),
      ...(managerStorageAvailable && includeManager ? [loadQuotaCooldowns({ throwOnError: true })] : []),
    ]);
    return reads.every((read) => read.status === 'fulfilled');
  }, [loadFiles, loadQuotaCooldowns, managerStorageAvailable]);

  const syncCodexCooldown = useCallback(
    async (
      row: AccountRow,
      target: CodexCooldownTarget,
      isCurrent: () => boolean,
      refreshStartedAtMs: number
    ) => {
      const lockKeys = getCooldownLockKeys(row);
      const hasPending = () => hasCodexResetPendingIntentForCredential(
        connectionFingerprint, target.authIndex, lockKeys
      );
      if (!isCurrent() || hasPending()) return codexCooldownOutcome('stale_cancelled');
      const lock = await acquireCodexResetCreditLocks(lockKeys);
      if (!lock.acquired) return codexCooldownOutcome('stale_cancelled');
      try {
        return await reconcileCodexCooldown({
          target,
          isCurrent: () => {
            const context = cooldownContextRef.current;
            const latest = context.rows.find((item) => item.selectionKey === row.selectionKey);
            return isCurrent() && !context.cooldownMutationBusy && !hasPending() && Boolean(latest && !hasBlockingCodexCooldownDiagnostics(
              latest, context.requestEvidenceBySelectionKey.get(row.selectionKey),
              context.getFreshCodexHeaderSnapshot(latest.raw), refreshStartedAtMs
            )) && lock.renew();
          },
          readInventory: async () => (await authFilesApi.list(authFilesRequestScope)).files,
          readCooldowns: readCodexCooldowns,
          resetGateway: async (authIndex) =>
            (await authFilesApi.resetQuota(authIndex, authFilesRequestScope)).status === 'ok',
          recoverManager: async (record) => (await usageServiceApi.recoverQuotaCooldown(
            featureAvailability.managerServiceBase, managementKey, {
              authFileName: record.authFileName,
              authIndex: target.authIndex,
              provider: 'codex',
              mode: 'conditional',
              expectedCooldownId: record.id,
              expectedUpdatedAtMs: record.updatedAtMs,
              expectedAccountId: target.accountId || undefined,
              expectedAccountSnapshot: target.accountSnapshot || undefined,
            }
          )).recovered,
        });
      } finally {
        lock.release();
      }
    },
    [authFilesRequestScope, connectionFingerprint, featureAvailability.managerServiceBase, getCooldownLockKeys, managementKey, readCodexCooldowns]
  );

  const refreshQuotaForRow = useCallback(
    async (
      row: AccountRow,
      mode: AccountQuotaRefreshMode = 'summary',
      syncCooldown = true,
      batchCooldown?: { baseline: Promise<QuotaCooldownInfo[] | null>; requestReload: () => void }
    ): Promise<AccountQuotaRefreshOutcome> => {
      if (row.runtimeOnly || !isQuotaRefreshSupportedProvider(row.provider)) {
        return { status: 'ignored' };
      }
      const refreshWithConfig = <TState, TData>(
        config: QuotaConfig<TState, TData>,
        setQuota: QuotaSetter<TState>,
        currentState?: TState,
        isCurrent = beginAccountQuotaRequest(
          quotaRequestVersionsRef.current,
          `${config.type}:${config.getStoreKey?.(row.raw) ?? row.fileName}`
        )
      ) => refreshQuotaWithConfig({
        config, file: row.raw, setQuota, t, isCurrent, requestScope: authFilesRequestScope, currentState,
      });
      switch (row.provider) {
        case CODEX_CONFIG.type: {
          // Any quota refresh supersedes an in-flight reset-credit verification
          // for this credential. Summary refreshes can also establish a newer
          // generation and must prevent stale verifier errors/results from
          // producing UI writes or reset side effects.
          const key = CODEX_CONFIG.getStoreKey?.(row.raw) ?? row.fileName;
          const supersededResetRequest =
            codexResetCreditDetailRequestsRef.current.get(key)?.isCurrent() === true;
          beginAccountQuotaRequest(
            quotaRequestVersionsRef.current,
            `${CODEX_CONFIG.type}:reset-credits:${key}`
          );
          codexResetCreditDetailRequestsRef.current.delete(key);
          const quotaConfig = mode === 'detail' ? CODEX_CONFIG : CODEX_SUMMARY_CONFIG;
          const isQuotaCurrent = beginAccountQuotaRequest(
            quotaRequestVersionsRef.current, `${CODEX_CONFIG.type}:${key}`
          );
          const scopeGeneration = cooldownScopeGenerationRef.current;
          const connectionEpoch = connectionEpochRef.current;
          const cacheGeneration = captureQuotaCacheGeneration();
          const isConnectionCurrent = () => isMountedRef.current && connectionEpochRef.current === connectionEpoch;
          const isScopeCurrent = () => isConnectionCurrent() && cooldownScopeGenerationRef.current === scopeGeneration;
          const isCurrent = () => isScopeCurrent() && isQuotaCurrent() &&
            captureQuotaCacheGeneration() === cacheGeneration;
          const refreshStartedAtMs = Date.now();
          const authIndex = normalizeAuthIndex(row.raw.authIndex ?? row.raw.auth_index) ?? '';
          const isResetLocked = () => getCooldownLockKeys(row).some((lockKey) => isCodexResetCreditLocked(lockKey));
          const resetLockedAtStart = isResetLocked();
          const config: typeof quotaConfig = {
            ...quotaConfig,
            buildSuccessState: (data, file, current) => resetLockedAtStart || isResetLocked()
              ? CODEX_SUMMARY_CONFIG.buildSuccessState({
                ...data,
                rateLimitResetCreditsAvailableCount: null,
                rateLimitResetCredits: [],
                rateLimitResetCreditsError: null,
                resetCreditsCountSource: 'summary',
                resetCreditsCountEvidenceAtMs: null,
                resetCreditsDetailEvidenceAtMs: null,
                resetCreditsEvidenceAtMs: null,
              }, file, current)
              : quotaConfig.buildSuccessState(data, file, current),
          };
          const blockedAtStart = hasBlockedCooldownTransaction(row, authIndex);
          const canSync = syncCooldown && !blockedAtStart && connectionStatus === 'connected' &&
            !featureAvailability.checking && !cooldownMutationBusy;
          let baselineReady = false;
          const cooldownBaseline = canSync
            ? (batchCooldown?.baseline ?? readCodexCooldownBaseline()).then((records) => {
              baselineReady = true;
              return records;
            }) : undefined;
          const result = await refreshWithConfig(
            config,
            setCodexQuota,
            getScopedQuotaState(CODEX_CONFIG, baseQuotaStores.codexQuota, row.raw),
            isCurrent
          );
          const baselineReadyBeforeQuota = baselineReady;
          const outcome = toAccountQuotaRefreshOutcome(result);
          if (!result || result.status !== 'success' || !isCurrent()) return outcome;
          const refreshedQuota = result.state;
          if (syncCooldown && mode === 'detail' && !resetLockedAtStart && !isResetLocked()) {
            reconcileStoredCodexResetPendingIntent(
              row.raw,
              key,
              connectionFingerprint,
              result.data.resetCreditsObservation
            );
          }
          if (mode === 'summary' && supersededResetRequest) {
            // The refresh intentionally invalidated an in-flight dedicated read.
            // Do not immediately recreate the exact same automatic reconciliation
            // from the resulting stale signature; explicit reset verification
            // remains free to issue a fresh dedicated request.
            codexResetCreditAutoFetchAttemptedSignaturesRef.current.add(
              buildCodexResetCreditAutoFetchSignature(row.selectionKey, refreshedQuota)
            );
          }
          if (!syncCooldown) return outcome;
          const healthyQuota = isKnownHealthyCodexQuota(refreshedQuota);
          const records = await cooldownBaseline;
          if (!isCurrent()) return { status: 'ignored' };
          // A failed Manager read leaves cooldown state unknown. Keep refreshed
          // quota, but do not infer that the credential has no Manager cooldown.
          if (records === null) return { status: 'success', cooldownSyncFailed: true };
          if (!canSync || hasBlockedCooldownTransaction(row, authIndex) ||
              clearingCodexCooldownKeysRef.current.has(getAccountQuotaRefreshKey(row)) ||
              resettingQuotaKeysRef.current.has(`${CODEX_CONFIG.type}:${key}`)) return outcome;

          const cooldownTarget = getCodexCooldownTarget(row.raw, records ?? []);
          if (!cooldownTarget) {
            invalidateCodexCredentialStatusForSelectionKeys([row.selectionKey], {
              supersedeAuthenticationActionEvidence: true,
              supersedeQuotaActionEvidence: healthyQuota,
              supersedeCooldownEvidence: healthyQuota && !records?.some((record) =>
                record.owner && record.authFileName === row.fileName && normalizeAuthIndex(record.authIndex) === authIndex
              ),
            });
            return outcome;
          }
          // An initial record first observed after quota completed can be newer
          // than that quota. Do not treat it as the pre-refresh baseline.
          if (!baselineReadyBeforeQuota || !canReconcileCodexCooldownFromQuota(
            refreshedQuota, result.data.mainRateLimitHealthy
          )) return outcome;
          if (cooldownTarget.manager && Math.max(
            cooldownTarget.manager.createdAtMs ?? 0,
            cooldownTarget.manager.updatedAtMs ?? 0,
            cooldownTarget.manager.disabledAtMs ?? 0
          ) > refreshStartedAtMs) return outcome;

          const sync = await syncCodexCooldown(row, cooldownTarget, isCurrent, refreshStartedAtMs);
          let reloaded = true;
          if (isConnectionCurrent() && shouldReloadAfterCooldown(sync)) {
            if (batchCooldown) batchCooldown.requestReload();
            else reloaded = await reloadCooldownState(isScopeCurrent());
          }
          if (!isCurrent()) return { status: 'ignored' };
          if (sync.status === 'complete_success') {
            invalidateCodexCredentialStatusForSelectionKeys([row.selectionKey], {
              supersedeAuthenticationActionEvidence: true,
              supersedeQuotaActionEvidence: true,
            });
          }
          if (!reloaded || sync.status === 'failed' || sync.status === 'partial_success') {
            return { status: 'success', cooldownSyncFailed: true };
          }
          return outcome;
        }
        case CLAUDE_CONFIG.type:
          return toAccountQuotaRefreshOutcome(
            await refreshWithConfig(
              CLAUDE_CONFIG,
              setClaudeQuota,
              getScopedQuotaState(CLAUDE_CONFIG, baseQuotaStores.claudeQuota, row.raw)
            )
          );
        case ANTIGRAVITY_CONFIG.type:
          return toAccountQuotaRefreshOutcome(
            await refreshWithConfig(
              ANTIGRAVITY_CONFIG,
              setAntigravityQuota,
              getScopedQuotaState(ANTIGRAVITY_CONFIG, baseQuotaStores.antigravityQuota, row.raw)
            )
          );
        case KIMI_CONFIG.type:
          return toAccountQuotaRefreshOutcome(
            await refreshWithConfig(
              KIMI_CONFIG,
              setKimiQuota,
              getScopedQuotaState(KIMI_CONFIG, baseQuotaStores.kimiQuota, row.raw)
            )
          );
        case XAI_CONFIG.type:
          return toAccountQuotaRefreshOutcome(
            await refreshWithConfig<XaiQuotaState, NonNullable<XaiQuotaState['billing']>>(
              XAI_CONFIG,
              setXaiQuota,
              getScopedQuotaState(XAI_CONFIG, baseQuotaStores.xaiQuota, row.raw)
            )
          );
        case DEVIN_CONFIG.type:
          return toAccountQuotaRefreshOutcome(
            await refreshWithConfig<DevinQuotaState, DevinQuotaData>(
              DEVIN_CONFIG,
              setDevinQuota,
              getScopedQuotaState(DEVIN_CONFIG, baseQuotaStores.devinQuota, row.raw)
            )
          );
        case META_CONFIG.type:
          return toAccountQuotaRefreshOutcome(
            await refreshWithConfig<MetaQuotaState, MetaQuotaData>(
              META_CONFIG,
              setMetaQuota,
              getScopedQuotaState(META_CONFIG, baseQuotaStores.metaQuota, row.raw)
            )
          );
        default:
          return { status: 'error', error: t('common.unknown_error') };
      }
    },
    [
      connectionStatus,
      featureAvailability.checking,
      cooldownMutationBusy,
      getCooldownLockKeys,
      hasBlockedCooldownTransaction,
      invalidateCodexCredentialStatusForSelectionKeys,
      reloadCooldownState,
      readCodexCooldownBaseline,
      syncCodexCooldown,
      setAntigravityQuota,
      setClaudeQuota,
      setCodexQuota,
      setDevinQuota,
      setKimiQuota,
      setMetaQuota,
      setXaiQuota,
      t,
      authFilesRequestScope,
      baseQuotaStores,
      connectionFingerprint,
      reconcileStoredCodexResetPendingIntent,
    ]
  );

  const refreshQuotaRows = useCallback(
    (targets: AccountRow[]): Promise<void> => {
      const currentBatch = quotaRefreshBatchRef.current;
      if (currentBatch?.connectionFingerprint === connectionFingerprint) {
        return currentBatch.promise;
      }
      const refreshable = targets.filter(
        (row) => !row.runtimeOnly && isQuotaRefreshSupportedProvider(row.provider)
      );
      if (refreshable.length === 0) {
        showNotification(t('accounts.no_refreshable_accounts'), 'warning');
        return Promise.resolve();
      }
      const taskPlan = buildProviderCredentialTaskPlan(refreshable, {
        getProviderKey: (row) => row.provider,
        getCredentialKey: (row) => getQuotaCredentialStoreKey(row.raw),
      });
      const generation = quotaRefreshGenerationRef.current;
      const isCurrentBatch = () =>
        quotaRefreshGenerationRef.current === generation &&
        oauthEditorConnectionFingerprintRef.current === connectionFingerprint;
      const batchPromise = (async () => {
        setQuotaRefreshing(true);
        const blockedProviders = new Set<string>();
        let selectedDetailSucceeded = false;
        const cooldownScope = cooldownScopeGenerationRef.current;
        let cooldownNeedsReload = false;
        const batchCooldown = refreshable.some((row) => row.provider === CODEX_CONFIG.type)
          ? { baseline: readCodexCooldownBaseline(), requestReload: () => { cooldownNeedsReload = true; } }
          : undefined;
        try {
          const results = await runProviderCredentialTaskPlan<AccountRow, AccountQuotaRefreshOutcome>(
            taskPlan,
            {
              perProviderConcurrency: MAX_CONCURRENT_QUOTA_REFRESHES_PER_PROVIDER,
              maxConcurrentProviders: MAX_CONCURRENT_QUOTA_REFRESH_PROVIDERS,
            },
            async ({ item, providerKey }): Promise<AccountQuotaRefreshOutcome> => {
              if (!isCurrentBatch()) {
                return { status: 'ignored' };
              }
              if (blockedProviders.has(providerKey)) {
                return { status: 'skipped', reason: 'provider_rate_limit' };
              }
              const outcome = await refreshQuotaForRow(item, 'summary', true, batchCooldown);
              if (outcome.status === 'success' && selectedRowKeyRef.current === item.selectionKey) {
                selectedDetailSucceeded = true;
              }
              if (outcome.status === 'error' && outcome.errorStatus === 429) {
                blockedProviders.add(providerKey);
              }
              if (outcome.status === 'success' && outcome.rateLimited === true) {
                blockedProviders.add(providerKey);
              }
              return outcome;
            }
          );
          const reloaded = !cooldownNeedsReload || !isMountedRef.current || !isCurrentBatch() ||
            await reloadCooldownState(cooldownScopeGenerationRef.current === cooldownScope);
          if (!isCurrentBatch()) return;
          const currentResults = results.filter((result) => result.status !== 'ignored');
          if (currentResults.length === 0) return;

          const successCount = currentResults.filter(
            (result) => result.status === 'success'
          ).length;
          const rateLimitedSuccessCount = currentResults.filter(
            (result) => result.status === 'success' && result.rateLimited === true
          ).length;
          const rateLimitSkippedCount = currentResults.filter(
            (result) => result.status === 'skipped' && result.reason === 'provider_rate_limit'
          ).length;
          const firstError = currentResults.find(
            (result): result is Extract<AccountQuotaRefreshOutcome, { status: 'error' }> =>
              result.status === 'error'
          );
          const cooldownSyncFailed = !reloaded || currentResults.some(
            (result) => result.status === 'success' && result.cooldownSyncFailed === true
          );
          if (cooldownSyncFailed) {
            showNotification(t('codex_quota.cooldown_sync_failed'), 'warning');
          }
          const totalCount = taskPlan.length;

          if (successCount > 0) {
            setListWindowUsageRefreshRevision((current) => current + 1);
          }
          if (selectedDetailSucceeded) {
            setAccountQuotaRefreshRevision((current) => current + 1);
          }
          if (
            taskPlan.length === 1 &&
            currentResults.length === 1 &&
            rateLimitSkippedCount === 0 &&
            rateLimitedSuccessCount === 0
          ) {
            const account = taskPlan[0]?.item;
            if (!account) return;
            const rawName = account.accountLabel || account.fileName;
            const name = accountDisplayMode === 'full' ? rawName : maskQuotaAccountText(rawName);
            if (firstError?.status === 'error') {
              showNotification(
                t('accounts.quota_refresh_failed', { name, message: firstError.error }),
                'error'
              );
            } else if (!cooldownSyncFailed) {
              showNotification(t('accounts.quota_refresh_success', { name }), 'success');
            }
            return;
          }

          if (firstError?.status === 'error') {
            showNotification(
              t('accounts.quota_refresh_result_with_error', {
                success: successCount,
                total: totalCount,
                message: firstError.error,
              }),
              successCount === 0 ? 'error' : 'warning'
            );
          } else if (rateLimitedSuccessCount > 0 || rateLimitSkippedCount > 0 || cooldownSyncFailed) {
            showNotification(
              t('accounts.quota_refresh_result', {
                success: successCount,
                total: totalCount,
              }),
              'warning'
            );
          } else {
            showNotification(
              t('accounts.quota_refresh_result', {
                success: successCount,
                total: totalCount,
              }),
              'success'
            );
          }

          if (rateLimitSkippedCount > 0) {
            showNotification(
              t('accounts.quota_refresh_rate_limited_skipped', {
                count: rateLimitSkippedCount,
                defaultValue: `因 Provider 请求频率限制，已跳过 ${rateLimitSkippedCount} 个凭证`,
              }),
              'warning'
            );
          } else if (rateLimitedSuccessCount > 0) {
            showNotification(
              t('accounts.quota_refresh_partial_rate_limited'),
              'warning'
            );
          }
        } finally {
          if (
            quotaRefreshBatchRef.current?.generation === generation &&
            quotaRefreshBatchRef.current.connectionFingerprint === connectionFingerprint
          ) {
            quotaRefreshBatchRef.current = null;
            setQuotaRefreshing(false);
          }
        }
      })();
      quotaRefreshBatchRef.current = { connectionFingerprint, generation, promise: batchPromise };
      return batchPromise;
    },
    [accountDisplayMode, connectionFingerprint, readCodexCooldownBaseline, refreshQuotaForRow, reloadCooldownState, showNotification, t]
  );

  const refreshAccountQuota = useCallback(
    async (row: AccountRow, mode: AccountQuotaRefreshMode = 'summary'): Promise<void> => {
      if (row.runtimeOnly || !isQuotaRefreshSupportedProvider(row.provider)) return;
      const refreshKey = getAccountQuotaRefreshKey(row);
      if (manualQuotaRefreshingKeysRef.current.has(refreshKey)) return;

      manualQuotaRefreshingKeysRef.current.add(refreshKey);
      setManualQuotaRefreshingKeys((current) => {
        const next = new Set(current);
        next.add(refreshKey);
        return next;
      });

      const generation = quotaRefreshGenerationRef.current;
      const isCurrentContext = () =>
        quotaRefreshGenerationRef.current === generation &&
        oauthEditorConnectionFingerprintRef.current === connectionFingerprint;

      try {
        const result = await refreshQuotaForRow(row, mode);
        if (!isCurrentContext() || result.status === 'ignored') return;

        const rawName = row.accountLabel || row.fileName;
        const name = accountDisplayMode === 'full' ? rawName : maskQuotaAccountText(rawName);
        if (result.status === 'error') {
          showNotification(
            t('accounts.quota_refresh_failed', { name, message: result.error }),
            'error'
          );
        } else if (result.status === 'success') {
          const isRateLimited = result.rateLimited === true;
          if (result.cooldownSyncFailed) {
            showNotification(t('codex_quota.cooldown_sync_failed'), 'warning');
          } else {
            showNotification(
              isRateLimited
                ? t('accounts.quota_refresh_partial_rate_limited', { name })
                : t('accounts.quota_refresh_success', { name }),
              isRateLimited ? 'warning' : 'success'
            );
          }
          setListWindowUsageRefreshRevision((current) => current + 1);
          if (selectedRowKeyRef.current === row.selectionKey) {
            setAccountQuotaRefreshRevision((current) => current + 1);
          }
        }
      } finally {
        if (isCurrentContext()) {
          manualQuotaRefreshingKeysRef.current.delete(refreshKey);
          setManualQuotaRefreshingKeys((current) => {
            if (!current.has(refreshKey)) return current;
            const next = new Set(current);
            next.delete(refreshKey);
            return next;
          });
        }
      }
    },
    [accountDisplayMode, connectionFingerprint, refreshQuotaForRow, showNotification, t]
  );

  const isManualQuotaRefreshing = (row: AccountRow): boolean =>
    manualQuotaRefreshingKeys.has(getAccountQuotaRefreshKey(row));

  const cooldownDetailEpochRef = useRef(0);
  useLayoutEffect(() => {
    cooldownDetailEpochRef.current += 1;
  }, [selectedRowKey, detailTab]);

  const clearCodexCooldown = useCallback(async (row: AccountRow) => {
    const refreshKey = getAccountQuotaRefreshKey(row);
    const requestKey = `${CODEX_CONFIG.type}:${getQuotaCredentialStoreKey(row.raw)}`;
    if (connectionStatus !== 'connected' || featureAvailability.checking || cooldownMutationBusy ||
        selectedRowKeyRef.current !== row.selectionKey || quotaRefreshBatchRef.current ||
        clearingCodexCooldownKeysRef.current.has(refreshKey) ||
        manualQuotaRefreshingKeysRef.current.has(refreshKey) ||
        resettingQuotaKeysRef.current.has(requestKey)) return;
    const target = getCodexCooldownTarget(
      row.raw, managerStorageAvailable ? quotaCooldownsRef.current.values() : []
    );
    if (!target || hasBlockedCooldownTransaction(row, target.authIndex) ||
        (target.manager && !hasCodexCooldownGeneration(target.manager))) return;

    const token = Symbol();
    clearingCodexCooldownKeysRef.current.set(refreshKey, token);
    setClearingCodexCooldownKeys((current) => new Set(current).add(refreshKey));
    const scopeGeneration = cooldownScopeGenerationRef.current;
    const connectionEpoch = connectionEpochRef.current;
    const detailEpoch = cooldownDetailEpochRef.current;
    const cacheGeneration = captureQuotaCacheGeneration();
    const isQuotaCurrent = beginAccountQuotaRequest(quotaRequestVersionsRef.current, requestKey);
    const isConnectionCurrent = () => isMountedRef.current && connectionEpochRef.current === connectionEpoch;
    const isScopeCurrent = () => isConnectionCurrent() && cooldownScopeGenerationRef.current === scopeGeneration;
    const isInDetail = () => isScopeCurrent() && cooldownDetailEpochRef.current === detailEpoch;
    const isCurrent = () => isInDetail() && isQuotaCurrent() &&
      captureQuotaCacheGeneration() === cacheGeneration &&
      clearingCodexCooldownKeysRef.current.get(refreshKey) === token;
    const finish = () => {
      if (clearingCodexCooldownKeysRef.current.get(refreshKey) !== token) return;
      clearingCodexCooldownKeysRef.current.delete(refreshKey);
      if (isMountedRef.current) {
        setClearingCodexCooldownKeys((current) => {
          const next = new Set(current);
          next.delete(refreshKey);
          return next;
        });
      }
    };
    const refreshStartedAtMs = Date.now();
    const execute = async () => {
      if (!isCurrent()) return;
      if (hasBlockedCooldownTransaction(row, target.authIndex)) {
        showNotification(t('codex_quota.cooldown_clear_reset_busy'), 'warning');
        return;
      }
      const sync = await syncCodexCooldown(row, target, isCurrent, refreshStartedAtMs);
      // Selection/request changes suppress old feedback, not reconciliation of a
      // write that already reached the current connection.
      const reload = isConnectionCurrent() && shouldReloadAfterCooldown(sync)
        ? reloadCooldownState(isScopeCurrent()) : Promise.resolve(true);
      let quotaRefreshed = true;
      if (isCurrent() && (sync.gateway === 'succeeded' || sync.manager === 'succeeded')) {
        if (sync.status === 'complete_success') {
          invalidateCodexCredentialStatusForSelectionKeys([row.selectionKey], {
            supersedeAuthenticationActionEvidence: true,
            supersedeQuotaActionEvidence: true,
          });
        }
        quotaRefreshed = (await refreshQuotaForRow(row, 'summary', false)).status === 'success';
      }
      const reloaded = await reload;
      if (!isInDetail()) return;
      if (sync.status === 'partial_success') {
        showNotification(t(reloaded && quotaRefreshed ? 'codex_quota.cooldown_clear_partial' : 'codex_quota.cooldown_clear_partial_reload_failed'), 'warning');
      } else if (sync.status === 'stale_cancelled') {
        showNotification(t('codex_quota.cooldown_clear_stale'), 'warning');
      } else if (sync.status === 'failed') {
        showNotification(t('codex_quota.cooldown_clear_failed'), 'error');
      } else if (quotaRefreshed && reloaded) {
        showNotification(t('codex_quota.cooldown_clear_success'), 'success');
      } else {
        showNotification(t('codex_quota.cooldown_clear_reload_failed'), 'warning');
      }
    };

    let awaitingConfirmation = false;
    let confirmed = false;
    try {
      const data = await CODEX_SUMMARY_CONFIG.fetchQuota(row.raw, t, authFilesRequestScope);
      if (!isCurrent()) return;
      if (canReconcileCodexCooldownFromQuota(
        CODEX_SUMMARY_CONFIG.buildSuccessState(data, row.raw), data.mainRateLimitHealthy
      )) {
        await execute();
      } else if (!target.manager && target.gateway && data.mainRateLimitExhausted === true) {
        awaitingConfirmation = true;
        showConfirmation({
          title: t('codex_quota.cooldown_clear_action'),
          message: t('codex_quota.cooldown_clear_exhausted_warning'),
          confirmText: t('codex_quota.cooldown_clear_action'),
          variant: 'danger',
          onCancel: finish,
          onConfirm: async () => {
            if (confirmed) return;
            confirmed = true;
            try {
              await execute();
            } finally {
              finish();
            }
          },
        });
      } else {
        showNotification(t('codex_quota.cooldown_clear_quota_unconfirmed'), 'warning');
      }
    } catch {
      awaitingConfirmation = false;
      if (isInDetail()) showNotification(t('codex_quota.cooldown_clear_failed'), 'error');
    } finally {
      if (!awaitingConfirmation) finish();
    }
  }, [
    authFilesRequestScope, cooldownMutationBusy, connectionStatus, featureAvailability.checking,
    hasBlockedCooldownTransaction, invalidateCodexCredentialStatusForSelectionKeys, reloadCooldownState,
    managerStorageAvailable, refreshQuotaForRow, showConfirmation, showNotification, syncCodexCooldown, t,
  ]);

  const refreshAccountHistory = useCallback(
    (row: AccountRow): Promise<void> => {
      if (!requestHistoryAvailable) return Promise.resolve();
      const refreshKey = JSON.stringify({
        checking: featureAvailability.checking,
        connectionFingerprint,
        managerConnectionFingerprint,
        requestMonitoringAvailable: featureAvailability.requestMonitoringAvailable,
        rowKey: row.selectionKey,
      });
      const currentRefresh = accountHistoryRefreshPromiseRef.current;
      if (currentRefresh?.key === refreshKey) {
        return currentRefresh.promise;
      }
      const requestId = accountHistoryRefreshRequestIdRef.current + 1;
      accountHistoryRefreshRequestIdRef.current = requestId;
      const refreshPromise = (async () => {
        const isCurrentContext = () => {
          const context = headerSnapshotContextRef.current;
          return (
            accountHistoryRefreshRequestIdRef.current === requestId &&
            context.managerServiceBase === featureAvailability.managerServiceBase &&
            context.managementKey === managementKey &&
            context.connectionFingerprint === connectionFingerprint &&
            context.checking === featureAvailability.checking &&
            context.requestMonitoringAvailable === featureAvailability.requestMonitoringAvailable &&
            selectedRowKeyRef.current === row.selectionKey
          );
        };
        setHistoryRefreshing(true);
        try {
          const outcomes = await loadAccountHistory(buildAccountHistoryTargetEntries([row]));
          if (!isCurrentContext()) return;
          if (row.provider === CODEX_CONFIG.type) {
            await loadHeaderSnapshots();
            if (!isCurrentContext()) return;
          }
          setAccountHistoryRefreshRevision((current) => current + 1);
          const outcome = outcomes.get(row.selectionKey);
          if (!outcome) return;
          if (outcome.status === 'error') {
            showNotification(
              t('accounts.history_refresh_failed', { message: outcome.error }),
              'error'
            );
          } else {
            showNotification(t('accounts.history_refresh_success'), 'success');
          }
        } finally {
          if (accountHistoryRefreshRequestIdRef.current === requestId) {
            accountHistoryRefreshPromiseRef.current = null;
            setHistoryRefreshing(false);
          }
        }
      })();
      accountHistoryRefreshPromiseRef.current = { key: refreshKey, promise: refreshPromise };
      return refreshPromise;
    },
    [
      connectionFingerprint,
      featureAvailability.checking,
      featureAvailability.managerServiceBase,
      featureAvailability.requestMonitoringAvailable,
      loadAccountHistory,
      loadHeaderSnapshots,
      managementKey,
      managerConnectionFingerprint,
      requestHistoryAvailable,
      showNotification,
      t,
    ]
  );

  useEffect(() => {
    if (activeView !== 'accounts' || detailTab !== 'quota' || !selectedRowKey || !selectedRow) {
      const hadInFlightRequest = Boolean(accountWindowUsageAbortRef.current);
      accountWindowUsageAbortRef.current?.abort();
      accountWindowUsageAbortRef.current = null;
      if (hadInFlightRequest || !selectedRow || !selectedRowKey) {
        accountWindowUsageAutoLoadKeyRef.current = null;
      }
      return;
    }
    if (
      canLoadHeaderSnapshots &&
      selectedRow?.provider === CODEX_CONFIG.type &&
      headerSnapshotLoadedKey !== headerSnapshotLoadKey
    ) {
      return;
    }
    if (accountWindowUsageAutoLoadKeyRef.current === accountWindowUsageAutoLoadKey) return;
    accountWindowUsageAutoLoadKeyRef.current = accountWindowUsageAutoLoadKey;
    void loadAccountWindowUsage();
  }, [
    accountWindowUsageAutoLoadKey,
    activeView,
    canLoadHeaderSnapshots,
    detailTab,
    headerSnapshotLoadKey,
    headerSnapshotLoadedKey,
    loadAccountWindowUsage,
    selectedRow,
    selectedRowKey,
  ]);

  const loadListWindowUsage = useCallback(async () => {
    const requestId = listWindowUsageReqIdRef.current + 1;
    listWindowUsageReqIdRef.current = requestId;
    listWindowUsageAbortRef.current?.abort();

    if (
      featureAvailability.checking ||
      !managerStorageAvailable ||
      !featureAvailability.requestMonitoringAvailable ||
      pageRows.length === 0
    ) {
      setListWindowUsageByKey((current) => (current.size === 0 ? current : new Map()));
      setListWindowUsageQueryContext(null);
      return;
    }

    const queryAsOfMs = Date.now();
    const currentPageKeys = pageRows.map((r) => r.selectionKey);
    const queryTargets = buildAccountWindowUsageTargetEntries(
      pageRows,
      listQuotaWindowsByRowKey,
      queryAsOfMs
    );

    if (queryTargets.length === 0) {
      setListWindowUsageByKey((current) => (current.size === 0 ? current : new Map()));
      setListWindowUsageQueryContext({
        pageKeys: currentPageKeys,
        identityByRowKey: new Map(listWindowUsageIdentityByRowKey),
        asOfMs: queryAsOfMs,
      });
      return;
    }

    const controller = new AbortController();
    listWindowUsageAbortRef.current = controller;
    const isCurrentRequest = () =>
      listWindowUsageReqIdRef.current === requestId && !controller.signal.aborted;

    try {
      const response = await monitoringAnalyticsApi.getAccountWindowUsage(
        featureAvailability.managerServiceBase,
        managementKey,
        {
          windows: queryTargets.map((entry) => entry.target),
        },
        controller.signal
      );
      if (!isCurrentRequest()) return;
      setListWindowUsageQueryContext({
        pageKeys: currentPageKeys,
        identityByRowKey: new Map(listWindowUsageIdentityByRowKey),
        asOfMs: queryAsOfMs,
      });
      setListWindowUsageByKey(
        buildAccountWindowUsageByKey(queryTargets, response.items ?? [])
      );
    } catch {
      // Keep the last successful usage while this refresh fails. The existing
      // target-range filter still rejects changed credentials or quota cycles.
      // 失败静默降级，不阻塞列表显示
    } finally {
      if (listWindowUsageReqIdRef.current === requestId) {
        if (listWindowUsageAbortRef.current === controller) {
          listWindowUsageAbortRef.current = null;
        }
      }
    }
  }, [
    featureAvailability.checking,
    featureAvailability.managerServiceBase,
    featureAvailability.requestMonitoringAvailable,
    listQuotaWindowsByRowKey,
    listWindowUsageIdentityByRowKey,
    managementKey,
    managerStorageAvailable,
    pageRows,
  ]);

  useEffect(() => {
    if (activeView !== 'accounts') {
      listWindowUsageAutoLoadKeyRef.current = null;
      listWindowUsageAbortRef.current?.abort();
      listWindowUsageAbortRef.current = null;
      return;
    }
    if (listWindowUsageAutoLoadKeyRef.current === listWindowUsageAutoLoadKey) return;
    listWindowUsageAutoLoadKeyRef.current = listWindowUsageAutoLoadKey;
    void loadListWindowUsage();
  }, [activeView, listWindowUsageAutoLoadKey, loadListWindowUsage]);

  const canResetCodexQuota = useCallback(
    (row: AccountRow) => {
      if (row.provider !== CODEX_CONFIG.type || row.runtimeOnly) return false;
      if (normalizeAuthIndex(row.raw['auth_index'] ?? row.raw.authIndex) === null) return false;
      const evidence = getDisplayCodexResetEvidenceQuota(row);
      return (
        (evidence?.rateLimitResetCreditsAvailableCount ?? 0) > 0 ||
        (evidence?.rateLimitResetCredits?.length ?? 0) > 0
      );
    },
    [getDisplayCodexResetEvidenceQuota]
  );

  const formatResetCreditRemainingText = useCallback(
    (expiresAtMs: number, nowMs: number): string => {
      const duration = getQuotaResetRemainingDuration(expiresAtMs, nowMs);
      if (!duration) return '';
      switch (duration.unit) {
        case 'day':
          return t('codex_quota.reset_credit_expiry_remaining_days', {
            count: duration.value,
            days: duration.value,
          });
        case 'hour':
          return t('codex_quota.reset_credit_expiry_remaining_hours', {
            count: duration.value,
            hours: duration.value,
          });
        case 'minute':
          return t('codex_quota.reset_credit_expiry_remaining_minutes', {
            count: duration.value,
            minutes: duration.value,
          });
        case 'subminute':
          return t('codex_quota.reset_credit_expiry_remaining_less_than_minute');
      }
    },
    [t]
  );

  const resetCodexQuotaForRow = useCallback(
    (row: AccountRow) => {
      if (!canResetCodexQuota(row)) return;
      const storeKey = CODEX_CONFIG.getStoreKey?.(row.raw) ?? row.fileName;
      const requestKey = `${CODEX_CONFIG.type}:${storeKey}`;
      const displayName = getDisplayAccount(row);
      const capturedAuthIndex = normalizeAuthIndex(
        row.raw['auth_index'] ?? row.raw.authIndex ?? row.authIndex
      );
      if (!capturedAuthIndex) return;

      if (isCodexChatgptAccountIdInvalid(row.raw)) {
        const message = t('codex_quota.invalid_account_id', {
          defaultValue: 'Codex credential has an invalid or conflicting ChatGPT account ID',
        });
        recordCodexResetCreditAudit({
          timestampIso: new Date().toISOString(),
          accountLabel: displayName,
          accountId: null,
          authIndex: capturedAuthIndex,
          creditId: null,
          consumedCreditId: null,
          redeemRequestId: null,
          selectionMode: 'auto_fefo',
          selectedWasEarliest: null,
          outcome: 'verification_failed',
          reconciliationStatus: 'not_needed',
          gatewayResetStatus: 'skipped',
          managerCooldownStatus: 'skipped',
          reason: 'invalid_account_id',
        });
        showNotification(
          t('codex_quota.reset_verify_failed', { name: displayName, message }),
          'error'
        );
        return;
      }

      const capturedAccountId = resolveCodexChatgptAccountId(row.raw);
      const capturedConnectionFingerprint = connectionFingerprint;
      const lockKeys = buildCodexResetCreditLockKeys({
        connectionFingerprint: capturedConnectionFingerprint,
        accountId: capturedAccountId,
        storeKey,
      });
      const [lockKey] = lockKeys;

      if (resettingQuotaKeysRef.current.has(requestKey)) return;

      const transactionId = createCodexResetTransactionId();
      const cacheGeneration = captureQuotaCacheGeneration();
      const capturedConnectionEpoch = connectionEpochRef.current;
      const isContextCurrent = () =>
        isMountedRef.current &&
        connectionEpochRef.current === capturedConnectionEpoch &&
        oauthEditorConnectionFingerprintRef.current === capturedConnectionFingerprint &&
        captureQuotaCacheGeneration() === cacheGeneration;

      activeResetBusyOwnerByKeyRef.current.set(requestKey, transactionId);
      resettingQuotaKeysRef.current.add(requestKey);
      setResettingQuotaKeys((prev) => new Set(prev).add(requestKey));

      let lockHandle: CodexResetCreditLockHandle | null = null;
      let transactionEnded = false;
      let confirmationOpen = false;
      let confirmed = false;
      let lockKeepaliveTimer: ReturnType<typeof setInterval> | null = null;
      let activeAuditCreditId: string | null = null;
      let activeAuditRedeemRequestId: string | null = null;
      let activeAuditSelectedWasEarliest: boolean | null = null;

      const stopLockKeepalive = () => {
        if (lockKeepaliveTimer !== null) {
          clearInterval(lockKeepaliveTimer);
          lockKeepaliveTimer = null;
        }
      };

      const detachBusyUiKeyIfOwned = () => {
        if (activeResetBusyOwnerByKeyRef.current.get(requestKey) !== transactionId) {
          return;
        }
        activeResetBusyOwnerByKeyRef.current.delete(requestKey);
        if (!resettingQuotaKeysRef.current.delete(requestKey)) return;
        if (!isMountedRef.current) return;
        setResettingQuotaKeys((prev) => {
          if (!prev.has(requestKey)) return prev;
          const next = new Set(prev);
          next.delete(requestKey);
          return next;
        });
      };

      const endResetTransaction = () => {
        if (transactionEnded) return;
        transactionEnded = true;
        confirmationOpen = false;
        stopLockKeepalive();
        if (
          activeResetTransactionCleanupRef.current.get(requestKey)?.transactionId === transactionId
        ) {
          activeResetTransactionCleanupRef.current.delete(requestKey);
        }
        lockHandle?.release();
        detachBusyUiKeyIfOwned();
      };

      activeResetTransactionCleanupRef.current.set(requestKey, {
        transactionId,
        cleanup: (cleanupReason) => {
          if (transactionEnded) return;
          if (confirmed) {
            stopLockKeepalive();
            if (
              activeResetTransactionCleanupRef.current.get(requestKey)?.transactionId ===
              transactionId
            ) {
              activeResetTransactionCleanupRef.current.delete(requestKey);
            }
            if (cleanupReason === 'connection_changed') {
              detachBusyUiKeyIfOwned();
            }
            return;
          }
          const wasConfirming = confirmationOpen;
          confirmationOpen = false;
          if (wasConfirming) {
            hideConfirmation?.();
            recordCodexResetCreditAudit({
              timestampIso: new Date().toISOString(),
              accountLabel: displayName,
              accountId: capturedAccountId,
              authIndex: capturedAuthIndex,
              creditId: activeAuditCreditId,
              consumedCreditId: null,
              redeemRequestId: activeAuditRedeemRequestId,
              selectionMode: 'auto_fefo',
              selectedWasEarliest: activeAuditSelectedWasEarliest,
              outcome: 'aborted',
              reconciliationStatus: 'not_needed',
              gatewayResetStatus: 'skipped',
              managerCooldownStatus: 'skipped',
              reason: cleanupReason,
            });
          }
          endResetTransaction();
        },
      });

      const commitResetCreditsObservation = (
        targetFile: AuthFileItem,
        data: CodexResetCreditsData,
        resolvedCount: number
      ) => {
        if (!isContextCurrent() || hasCodexResetCreditsAccountMismatch(targetFile, data)) {
          return;
        }
        commitIfQuotaCacheCurrent(cacheGeneration, () => {
          setCodexQuota((prev) => {
            const current = getScopedQuotaState(CODEX_CONFIG, prev, targetFile);
            const baseState: CodexQuotaState = current ?? {
              status: 'success',
              windows: [],
              ...buildQuotaCredentialIdentity(targetFile),
            };
            const incoming: CodexResetCreditsMergeInput = {
              rateLimitResetCreditsAvailableCount: resolvedCount,
              resetCreditsCountSource: 'dedicated',
              rateLimitResetCredits: data.credits,
              rateLimitResetCreditsError: null,
              resetCreditsEvidenceAtMs: data.resetCreditsEvidenceAtMs,
              resetCreditsCountEvidenceAtMs: data.resetCreditsCountEvidenceAtMs,
              resetCreditsDetailEvidenceAtMs: data.creditsObserved
                ? (data.resetCreditsDetailEvidenceAtMs ?? data.observedAtMs ?? Date.now())
                : null,
              observedAtMs: data.observedAtMs,
            };
            const merged = mergeCodexResetCreditsEvidence(baseState, incoming, {
              isFullDetailObservation: data.creditsObserved,
            });
            return {
              ...prev,
              [storeKey]: {
                ...baseState,
                rateLimitResetCreditsAvailableCount: merged.rateLimitResetCreditsAvailableCount,
                resetCreditsCountSource: merged.resetCreditsCountSource,
                rateLimitResetCredits: merged.rateLimitResetCredits,
                rateLimitResetCreditsError: merged.rateLimitResetCreditsError,
                resetCreditsEvidenceAtMs: merged.resetCreditsEvidenceAtMs,
                resetCreditsCountEvidenceAtMs: merged.resetCreditsCountEvidenceAtMs,
                resetCreditsDetailEvidenceAtMs: merged.resetCreditsDetailEvidenceAtMs,
                resetCreditsDetailStale: merged.resetCreditsDetailStale,
              },
            };
          });
        });
      };

      const markResetCreditsDetailStale = (targetFile: AuthFileItem) => {
        if (!isContextCurrent()) return;
        commitIfQuotaCacheCurrent(cacheGeneration, () => {
          setCodexQuota((prev) => {
            const current = getScopedQuotaState(CODEX_CONFIG, prev, targetFile);
            if (!current) return prev;
            return {
              ...prev,
              [storeKey]: {
                ...current,
                resetCreditsDetailStale: true,
              },
            };
          });
        });
      };

      const resolveLiveCredentialForRevalidation = (): AuthFileItem | null => {
        const currentFiles = filesRef.current;
        const matched =
          currentFiles.find(
            (file) =>
              getAuthFileSelectionKey(file) === row.selectionKey ||
              (CODEX_CONFIG.getStoreKey?.(file) ?? file.name) === storeKey
          ) ?? null;
        if (!matched || matched.runtimeOnly) return null;
        const liveStoreKey = CODEX_CONFIG.getStoreKey?.(matched) ?? matched.name;
        if (liveStoreKey !== storeKey) return null;
        const liveAuthIndex = normalizeAuthIndex(matched['auth_index'] ?? matched.authIndex);
        if (!liveAuthIndex || liveAuthIndex !== capturedAuthIndex) return null;
        if (isCodexChatgptAccountIdInvalid(matched)) return null;
        const liveAccountId = resolveCodexChatgptAccountId(matched);
        if (liveAccountId !== capturedAccountId) return null;
        return matched;
      };

      const applyTerminalReconciliationUiAndSummary = async (
        targetFile: AuthFileItem,
        reconciliation: CodexResetUnknownReconciliationResult,
        reconcileFetch: CodexResetCreditsData | null,
        shortCreditId: string,
        targetCreditId: string,
        redeemRequestId: string,
        selectedWasEarliest: boolean | null,
        auditOutcome: 'aborted' | 'outcome_unknown',
        reason: string
      ) => {
        if (isContextCurrent()) {
          if (reconcileFetch && !reconcileFetch.error) {
            const nextCount = resolveCodexResetCreditsObservationCount(
              reconcileFetch.availableCount,
              reconcileFetch.credits,
              reconcileFetch.creditsObserved
            );
            if (nextCount !== null) {
              commitResetCreditsObservation(targetFile, reconcileFetch, nextCount);
            }
          }
          if (reconciliation.status === 'target_redeemed') {
            beginAccountQuotaRequest(
              quotaRequestVersionsRef.current,
              `${CODEX_CONFIG.type}:reset-credits:${storeKey}`
            );
            codexResetCreditDetailRequestsRef.current.delete(storeKey);
            setQuotaSnapshotWindowsByRowKey((current) => {
              const windows = current.get(row.selectionKey);
              if (!windows) return current;
              const next = new Map(current);
              next.set(
                row.selectionKey,
                windows.map((window) => ({
                  ...window,
                  reset_credits_available: undefined,
                  reset_credits: undefined,
                }))
              );
              return next;
            });
            try {
              const summaryData = await CODEX_SUMMARY_CONFIG.fetchQuota(
                targetFile,
                t,
                authFilesRequestScope
              );
              if (isContextCurrent()) {
                commitIfQuotaCacheCurrent(cacheGeneration, () => {
                  setCodexQuota((prev) => {
                    const currentState = getScopedQuotaState(
                      CODEX_CONFIG,
                      prev,
                      targetFile
                    );
                    const nextState = CODEX_SUMMARY_CONFIG.buildSuccessState(
                      summaryData,
                      targetFile,
                      currentState
                    );
                    return {
                      ...prev,
                      [storeKey]: nextState,
                    };
                  });
                });
              }
            } catch {
              // Keep reconciled reset-credit state even if summary refresh fails.
            }
          }
        }

        endResetTransaction();
        recordCodexResetCreditAudit({
          timestampIso: new Date().toISOString(),
          accountLabel: displayName,
          accountId: capturedAccountId,
          authIndex: capturedAuthIndex,
          creditId: targetCreditId,
          consumedCreditId: null,
          redeemRequestId,
          selectionMode: 'auto_fefo',
          selectedWasEarliest,
          outcome: auditOutcome,
          reconciliationStatus: reconciliation.status,
          gatewayResetStatus: 'skipped',
          managerCooldownStatus: 'skipped',
          reason,
        });
        if (isContextCurrent()) {
          if (reconciliation.status === 'target_redeemed') {
            showNotification(
              t('codex_quota.reset_unknown_target_redeemed', {
                name: displayName,
                creditId: shortCreditId,
              }),
              'warning'
            );
          } else if (reconciliation.status === 'target_expired') {
            showNotification(
              t('codex_quota.reset_unknown_target_expired', {
                name: displayName,
                creditId: shortCreditId,
              }),
              'warning'
            );
          } else {
            showNotification(
              t('codex_quota.reset_unknown_target_unavailable', {
                name: displayName,
                creditId: shortCreditId,
              }),
              'warning'
            );
          }
        }
      };

      const openConsumeConfirmation = ({
        targetCredit,
        redeemRequestId,
        selectedWasEarliest,
        verifiedCount,
        verifiedNowMs,
        isSameIntentRetry,
        existingPendingIntent,
      }: {
        targetCredit: CodexConsumableResetCredit;
        redeemRequestId: string;
        selectedWasEarliest: boolean;
        verifiedCount: number;
        verifiedNowMs: number;
        isSameIntentRetry: boolean;
        existingPendingIntent: CodexResetPendingIntent | null;
      }) => {
        const activeLockHandle = lockHandle;
        if (!activeLockHandle) {
          endResetTransaction();
          return;
        }
        const shortCreditId = formatCodexResetCreditShortId(targetCredit.id);
        const expiryText = formatQuotaResetTimestamp(targetCredit.expiresAtMs, i18n.language);
        const remainingText = formatResetCreditRemainingText(
          targetCredit.expiresAtMs,
          verifiedNowMs
        );
        activeLockHandle.renew();
        activeAuditCreditId = targetCredit.id;
        activeAuditRedeemRequestId = redeemRequestId;
        activeAuditSelectedWasEarliest = selectedWasEarliest;
        confirmationOpen = true;
        stopLockKeepalive();
        lockKeepaliveTimer = setInterval(() => {
          if (!confirmationOpen || transactionEnded) {
            stopLockKeepalive();
            return;
          }
          activeLockHandle.renew();
        }, 20_000);

        try {
          showConfirmation({
            title: isSameIntentRetry
              ? t('codex_quota.reset_pending_retry_confirm_title')
              : t('codex_quota.reset_confirm_title'),
            message: isSameIntentRetry
              ? t('codex_quota.reset_pending_retry_confirm_message', {
                  name: displayName,
                  creditId: shortCreditId,
                  redeemRequestId,
                  expiry: expiryText,
                  remaining: remainingText,
                })
              : t('codex_quota.reset_confirm_message', {
                  name: displayName,
                  count: verifiedCount,
                  creditId: shortCreditId,
                  expiry: expiryText,
                  remaining: remainingText,
                }),
            confirmText: isSameIntentRetry
              ? t('codex_quota.reset_pending_retry_confirm_button')
              : t('codex_quota.reset_button', { count: verifiedCount }),
            cancelText: t('common.cancel'),
            variant: isSameIntentRetry ? 'danger' : 'primary',
            onCancel: () => {
              confirmationOpen = false;
              stopLockKeepalive();
              endResetTransaction();
              recordCodexResetCreditAudit({
                timestampIso: new Date().toISOString(),
                accountLabel: displayName,
                accountId: capturedAccountId,
                authIndex: capturedAuthIndex,
                creditId: targetCredit.id,
                consumedCreditId: null,
                redeemRequestId,
                selectionMode: 'auto_fefo',
                selectedWasEarliest,
                outcome: 'aborted',
                reconciliationStatus: isSameIntentRetry
                  ? 'still_available_unverified'
                  : 'not_needed',
                gatewayResetStatus: 'skipped',
                managerCooldownStatus: 'skipped',
                reason: isSameIntentRetry ? 'user_cancelled_pending_retry' : 'user_cancelled',
              });
            },
            onConfirm: async () => {
              if (confirmed) return;
              confirmed = true;
              confirmationOpen = false;
              stopLockKeepalive();
              try {
                if (!isContextCurrent()) {
                  endResetTransaction();
                  recordCodexResetCreditAudit({
                    timestampIso: new Date().toISOString(),
                    accountLabel: displayName,
                    accountId: capturedAccountId,
                    authIndex: capturedAuthIndex,
                    creditId: targetCredit.id,
                    consumedCreditId: null,
                    redeemRequestId,
                    selectionMode: 'auto_fefo',
                    selectedWasEarliest,
                    outcome: 'revalidation_failed',
                    reconciliationStatus: 'not_needed',
                    gatewayResetStatus: 'skipped',
                    managerCooldownStatus: 'skipped',
                    reason: 'context_changed',
                  });
                  if (isMountedRef.current) {
                    showNotification(
                      t('codex_quota.reset_revalidation_context_changed', { name: displayName }),
                      'warning'
                    );
                  }
                  return;
                }

                if (!activeLockHandle.renew()) {
                  endResetTransaction();
                  recordCodexResetCreditAudit({
                    timestampIso: new Date().toISOString(),
                    accountLabel: displayName,
                    accountId: capturedAccountId,
                    authIndex: capturedAuthIndex,
                    creditId: targetCredit.id,
                    consumedCreditId: null,
                    redeemRequestId,
                    selectionMode: 'auto_fefo',
                    selectedWasEarliest,
                    outcome: 'locked',
                    reconciliationStatus: 'not_needed',
                    gatewayResetStatus: 'skipped',
                    managerCooldownStatus: 'skipped',
                    reason: 'lock_lease_lost',
                  });
                  if (isContextCurrent()) {
                    showNotification(
                      t('codex_quota.reset_already_in_progress', { name: displayName }),
                      'warning'
                    );
                  }
                  return;
                }

                const liveFile = resolveLiveCredentialForRevalidation();
                if (!liveFile) {
                  endResetTransaction();
                  recordCodexResetCreditAudit({
                    timestampIso: new Date().toISOString(),
                    accountLabel: displayName,
                    accountId: capturedAccountId,
                    authIndex: capturedAuthIndex,
                    creditId: targetCredit.id,
                    consumedCreditId: null,
                    redeemRequestId,
                    selectionMode: 'auto_fefo',
                    selectedWasEarliest,
                    outcome: 'revalidation_failed',
                    reconciliationStatus: 'not_needed',
                    gatewayResetStatus: 'skipped',
                    managerCooldownStatus: 'skipped',
                    reason: 'credential_identity_changed',
                  });
                  if (isContextCurrent()) {
                    showNotification(
                      t('codex_quota.reset_revalidation_identity_changed', { name: displayName }),
                      'error'
                    );
                  }
                  return;
                }

                let revalidated: CodexResetCreditsData;
                try {
                  revalidated = await fetchCodexResetCredits(liveFile, t, authFilesRequestScope);
                } catch (revalErr: unknown) {
                  endResetTransaction();
                  const message =
                    revalErr instanceof Error ? revalErr.message : t('common.unknown_error');
                  recordCodexResetCreditAudit({
                    timestampIso: new Date().toISOString(),
                    accountLabel: displayName,
                    accountId: capturedAccountId,
                    authIndex: capturedAuthIndex,
                    creditId: targetCredit.id,
                    consumedCreditId: null,
                    redeemRequestId,
                    selectionMode: 'auto_fefo',
                    selectedWasEarliest,
                    outcome: 'revalidation_failed',
                    reconciliationStatus: 'not_needed',
                    gatewayResetStatus: 'skipped',
                    managerCooldownStatus: 'skipped',
                    reason: message,
                  });
                  if (isContextCurrent()) {
                    showNotification(
                      t('codex_quota.reset_revalidation_failed', { name: displayName, message }),
                      'error'
                    );
                  }
                  return;
                }

                if (!isContextCurrent()) {
                  endResetTransaction();
                  recordCodexResetCreditAudit({
                    timestampIso: new Date().toISOString(),
                    accountLabel: displayName,
                    accountId: capturedAccountId,
                    authIndex: capturedAuthIndex,
                    creditId: targetCredit.id,
                    consumedCreditId: null,
                    redeemRequestId,
                    selectionMode: 'auto_fefo',
                    selectedWasEarliest,
                    outcome: 'revalidation_failed',
                    reconciliationStatus: 'not_needed',
                    gatewayResetStatus: 'skipped',
                    managerCooldownStatus: 'skipped',
                    reason: 'context_changed_after_revalidation',
                  });
                  return;
                }

                if (revalidated.error) {
                  endResetTransaction();
                  recordCodexResetCreditAudit({
                    timestampIso: new Date().toISOString(),
                    accountLabel: displayName,
                    accountId: capturedAccountId,
                    authIndex: capturedAuthIndex,
                    creditId: targetCredit.id,
                    consumedCreditId: null,
                    redeemRequestId,
                    selectionMode: 'auto_fefo',
                    selectedWasEarliest,
                    outcome: 'revalidation_failed',
                    reconciliationStatus: 'not_needed',
                    gatewayResetStatus: 'skipped',
                    managerCooldownStatus: 'skipped',
                    reason: revalidated.error,
                  });
                  showNotification(
                    t('codex_quota.reset_revalidation_failed', {
                      name: displayName,
                      message: revalidated.error,
                    }),
                    'error'
                  );
                  return;
                }

                const revalidatedCount = resolveCodexResetCreditsObservationCount(
                  revalidated.availableCount,
                  revalidated.credits,
                  revalidated.creditsObserved
                );
                if (revalidatedCount !== null) {
                  commitResetCreditsObservation(liveFile, revalidated, revalidatedCount);
                }

                const revalidationSelection = selectCodexResetCreditForConsumption({
                  isRealtime: revalidated.isRealtime === true,
                  creditsObserved: revalidated.creditsObserved,
                  availableCount: revalidated.availableCount,
                  credits: revalidated.credits,
                  rawCredits: revalidated.rawCredits,
                  payloadAccountId: revalidated.payloadAccountId,
                  expectedAccountId: capturedAccountId,
                  nowMs: Date.now(),
                  mode: 'auto_fefo',
                  preferredCreditId: targetCredit.id,
                });

                if (!revalidationSelection.ok || !revalidationSelection.selectedCredit) {
                  if (existingPendingIntent) {
                    const revalNowMs = Date.now();
                    const revalReconciliation = reconcileCodexResetUnknownOutcome({
                      targetCreditId: targetCredit.id,
                      targetExpiresAtMs: targetCredit.expiresAtMs,
                      verification: revalidated,
                      expectedAccountId: capturedAccountId,
                      nowMs: revalNowMs,
                    });
                    if (isTerminalCodexResetReconciliationStatus(revalReconciliation.status)) {
                      clearCodexResetPendingIntent(lockKey, existingPendingIntent.transactionId);
                      await applyTerminalReconciliationUiAndSummary(
                        liveFile,
                        revalReconciliation,
                        revalidated,
                        shortCreditId,
                        targetCredit.id,
                        redeemRequestId,
                        selectedWasEarliest,
                        'aborted',
                        'pending_intent_reconciled_before_retry'
                      );
                      return;
                    }
                    if (revalReconciliation.status === 'target_redeeming') {
                      updateCodexResetPendingIntent(lockKey, existingPendingIntent.transactionId, {
                        status: 'target_redeeming',
                        updatedAtMs: revalNowMs,
                        lastCheckedAtMs: revalNowMs,
                        lastObservedCreditStatus: 'redeeming',
                      });
                      markResetCreditsDetailStale(liveFile);
                      endResetTransaction();
                      recordCodexResetCreditAudit({
                        timestampIso: new Date().toISOString(),
                        accountLabel: displayName,
                        accountId: capturedAccountId,
                        authIndex: capturedAuthIndex,
                        creditId: targetCredit.id,
                        consumedCreditId: null,
                        redeemRequestId,
                        selectionMode: 'auto_fefo',
                        selectedWasEarliest,
                        outcome: 'aborted',
                        reconciliationStatus: 'target_redeeming',
                        gatewayResetStatus: 'skipped',
                        managerCooldownStatus: 'skipped',
                        reason: 'target_redeeming',
                      });
                      showNotification(
                        t('codex_quota.reset_unknown_target_redeeming', {
                          name: displayName,
                          creditId: shortCreditId,
                        }),
                        'warning'
                      );
                      return;
                    }
                    updateCodexResetPendingIntent(lockKey, existingPendingIntent.transactionId, {
                      updatedAtMs: revalNowMs,
                      lastCheckedAtMs: revalNowMs,
                      lastObservedCreditStatus: getObservedCreditStatusForPendingIntent(
                        revalReconciliation.status,
                        revalReconciliation.matchedObservation?.status
                      ),
                    });
                  }

                  endResetTransaction();
                  const revalReason =
                    revalidationSelection.reason ?? 'selected_credit_unavailable';
                  recordCodexResetCreditAudit({
                    timestampIso: new Date().toISOString(),
                    accountLabel: displayName,
                    accountId: capturedAccountId,
                    authIndex: capturedAuthIndex,
                    creditId: targetCredit.id,
                    consumedCreditId: null,
                    redeemRequestId,
                    selectionMode: 'auto_fefo',
                    selectedWasEarliest,
                    outcome: 'revalidation_failed',
                    reconciliationStatus: existingPendingIntent
                      ? 'unresolved_unknown'
                      : 'not_needed',
                    gatewayResetStatus: 'skipped',
                    managerCooldownStatus: 'skipped',
                    reason: revalReason,
                  });
                  if (revalReason === 'account_mismatch') {
                    showNotification(
                      t('codex_quota.reset_account_mismatch', { name: displayName }),
                      'error'
                    );
                  } else if (revalReason === 'count_only_no_details') {
                    showNotification(
                      t('codex_quota.reset_verify_count_only', { name: displayName }),
                      'error'
                    );
                  } else if (revalReason === 'all_credits_expired') {
                    showNotification(
                      t('codex_quota.reset_all_credits_expired', { name: displayName }),
                      'warning'
                    );
                  } else if (
                    revalReason === 'selected_credit_unavailable' ||
                    revalReason === 'no_valid_credits'
                  ) {
                    showNotification(
                      t(
                        existingPendingIntent
                          ? 'codex_quota.reset_pending_unknown_guard'
                          : 'codex_quota.reset_selected_credit_unavailable',
                        {
                          name: displayName,
                          creditId: shortCreditId,
                        }
                      ),
                      'warning'
                    );
                  } else {
                    showNotification(
                      t('codex_quota.reset_revalidation_failed', {
                        name: displayName,
                        message: t('codex_quota.reset_credits_invalid_payload'),
                      }),
                      'error'
                    );
                  }
                  return;
                }

                // Re-verify live credential right before POST in case files mutated during revalidation.
                const liveFileForSubmit = resolveLiveCredentialForRevalidation();
                if (!liveFileForSubmit) {
                  endResetTransaction();
                  recordCodexResetCreditAudit({
                    timestampIso: new Date().toISOString(),
                    accountLabel: displayName,
                    accountId: capturedAccountId,
                    authIndex: capturedAuthIndex,
                    creditId: targetCredit.id,
                    consumedCreditId: null,
                    redeemRequestId,
                    selectionMode: 'auto_fefo',
                    selectedWasEarliest,
                    outcome: 'revalidation_failed',
                    reconciliationStatus: 'not_needed',
                    gatewayResetStatus: 'skipped',
                    managerCooldownStatus: 'skipped',
                    reason: 'credential_identity_changed',
                  });
                  if (isContextCurrent()) {
                    showNotification(
                      t('codex_quota.reset_revalidation_identity_changed', { name: displayName }),
                      'error'
                    );
                  }
                  return;
                }

                if (!activeLockHandle.renew()) {
                  endResetTransaction();
                  recordCodexResetCreditAudit({
                    timestampIso: new Date().toISOString(),
                    accountLabel: displayName,
                    accountId: capturedAccountId,
                    authIndex: capturedAuthIndex,
                    creditId: targetCredit.id,
                    consumedCreditId: null,
                    redeemRequestId,
                    selectionMode: 'auto_fefo',
                    selectedWasEarliest,
                    outcome: 'locked',
                    reconciliationStatus: 'not_needed',
                    gatewayResetStatus: 'skipped',
                    managerCooldownStatus: 'skipped',
                    reason: 'lock_lease_lost',
                  });
                  if (isContextCurrent()) {
                    showNotification(
                      t('codex_quota.reset_already_in_progress', { name: displayName }),
                      'warning'
                    );
                  }
                  return;
                }

                // Phase 4 (Consuming): Persist write-ahead pending intent immediately before POST.
                const consumeAttemptNowMs = Date.now();
                recordCodexResetPendingIntent(lockKey, {
                  transactionId,
                  ownerId: activeLockHandle.ownerId,
                  creditId: targetCredit.id,
                  redeemRequestId,
                  accountId: capturedAccountId,
                  authIndex: capturedAuthIndex,
                  expiresAtMs: targetCredit.expiresAtMs,
                  status: 'in_flight',
                  nowMs: consumeAttemptNowMs,
                  createdAtMs: existingPendingIntent?.createdAtMs ?? consumeAttemptNowMs,
                  lastCheckedAtMs: consumeAttemptNowMs,
                  lastObservedCreditStatus: 'available',
                });

                const settleNonTerminalConsumeFailure = () => {
                  if (!existingPendingIntent) {
                    clearCodexResetPendingIntent(lockKey, transactionId);
                    return;
                  }
                  const retryFailureNowMs = Date.now();
                  updateCodexResetPendingIntent(
                    lockKey,
                    transactionId,
                    {
                      status: 'still_available_unverified',
                      updatedAtMs: retryFailureNowMs,
                      lastCheckedAtMs: retryFailureNowMs,
                      lastObservedCreditStatus: 'available',
                    },
                    {
                      ownerId: activeLockHandle.ownerId,
                      creditId: targetCredit.id,
                      redeemRequestId,
                      accountId: capturedAccountId,
                      authIndex: capturedAuthIndex,
                      expiresAtMs: targetCredit.expiresAtMs,
                      status: 'still_available_unverified',
                      createdAtMs: existingPendingIntent.createdAtMs,
                      lastCheckedAtMs: retryFailureNowMs,
                      lastObservedCreditStatus: 'available',
                    }
                  );
                };

                let consumeResult: ConsumeCodexResetCreditResult;
                try {
                  consumeResult = await consumeCodexRateLimitResetCredit(
                    liveFileForSubmit,
                    {
                      creditId: targetCredit.id,
                      redeemRequestId,
                    },
                    t,
                    authFilesRequestScope
                  );
                } catch (err: unknown) {
                  settleNonTerminalConsumeFailure();
                  endResetTransaction();
                  const message = err instanceof Error ? err.message : t('common.unknown_error');
                  recordCodexResetCreditAudit({
                    timestampIso: new Date().toISOString(),
                    accountLabel: displayName,
                    accountId: capturedAccountId,
                    authIndex: capturedAuthIndex,
                    creditId: targetCredit.id,
                    consumedCreditId: null,
                    redeemRequestId,
                    selectionMode: 'auto_fefo',
                    selectedWasEarliest,
                    outcome: 'rejected',
                    reconciliationStatus: existingPendingIntent
                      ? 'still_available_unverified'
                      : 'not_needed',
                    gatewayResetStatus: 'skipped',
                    managerCooldownStatus: 'skipped',
                    reason: message,
                  });
                  if (isContextCurrent()) {
                    showNotification(
                      t('codex_quota.reset_failed', { name: displayName, message }),
                      'error'
                    );
                  }
                  return;
                }

                // Phase 5 (Reconciling): Update/clear persisted pending intent (ownership-checked)
                // BEFORE any UI context currency checks.
                const outcome = consumeResult.outcome;
                if (outcome === 'nothing_to_reset') {
                  clearCodexResetPendingIntent(lockKey, transactionId);
                  endResetTransaction();
                  recordCodexResetCreditAudit({
                    timestampIso: new Date().toISOString(),
                    accountLabel: displayName,
                    accountId: capturedAccountId,
                    authIndex: capturedAuthIndex,
                    creditId: targetCredit.id,
                    consumedCreditId: consumeResult.consumedCreditId ?? null,
                    redeemRequestId,
                    selectionMode: 'auto_fefo',
                    selectedWasEarliest,
                    outcome,
                    reconciliationStatus: 'not_needed',
                    gatewayResetStatus: 'skipped',
                    managerCooldownStatus: 'skipped',
                  });
                  if (isContextCurrent()) {
                    showNotification(
                      t('codex_quota.reset_nothing_to_reset', {
                        name: displayName,
                        defaultValue: `${displayName} 当前无需重置额度`,
                      }),
                      'warning'
                    );
                  }
                  return;
                }

                if (outcome === 'no_credit') {
                  clearCodexResetPendingIntent(lockKey, transactionId);
                  let convergedCount: number | null = null;
                  let refreshSucceeded = false;
                  if (isContextCurrent()) {
                    // Target credit_id is unavailable; other credits on the account may still exist.
                    // Never blindly force availableCount=0; mark detail stale and converge read-only.
                    markResetCreditsDetailStale(liveFileForSubmit);
                    beginAccountQuotaRequest(
                      quotaRequestVersionsRef.current,
                      `${CODEX_CONFIG.type}:reset-credits:${storeKey}`
                    );
                    codexResetCreditDetailRequestsRef.current.delete(storeKey);

                    try {
                      const refreshed = await fetchCodexResetCredits(
                        liveFileForSubmit,
                        t,
                        authFilesRequestScope
                      );
                      if (!refreshed.error) {
                        const nextCount = resolveCodexResetCreditsObservationCount(
                          refreshed.availableCount,
                          refreshed.credits,
                          refreshed.creditsObserved
                        );
                        if (nextCount !== null) {
                          convergedCount = nextCount;
                          refreshSucceeded = true;
                          if (isContextCurrent()) {
                            commitResetCreditsObservation(liveFileForSubmit, refreshed, nextCount);
                            if (nextCount === 0) {
                              setQuotaSnapshotWindowsByRowKey((current) => {
                                const windows = current.get(row.selectionKey);
                                if (!windows) return current;
                                const next = new Map(current);
                                next.set(
                                  row.selectionKey,
                                  windows.map((window) => ({
                                    ...window,
                                    reset_credits_available: 0,
                                    reset_credits: undefined,
                                  }))
                                );
                                return next;
                              });
                            } else {
                              setQuotaSnapshotWindowsByRowKey((current) => {
                                const windows = current.get(row.selectionKey);
                                if (!windows) return current;
                                const next = new Map(current);
                                next.set(
                                  row.selectionKey,
                                  windows.map((window) => ({
                                    ...window,
                                    reset_credits_available: undefined,
                                    reset_credits: undefined,
                                  }))
                                );
                                return next;
                              });
                            }
                          }
                        }
                      }
                    } catch {
                      refreshSucceeded = false;
                    }
                  }

                  endResetTransaction();
                  recordCodexResetCreditAudit({
                    timestampIso: new Date().toISOString(),
                    accountLabel: displayName,
                    accountId: capturedAccountId,
                    authIndex: capturedAuthIndex,
                    creditId: targetCredit.id,
                    consumedCreditId: null,
                    redeemRequestId,
                    selectionMode: 'auto_fefo',
                    selectedWasEarliest,
                    outcome: 'no_credit',
                    reconciliationStatus: refreshSucceeded ? 'not_needed' : 'failed',
                    gatewayResetStatus: 'skipped',
                    managerCooldownStatus: 'skipped',
                  });
                  if (isContextCurrent()) {
                    if (convergedCount === 0) {
                      showNotification(
                        t('codex_quota.reset_no_credits', { name: displayName }),
                        'error'
                      );
                    } else {
                      showNotification(
                        t('codex_quota.reset_selected_credit_unavailable', {
                          name: displayName,
                          creditId: shortCreditId,
                        }),
                        'warning'
                      );
                    }
                  }
                  return;
                }

                if (outcome === 'unsupported_credit_id') {
                  settleNonTerminalConsumeFailure();
                  endResetTransaction();
                  recordCodexResetCreditAudit({
                    timestampIso: new Date().toISOString(),
                    accountLabel: displayName,
                    accountId: capturedAccountId,
                    authIndex: capturedAuthIndex,
                    creditId: targetCredit.id,
                    consumedCreditId: null,
                    redeemRequestId,
                    selectionMode: 'auto_fefo',
                    selectedWasEarliest,
                    outcome: 'unsupported_credit_id',
                    reconciliationStatus: existingPendingIntent
                      ? 'still_available_unverified'
                      : 'not_needed',
                    gatewayResetStatus: 'skipped',
                    managerCooldownStatus: 'skipped',
                    reason: consumeResult.errorMessage ?? 'unsupported_credit_id',
                  });
                  if (isContextCurrent()) {
                    showNotification(
                      t('codex_quota.reset_unsupported_credit_id', { name: displayName }),
                      'error'
                    );
                  }
                  return;
                }

                if (outcome === 'rejected') {
                  settleNonTerminalConsumeFailure();
                  endResetTransaction();
                  const message = consumeResult.errorMessage || t('common.unknown_error');
                  recordCodexResetCreditAudit({
                    timestampIso: new Date().toISOString(),
                    accountLabel: displayName,
                    accountId: capturedAccountId,
                    authIndex: capturedAuthIndex,
                    creditId: targetCredit.id,
                    consumedCreditId: null,
                    redeemRequestId,
                    selectionMode: 'auto_fefo',
                    selectedWasEarliest,
                    outcome: 'rejected',
                    reconciliationStatus: existingPendingIntent
                      ? 'still_available_unverified'
                      : 'not_needed',
                    gatewayResetStatus: 'skipped',
                    managerCooldownStatus: 'skipped',
                    reason: message,
                  });
                  if (isContextCurrent()) {
                    showNotification(
                      t('codex_quota.reset_failed', { name: displayName, message }),
                      'error'
                    );
                  }
                  return;
                }

                if (outcome === 'outcome_unknown') {
                  // Record outcome_unknown immediately while running read-only GET reconciliation.
                  const unknownSettledAtMs = Date.now();
                  updateCodexResetPendingIntent(
                    lockKey,
                    transactionId,
                    {
                      status: 'outcome_unknown',
                      updatedAtMs: unknownSettledAtMs,
                    },
                    {
                      ownerId: activeLockHandle.ownerId,
                      creditId: targetCredit.id,
                      redeemRequestId,
                      accountId: capturedAccountId,
                      authIndex: capturedAuthIndex,
                      expiresAtMs: targetCredit.expiresAtMs,
                      status: 'outcome_unknown',
                      createdAtMs: existingPendingIntent?.createdAtMs ?? consumeAttemptNowMs,
                      lastCheckedAtMs: unknownSettledAtMs,
                    }
                  );

                  // Never auto-retry POST and never auto-clear CPA/Manager cooldowns.
                  let reconcileFetch: CodexResetCreditsData | null = null;
                  try {
                    reconcileFetch = await fetchCodexResetCredits(
                      liveFileForSubmit,
                      t,
                      authFilesRequestScope
                    );
                  } catch {
                    reconcileFetch = null;
                  }

                  const reconcileNowMs = Date.now();
                  const reconciliation = reconcileCodexResetUnknownOutcome({
                    targetCreditId: targetCredit.id,
                    targetExpiresAtMs: targetCredit.expiresAtMs,
                    verification: reconcileFetch,
                    expectedAccountId: capturedAccountId,
                    nowMs: reconcileNowMs,
                  });
                  const detailMessage =
                    consumeResult.code ||
                    consumeResult.errorMessage ||
                    t('codex_quota.reset_invalid_outcome');

                  if (isTerminalCodexResetReconciliationStatus(reconciliation.status)) {
                    clearCodexResetPendingIntent(lockKey, transactionId);
                    await applyTerminalReconciliationUiAndSummary(
                      liveFileForSubmit,
                      reconciliation,
                      reconcileFetch,
                      shortCreditId,
                      targetCredit.id,
                      redeemRequestId,
                      selectedWasEarliest,
                      'outcome_unknown',
                      detailMessage
                    );
                    return;
                  }

                  if (reconciliation.status === 'still_available_unverified') {
                    updateCodexResetPendingIntent(
                      lockKey,
                      transactionId,
                      {
                        status: 'still_available_unverified',
                        updatedAtMs: reconcileNowMs,
                        lastCheckedAtMs: reconcileNowMs,
                        lastObservedCreditStatus: 'available',
                      },
                      {
                        ownerId: activeLockHandle.ownerId,
                        creditId: targetCredit.id,
                        redeemRequestId,
                        accountId: capturedAccountId,
                        authIndex: capturedAuthIndex,
                        expiresAtMs: targetCredit.expiresAtMs,
                        status: 'still_available_unverified',
                        createdAtMs: existingPendingIntent?.createdAtMs ?? consumeAttemptNowMs,
                        lastCheckedAtMs: reconcileNowMs,
                        lastObservedCreditStatus: 'available',
                      }
                    );
                    if (isContextCurrent() && reconcileFetch) {
                      const nextCount = resolveCodexResetCreditsObservationCount(
                        reconcileFetch.availableCount,
                        reconcileFetch.credits,
                        reconcileFetch.creditsObserved
                      );
                      if (nextCount !== null) {
                        commitResetCreditsObservation(liveFileForSubmit, reconcileFetch, nextCount);
                      }
                    }
                    endResetTransaction();
                    recordCodexResetCreditAudit({
                      timestampIso: new Date().toISOString(),
                      accountLabel: displayName,
                      accountId: capturedAccountId,
                      authIndex: capturedAuthIndex,
                      creditId: targetCredit.id,
                      consumedCreditId: null,
                      redeemRequestId,
                      selectionMode: 'auto_fefo',
                      selectedWasEarliest,
                      outcome: 'outcome_unknown',
                      reconciliationStatus: 'still_available_unverified',
                      gatewayResetStatus: 'skipped',
                      managerCooldownStatus: 'skipped',
                      reason: detailMessage,
                    });
                    if (isContextCurrent()) {
                      showNotification(
                        t('codex_quota.reset_unknown_still_available_unverified', {
                          name: displayName,
                          creditId: shortCreditId,
                          message: detailMessage,
                        }),
                        'warning'
                      );
                    }
                    return;
                  }

                  if (reconciliation.status === 'target_redeeming') {
                    updateCodexResetPendingIntent(
                      lockKey,
                      transactionId,
                      {
                        status: 'target_redeeming',
                        updatedAtMs: reconcileNowMs,
                        lastCheckedAtMs: reconcileNowMs,
                        lastObservedCreditStatus: 'redeeming',
                      },
                      {
                        ownerId: activeLockHandle.ownerId,
                        creditId: targetCredit.id,
                        redeemRequestId,
                        accountId: capturedAccountId,
                        authIndex: capturedAuthIndex,
                        expiresAtMs: targetCredit.expiresAtMs,
                        status: 'target_redeeming',
                        createdAtMs: existingPendingIntent?.createdAtMs ?? consumeAttemptNowMs,
                        lastCheckedAtMs: reconcileNowMs,
                        lastObservedCreditStatus: 'redeeming',
                      }
                    );
                    markResetCreditsDetailStale(liveFileForSubmit);
                    endResetTransaction();
                    recordCodexResetCreditAudit({
                      timestampIso: new Date().toISOString(),
                      accountLabel: displayName,
                      accountId: capturedAccountId,
                      authIndex: capturedAuthIndex,
                      creditId: targetCredit.id,
                      consumedCreditId: null,
                      redeemRequestId,
                      selectionMode: 'auto_fefo',
                      selectedWasEarliest,
                      outcome: 'outcome_unknown',
                      reconciliationStatus: 'target_redeeming',
                      gatewayResetStatus: 'skipped',
                      managerCooldownStatus: 'skipped',
                      reason: detailMessage,
                    });
                    if (isContextCurrent()) {
                      showNotification(
                        t('codex_quota.reset_unknown_target_redeeming', {
                          name: displayName,
                          creditId: shortCreditId,
                        }),
                        'warning'
                      );
                    }
                    return;
                  }

                  // unresolved_unknown: mark detail stale and preserve pending intent guard.
                  const unresolvedObservedStatus = getObservedCreditStatusForPendingIntent(
                    'unresolved_unknown',
                    reconciliation.matchedObservation?.status
                  );
                  updateCodexResetPendingIntent(
                    lockKey,
                    transactionId,
                    {
                      status: 'outcome_unknown',
                      updatedAtMs: reconcileNowMs,
                      lastCheckedAtMs: reconcileNowMs,
                      lastObservedCreditStatus: unresolvedObservedStatus,
                    },
                    {
                      ownerId: activeLockHandle.ownerId,
                      creditId: targetCredit.id,
                      redeemRequestId,
                      accountId: capturedAccountId,
                      authIndex: capturedAuthIndex,
                      expiresAtMs: targetCredit.expiresAtMs,
                      status: 'outcome_unknown',
                      createdAtMs: existingPendingIntent?.createdAtMs ?? consumeAttemptNowMs,
                      lastCheckedAtMs: reconcileNowMs,
                      lastObservedCreditStatus: unresolvedObservedStatus,
                    }
                  );
                  markResetCreditsDetailStale(liveFileForSubmit);
                  endResetTransaction();
                  recordCodexResetCreditAudit({
                    timestampIso: new Date().toISOString(),
                    accountLabel: displayName,
                    accountId: capturedAccountId,
                    authIndex: capturedAuthIndex,
                    creditId: targetCredit.id,
                    consumedCreditId: null,
                    redeemRequestId,
                    selectionMode: 'auto_fefo',
                    selectedWasEarliest,
                    outcome: 'outcome_unknown',
                    reconciliationStatus: 'unresolved_unknown',
                    gatewayResetStatus: 'skipped',
                    managerCooldownStatus: 'skipped',
                    reason: consumeResult.code || consumeResult.errorMessage || 'unresolved_unknown',
                  });
                  if (isContextCurrent()) {
                    showNotification(
                      t('codex_quota.reset_unknown_unresolved', {
                        name: displayName,
                        creditId: shortCreditId,
                      }),
                      'warning'
                    );
                  }
                  return;
                }

                // Explicit 'reset' or 'already_redeemed': clear pending intent (ownership-checked)
                // BEFORE checking UI context currency, then run UI-scoped post-mutation recovery.
                clearCodexResetPendingIntent(lockKey, transactionId);
                const contextCurrentAtSettle = isContextCurrent();
                const postMutationIsCurrent = contextCurrentAtSettle
                  ? beginAccountQuotaRequest(quotaRequestVersionsRef.current, requestKey)
                  : () => false;
                if (contextCurrentAtSettle) {
                  commitIfQuotaCacheCurrent(cacheGeneration, () => {
                    setCodexQuota((prev) => {
                      const current = getScopedQuotaState(CODEX_CONFIG, prev, liveFileForSubmit);
                      const baseState: CodexQuotaState = current ?? {
                        status: 'success',
                        windows: [],
                        ...buildQuotaCredentialIdentity(liveFileForSubmit),
                      };
                      const nowMs = Date.now();
                      return {
                        ...prev,
                        [storeKey]: {
                          ...baseState,
                          rateLimitResetCreditsAvailableCount: null,
                          resetCreditsCountSource: 'summary',
                          rateLimitResetCredits: [],
                          rateLimitResetCreditsError: null,
                          resetCreditsEvidenceAtMs: nowMs,
                          resetCreditsCountEvidenceAtMs: null,
                          resetCreditsDetailEvidenceAtMs: null,
                          resetCreditsDetailStale: true,
                        },
                      };
                    });
                  });
                  beginAccountQuotaRequest(
                    quotaRequestVersionsRef.current,
                    `${CODEX_CONFIG.type}:reset-credits:${storeKey}`
                  );
                  codexResetCreditDetailRequestsRef.current.delete(storeKey);
                  setQuotaSnapshotWindowsByRowKey((current) => {
                    const windows = current.get(row.selectionKey);
                    if (!windows) return current;
                    const next = new Map(current);
                    next.set(
                      row.selectionKey,
                      windows.map((window) => ({
                        ...window,
                        reset_credits_available: undefined,
                        reset_credits: undefined,
                      }))
                    );
                    return next;
                  });
                }

                const wasDisabled = liveFileForSubmit.disabled === true;
                let gatewaySyncSuccess = !capturedAuthIndex && !wasDisabled;
                let credentialRecoverySuccess = !wasDisabled;
                let gatewayResetStatus: 'skipped' | 'success' | 'failed' = 'skipped';
                let managerCooldownStatus: 'skipped' | 'success' | 'failed' = 'skipped';

                if (capturedAuthIndex && !wasDisabled) {
                  try {
                    await authFilesApi.resetQuota(capturedAuthIndex, authFilesRequestScope);
                    gatewaySyncSuccess = true;
                    gatewayResetStatus = 'success';
                  } catch (resetErr) {
                    console.warn(
                      '[Accounts] Failed to reset gateway cooldown quota after consuming reset credit:',
                      resetErr
                    );
                    gatewaySyncSuccess = false;
                    gatewayResetStatus = 'failed';
                  }
                }

                const isPostMutationVerificationCurrent = () =>
                  isContextCurrent() && postMutationIsCurrent();

                let quotaRefreshSuccess = false;
                let quotaHealthy = false;
                if (isPostMutationVerificationCurrent()) {
                  try {
                    const data = await CODEX_CONFIG.fetchQuota(
                      liveFileForSubmit,
                      t,
                      authFilesRequestScope
                    );
                    const healthState = CODEX_CONFIG.buildSuccessState(data, liveFileForSubmit);
                    quotaHealthy =
                      data.windows.some(
                        (window) =>
                          typeof window.usedPercent === 'number' &&
                          Number.isFinite(window.usedPercent)
                      ) && isKnownHealthyCodexQuota(healthState);
                    if (isPostMutationVerificationCurrent()) {
                      commitIfQuotaCacheCurrent(cacheGeneration, () => {
                        setCodexQuota((prev) => {
                          const currentState = getScopedQuotaState(
                            CODEX_CONFIG,
                            prev,
                            liveFileForSubmit
                          );
                          const nextState = CODEX_CONFIG.buildSuccessState(
                            data,
                            liveFileForSubmit,
                            currentState
                          );
                          return {
                            ...prev,
                            [storeKey]: nextState,
                          };
                        });
                      });
                    }
                    quotaRefreshSuccess = isPostMutationVerificationCurrent();
                    if (!quotaRefreshSuccess) quotaHealthy = false;
                  } catch (refreshErr) {
                    console.warn(
                      '[Accounts] Failed to refresh quota after consuming reset credit:',
                      refreshErr
                    );
                    quotaRefreshSuccess = false;
                  }
                }

                if (
                  wasDisabled &&
                  quotaRefreshSuccess &&
                  quotaHealthy &&
                  capturedAuthIndex &&
                  featureAvailability.managerServiceBase &&
                  managementKey &&
                  isPostMutationVerificationCurrent()
                ) {
                  try {
                    const recovery = await usageServiceApi.recoverQuotaCooldown(
                      featureAvailability.managerServiceBase,
                      managementKey,
                      {
                        authFileName: liveFileForSubmit.name,
                        authIndex: capturedAuthIndex,
                        provider: 'codex',
                      }
                    );
                    credentialRecoverySuccess = recovery.recovered === true;
                    managerCooldownStatus = credentialRecoverySuccess ? 'success' : 'failed';
                    if (credentialRecoverySuccess) {
                      try {
                        await authFilesApi.resetQuota(capturedAuthIndex, authFilesRequestScope);
                        gatewaySyncSuccess = true;
                        gatewayResetStatus = 'success';
                      } catch (resetErr) {
                        console.warn(
                          '[Accounts] Failed to reset gateway cooldown after recovering CPAMP quota disable:',
                          resetErr
                        );
                        gatewaySyncSuccess = false;
                        gatewayResetStatus = 'failed';
                      }
                      if (isPostMutationVerificationCurrent()) {
                        await Promise.allSettled([loadFiles(), loadQuotaCooldowns()]);
                      }
                    }
                  } catch (recoverErr) {
                    console.warn(
                      '[Accounts] Failed to recover CPAMP-owned quota cooldown after consuming reset credit:',
                      recoverErr
                    );
                    credentialRecoverySuccess = false;
                    managerCooldownStatus = 'failed';
                  }
                }

                endResetTransaction();

                recordCodexResetCreditAudit({
                  timestampIso: new Date().toISOString(),
                  accountLabel: displayName,
                  accountId: capturedAccountId,
                  authIndex: capturedAuthIndex,
                  creditId: targetCredit.id,
                  consumedCreditId: consumeResult.consumedCreditId ?? null,
                  redeemRequestId,
                  selectionMode: 'auto_fefo',
                  selectedWasEarliest,
                  outcome,
                  reconciliationStatus: 'not_needed',
                  gatewayResetStatus,
                  managerCooldownStatus,
                  reason: consumeResult.consumedCreditMismatch ? 'consumed_credit_mismatch' : null,
                });

                if (isContextCurrent()) {
                  invalidateCodexCredentialStatusForSelectionKeys([row.selectionKey], {
                    supersedeAuthenticationActionEvidence: true,
                    supersedeQuotaActionEvidence: quotaRefreshSuccess,
                    supersedeCooldownEvidence: wasDisabled
                      ? credentialRecoverySuccess
                      : gatewaySyncSuccess,
                  });

                  if (consumeResult.consumedCreditMismatch) {
                    showNotification(
                      t('codex_quota.reset_consumed_credit_mismatch', {
                        name: displayName,
                        requestedCreditId: shortCreditId,
                        consumedCreditId: formatCodexResetCreditShortId(
                          consumeResult.consumedCreditId
                        ),
                      }),
                      'warning'
                    );
                  } else if (
                    gatewaySyncSuccess &&
                    quotaRefreshSuccess &&
                    credentialRecoverySuccess
                  ) {
                    showNotification(
                      t('codex_quota.reset_success', { name: displayName }),
                      'success'
                    );
                  } else if (!gatewaySyncSuccess && credentialRecoverySuccess) {
                    showNotification(
                      t('codex_quota.reset_gateway_failed', {
                        name: displayName,
                        defaultValue: `${displayName} 已完成重置，但同步网关冷却失败，请稍后重试或手动刷新网关。`,
                      }),
                      'warning'
                    );
                  } else {
                    showNotification(
                      t('codex_quota.reset_partial_success', { name: displayName }),
                      'warning'
                    );
                  }
                }
              } finally {
                endResetTransaction();
              }
            },
          });
        } catch (confirmErr) {
          confirmationOpen = false;
          throw confirmErr;
        }
      };

      const runResetTransaction = async () => {
        try {
          const acquiredHandle = await acquireCodexResetCreditLocks(lockKeys, {
            transactionId,
          });
          if (transactionEnded || !isContextCurrent()) {
            if (acquiredHandle.acquired) {
              acquiredHandle.release();
            }
            endResetTransaction();
            return;
          }
          if (!acquiredHandle.acquired) {
            endResetTransaction();
            recordCodexResetCreditAudit({
              timestampIso: new Date().toISOString(),
              accountLabel: displayName,
              accountId: capturedAccountId,
              authIndex: capturedAuthIndex,
              creditId: null,
              consumedCreditId: null,
              redeemRequestId: null,
              selectionMode: 'auto_fefo',
              selectedWasEarliest: null,
              outcome: 'locked',
              reconciliationStatus: 'not_needed',
              gatewayResetStatus: 'skipped',
              managerCooldownStatus: 'skipped',
              reason: acquiredHandle.reason ?? 'account_lock_active',
            });
            showNotification(
              t('codex_quota.reset_already_in_progress', { name: displayName }),
              'info'
            );
            return;
          }
          lockHandle = acquiredHandle;

          const pendingIntent = getCodexResetPendingIntent(lockKey);
          if (pendingIntent) {
            const shortPendingCreditId = formatCodexResetCreditShortId(pendingIntent.creditId);
            beginAccountQuotaRequest(
              quotaRequestVersionsRef.current,
              `${CODEX_CONFIG.type}:reset-credits:${storeKey}`
            );
            codexResetCreditDetailRequestsRef.current.delete(storeKey);

            let reconcileFetch: CodexResetCreditsData | null = null;
            try {
              reconcileFetch = await loadCodexResetCreditDetails(row);
            } catch {
              reconcileFetch = null;
            }
            if (!isContextCurrent()) {
              endResetTransaction();
              return;
            }

            const reconcileNowMs = Date.now();
            const reconciliation = reconcileCodexResetUnknownOutcome({
              targetCreditId: pendingIntent.creditId,
              targetExpiresAtMs: pendingIntent.expiresAtMs,
              verification: reconcileFetch,
              expectedAccountId: capturedAccountId,
              nowMs: reconcileNowMs,
            });

            if (isTerminalCodexResetReconciliationStatus(reconciliation.status)) {
              clearCodexResetPendingIntent(lockKey, pendingIntent.transactionId);
              await applyTerminalReconciliationUiAndSummary(
                row.raw,
                reconciliation,
                reconcileFetch,
                shortPendingCreditId,
                pendingIntent.creditId,
                pendingIntent.redeemRequestId,
                null,
                'aborted',
                'pending_intent_reconciled_terminal'
              );
              return;
            }

            if (reconciliation.status === 'target_redeeming') {
              updateCodexResetPendingIntent(lockKey, pendingIntent.transactionId, {
                status: 'target_redeeming',
                updatedAtMs: reconcileNowMs,
                lastCheckedAtMs: reconcileNowMs,
                lastObservedCreditStatus: 'redeeming',
              });
              markResetCreditsDetailStale(row.raw);
              endResetTransaction();
              recordCodexResetCreditAudit({
                timestampIso: new Date().toISOString(),
                accountLabel: displayName,
                accountId: capturedAccountId,
                authIndex: capturedAuthIndex,
                creditId: pendingIntent.creditId,
                consumedCreditId: null,
                redeemRequestId: pendingIntent.redeemRequestId,
                selectionMode: 'auto_fefo',
                selectedWasEarliest: null,
                outcome: 'aborted',
                reconciliationStatus: 'target_redeeming',
                gatewayResetStatus: 'skipped',
                managerCooldownStatus: 'skipped',
                reason: 'target_redeeming',
              });
              showNotification(
                t('codex_quota.reset_unknown_target_redeeming', {
                  name: displayName,
                  creditId: shortPendingCreditId,
                }),
                'warning'
              );
              return;
            }

            if (reconciliation.status === 'still_available_unverified') {
              const matchedTarget =
                reconciliation.remainingCandidates.find(
                  (candidate) => candidate.id === pendingIntent.creditId
                ) ?? null;
              if (matchedTarget) {
                updateCodexResetPendingIntent(lockKey, pendingIntent.transactionId, {
                  status: 'still_available_unverified',
                  updatedAtMs: reconcileNowMs,
                  lastCheckedAtMs: reconcileNowMs,
                  lastObservedCreditStatus: 'available',
                });
                const verifiedRetryCount =
                  (reconcileFetch
                    ? resolveCodexResetCreditsObservationCount(
                        reconcileFetch.availableCount,
                        reconcileFetch.credits,
                        reconcileFetch.creditsObserved
                      )
                    : null) ?? reconciliation.remainingCandidates.length;
                const isListTruncated =
                  typeof reconcileFetch?.availableCount === 'number' &&
                  Number.isFinite(reconcileFetch.availableCount) &&
                  reconcileFetch.availableCount > reconciliation.remainingCandidates.length;
                const selectedWasEarliest =
                  !isListTruncated &&
                  reconciliation.remainingCandidates[0]?.id === matchedTarget.id;
                openConsumeConfirmation({
                  targetCredit: matchedTarget,
                  redeemRequestId: pendingIntent.redeemRequestId,
                  selectedWasEarliest,
                  verifiedCount: verifiedRetryCount,
                  verifiedNowMs: reconcileNowMs,
                  isSameIntentRetry: true,
                  existingPendingIntent: pendingIntent,
                });
                return;
              }
            }

            updateCodexResetPendingIntent(lockKey, pendingIntent.transactionId, {
              updatedAtMs: reconcileNowMs,
              lastCheckedAtMs: reconcileNowMs,
              lastObservedCreditStatus: getObservedCreditStatusForPendingIntent(
                'unresolved_unknown',
                reconciliation.matchedObservation?.status
              ),
            });
            endResetTransaction();
            recordCodexResetCreditAudit({
              timestampIso: new Date().toISOString(),
              accountLabel: displayName,
              accountId: capturedAccountId,
              authIndex: capturedAuthIndex,
              creditId: pendingIntent.creditId,
              consumedCreditId: null,
              redeemRequestId: pendingIntent.redeemRequestId,
              selectionMode: 'auto_fefo',
              selectedWasEarliest: null,
              outcome: 'aborted',
              reconciliationStatus: 'unresolved_unknown',
              gatewayResetStatus: 'skipped',
              managerCooldownStatus: 'skipped',
              reason: reconcileFetch?.error || 'pending_unknown_outcome_guard',
            });
            showNotification(
              t('codex_quota.reset_pending_unknown_guard', {
                name: displayName,
                creditId: shortPendingCreditId,
              }),
              'warning'
            );
            return;
          }

          // Phase 1 (Verifying): A pending dedicated read can be reused only when
          // no quota refresh has started since it was issued.
          const inFlight = codexResetCreditDetailRequestsRef.current.get(storeKey);
          const quotaGeneration = quotaRequestVersionsRef.current.get(requestKey) ?? 0;
          if (inFlight?.isCurrent() && inFlight.quotaGenerationAtStart !== quotaGeneration) {
            beginAccountQuotaRequest(
              quotaRequestVersionsRef.current,
              `${CODEX_CONFIG.type}:reset-credits:${storeKey}`
            );
            codexResetCreditDetailRequestsRef.current.delete(storeKey);
          }
          let fresh: CodexResetCreditsData | null;
          try {
            fresh = await loadCodexResetCreditDetails(row);
          } catch (err: unknown) {
            endResetTransaction();
            const message = err instanceof Error ? err.message : t('common.unknown_error');
            const status =
              typeof err === 'object' && err !== null && 'status' in err
                ? Number(err.status)
                : undefined;
            if (isContextCurrent()) {
              commitIfQuotaCacheCurrent(cacheGeneration, () => {
                setCodexQuota((prev) => ({
                  ...prev,
                  [storeKey]: buildQuotaFailureState(
                    CODEX_CONFIG,
                    message,
                    Number.isFinite(status) ? status : undefined,
                    row.raw,
                    getScopedQuotaState(CODEX_CONFIG, prev, row.raw)
                  ),
                }));
              });
            }
            recordCodexResetCreditAudit({
              timestampIso: new Date().toISOString(),
              accountLabel: displayName,
              accountId: capturedAccountId,
              authIndex: capturedAuthIndex,
              creditId: null,
              consumedCreditId: null,
              redeemRequestId: null,
              selectionMode: 'auto_fefo',
              selectedWasEarliest: null,
              outcome: 'verification_failed',
              reconciliationStatus: 'not_needed',
              gatewayResetStatus: 'skipped',
              managerCooldownStatus: 'skipped',
              reason: message,
            });
            if (isContextCurrent()) {
              showNotification(
                t('codex_quota.reset_verify_failed', { name: displayName, message }),
                'error'
              );
            }
            return;
          }
          if (!fresh || !isContextCurrent()) {
            endResetTransaction();
            return;
          }
          if (fresh.error) {
            endResetTransaction();
            recordCodexResetCreditAudit({
              timestampIso: new Date().toISOString(),
              accountLabel: displayName,
              accountId: capturedAccountId,
              authIndex: capturedAuthIndex,
              creditId: null,
              consumedCreditId: null,
              redeemRequestId: null,
              selectionMode: 'auto_fefo',
              selectedWasEarliest: null,
              outcome: 'verification_failed',
              reconciliationStatus: 'not_needed',
              gatewayResetStatus: 'skipped',
              managerCooldownStatus: 'skipped',
              reason: fresh.error,
            });
            showNotification(
              t('codex_quota.reset_verify_failed', {
                name: displayName,
                message: fresh.error,
              }),
              'error'
            );
            return;
          }
          const verifiedCount = resolveCodexResetCreditsObservationCount(
            fresh.availableCount,
            fresh.credits,
            fresh.creditsObserved
          );
          if (verifiedCount === null) {
            endResetTransaction();
            recordCodexResetCreditAudit({
              timestampIso: new Date().toISOString(),
              accountLabel: displayName,
              accountId: capturedAccountId,
              authIndex: capturedAuthIndex,
              creditId: null,
              consumedCreditId: null,
              redeemRequestId: null,
              selectionMode: 'auto_fefo',
              selectedWasEarliest: null,
              outcome: 'verification_failed',
              reconciliationStatus: 'not_needed',
              gatewayResetStatus: 'skipped',
              managerCooldownStatus: 'skipped',
              reason: 'invalid_payload',
            });
            showNotification(
              t('codex_quota.reset_verify_failed', {
                name: displayName,
                message: t('codex_quota.reset_credits_invalid_payload'),
              }),
              'error'
            );
            return;
          }
          commitResetCreditsObservation(row.raw, fresh, verifiedCount);
          if (verifiedCount <= 0 && !hasCodexResetCreditsAccountMismatch(row.raw, fresh)) {
            endResetTransaction();
            recordCodexResetCreditAudit({
              timestampIso: new Date().toISOString(),
              accountLabel: displayName,
              accountId: capturedAccountId,
              authIndex: capturedAuthIndex,
              creditId: null,
              consumedCreditId: null,
              redeemRequestId: null,
              selectionMode: 'auto_fefo',
              selectedWasEarliest: null,
              outcome: 'aborted',
              reconciliationStatus: 'not_needed',
              gatewayResetStatus: 'skipped',
              managerCooldownStatus: 'skipped',
              reason: 'no_valid_credits',
            });
            showNotification(t('codex_quota.reset_no_credits', { name: displayName }), 'info');
            return;
          }

          const verifyNowMs = Date.now();
          const selection = selectCodexResetCreditForConsumption({
            isRealtime: fresh.isRealtime === true,
            creditsObserved: fresh.creditsObserved,
            availableCount: fresh.availableCount,
            credits: fresh.credits,
            rawCredits: fresh.rawCredits,
            payloadAccountId: fresh.payloadAccountId,
            expectedAccountId: capturedAccountId,
            nowMs: verifyNowMs,
            mode: 'auto_fefo',
            allowIncompleteList: false,
          });
          if (!selection.ok || !selection.selectedCredit) {
            endResetTransaction();
            const reason = selection.reason ?? 'no_valid_credits';
            recordCodexResetCreditAudit({
              timestampIso: new Date().toISOString(),
              accountLabel: displayName,
              accountId: capturedAccountId,
              authIndex: capturedAuthIndex,
              creditId: null,
              consumedCreditId: null,
              redeemRequestId: null,
              selectionMode: 'auto_fefo',
              selectedWasEarliest: null,
              outcome: 'verification_failed',
              reconciliationStatus: 'not_needed',
              gatewayResetStatus: 'skipped',
              managerCooldownStatus: 'skipped',
              reason,
            });
            if (reason === 'count_only_no_details') {
              showNotification(
                t('codex_quota.reset_verify_count_only', { name: displayName }),
                'error'
              );
            } else if (reason === 'incomplete_credit_details') {
              showNotification(
                t('codex_quota.reset_verify_incomplete_details', {
                  name: displayName,
                  availableCount: selection.observedCount ?? verifiedCount,
                  returnedCount: selection.candidates.length,
                }),
                'error'
              );
            } else if (reason === 'account_mismatch') {
              showNotification(
                t('codex_quota.reset_account_mismatch', { name: displayName }),
                'error'
              );
            } else if (reason === 'all_credits_expired') {
              showNotification(
                t('codex_quota.reset_all_credits_expired', { name: displayName }),
                'info'
              );
            } else if (reason === 'no_valid_credits') {
              showNotification(t('codex_quota.reset_no_credits', { name: displayName }), 'info');
            } else {
              showNotification(
                t('codex_quota.reset_verify_failed', {
                  name: displayName,
                  message: t('codex_quota.reset_credits_invalid_payload'),
                }),
                'error'
              );
            }
            return;
          }

          // Phase 2 (Confirming): Mint one redeemRequestId for this logical intent
          // and show the earliest-expiring FEFO card details before confirmation.
          openConsumeConfirmation({
            targetCredit: selection.selectedCredit,
            redeemRequestId: createCodexRedeemRequestId(),
            selectedWasEarliest: selection.selectedWasEarliest,
            verifiedCount,
            verifiedNowMs: verifyNowMs,
            isSameIntentRetry: false,
            existingPendingIntent: null,
          });
        } finally {
          if (!confirmationOpen) {
            endResetTransaction();
          }
        }
      };
      void runResetTransaction();
    },
    [
      authFilesRequestScope,
      canResetCodexQuota,
      connectionFingerprint,
      featureAvailability.managerServiceBase,
      formatResetCreditRemainingText,
      getDisplayAccount,
      getObservedCreditStatusForPendingIntent,
      hideConfirmation,
      i18n.language,
      invalidateCodexCredentialStatusForSelectionKeys,
      loadCodexResetCreditDetails,
      loadFiles,
      loadQuotaCooldowns,
      managementKey,
      setCodexQuota,
      showConfirmation,
      showNotification,
      t,
    ]
  );

  const handleBatchStatus = useCallback(
    async (enabled: boolean, targets = selectedRows) => {
      const patchTargets = targets
        .filter((row) => !row.runtimeOnly)
        .map((row) => getAuthFilePatchTarget(row.raw));
      if (patchTargets.length === 0) return;
      setStatusUpdating(true);
      try {
        await batchSetStatus(patchTargets, enabled);
        if (patchTargets.length > 1) await loadFiles();
        deselectAll();
      } finally {
        setStatusUpdating(false);
      }
    },
    [batchSetStatus, deselectAll, loadFiles, selectedRows]
  );

  const patchPriorityRows = useCallback(
    async (targets: AccountRow[], priority: number) => {
      const patchTargets = targets
        .filter((row) => !row.runtimeOnly)
        .map((row) => getAuthFilePatchTarget(row.raw));
      return await batchPatchFields(patchTargets, { priority });
    },
    [batchPatchFields]
  );

  const startInlinePriorityEdit = useCallback((row: AccountRow) => {
    if (row.runtimeOnly) return;
    inlinePriorityCancelledRef.current = false;
    inlinePrioritySavingRef.current = false;
    setInlinePrioritySaving(false);
    setEditingPriorityState({
      rowKey: row.selectionKey,
      value: String(row.priority ?? 0),
    });
  }, []);

  const cancelInlinePriorityEdit = useCallback(() => {
    inlinePriorityCancelledRef.current = true;
    setEditingPriorityState(null);
    setInlinePrioritySaving(false);
  }, []);

  const handleInlinePriorityBlur = useCallback(
    async (row: AccountRow, rawValue: string) => {
      if (inlinePriorityCancelledRef.current) {
        inlinePriorityCancelledRef.current = false;
        return;
      }
      if (inlinePrioritySavingRef.current) {
        return;
      }

      const trimmed = rawValue.trim();
      const currentPriority = row.priority ?? 0;

      const parsed = parsePriorityValue(trimmed);
      if (parsed === null) {
        showNotification(t('accounts.priority_invalid'), 'error');
        setEditingPriorityState(null);
        return;
      }

      if (parsed === currentPriority) {
        setEditingPriorityState(null);
        return;
      }

      inlinePrioritySavingRef.current = true;
      setInlinePrioritySaving(true);
      try {
        const result = await patchPriorityRows([row], parsed);
        if (result && result.failed > 0) {
          showNotification(
            t('accounts.priority_update_failed', { defaultValue: '更新优先级失败' }),
            'error'
          );
        }
      } catch (error) {
        showNotification(
          error instanceof Error
            ? error.message
            : t('accounts.priority_update_failed', { defaultValue: '更新优先级失败' }),
          'error'
        );
      } finally {
        inlinePrioritySavingRef.current = false;
        setInlinePrioritySaving(false);
        setEditingPriorityState(null);
      }
    },
    [patchPriorityRows, showNotification, t]
  );

  const patchNoteRows = useCallback(
    async (targets: AccountRow[], note: string) => {
      const patchTargets = targets
        .filter((row) => !row.runtimeOnly)
        .map((row) => getAuthFilePatchTarget(row.raw));
      return await batchPatchFields(patchTargets, { note });
    },
    [batchPatchFields]
  );

  const startInlineNoteEdit = useCallback((row: AccountRow) => {
    if (row.runtimeOnly) return;
    inlineNoteCancelledRef.current = false;
    inlineNoteSavingRef.current = false;
    setInlineNoteSaving(false);
    setEditingNoteState({
      rowKey: row.selectionKey,
      value: row.note?.trim() ?? '',
    });
  }, []);

  const cancelInlineNoteEdit = useCallback(() => {
    inlineNoteCancelledRef.current = true;
    setEditingNoteState(null);
    setInlineNoteSaving(false);
  }, []);

  const handleInlineNoteBlur = useCallback(
    async (row: AccountRow, rawValue: string) => {
      if (inlineNoteCancelledRef.current) {
        inlineNoteCancelledRef.current = false;
        return;
      }
      if (inlineNoteSavingRef.current) {
        return;
      }

      const trimmed = rawValue.trim();
      const currentNote = row.note?.trim() ?? '';

      if (trimmed === currentNote) {
        setEditingNoteState(null);
        return;
      }

      inlineNoteSavingRef.current = true;
      setInlineNoteSaving(true);
      try {
        const result = await patchNoteRows([row], trimmed);
        if (result && result.failed > 0) {
          showNotification(
            t('accounts.note_update_failed', { defaultValue: '更新备注失败' }),
            'error'
          );
        }
      } catch (error) {
        showNotification(
          error instanceof Error
            ? error.message
            : t('accounts.note_update_failed', { defaultValue: '更新备注失败' }),
          'error'
        );
      } finally {
        inlineNoteSavingRef.current = false;
        setInlineNoteSaving(false);
        setEditingNoteState(null);
      }
    },
    [patchNoteRows, showNotification, t]
  );

  const handleBatchPrioritySave = useCallback(async () => {
    const priority = parsePriorityValue(batchPriorityValue);
    if (priority === null) {
      showNotification(t('accounts.priority_invalid'), 'error');
      return;
    }
    await patchPriorityRows(selectedRows, priority);
    setBatchPriorityOpen(false);
    setBatchPriorityValue('');
    setIsSelectionMode(false);
  }, [batchPriorityValue, patchPriorityRows, selectedRows, showNotification, t]);

  const patchWebsocketsRows = useCallback(
    async (targets: AccountRow[], websockets: boolean) => {
      const patchTargets = targets
        .filter((row) => !row.runtimeOnly && row.provider === CODEX_CONFIG.type)
        .map((row) => getAuthFilePatchTarget(row.raw));
      if (patchTargets.length === 0) {
        showNotification(t('accounts.no_codex_accounts_selected'), 'info');
        return;
      }
      await batchPatchFields(patchTargets, { websockets });
    },
    [batchPatchFields, showNotification, t]
  );

  const copyTextWithNotification = useCallback(
    async (text: string) => {
      const copied = await copyToClipboard(text);
      showNotification(
        copied
          ? t('notification.link_copied', { defaultValue: 'Copied to clipboard' })
          : t('notification.copy_failed', { defaultValue: 'Copy failed' }),
        copied ? 'success' : 'error'
      );
    },
    [showNotification, t]
  );

  const handleCopyIdentityText = useCallback(
    async (event: ReactMouseEvent<HTMLButtonElement>, text: string, feedbackKey: string) => {
      event.stopPropagation();
      const value = text.trim();
      if (!value) return;

      const copied = await copyToClipboard(value);
      if (!copied) {
        showNotification(t('notification.copy_failed', { defaultValue: 'Copy failed' }), 'error');
        return;
      }

      setCopiedIdentityKey(feedbackKey);
      if (identityCopyTimerRef.current !== null) {
        clearTimeout(identityCopyTimerRef.current);
      }
      identityCopyTimerRef.current = setTimeout(() => {
        setCopiedIdentityKey((current) => (current === feedbackKey ? null : current));
        identityCopyTimerRef.current = null;
      }, 1800);
    },
    [showNotification, t]
  );

  useEffect(() => {
    writeAccountPinnedKeys(pinnedKeys);
  }, [pinnedKeys]);

  const handleTogglePinnedRow = useCallback(
    (event: ReactMouseEvent<HTMLButtonElement>, row: AccountRow) => {
      event.stopPropagation();
      const pinning = !pinnedKeys.includes(row.selectionKey);
      setPinnedKeys((current) => toggleAccountPinnedKey(current, row.selectionKey));
      if (pinning && currentPage > 1) {
        showNotification(t('accounts.pin_moved_to_top'), 'success');
      }
    },
    [currentPage, pinnedKeys, showNotification, t]
  );

  const renderPinButton = (row: AccountRow) => {
    // Selection mode owns the card corner and card clicks; pins return when it ends.
    if (isSelectionMode) return null;
    const pinned = pinnedKeys.includes(row.selectionKey);
    const label = t(pinned ? 'accounts.unpin_account' : 'accounts.pin_account', {
      name: row.accountLabel,
    });
    return (
      <button
        type="button"
        className={`${styles.accountPinButton} ${pinned ? styles.accountPinButtonActive : ''}`}
        aria-pressed={pinned}
        aria-label={label}
        title={label}
        onClick={(event) => handleTogglePinnedRow(event, row)}
      >
        <IconPin size={13} fill={pinned ? 'currentColor' : 'none'} />
      </button>
    );
  };

  const openOauthExcludedEditor = useCallback(
    (provider?: string) => {
      const providerValue = (provider || (providerFilter !== 'all' ? providerFilter : '')).trim();
      setOauthExcludedEditorProvider(providerValue);
    },
    [providerFilter]
  );

  const openOauthModelAliasEditor = useCallback(
    (provider?: string) => {
      const providerValue = (provider || (providerFilter !== 'all' ? providerFilter : '')).trim();
      setOauthModelAliasEditorProvider(providerValue);
    },
    [providerFilter]
  );

  const reloadOauthRules = useCallback(async () => {
    await Promise.all([loadOauthExcluded(), loadOauthModelAlias()]);
  }, [loadOauthExcluded, loadOauthModelAlias]);

  const selectedAccountSortIndex = ACCOUNT_SORT_FIELD_OPTIONS.findIndex(
    (option) => option.value === accountSort.key
  );
  const selectedAccountSortOption = getAccountSortFieldOption(accountSort.key);
  const selectedAccountSortLabel = t(selectedAccountSortOption.labelKey);
  const selectedStatusFilterLabel =
    statusFilter === 'all'
      ? t('accounts.status_all')
      : isAccountCodexStatusFilter(statusFilter)
        ? t(`auth_files.codex_status_filter_${statusFilter}`)
        : statusFilter === 'unconfirmed'
          ? t('accounts.metric_unconfirmed')
          : t(`accounts.status_${statusFilter}`);
  const selectedPlanFilterLabel =
    planFilter === 'all' ? t('accounts.plan_all') : getPlanOptionLabel(rows, planFilter, t);
  const selectedQuotaFilterLabel =
    quotaBandFilter === 'all' ? t('accounts.quota_all') : t(`accounts.quota_${quotaBandFilter}`);
  const selectedOperationalFilterLabel = t(`accounts.operational_${effectiveOperationalFilter}`);
  const activeMobileFilterCount = [
    statusFilter !== 'all',
    effectiveOperationalFilter !== 'all',
    planFilter !== 'all',
    quotaBandFilter !== 'all',
    accountSort.key !== 'default',
  ].filter(Boolean).length;
  const mobileFilterSummary =
    activeMobileFilterCount === 0
      ? t('accounts.mobile_filters_default')
      : [
          statusFilter !== 'all' ? selectedStatusFilterLabel : null,
          effectiveOperationalFilter !== 'all' ? selectedOperationalFilterLabel : null,
          planFilter !== 'all' ? selectedPlanFilterLabel : null,
          quotaBandFilter !== 'all' ? selectedQuotaFilterLabel : null,
          accountSort.key !== 'default' ? selectedAccountSortLabel : null,
        ]
          .filter(Boolean)
          .join(' · ');

  const openAccountSortDropdown = () => {
    setHighlightedAccountSortIndex(selectedAccountSortIndex >= 0 ? selectedAccountSortIndex : 0);
    setIsAccountSortDropdownOpen(true);
  };

  const toggleAccountSortDropdown = () => {
    if (isAccountSortDropdownOpen) {
      setIsAccountSortDropdownOpen(false);
      return;
    }
    openAccountSortDropdown();
  };

  const closeAccountSortDropdown = () => {
    setIsAccountSortDropdownOpen(false);
    accountSortTriggerRef.current?.focus();
  };

  const closeMobileFilters = () => {
    setIsMobileFiltersOpen(false);
    setIsAccountSortDropdownOpen(false);
  };

  const resetAccountFilters = () => {
    setStatusFilter('all');
    setOperationalFilter('all');
    setPlanFilter('all');
    setQuotaBandFilter('all');
    setAccountSort({ key: 'default', direction: 'desc' });
    setPage(1);
    setIsAccountSortDropdownOpen(false);
  };

  const moveAccountSortHighlight = (nextIndex: number) => {
    const normalizedIndex =
      (nextIndex + ACCOUNT_SORT_FIELD_OPTIONS.length) % ACCOUNT_SORT_FIELD_OPTIONS.length;
    setHighlightedAccountSortIndex(normalizedIndex);
  };

  const commitAccountSortField = (value: AccountSortFieldValue) => {
    setAccountSort((prev) => {
      if (value === 'default') {
        return { key: 'default', direction: 'desc' };
      }
      return {
        key: value,
        direction: prev.key === value ? prev.direction : ACCOUNT_SORT_DEFAULT_DIRECTIONS[value],
      };
    });
    setPage(1);
    setIsAccountSortDropdownOpen(false);
    accountSortTriggerRef.current?.focus();
  };

  const handleAccountSortDirectionToggle = () => {
    setAccountSort((prev) => {
      if (prev.key === 'default') return prev;
      return {
        key: prev.key,
        direction: prev.direction === 'asc' ? 'desc' : 'asc',
      };
    });
    setPage(1);
  };

  const handleAccountSortTriggerKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    switch (event.key) {
      case 'Enter':
      case ' ':
        event.preventDefault();
        toggleAccountSortDropdown();
        return;
      case 'ArrowDown':
        event.preventDefault();
        if (!isAccountSortDropdownOpen) {
          openAccountSortDropdown();
          return;
        }
        moveAccountSortHighlight(highlightedAccountSortIndex + 1);
        return;
      case 'ArrowUp':
        event.preventDefault();
        if (!isAccountSortDropdownOpen) {
          openAccountSortDropdown();
          return;
        }
        moveAccountSortHighlight(highlightedAccountSortIndex - 1);
        return;
      case 'Escape':
        if (!isAccountSortDropdownOpen) return;
        event.preventDefault();
        closeAccountSortDropdown();
        return;
      default:
        return;
    }
  };

  const handleAccountSortOptionKeyDown = (
    event: KeyboardEvent<HTMLButtonElement>,
    optionIndex: number
  ) => {
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        moveAccountSortHighlight(optionIndex + 1);
        return;
      case 'ArrowUp':
        event.preventDefault();
        moveAccountSortHighlight(optionIndex - 1);
        return;
      case 'Home':
        event.preventDefault();
        moveAccountSortHighlight(0);
        return;
      case 'End':
        event.preventDefault();
        moveAccountSortHighlight(ACCOUNT_SORT_FIELD_OPTIONS.length - 1);
        return;
      case 'Escape':
        event.preventDefault();
        closeAccountSortDropdown();
        return;
      default:
        return;
    }
  };

  const renderViewTabs = () => {
    const tabs: Array<SegmentedTabItem<AccountsView> & { badge?: number }> = [
      { id: 'accounts', label: t('accounts.tab_accounts') },
      {
        id: 'health',
        label: t('accounts.tab_health'),
        badge: metrics.needsInspectionAction,
      },
      { id: 'oauth', label: t('accounts.tab_oauth') },
    ];
    return (
      <SegmentedTabs
        items={tabs.map((tab) => ({
          id: tab.id,
          label: (
            <span className={styles.tabLabel}>
              <span>{tab.label}</span>
              {tab.badge ? <small className={styles.tabBadge}>{tab.badge}</small> : null}
            </span>
          ),
        }))}
        activeTab={activeView}
        onChange={changeActiveView}
        ariaLabel={t('accounts.tabs_label')}
        idBase="accounts-tab"
        className={styles.tabs}
      />
    );
  };

  const renderAccountSortControls = () => {
    const selectedField: AccountSortFieldValue = accountSort.key;
    const directionLabel =
      accountSort.direction === 'asc'
        ? t('accounts.sort_ascending')
        : t('accounts.sort_descending');

    return (
      <div className={styles.accountSortControls} ref={accountSortDropdownRef}>
        <button
          ref={accountSortTriggerRef}
          type="button"
          className={styles.accountSortTrigger}
          onClick={toggleAccountSortDropdown}
          onKeyDown={handleAccountSortTriggerKeyDown}
          title={`${t('accounts.sort_label')}: ${selectedAccountSortLabel}`}
          aria-label={`${t('accounts.sort_label')}: ${selectedAccountSortLabel}`}
          aria-haspopup="listbox"
          aria-expanded={isAccountSortDropdownOpen}
        >
          <span className={styles.accountSortLabel}>{selectedAccountSortLabel}</span>
        </button>
        <button
          type="button"
          className={styles.accountSortDirectionButton}
          onClick={handleAccountSortDirectionToggle}
          disabled={accountSort.key === 'default'}
          title={directionLabel}
          aria-label={directionLabel}
        >
          <span className={styles.accountSortDirectionIcon} aria-hidden="true">
            {accountSort.direction === 'asc' ? (
              <IconArrowUpNarrowWide size={14} />
            ) : (
              <IconArrowDownWideNarrow size={14} />
            )}
          </span>
        </button>
        {isAccountSortDropdownOpen ? (
          <div className={styles.accountSortDropdownList} role="listbox">
            {ACCOUNT_SORT_FIELD_OPTIONS.map((option, optionIndex) => {
              const isSelected = option.value === selectedField;
              const isHighlighted = optionIndex === highlightedAccountSortIndex;
              const optionClassName = [
                styles.accountSortDropdownItem,
                isSelected ? styles.accountSortDropdownItemSelected : '',
                isHighlighted ? styles.accountSortDropdownItemHighlighted : '',
              ]
                .filter(Boolean)
                .join(' ');
              return (
                <button
                  key={option.value}
                  ref={(node) => {
                    accountSortOptionRefs.current.set(option.value, node);
                  }}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  className={optionClassName}
                  onClick={() => commitAccountSortField(option.value)}
                  onKeyDown={(event) => handleAccountSortOptionKeyDown(event, optionIndex)}
                  onMouseEnter={() => setHighlightedAccountSortIndex(optionIndex)}
                >
                  {t(option.labelKey)}
                </button>
              );
            })}
          </div>
        ) : null}
      </div>
    );
  };

  const renderAccountFilterFields = () => (
    <>
      <div className={styles.filterField}>
        <Select
          value={statusFilter}
          options={[
            { value: 'all', label: t('accounts.status_all') },
            { value: 'available', label: t('accounts.status_available') },
            { value: 'enabled', label: t('accounts.status_enabled') },
            { value: 'unconfirmed', label: t('accounts.metric_unconfirmed') },
            { value: 'low', label: t('accounts.status_low') },
            { value: 'exhausted', label: t('accounts.status_exhausted') },
            { value: 'disabled', label: t('accounts.status_disabled') },
            { value: 'problem', label: t('accounts.status_problem') },
            { value: 'inspection', label: t('accounts.status_inspection') },
            ...ACCOUNT_CODEX_STATUS_FILTERS.map((value) => ({
              value,
              label: t(`auth_files.codex_status_filter_${value}`),
            })),
          ]}
          onChange={(value) => setStatusFilter(value as AccountStatusFilter)}
          ariaLabel={t('accounts.status_filter')}
          triggerClassName={styles.toolbarSelectTrigger}
        />
      </div>
      <div className={styles.filterField}>
        <Select
          value={effectiveOperationalFilter}
          options={[
            { value: 'all', label: t('accounts.operational_all') },
            { value: 'reauth', label: t('accounts.operational_reauth') },
            ...(managerStorageAvailable
              ? [
                  { value: 'cooldown', label: t('accounts.operational_cooldown') },
                  { value: 'automation', label: t('accounts.operational_automation') },
                ]
              : []),
            { value: 'recovered', label: t('accounts.operational_recovered') },
          ]}
          onChange={(value) => setOperationalFilter(value as AccountOperationalFilter)}
          ariaLabel={t('accounts.operational_filter')}
          triggerClassName={styles.toolbarSelectTrigger}
        />
      </div>
      <div className={styles.filterField}>
        <Select
          value={planFilterValue}
          options={[{ value: 'all', label: t('accounts.plan_all') }, ...effectivePlanOptions]}
          onChange={setPlanFilter}
          ariaLabel={t('accounts.plan_filter')}
          triggerClassName={styles.toolbarSelectTrigger}
        />
      </div>
      <div className={styles.filterField}>
        <Select
          value={quotaBandFilter}
          options={[
            { value: 'all', label: t('accounts.quota_all') },
            { value: 'ge50', label: t('accounts.quota_ge50') },
            { value: 'between20and50', label: t('accounts.quota_between20and50') },
            { value: 'lt20', label: t('accounts.quota_lt20') },
            { value: 'spent', label: t('accounts.quota_spent') },
          ]}
          onChange={(value) => setQuotaBandFilter(value as AccountQuotaBand)}
          ariaLabel={t('accounts.quota_filter')}
          triggerClassName={styles.toolbarSelectTrigger}
        />
      </div>
    </>
  );

  const renderSelectionControls = () => (
    <div className={styles.selectionControls}>
      <Button
        variant="secondary"
        size="sm"
        onClick={() => selectAllVisible(pageAuthFiles)}
        disabled={selectablePageRows.length === 0}
      >
        {t('auth_files.batch_select_page')}
      </Button>
      <Button
        variant="secondary"
        size="sm"
        onClick={() => selectAllVisible(filteredAuthFiles)}
        disabled={selectableFilteredRows.length === 0}
      >
        {t('auth_files.batch_select_filtered')}
      </Button>
      <Button
        variant="secondary"
        size="sm"
        onClick={() => invertVisibleSelection(pageAuthFiles)}
        disabled={selectablePageRows.length === 0}
      >
        {t('auth_files.batch_invert_page')}
      </Button>
      <Button
        variant="secondary"
        size="sm"
        onClick={cancelSelectionMode}
        disabled={!isSelectionMode && selectionCount === 0}
      >
        <IconX size={15} />
        {t('auth_files.batch_deselect')}
      </Button>
    </div>
  );

  const renderViewModeSwitcher = () => {
    if (isCompactScreen) {
      return null;
    }
    return (
      <div
        className={styles.viewModeSwitcher}
        role="group"
        aria-label={t('accounts.view_mode_switcher', { defaultValue: '视图模式' })}
      >
        <button
          type="button"
          className={[
            styles.viewModeButton,
            effectiveLayoutMode === 'table' ? styles.viewModeButtonActive : '',
          ]
            .filter(Boolean)
            .join(' ')}
          onClick={() => setLayoutMode('table')}
          title={t('accounts.view_mode_table')}
          aria-label={t('accounts.view_mode_table')}
          aria-pressed={effectiveLayoutMode === 'table'}
        >
          {t('accounts.view_mode_table')}
        </button>
        <button
          type="button"
          className={[
            styles.viewModeButton,
            effectiveLayoutMode === 'grid' ? styles.viewModeButtonActive : '',
          ]
            .filter(Boolean)
            .join(' ')}
          onClick={() => setLayoutMode('grid')}
          title={t('accounts.view_mode_grid')}
          aria-label={t('accounts.view_mode_grid')}
          aria-pressed={effectiveLayoutMode === 'grid'}
        >
          {t('accounts.view_mode_grid')}
        </button>
      </div>
    );
  };

  const renderToolbar = () => (
    <>
      <AccountProviderTabs
        rows={rows}
        value={providerFilter}
        onChange={setProviderFilter}
        resolvedTheme={resolvedTheme}
      />
      <section className={styles.toolbar}>
        <div className={styles.searchField}>
          <Input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={t('accounts.search_placeholder')}
            rightElement={<IconSearch size={16} />}
            aria-label={t('accounts.search_label')}
            className={styles.toolbarSearchInput}
          />
        </div>
        <div className={styles.mobileToolbarActions}>
          <Button
            variant="secondary"
            size="sm"
            className={styles.mobileFilterButton}
            onClick={() => {
              setIsMobileFiltersOpen(true);
              setIsAccountSortDropdownOpen(false);
            }}
            aria-label={t('accounts.mobile_filters_button')}
          >
            <IconSlidersHorizontal size={15} />
            {t('accounts.mobile_filters_button')}
            {activeMobileFilterCount > 0 ? (
              <span className={styles.mobileFilterCount}>{activeMobileFilterCount}</span>
            ) : null}
          </Button>
          <span className={styles.mobileFilterSummary} title={mobileFilterSummary}>
            {mobileFilterSummary}
          </span>
        </div>
        {renderAccountFilterFields()}
        <div className={styles.toolbarRightActions}>
          {renderAccountSortControls()}
        </div>
      </section>
    </>
  );

  const renderAccountDisplayToggle = () => (
    <Button
      variant="secondary"
      size="sm"
      className={[
        styles.accountDisplayButton,
        accountDisplayMode === 'full' ? styles.accountDisplayButtonActive : '',
      ]
        .filter(Boolean)
        .join(' ')}
      onClick={() => setAccountDisplayMode((mode) => (mode === 'masked' ? 'full' : 'masked'))}
      title={accountDisplayHint}
      aria-label={accountDisplayHint}
    >
      <AccountDisplayIcon size={15} />
      {t(
        accountDisplayMode === 'masked'
          ? 'accounts.account_display_masked'
          : 'accounts.account_display_full'
      )}
    </Button>
  );

  const renderMobileFilterPanel = () => {
    if (!isMobileFiltersOpen || typeof document === 'undefined') return null;

    return createPortal(
      <div className={styles.mobileFilterLayer}>
        <button
          type="button"
          className={styles.mobileFilterBackdrop}
          aria-label={t('common.close')}
          onClick={closeMobileFilters}
        />
        <section
          className={styles.mobileFilterPanel}
          role="dialog"
          aria-modal="true"
          aria-labelledby="accounts-mobile-filter-title"
        >
          <header className={styles.mobileFilterHeader}>
            <div>
              <h2 id="accounts-mobile-filter-title">{t('accounts.mobile_filters_title')}</h2>
              <span>{mobileFilterSummary}</span>
            </div>
            <Button
              variant="ghost"
              size="sm"
              iconOnly
              onClick={closeMobileFilters}
              aria-label={t('common.close')}
            >
              <IconX size={17} />
            </Button>
          </header>
          <div className={styles.mobileFilterBody}>
            <div className={styles.mobileFilterDisplayMode}>
              {renderAccountDisplayToggle()}
              {renderViewModeSwitcher()}
            </div>
            {renderAccountFilterFields()}
            <div className={styles.mobileSortField}>{renderAccountSortControls()}</div>
          </div>
          <footer className={styles.mobileFilterFooter}>
            <Button variant="secondary" size="sm" onClick={resetAccountFilters}>
              {t('common.reset')}
            </Button>
            <Button variant="primary" size="sm" onClick={closeMobileFilters}>
              {t('common.confirm')}
            </Button>
          </footer>
        </section>
      </div>,
      document.body
    );
  };

  const renderBatchBar = () => {
    const hasSelection = selectionCount > 0;
    const refreshTargets = hasSelection ? selectedRows : pageRows;
    const hasRefreshableTargets = refreshTargets.some(
      (row) => !row.runtimeOnly && isQuotaRefreshSupportedProvider(row.provider)
    );
    const showSelectionControls = isSelectionMode || hasSelection;

    return (
      <section
        className={[
          styles.batchBar,
          hasSelection || isSelectionMode ? styles.batchBarActive : styles.batchBarIdle,
        ]
          .filter(Boolean)
          .join(' ')}
      >
        <div className={styles.batchSummary}>
          <span>
            {t('accounts.selected_count', {
              count: selectionCount,
            })}
          </span>
          <small>
            {isSelectionMode || hasSelection
              ? t('accounts.selection_mode_hint')
              : t('accounts.batch_hint')}
          </small>
        </div>
        <div className={styles.batchActions}>
          {!isSelectionMode && !hasSelection ? (
            <Button
              variant="secondary"
              size="sm"
              className={styles.selectionModeButton}
              onClick={() => setIsSelectionMode(true)}
              aria-pressed={isSelectionMode}
            >
              <IconCheck size={15} />
              {t('accounts.selection_mode_enter')}
            </Button>
          ) : null}
          {showSelectionControls ? renderSelectionControls() : null}
          <div className={styles.batchDisplayToggle}>{renderAccountDisplayToggle()}</div>
          {!hasSelection && !isSelectionMode ? (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => refreshQuotaRows(refreshTargets)}
              disabled={disableControls || quotaRefreshing || !hasRefreshableTargets}
              loading={quotaRefreshing}
              title={t('accounts.refresh_quota')}
            >
              {!quotaRefreshing ? <IconRefreshCw size={15} /> : null}
              {t('accounts.refresh_quota')}
            </Button>
          ) : null}
          {renderViewModeSwitcher()}
        </div>
      </section>
    );
  };

  const renderFloatingBatchActions = () => {
    if (selectionCount === 0) return null;
    const selectedProviderSummary = Array.from(
      selectedRows.reduce((summary, row) => {
        summary.set(row.provider, (summary.get(row.provider) ?? 0) + 1);
        return summary;
      }, new Map<string, number>())
    )
      .sort((left, right) => right[1] - left[1])
      .map(([provider, count]) => `${getProviderLabel(provider, t)} × ${count}`)
      .join(', ');
    const deletePreviewNames = selectedFileNames.slice(0, 6);
    const moreItems: DropdownMenuItem[] = [
      {
        key: 'download',
        label: t('auth_files.batch_download'),
        icon: <IconDownload size={15} />,
        onClick: () => void batchDownload(selectedFileNames),
        disabled: disableControls || selectedFileNames.length === 0,
      },
      {
        key: 'websockets-enable',
        label: t('auth_files.batch_websockets_enable'),
        icon: <IconSettings size={15} />,
        onClick: () => void patchWebsocketsRows(selectedRows, true),
        disabled: disableControls || selectedCodexRows.length === 0 || batchFieldsUpdating,
      },
      {
        key: 'websockets-disable',
        label: t('auth_files.batch_websockets_disable'),
        icon: <IconSettings size={15} />,
        onClick: () => void patchWebsocketsRows(selectedRows, false),
        disabled: disableControls || selectedCodexRows.length === 0 || batchFieldsUpdating,
      },
      { key: 'batch-more-divider', type: 'divider' },
      {
        key: 'restore-default',
        label: t('accounts.restore_default_priority'),
        icon: <IconRefreshCw size={15} />,
        onClick: () => {
          void patchPriorityRows(selectedRows, 0).then(() => setIsSelectionMode(false));
        },
        disabled: disableControls || batchFieldsUpdating,
      },
      { key: 'danger-divider', type: 'divider' },
      {
        key: 'delete',
        label: t('common.delete'),
        icon: <IconTrash2 size={15} />,
        onClick: () => {
          if (selectedHasPartialSharedAuthFile) return;
          batchDelete(selectedTargetFiles, {
            title: t('auth_files.batch_delete_title'),
            confirmText: t('common.delete'),
            message: (
              <AccountsBatchDeletePreview
                summary={t('accounts.batch_delete_preview_summary', {
                  rows: selectionCount,
                  files: selectedFileNames.length,
                })}
                warning={t('accounts.batch_delete_preview_file_scope')}
                providers={
                  selectedProviderSummary
                    ? t('accounts.batch_delete_preview_providers', {
                        providers: selectedProviderSummary,
                      })
                    : undefined
                }
                fileNames={deletePreviewNames.map(getDisplayFileName)}
                moreLabel={
                  selectedFileNames.length > deletePreviewNames.length
                    ? t('accounts.batch_delete_preview_more', {
                        count: selectedFileNames.length - deletePreviewNames.length,
                      })
                    : undefined
                }
              />
            ),
          });
        },
        disabled:
          disableControls || selectedFileNames.length === 0 || selectedHasPartialSharedAuthFile,
        tone: 'danger',
      },
    ];

    const content = (
      <div className={styles.floatingBatchActionContainer}>
        <div className={styles.floatingBatchActionBar}>
          <div className={styles.floatingBatchActionLeft}>
            <span className={styles.batchSelectionText}>
              {t('accounts.selected_count', {
                count: selectionCount,
              })}
            </span>
          </div>
          <div className={styles.floatingBatchActionRight}>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => refreshQuotaRows(selectedRows)}
              disabled={
                disableControls ||
                quotaRefreshing ||
                !selectedRows.some(
                  (row) => !row.runtimeOnly && isQuotaRefreshSupportedProvider(row.provider)
                )
              }
              loading={quotaRefreshing}
              title={t('accounts.refresh_quota')}
            >
              {!quotaRefreshing ? <IconRefreshCw size={15} /> : null}
              {t('accounts.refresh_quota')}
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => handleBatchStatus(true)}
              disabled={disableControls || statusUpdating}
              title={t('accounts.enable')}
            >
              <IconCheck size={15} />
              {t('accounts.enable')}
            </Button>
            <Button
              variant="danger"
              size="sm"
              onClick={() => handleBatchStatus(false)}
              disabled={disableControls || statusUpdating}
              title={t('accounts.disable')}
            >
              <IconX size={15} />
              {t('accounts.disable')}
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={disableControls || selectedRows.length === 0 || batchFieldsUpdating}
              onClick={() => {
                setBatchPriorityValue('');
                setBatchPriorityOpen(true);
              }}
              title={t('accounts.set_priority')}
            >
              {t('accounts.set_priority')}
            </Button>
            <DropdownMenu
              items={moreItems}
              ariaLabel={t('accounts.batch_more')}
              triggerLabel={t('accounts.batch_more')}
              triggerIcon={<IconMoreVertical size={16} />}
              triggerClassName={styles.floatingBatchMore}
            />
          </div>
        </div>
      </div>
    );

    return typeof document === 'undefined' ? content : createPortal(content, document.body);
  };

  const renderRowActions = (
    row: AccountRow,
    needsReauth = false,
    hideSideActions = false,
    isGridCard = false
  ) => {
    const reauthButton = needsReauth ? (
      <Button
        variant="secondary"
        size="sm"
        iconOnly
        className={`${styles.accountIconButton} ${styles.accountIconButtonRefresh}`}
        onClick={() => handleReauthAccount(row.raw)}
        disabled={disableControls || row.runtimeOnly}
        title={t('accounts.recommend_action_reauth')}
        aria-label={t('accounts.recommend_action_reauth')}
      >
        <IconShield size={15} />
      </Button>
    ) : null;

    const getAccountManualQuotaRefreshMode = (
      targetRow: AccountRow
    ): AccountQuotaRefreshMode =>
      targetRow.provider === CODEX_CONFIG.type ? 'detail' : 'summary';

    const refreshButton =
      !row.runtimeOnly && isQuotaRefreshSupportedProvider(row.provider) ? (
        <Button
          variant="secondary"
          size="sm"
          iconOnly
          className={`${styles.accountIconButton} ${styles.accountIconButtonRefresh}`}
          onClick={() => void refreshAccountQuota(row, getAccountManualQuotaRefreshMode(row))}
          disabled={
            disableControls || quotaRefreshing || isManualQuotaRefreshing(row) || row.runtimeOnly
          }
          loading={isManualQuotaRefreshing(row)}
          title={t('accounts.refresh_quota')}
          aria-label={t('accounts.refresh_quota')}
        >
          {!isManualQuotaRefreshing(row) ? <IconRefreshCw size={15} /> : null}
        </Button>
      ) : null;

    const settingsButton = (
      <Button
        variant="secondary"
        size="sm"
        iconOnly
        className={`${styles.accountIconButton} ${styles.accountIconButtonSettings}`}
        onClick={() => void openAccountDetail(row, 'config')}
        disabled={row.runtimeOnly}
        title={t('accounts.detail_tab_config')}
        aria-label={t('accounts.detail_tab_config')}
      >
        <IconSettings size={15} />
      </Button>
    );

    const modelsButton = (
      <Button
        variant="secondary"
        size="sm"
        iconOnly
        className={`${styles.accountIconButton} ${styles.accountIconButtonModels}`}
        onClick={() => void openAccountDetail(row, 'models')}
        disabled={row.runtimeOnly && row.provider !== 'aistudio'}
        title={t('auth_files.models_button')}
        aria-label={t('auth_files.models_button')}
      >
        <IconModelCluster size={15} />
      </Button>
    );

    const downloadButton = (
      <Button
        variant="secondary"
        size="sm"
        iconOnly
        className={`${styles.accountIconButton} ${styles.accountIconButtonDownload}`}
        onClick={() => void handleDownload(row.fileName)}
        disabled={row.runtimeOnly}
        title={t('auth_files.download_button')}
        aria-label={t('auth_files.download_button')}
      >
        <IconDownload size={15} />
      </Button>
    );

    const deleteButton = (
      <Button
        variant="danger"
        size="sm"
        iconOnly
        className={`${styles.accountIconButton} ${styles.accountIconButtonDelete}`}
        onClick={() => void handleAccountDelete(row.raw)}
        disabled={disableControls || row.runtimeOnly || deleting === row.fileName}
        title={t('auth_files.delete_button')}
        aria-label={t('auth_files.delete_button')}
      >
        {deleting === row.fileName ? <LoadingSpinner size={14} /> : <IconTrash2 size={15} />}
      </Button>
    );

    const detailButton = (
      <Button
        variant="ghost"
        size="xs"
        className={styles.rowDetailButton}
        onClick={() => void openAccountDetail(row)}
        title={t('accounts.open_detail', { name: row.fileName })}
        aria-label={t('accounts.open_detail', { name: row.fileName })}
      >
        {t('accounts.open_detail_short')}
      </Button>
    );

    if (isGridCard) {
      return (
        <div className={styles.accountGridCardActions} onClick={(event) => event.stopPropagation()}>
          <div className={styles.accountGridCardSecondaryActions}>
            {reauthButton}
            {deleteButton}
            {downloadButton}
          </div>
          <div className={styles.accountGridCardPrimaryActions}>
            {refreshButton}
            {modelsButton}
            {settingsButton}
            {detailButton}
          </div>
        </div>
      );
    }

    return (
      <div className={styles.rowActions} onClick={(event) => event.stopPropagation()}>
        <div className={styles.accountQuickActionsGrid}>
          {reauthButton}
          {refreshButton}
          {settingsButton}
          {modelsButton}
          {downloadButton}
          {deleteButton}
        </div>
        {!hideSideActions ? (
          <>
            <span className={styles.accountActionsDivider} aria-hidden="true" />
            <div className={styles.accountSideActions}>
              <div className={styles.accountStatusSwitch}>
                <ToggleSwitch
                  checked={!row.disabled}
                  onChange={(enabled) => void handleBatchStatus(enabled, [row])}
                  disabled={disableControls || statusUpdating || row.runtimeOnly}
                  ariaLabel={t('auth_files.status_toggle_label')}
                />
              </div>
              {detailButton}
            </div>
          </>
        ) : null}
      </div>
    );
  };

  const renderPagination = () => (
    <div className={styles.accountsPagination}>
      <PaginationControls
        count={filteredRows.length}
        currentPage={currentPage}
        totalPages={totalPages}
        startItem={paginationStartItem}
        endItem={paginationEndItem}
        pageSize={pageSize}
        pageSizeOptions={PAGE_SIZE_OPTIONS.map((option) => Number(option.value))}
        onPageChange={setPage}
        onPageSizeChange={(nextPageSize) => {
          setPageSize(nextPageSize);
          setPage(1);
        }}
        t={t}
      />
    </div>
  );

  const renderAccountEmptyState = () => (
    <EmptyState
      title={t('accounts.empty_title')}
      description={t('accounts.empty_desc')}
      action={
        <Button variant="secondary" onClick={() => void refreshAccountsWorkspace()}>
          {t('common.refresh')}
        </Button>
      }
    />
  );

  const renderSingleQuotaWindowCard = (
    row: AccountRow,
    window: AccountQuotaDisplayWindow,
    windowIndex: number,
    codexResetCreditsCount: number | null,
    hasCodexResetCredits: boolean,
    quotaLifecycleBarOverride: AccountQuotaLifecycleBarOverride,
    extraMeta?: React.ReactNode
  ) => {
    const windowRemaining = window.remainingPercent;
    const windowWidth = Math.max(0, Math.min(100, windowRemaining ?? 0));
    const resetLabel = window.resetLabel && window.resetLabel !== '-' ? window.resetLabel : '';
    const resetDisplayLabel = formatQuotaResetDisplay(window.resetAtMs, resetLabel, i18n.language);
    const relativeReset = formatQuotaResetRelative(window.resetAtMs, resetLabel, i18n.language);
    const readableLabel = getQuotaWindowReadableLabel(window, t);
    const barClass = getFallbackWindowBarClass(quotaLifecycleBarOverride, windowRemaining);
    const windowUsageData = resolveAccountQuotaWindowUsageAndForecast(
      row,
      window,
      matchingListWindowUsageByKey
    );
    const hasActual =
      windowUsageData.hasTrustedCurrentActual &&
      windowUsageData.currentCost !== null &&
      windowUsageData.currentTokens !== null;
    const hasForecast =
      windowUsageData.forecastCost !== null &&
      windowUsageData.forecastTokens !== null;
    const percentText = windowRemaining !== null ? formatPercent(windowRemaining) : '-';
    const remainingParts = formatQuotaRemainingPercentParts(percentText, i18n.language);
    const remainingText = formatQuotaRemainingPercentDisplay(percentText, i18n.language);
    const cardTitle = [
      `${readableLabel}: ${remainingText}${relativeReset ? ` | ${relativeReset}` : ''}`,
      hasActual
        ? `${t('accounts.quota_used_short')} ${formatCompactUsd(
            windowUsageData.currentCost!
          )} (${formatCompactNumber(windowUsageData.currentTokens!)} ${t('accounts.history_tokens', { defaultValue: 'tokens' })})`
        : '',
      hasForecast
        ? `${t('accounts.quota_forecast_short')} ${formatCompactUsd(
            windowUsageData.forecastCost!
          )} (${formatCompactNumber(windowUsageData.forecastTokens!)} ${t('accounts.history_tokens', { defaultValue: 'tokens' })})`
        : '',
      resetDisplayLabel && resetDisplayLabel !== '-'
        ? `${t('accounts.col_reset')}: ${resetDisplayLabel}`
        : '',
    ]
      .filter(Boolean)
      .join('. ');

    return (
      <span
        key={window.key}
        className={styles.quotaWindowCard}
        data-account-quota-window={window.key}
        title={cardTitle}
      >
        <span className={styles.quotaWindowHeader}>
          <span className={styles.quotaWindowLabel} title={readableLabel}>
            {readableLabel}
          </span>
          <span className={styles.quotaWindowMeta}>
            {hasCodexResetCredits && windowIndex === 0 ? (
              <>
                <span
                  className={styles.quotaWindowResetCredits}
                  data-account-reset-credits={row.selectionKey}
                >
                  <span
                    className={styles.quotaWindowResetCreditsIcon}
                    aria-hidden="true"
                  >
                    <IconRotateCcw size={11} strokeWidth={2.4} />
                  </span>
                  <strong className={styles.quotaWindowResetCreditsCount}>
                    {codexResetCreditsCount}
                  </strong>
                </span>
                <span className={styles.quotaWindowSep} aria-hidden="true" />
              </>
            ) : null}
            <strong className={styles.quotaWindowPercent}>
              {remainingParts ? (
                <>
                  <span className={styles.quotaWindowPercentPrefix}>
                    {remainingParts.prefix}
                  </span>
                  <span className={styles.quotaWindowPercentValue}>
                    {remainingParts.percent}
                  </span>
                </>
              ) : (
                percentText
              )}
            </strong>
            {extraMeta}
          </span>
        </span>
        <span className={styles.quotaTrack} aria-hidden="true">
          <span
            className={`${styles.quotaBar} ${barClass}`}
            style={{ width: `${windowWidth}%` }}
          />
        </span>
        <span className={styles.quotaWindowUsageLine}>
          {hasActual ? (
            <span
              className={styles.quotaUsageGroup}
              title={`${t('accounts.quota_used_short')}: ${formatCompactUsd(
                windowUsageData.currentCost!
              )} (${formatCompactNumber(windowUsageData.currentTokens!)} tokens)`}
            >
              <span
                className={styles.quotaUsageIcon}
                aria-label={t('accounts.quota_used_short')}
              >
                <IconChartLine size={10} />
              </span>
              <span className={styles.quotaWindowCost}>
                {formatCompactUsd(windowUsageData.currentCost!)}
              </span>
              <span className={styles.quotaWindowSlash} aria-hidden="true">
                /
              </span>
              <span className={styles.quotaWindowTokenCompact}>
                {formatCompactNumber(windowUsageData.currentTokens!)}
              </span>
            </span>
          ) : (
            <span className={styles.quotaSlotEmpty} aria-hidden="true" />
          )}
          {hasForecast ? (
            <span
              className={styles.quotaForecastGroup}
              title={`${t('accounts.quota_forecast_short')}: ${formatCompactUsd(
                windowUsageData.forecastCost!
              )} (${formatCompactNumber(windowUsageData.forecastTokens!)} tokens)`}
            >
              <span
                className={styles.quotaForecastIcon}
                aria-label={t('accounts.quota_forecast_short')}
              >
                <IconTrendingUp size={10} />
              </span>
              <span className={styles.quotaWindowCostPredicted}>
                {formatCompactUsd(windowUsageData.forecastCost!)}
              </span>
              <span className={styles.quotaWindowSlash} aria-hidden="true">
                /
              </span>
              <span className={styles.quotaWindowTokenPredictedCompact}>
                {formatCompactNumber(windowUsageData.forecastTokens!)}
              </span>
            </span>
          ) : (
            <span className={styles.quotaSlotEmpty} aria-hidden="true" />
          )}
          {relativeReset ? (
            <span
              className={styles.quotaWindowResetTime}
              title={
                resetDisplayLabel && resetDisplayLabel !== '-'
                  ? `${t('accounts.col_reset')}: ${resetDisplayLabel}`
                  : undefined
              }
            >
              {relativeReset}
            </span>
          ) : null}
        </span>
      </span>
    );
  };

  const resolveAccountRowContext = (row: AccountRow) => {
    const recommendation = recommendationBySelectionKey.get(row.selectionKey) ?? null;
    const accountHistory = verifiedAccountHistoryByRowKey.get(row.selectionKey) ?? null;
    const quotaWindows =
      quotaDisplayWindowsByRowKey.get(row.selectionKey) ?? buildQuotaDisplayWindows(row);
    const quotaLifecycleBarOverride = getAccountQuotaLifecycleBarOverride(row.quota.status);
    const mainListWindows = selectAccountQuotaMainListWindows(
      row,
      quotaWindows,
      getMainListQuotaWindowLimit(effectiveLayoutMode, row)
    );
    const quotaCooldown = quotaCooldownsByRowKey.get(row.selectionKey)?.[0] ?? null;
    const codexStatus = codexStatusBySelectionKey.get(row.selectionKey) ?? null;
    const item = buildAccountListItem(row, {
      t,
      recommendation,
      quotaCooldown,
      codexStatus,
      quotaWindows,
      requestEvidence: requestEvidenceBySelectionKey.get(row.selectionKey),
    });
    const displayCodexQuota =
      row.provider === CODEX_CONFIG.type ? getDisplayCodexQuota(row.raw) : undefined;
    const subscriptionPresentation = buildAccountSubscriptionPresentation({
      row,
      codexQuota: resolveAccountListSubscriptionQuota({
        provider: row.provider,
        displayCodexQuota,
      }),
    });
    const codexQuotaState =
      row.provider === CODEX_CONFIG.type
        ? getDisplayCodexResetEvidenceQuota(row)
        : undefined;
    const codexResetCreditsCount =
      codexQuotaState?.rateLimitResetCreditsAvailableCount ??
      codexQuotaState?.rateLimitResetCredits?.length ??
      null;
    const hasCodexResetCredits =
      row.provider === CODEX_CONFIG.type &&
      codexResetCreditsCount !== null &&
      codexResetCreditsCount > 0;
    const providerIcon = getAuthFileIcon(row.provider, resolvedTheme);
    const quotaEmptyLabel =
      quotaWindows.length > 0
        ? t('accounts.quota_details_only')
        : t('accounts.quota_source_none');
    const quotaWindowTitle =
      mainListWindows
        .map((window) => {
          const label = getQuotaWindowReadableLabel(window, t);
          return `${label}: ${formatPercent(window.remainingPercent)}`;
        })
        .join('\n') || quotaEmptyLabel;
    const healthTitle = t(
      item.health.tooltipKey,
      formatQuotaResetTooltipParams(
        item.health.tooltipParams,
        item.health.resetAtMs,
        i18n.language,
        item.health.cooldown?.recoverAtMs
      )
    );
    const accountHistoryError = accountHistoryErrorsByRowKey.get(row.selectionKey) ?? '';
    const requestEvidence = resolveAccountRequestHealthEvidence(
      requestEvidenceBySelectionKey.get(row.selectionKey)
    );
    const overviewRecentStatus = buildOverviewRecentStatus(
      row,
      null,
      requestEvidence
    );
    const recentStatusData = statusBarDataFromRecentRequests(overviewRecentStatus.recentRequests);
    const hasRecentRequests = recentStatusData.totalSuccess + recentStatusData.totalFailure > 0;

    return {
      recommendation,
      accountHistory,
      quotaWindows,
      quotaLifecycleBarOverride,
      mainListWindows,
      quotaCooldown,
      codexStatus,
      item,
      codexQuotaState,
      subscriptionPresentation,
      codexResetCreditsCount,
      hasCodexResetCredits,
      providerIcon,
      quotaEmptyLabel,
      quotaWindowTitle,
      healthTitle,
      accountHistoryError,
      overviewRecentStatus,
      recentStatusData,
      hasRecentRequests,
    };
  };

  const renderAccountHistory = (
    row: AccountRow,
    ctx: ReturnType<typeof resolveAccountRowContext>,
    card = false
  ) => {
    const { accountHistory, accountHistoryError } = ctx;
    const matched = accountHistory?.matched === true;
    const recentRequestCount = row.usage.success + row.usage.failure;
    const title = getAccountHistoryTitle(
      t,
      accountHistory,
      accountHistoryLoading,
      accountHistoryError,
      i18n.language
    );
    const footnote = accountHistoryError
      ? recentRequestCount > 0
        ? t('accounts.history_recent_fallback')
        : t('accounts.history_unavailable')
      : accountHistoryLoading && !accountHistory
        ? t('accounts.history_loading')
        : accountHistory?.sync_status === 'pending'
          ? t('accounts.history_syncing')
          : null;
    const requests = matched
      ? accountHistory.total_requests
      : recentRequestCount > 0
        ? recentRequestCount
        : null;
    const metrics = [
      {
        key: 'requests',
        icon: <IconSend size={13} />,
        className: styles.accountHistoryMetricRequests,
        value: requests !== null ? formatCompactNumber(requests) : '-',
        exact: requests !== null ? formatHistoryNumber(requests, i18n.language) : '-',
      },
      {
        key: 'tokens',
        icon: <IconBinary size={13} />,
        className: styles.accountHistoryMetricTokens,
        value: matched ? formatCompactNumber(accountHistory.total_tokens) : '-',
        exact: matched ? formatHistoryNumber(accountHistory.total_tokens, i18n.language) : '-',
      },
      {
        key: 'cost',
        icon: <IconDollarSign size={13} />,
        className: styles.accountHistoryMetricCost,
        value:
          matched && accountHistory.total_cost !== null
            ? formatCompactUsd(accountHistory.total_cost)
            : '-',
        exact:
          matched && accountHistory.total_cost !== null ? formatUsd(accountHistory.total_cost) : '-',
      },
      {
        key: 'success',
        icon: <IconCheck size={13} />,
        className: styles.accountHistoryMetricSuccess,
        value: matched
          ? formatHistorySuccessRate(accountHistory.success_rate)
          : formatPercent(row.usage.successRate, 1),
        exact: matched
          ? formatHistorySuccessRate(accountHistory.success_rate, 2)
          : formatPercent(row.usage.successRate, 2),
      },
    ];

    return renderAccountDetailTrigger({
      isSelectionMode,
      className: card ? styles.accountGridCardHistory : styles.accountCardEvidence,
      title,
      ariaLabel: `${t('accounts.list_header_historical_usage')}: ${title}. ${t(
        'accounts.open_detail',
        { name: row.fileName }
      )}: ${t('accounts.detail_tab_quota')}`,
      kind: 'history',
      onOpen: () => void openAccountDetail(row, 'quota'),
      children: (
        <>
          {card ? (
            <span className={styles.accountGridCardHistoryTitle}>
              {t('accounts.list_header_historical_usage')}
            </span>
          ) : null}
          <span className={styles.accountHistoryGrid}>
            {metrics.map((metric) => (
              <span
                key={metric.key}
                className={`${styles.accountHistoryMetric} ${metric.className}`}
                aria-label={`${t(`accounts.history_${metric.key}`)}: ${metric.exact}`}
              >
                <span className={styles.accountHistoryIcon} aria-hidden="true">{metric.icon}</span>
                {card ? (
                  <span className={styles.accountHistoryMetricLabel}>
                    {t(`accounts.history_${metric.key}`)}
                  </span>
                ) : null}
                <strong>{metric.value}</strong>
              </span>
            ))}
          </span>
          {footnote ? <span className={styles.accountHistoryFootnote}>{footnote}</span> : null}
        </>
      ),
    });
  };

  const renderAccountCards = (rowsToRender = pageRows, paged = true) => (
    <section className={styles.tablePanel}>
      {paged ? renderBatchBar() : null}
      {rowsToRender.length > 0 ? (
        effectiveLayoutMode === 'grid' ? (
          <div className={styles.accountGridList}>
            {rowsToRender.map((row) => {
              const ctx = resolveAccountRowContext(row);
              const quotaWindowGroups = getCardQuotaWindowGroups(row, ctx.mainListWindows);
              return (
                <article
                  key={row.selectionKey}
                  data-account-card={row.selectionKey}
                  aria-selected={selectedFiles.has(row.selectionKey)}
                  className={[
                    styles.accountGridCard,
                    row.disabled ? styles.accountGridCardDisabled : '',
                    selectedRowKey === row.selectionKey ? styles.accountCardSelected : '',
                    selectedFiles.has(row.selectionKey) ? styles.accountCardBulkSelected : '',
                    isSelectionMode ? styles.accountCardSelectionMode : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                  onClick={
                    isSelectionMode
                      ? () => handleAccountCardClick(row)
                      : () => void openAccountDetail(row, 'overview')
                  }
                >
                  <div className={styles.accountGridCardHeader}>
                    <div className={styles.accountGridCardIdentity}>
                      {isSelectionMode ? (
                        <div
                          className={styles.accountGridCardCheckbox}
                          onClick={(e) => e.stopPropagation()}
                        >
                          <input
                            type="checkbox"
                            checked={selectedFiles.has(row.selectionKey)}
                            disabled={row.runtimeOnly}
                            onChange={() => toggleSelect(row.selectionKey)}
                            aria-label={t('accounts.select_account', { name: row.accountLabel })}
                          />
                        </div>
                      ) : null}
                      <div className={styles.accountProviderLogo} aria-hidden="true">
                        {ctx.providerIcon ? (
                          <img src={ctx.providerIcon} alt="" />
                        ) : (
                          <IconKey size={20} className={styles.accountProviderFallback} />
                        )}
                      </div>
                      <div className={styles.accountIdentityText}>
                        <div className={styles.accountIdentityCopyLine}>
                          <button
                            type="button"
                            className={styles.accountIdentityCopyTarget}
                            title={row.accountLabel}
                            aria-label={`${t('common.copy')} ${row.accountLabel}`}
                            onClick={(event) =>
                              void handleCopyIdentityText(
                                event,
                                row.accountLabel,
                                `${row.selectionKey}:account`
                              )
                            }
                          >
                            <strong className={styles.accountIdentityTitle}>
                              {getDisplayAccount(row)}
                            </strong>
                          </button>
                          {renderPinButton(row)}
                          {copiedIdentityKey === `${row.selectionKey}:account` ? (
                            <span className={styles.accountIdentityCopyHint}>
                              {t('accounts.copy_feedback_copied')}
                            </span>
                          ) : null}
                        </div>
                        <div className={styles.accountIdentityCopyLine}>
                          <button
                            type="button"
                            className={styles.accountIdentityCopyTarget}
                            title={row.fileName}
                            aria-label={`${t('common.copy')} ${row.fileName}`}
                            onClick={(event) =>
                              void handleCopyIdentityText(
                                event,
                                row.fileName,
                                `${row.selectionKey}:file`
                              )
                            }
                          >
                            <span className={styles.accountCardFile}>
                              {getDisplayFileName(row.fileName)}
                            </span>
                          </button>
                          {copiedIdentityKey === `${row.selectionKey}:file` ? (
                            <span className={styles.accountIdentityCopyHint}>
                              {t('accounts.copy_feedback_copied')}
                            </span>
                          ) : null}
                        </div>
                      </div>
                    </div>

                    <div
                      className={styles.accountGridCardHeaderRight}
                      onClick={(e) => e.stopPropagation()}
                    >
                      <span
                        className={`${styles.badge} ${getHealthStatusClass(ctx.item.health.status)}`}
                        title={ctx.healthTitle}
                      >
                        {t(ctx.item.health.labelKey)}
                      </span>
                      <ToggleSwitch
                        checked={!row.disabled}
                        onChange={(enabled) => void handleBatchStatus(enabled, [row])}
                        disabled={disableControls || statusUpdating || row.runtimeOnly}
                        ariaLabel={t('auth_files.status_toggle_label')}
                      />
                    </div>
                  </div>

                  <div className={styles.accountGridCardMetaSection}>
                    <div className={styles.accountGridCardMetaRow}>
                      <div className={styles.accountGridCardMetaBadges}>
                      {(() => {
                        const remainingDays = ctx.subscriptionPresentation.remainingDays;
                        const remainingDaysClass =
                          remainingDays !== null
                            ? remainingDays <= 3
                              ? styles.accountPlanBadgeDaysDanger
                              : remainingDays <= 7
                                ? styles.accountPlanBadgeDaysWarning
                                : styles.accountPlanBadgeDaysNormal
                            : '';
                        return ctx.subscriptionPresentation.planPresentation?.shortLabel &&
                          ctx.subscriptionPresentation.planPresentation.shortLabel !== '-' ? (
                          <span
                            className={styles.accountPlanBadge}
                            title={ctx.subscriptionPresentation.planPresentation?.fullLabel}
                          >
                            {ctx.subscriptionPresentation.planPresentation.shortLabel}
                            {remainingDays !== null ? (
                              <span className={styles.accountPlanBadgeSep}>
                                ·{' '}
                                <span className={remainingDaysClass}>
                                  {t('accounts.list_plan_remaining_days', {
                                    days: remainingDays,
                                    defaultValue: `${remainingDays} 天`,
                                  })}
                                </span>
                              </span>
                            ) : null}
                          </span>
                        ) : remainingDays !== null ? (
                          <span
                            className={`${styles.accountPlanBadge} ${remainingDaysClass}`}
                            title={t('accounts.list_plan_remaining_days_tooltip', {
                              days: remainingDays,
                              defaultValue: `剩余 ${remainingDays} 天`,
                            })}
                          >
                            {t('accounts.list_plan_remaining_days', {
                              days: remainingDays,
                              defaultValue: `${remainingDays} 天`,
                            })}
                          </span>
                        ) : null;
                      })()}
                      {ctx.hasCodexResetCredits && ctx.codexResetCreditsCount !== null ? (
                        <span
                          role="button"
                          tabIndex={0}
                          className={styles.accountResetCreditsButton}
                          data-account-reset-credits={row.selectionKey}
                          data-detail-anchor="reset-records"
                          onClick={(e) => {
                            e.stopPropagation();
                            e.preventDefault();
                            void openAccountDetail(row, 'quota', 'reset-records');
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.stopPropagation();
                              e.preventDefault();
                              void openAccountDetail(row, 'quota', 'reset-records');
                            }
                          }}
                          aria-label={`${t('accounts.detail_quota_reset_records', {
                            defaultValue: '重置记录',
                          })}: ${ctx.codexResetCreditsCount}`}
                        >
                          <span
                            className={styles.accountResetCreditsIcon}
                            aria-hidden="true"
                          >
                            <IconRotateCcw size={11} strokeWidth={2.4} />
                          </span>
                          <strong className={styles.accountResetCreditsCount}>
                            {ctx.codexResetCreditsCount}
                          </strong>
                          <span className={styles.accountResetCreditsLabel}>
                            {t('accounts.quota_reset_credits_unit', {
                              defaultValue: '次重置',
                            })}
                          </span>
                        </span>
                      ) : null}
                      {editingPriorityState?.rowKey === row.selectionKey ? (
                        <input
                          ref={inlinePriorityInputRef}
                          type="text"
                          inputMode="numeric"
                          pattern="[0-9\-]*"
                          data-account-priority-input={row.selectionKey}
                          className={styles.accountPriorityInput}
                          value={editingPriorityState.value}
                          aria-label={t('accounts.priority_edit', { defaultValue: '编辑优先级' })}
                          disabled={inlinePrioritySaving}
                          onClick={(e) => e.stopPropagation()}
                          onDoubleClick={(e) => e.stopPropagation()}
                          onChange={(e) =>
                            setEditingPriorityState((prev) =>
                              prev ? { ...prev, value: e.target.value } : null
                            )
                          }
                          onKeyDown={(e) => {
                            e.stopPropagation();
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              e.currentTarget.blur();
                            } else if (e.key === 'Escape') {
                              e.preventDefault();
                              cancelInlinePriorityEdit();
                            }
                          }}
                          onBlur={(e) => {
                            void handleInlinePriorityBlur(row, e.currentTarget.value);
                          }}
                        />
                      ) : (
                        <button
                          type="button"
                          data-account-priority-trigger={row.selectionKey}
                          className={`${styles.accountPriorityButton} ${
                            ctx.item.identity.priorityIsNegative
                              ? styles.accountPriorityMetaDanger
                              : styles.accountPriorityMeta
                          }`}
                          title={
                            row.runtimeOnly
                              ? t('accounts.col_priority')
                              : `${t('accounts.col_priority')} ${ctx.item.identity.priority} (${t('accounts.priority_edit', { defaultValue: '编辑优先级' })})`
                          }
                          aria-label={`${t('accounts.col_priority')} ${ctx.item.identity.priority}`}
                          disabled={row.runtimeOnly}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (!row.runtimeOnly) {
                              startInlinePriorityEdit(row);
                            }
                          }}
                        >
                          {t('accounts.col_priority')} {ctx.item.identity.priority}
                        </button>
                      )}
                    </div>
                  </div>

                  {editingNoteState?.rowKey === row.selectionKey ? (
                    <div
                      className={styles.accountGridCardNoteEditRow}
                      onClick={(e) => e.stopPropagation()}
                    >
                      <IconFileText size={12} className={styles.accountGridCardNoteIcon} />
                      <input
                        ref={inlineNoteInputRef}
                        type="text"
                        data-account-note-input={row.selectionKey}
                        className={styles.accountGridCardNoteInput}
                        value={editingNoteState.value}
                        placeholder={t('accounts.note_placeholder_empty', { defaultValue: '备注' })}
                        aria-label={t('accounts.note_edit', { defaultValue: '编辑备注' })}
                        disabled={inlineNoteSaving}
                        onClick={(e) => e.stopPropagation()}
                        onDoubleClick={(e) => e.stopPropagation()}
                        onChange={(e) =>
                          setEditingNoteState((prev) =>
                            prev ? { ...prev, value: e.target.value } : null
                          )
                        }
                        onKeyDown={(e) => {
                          e.stopPropagation();
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            e.currentTarget.blur();
                          } else if (e.key === 'Escape') {
                            e.preventDefault();
                            cancelInlineNoteEdit();
                          }
                        }}
                        onBlur={(e) => {
                          void handleInlineNoteBlur(row, e.currentTarget.value);
                        }}
                      />
                    </div>
                  ) : row.runtimeOnly ? (
                    <div
                      className={`${styles.accountGridCardNoteRow} ${styles.accountGridCardNoteReadOnly} ${
                        !row.note?.trim() ? styles.accountGridCardNoteRowEmpty : ''
                      }`}
                      title={
                        row.note?.trim()
                          ? `${t('auth_files.note_label')}: ${row.note.trim()}`
                          : undefined
                      }
                    >
                      <IconFileText size={12} className={styles.accountGridCardNoteIcon} />
                      <span
                        className={`${styles.accountGridCardNoteText} ${
                          !row.note?.trim() ? styles.accountGridCardNotePlaceholder : ''
                        }`}
                      >
                        {row.note?.trim() || t('accounts.note_placeholder_empty', { defaultValue: '备注' })}
                      </span>
                    </div>
                  ) : (
                    <div
                      role="button"
                      tabIndex={0}
                      data-account-note-trigger={row.selectionKey}
                      className={`${styles.accountGridCardNoteRow} ${
                        !row.note?.trim() ? styles.accountGridCardNoteRowEmpty : ''
                      }`}
                      title={
                        row.note?.trim()
                          ? `${t('auth_files.note_label')}: ${row.note.trim()} (${t('accounts.note_edit', { defaultValue: '编辑备注' })})`
                          : `${t('accounts.note_edit', { defaultValue: '编辑备注' })}`
                      }
                      onClick={(e) => {
                        e.stopPropagation();
                        startInlineNoteEdit(row);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.stopPropagation();
                          e.preventDefault();
                          startInlineNoteEdit(row);
                        }
                      }}
                    >
                      <IconFileText size={12} className={styles.accountGridCardNoteIcon} />
                      <span
                        className={`${styles.accountGridCardNoteText} ${
                          !row.note?.trim() ? styles.accountGridCardNotePlaceholder : ''
                        }`}
                      >
                        {row.note?.trim() || t('accounts.note_placeholder_empty', { defaultValue: '备注' })}
                      </span>
                    </div>
                  )}
                </div>

                  {renderAccountHistory(row, ctx, true)}

                  <div
                    className={styles.accountGridCardRecentStatus}
                    data-account-grid-recent-status={row.selectionKey}
                    title={`${t('accounts.detail_overview_recent_status_title')} (${t('accounts.open_detail', { name: row.fileName })}: ${t('accounts.detail_overview_recent_status_title')})`}
                    role={isSelectionMode ? undefined : 'button'}
                    tabIndex={isSelectionMode ? undefined : 0}
                    onClick={
                      isSelectionMode
                        ? undefined
                        : (e) => {
                            e.stopPropagation();
                            void openAccountDetail(row, 'overview');
                          }
                    }
                    onKeyDown={
                      isSelectionMode
                        ? undefined
                        : (e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              e.stopPropagation();
                              void openAccountDetail(row, 'overview');
                            }
                          }
                    }
                  >
                    <div className={styles.accountGridCardRecentStatusHeader}>
                      <div className={styles.accountGridCardRecentStatusTitleGroup}>
                        <span className={styles.accountGridCardRecentStatusTitle}>
                          {t('accounts.detail_overview_recent_status_title')}
                        </span>
                      </div>
                      <div className={styles.accountGridCardRecentStatusMetrics}>
                        <span
                          className={styles.accountGridCardRecentStatusPillSuccess}
                          title={`${t('accounts.detail_overview_recent_status_success')}: ${ctx.overviewRecentStatus.success}`}
                        >
                          <span className={styles.metricDot} />
                          <strong>{ctx.overviewRecentStatus.success}</strong>
                        </span>
                        <span
                          className={`${styles.accountGridCardRecentStatusPillFailure} ${
                            ctx.overviewRecentStatus.failure > 0 ? styles.hasFailure : ''
                          }`}
                          title={`${t('accounts.detail_overview_recent_status_failure')}: ${ctx.overviewRecentStatus.failure}`}
                        >
                          <span className={styles.metricDot} />
                          <strong>{ctx.overviewRecentStatus.failure}</strong>
                        </span>
                      </div>
                    </div>

                    <div className={styles.accountGridCardRecentStatusBar}>
                      <ProviderStatusBar statusData={ctx.recentStatusData} styles={styles} />
                    </div>

                    {ctx.overviewRecentStatus.statusMessage ? (
                      <div
                        className={styles.accountGridCardRecentStatusMessage}
                        data-overview-recent-status-message="true"
                        title={ctx.overviewRecentStatus.statusMessage}
                      >
                        <span className={styles.accountGridCardRecentStatusMessageLabel}>
                          {t('accounts.detail_overview_recent_status_message')}
                        </span>
                        <p className={styles.accountGridCardRecentStatusMessageText}>
                          {ctx.overviewRecentStatus.statusMessage}
                        </p>
                      </div>
                    ) : null}
                  </div>

                  <div
                    className={styles.accountGridCardQuota}
                    title={ctx.quotaWindowTitle}
                    role={isSelectionMode ? undefined : 'button'}
                    tabIndex={isSelectionMode ? undefined : 0}
                    onClick={
                      isSelectionMode
                        ? undefined
                        : (e) => {
                            e.stopPropagation();
                            void openAccountDetail(row, 'quota');
                          }
                    }
                    onKeyDown={
                      isSelectionMode
                        ? undefined
                        : (e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              e.stopPropagation();
                              void openAccountDetail(row, 'quota');
                            }
                          }
                    }
                  >
                    {ctx.mainListWindows.length > 0 ? (
                      <div className={styles.accountGridCardQuotaList}>
                        {row.provider === ANTIGRAVITY_CONFIG.type
                          ? quotaWindowGroups.map((group) => (
                              <div
                                key={group.key}
                                className={styles.accountGridCardQuotaGroup}
                                data-account-quota-group={group.key}
                              >
                                {group.windows.map((window, idx) =>
                                  renderSingleQuotaWindowCard(
                                    row,
                                    window,
                                    idx,
                                    null,
                                    false,
                                    ctx.quotaLifecycleBarOverride
                                  )
                                )}
                              </div>
                            ))
                          : ctx.mainListWindows.map((window, idx) =>
                              renderSingleQuotaWindowCard(
                                row,
                                window,
                                idx,
                                null,
                                false,
                                ctx.quotaLifecycleBarOverride
                              )
                            )}
                      </div>
                    ) : (
                      <span className={styles.quotaEmptyState} data-account-quota-empty="true">
                        {ctx.quotaEmptyLabel}
                      </span>
                    )}
                  </div>

                  <div
                    className={styles.accountGridCardFooter}
                    onClick={(e) => e.stopPropagation()}
                  >
                    {renderRowActions(row, ctx.item.health.status === 'reauth', true, true)}
                  </div>
                </article>
              );
            })}
          </div>
        ) : (
          <div className={styles.tableScroller}>
            <div className={styles.accountCardList}>
              <div className={styles.accountCardHeader} data-account-list-header="true">
                <span>{t('accounts.list_header_credential')}</span>
                <span>{t('accounts.list_header_plan')}</span>
                <span>{t('accounts.list_header_availability')}</span>
                <span>{t('accounts.list_header_recent_requests')}</span>
                <span>{t('accounts.list_header_historical_usage')}</span>
                <span>{t('accounts.list_header_quota')}</span>
                <span>{t('accounts.list_header_actions')}</span>
              </div>
            {rowsToRender.map((row) => {
              const ctx = resolveAccountRowContext(row);
              return (
                <article
                  key={row.selectionKey}
                  data-account-card={row.selectionKey}
                  aria-selected={selectedFiles.has(row.selectionKey)}
                  className={[
                    styles.accountCard,
                    selectedRowKey === row.selectionKey ? styles.accountCardSelected : '',
                    selectedFiles.has(row.selectionKey) ? styles.accountCardBulkSelected : '',
                    isSelectionMode ? styles.accountCardSelectionMode : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                  onClick={isSelectionMode ? () => handleAccountCardClick(row) : undefined}
                >
                  <div className={styles.accountCardIdentity}>
                    <div className={styles.accountProviderLogo} aria-hidden="true">
                      {ctx.providerIcon ? (
                        <img src={ctx.providerIcon} alt="" />
                      ) : (
                        <IconKey size={20} className={styles.accountProviderFallback} />
                      )}
                    </div>
                    <div className={styles.accountIdentityText}>
                      <div className={styles.accountIdentityCopyLine}>
                        <button
                          type="button"
                          className={styles.accountIdentityCopyTarget}
                          title={row.accountLabel}
                          aria-label={`${t('common.copy')} ${row.accountLabel}`}
                          onClick={(event) =>
                            void handleCopyIdentityText(
                              event,
                              row.accountLabel,
                              `${row.selectionKey}:account`
                            )
                          }
                        >
                          <strong className={styles.accountIdentityTitle}>
                            {getDisplayAccount(row)}
                          </strong>
                        </button>
                        {renderPinButton(row)}
                        {copiedIdentityKey === `${row.selectionKey}:account` ? (
                          <span className={styles.accountIdentityCopyHint}>
                            {t('accounts.copy_feedback_copied')}
                          </span>
                        ) : null}
                      </div>
                      <div className={styles.accountIdentityCopyLine}>
                        <button
                          type="button"
                          className={styles.accountIdentityCopyTarget}
                          title={row.fileName}
                          aria-label={`${t('common.copy')} ${row.fileName}`}
                          onClick={(event) =>
                            void handleCopyIdentityText(
                              event,
                              row.fileName,
                              `${row.selectionKey}:file`
                            )
                          }
                        >
                          <span className={styles.accountCardFile}>
                            {getDisplayFileName(row.fileName)}
                          </span>
                        </button>
                        {copiedIdentityKey === `${row.selectionKey}:file` ? (
                          <span className={styles.accountIdentityCopyHint}>
                            {t('accounts.copy_feedback_copied')}
                          </span>
                        ) : null}
                      </div>
                    </div>
                  </div>

                  <div className={styles.accountCardPlan}>
                    <span
                      className={styles.accountPlanName}
                      title={ctx.subscriptionPresentation.planPresentation?.fullLabel}
                    >
                      {ctx.subscriptionPresentation.planPresentation?.shortLabel ?? '-'}
                    </span>
                    {ctx.subscriptionPresentation.remainingDays !== null ? (
                      <span
                        className={styles.accountPlanRemaining}
                        title={t('accounts.list_plan_remaining_days_tooltip', {
                          days: ctx.subscriptionPresentation.remainingDays,
                          defaultValue: `剩余 ${ctx.subscriptionPresentation.remainingDays} 天`,
                        })}
                      >
                        {t('accounts.list_plan_remaining_days', {
                          days: ctx.subscriptionPresentation.remainingDays,
                          defaultValue: `${ctx.subscriptionPresentation.remainingDays} 天`,
                        })}
                      </span>
                    ) : null}
                  </div>

                  <div className={styles.accountCardHealth}>
                    <div className={styles.accountCardLine}>
                      <span
                        className={`${styles.badge} ${getHealthStatusClass(ctx.item.health.status)}`}
                        title={ctx.healthTitle}
                      >
                        {t(ctx.item.health.labelKey)}
                      </span>
                    </div>
                    <div className={styles.accountHealthMetaRow}>
                      {editingPriorityState?.rowKey === row.selectionKey ? (
                        <input
                          ref={inlinePriorityInputRef}
                          type="text"
                          inputMode="numeric"
                          pattern="[0-9\-]*"
                          data-account-priority-input={row.selectionKey}
                          className={styles.accountPriorityInput}
                          value={editingPriorityState.value}
                          aria-label={t('accounts.priority_edit', { defaultValue: '编辑优先级' })}
                          disabled={inlinePrioritySaving}
                          onClick={(e) => e.stopPropagation()}
                          onDoubleClick={(e) => e.stopPropagation()}
                          onChange={(e) =>
                            setEditingPriorityState((prev) =>
                              prev ? { ...prev, value: e.target.value } : null
                            )
                          }
                          onKeyDown={(e) => {
                            e.stopPropagation();
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              e.currentTarget.blur();
                            } else if (e.key === 'Escape') {
                              e.preventDefault();
                              cancelInlinePriorityEdit();
                            }
                          }}
                          onBlur={(e) => {
                            void handleInlinePriorityBlur(row, e.currentTarget.value);
                          }}
                        />
                      ) : (
                        <button
                          type="button"
                          data-account-priority-trigger={row.selectionKey}
                          className={`${styles.accountPriorityButton} ${
                            ctx.item.identity.priorityIsNegative
                              ? styles.accountPriorityMetaDanger
                              : styles.accountPriorityMeta
                          }`}
                          title={
                            row.runtimeOnly
                              ? t('accounts.col_priority')
                              : `${t('accounts.col_priority')} ${ctx.item.identity.priority} (${t('accounts.priority_edit', { defaultValue: '编辑优先级' })})`
                          }
                          aria-label={`${t('accounts.col_priority')} ${ctx.item.identity.priority}`}
                          disabled={row.runtimeOnly}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (!row.runtimeOnly) {
                              startInlinePriorityEdit(row);
                            }
                          }}
                        >
                          {t('accounts.col_priority')} {ctx.item.identity.priority}
                        </button>
                      )}
                    </div>
                  </div>

                  <div className={styles.accountCardLatestRequest}>
                    <AccountLatestRequest
                      latestRequest={ctx.accountHistory?.latest_request}
                      recentRequests={ctx.accountHistory?.recent_requests}
                      loading={accountHistoryLoading && !ctx.accountHistory}
                      unavailable={Boolean(ctx.accountHistoryError) && !ctx.accountHistory}
                      locale={i18n.language}
                      onCopy={copyTextWithNotification}
                    />
                  </div>

                  {renderAccountHistory(row, ctx)}

                  {(() => {
                    const resetCreditsAriaSuffix =
                      ctx.hasCodexResetCredits && ctx.codexResetCreditsCount !== null
                        ? `. ${t('accounts.detail_quota_reset_records', { defaultValue: '重置记录' })}: ${ctx.codexResetCreditsCount}`
                        : '';
                    return renderAccountDetailTrigger({
                      isSelectionMode,
                      className: styles.accountCardBusiness,
                      title: ctx.quotaWindowTitle,
                      ariaLabel: `${t('accounts.list_header_quota')}: ${ctx.quotaWindowTitle}${resetCreditsAriaSuffix}. ${t(
                        'accounts.open_detail',
                        { name: row.fileName }
                      )}: ${t('accounts.detail_tab_quota')}`,
                      kind: 'quota',
                      onOpen: () => void openAccountDetail(row, 'quota'),
                      children: (
                        <span className={styles.quotaWindowGrid} title={ctx.quotaWindowTitle}>
                        {ctx.mainListWindows.length > 0 ? (
                          ctx.mainListWindows.map((window, windowIndex) =>
                            renderSingleQuotaWindowCard(
                              row,
                              window,
                              windowIndex,
                              ctx.codexResetCreditsCount,
                              ctx.hasCodexResetCredits,
                              ctx.quotaLifecycleBarOverride
                            )
                          )
                        ) : (
                          <span className={styles.quotaEmptyState} data-account-quota-empty="true">
                            {ctx.quotaEmptyLabel}
                          </span>
                        )}
                      </span>
                      ),
                    });
                  })()}

                  <div className={styles.accountCardRecommendation}>
                    {renderRowActions(row, ctx.item.health.status === 'reauth')}
                  </div>
                </article>
              );
            })}
            </div>
          </div>
        )
      ) : (
        renderAccountEmptyState()
      )}
      {paged ? renderPagination() : null}
    </section>
  );

  const renderDetailDrawer = () => {
    if (!selectedRow) {
      return (
        <Drawer
          open={false}
          onClose={() => setSelectedRowKey(null)}
          width="clamp(540px, 45vw, 720px)"
          className={styles.accountDetailDrawer}
        />
      );
    }

    const providerIcon = getAuthFileIcon(selectedRow.provider, resolvedTheme);

    const detailTabs: Array<{ id: DetailTab; label: string }> = [
      { id: 'overview', label: t('accounts.detail_tab_overview') },
      { id: 'quota', label: t('accounts.detail_tab_quota') },
      { id: 'config', label: t('accounts.detail_tab_config') },
      { id: 'models', label: t('accounts.detail_tab_models') },
      { id: 'diagnostics', label: t('accounts.detail_tab_diagnostics') },
    ];
    const valueRow =
      usageRows.find((row) => row.row?.selectionKey === selectedRow.selectionKey) ??
      usageRows.find((row) => !row.row && row.fileName === selectedRow.fileName);
    const selectedQuotaWindows = (
      effectiveQuotaWindowDefinitionsByRowKey.get(selectedRow.selectionKey) ??
      buildAccountQuotaWindowDefinitions(buildQuotaDisplayWindows(selectedRow))
    ).map((definition) => ({
      ...definition.display,
      providerWindowId: definition.providerWindowId,
      resetAtMs: definition.cycleEndMs,
      resetAccuracy:
        definition.boundaryAccuracy === 'exact'
          ? ('exact' as const)
          : definition.boundaryAccuracy === 'derived' || definition.boundaryAccuracy === 'estimated'
            ? ('estimated' as const)
            : ('unknown' as const),
      fromMs: definition.cycleStartMs,
      toMs: definition.cycleEndMs,
      observationSource: definition.observationSource,
      observedAtMs: definition.observedAtMs,
      windowMode: definition.windowMode,
      cycleStartMs: definition.cycleStartMs,
      cycleEndMs: definition.cycleEndMs,
      limitWindowSeconds: definition.durationSeconds,
      modelScope: definition.modelScope,
      boundaryAccuracy: definition.boundaryAccuracy,
      stale: definition.stale,
      logicalWindowId: definition.logicalWindowId,
      activationGeneration: definition.activationGeneration,
      availability: definition.availability,
      relationshipKind: definition.relationshipKind,
      containerProviderWindowId: definition.containerProviderWindowId,
      firstSeenAtMs: definition.firstSeenAtMs,
      lastSeenAtMs: definition.lastSeenAtMs,
      missingSinceMs: definition.missingSinceMs,
      deactivatedAtMs: definition.deactivatedAtMs,
      currentCycle: definition.currentCycle,
      previousCycle: definition.previousCycle,
    }));
    const selectedQuotaCooldown = quotaCooldownsByRowKey.get(selectedRow.selectionKey)?.[0] ?? null;
    const clearingSelectedCooldown = clearingCodexCooldownKeys.has(getAccountQuotaRefreshKey(selectedRow));
    const selectedCooldownTarget = getCodexCooldownTarget(
      selectedRow.raw, managerStorageAvailable ? quotaCooldowns.values() : []
    );
    const cooldownResetBusy = selectedCooldownTarget !== null &&
      hasBlockedCooldownTransaction(selectedRow, selectedCooldownTarget.authIndex);
    const cooldownGenerationMissing = Boolean(selectedCooldownTarget?.manager &&
      !hasCodexCooldownGeneration(selectedCooldownTarget.manager));
    const cooldownDisabledReason = cooldownResetBusy ? t('codex_quota.cooldown_clear_reset_busy') :
      cooldownGenerationMissing ? t('codex_quota.cooldown_clear_generation_missing') : undefined;
    const gatewayCooldownEvidence = selectedRow.provider === CODEX_CONFIG.type
      ? readCodexGatewayCooldown(selectedRow.raw) : null;
    const gatewayRetry = selectedRow.raw.next_retry_after ?? selectedRow.raw.nextRetryAfter;
    const gatewayRecoveryAt = typeof gatewayRetry === 'string' ? Date.parse(gatewayRetry) : NaN;
    const selectedCodexQuota =
      selectedRow.provider === CODEX_CONFIG.type
        ? getDisplayCodexResetEvidenceQuota(selectedRow)
        : undefined;
    const resettingSelectedQuota =
      selectedRow.provider === CODEX_CONFIG.type &&
      resettingQuotaKeys.has(
        `${CODEX_CONFIG.type}:${CODEX_CONFIG.getStoreKey?.(selectedRow.raw) ?? selectedRow.fileName}`
      );
    const selectedCodexStatus = codexStatusBySelectionKey.get(selectedRow.selectionKey) ?? null;
    const hasMatchingDetailEvents = detailEventsRowKey === selectedRow.selectionKey;
    const rowEvents = hasMatchingDetailEvents ? detailEvents : [];
    const rowEventsSummary = hasMatchingDetailEvents ? detailEventsSummary : null;
    const rowEventsRecentFailure = hasMatchingDetailEvents ? detailEventsRecentFailure : null;
    const rowEventsTotalCount = hasMatchingDetailEvents ? detailEventsTotalCount : 0;
    const detailView = buildAccountDetailViewModel(selectedRow, {
      t,
      recommendation: recommendationBySelectionKey.get(selectedRow.selectionKey) ?? null,
      quotaCooldown: selectedQuotaCooldown,
      codexStatus: selectedCodexStatus,
      quotaWindows: selectedQuotaWindows,
      windowUsageByKey: matchingAccountWindowUsageByKey,
      actionCandidates: accountActionCandidates,
      matchedActionCandidates: actionCandidatesByRowKey.get(selectedRow.selectionKey) ?? [],
      history: verifiedAccountHistoryByRowKey.get(selectedRow.selectionKey) ?? null,
      valueRow,
      codexQuota: selectedCodexQuota,
      xaiQuota:
        selectedRow.provider === XAI_CONFIG.type
          ? getCredentialScopedQuotaState(xaiQuota, selectedRow.raw)
          : undefined,
      diagnosticsSummary: rowEventsSummary,
      diagnosticsRecentFailure: rowEventsRecentFailure,
      diagnosticsEvents: rowEvents,
      diagnosticsTotalCount: rowEventsTotalCount,
    });
    const eventsUnavailable =
      !featureAvailability.requestMonitoringAvailable ||
      !featureAvailability.managerServiceBase ||
      !managementKey;
    const modelsTargetMatches = modelsSelectionKey === selectedRow.selectionKey;

    const renderActiveDetail = () => {
      if (detailTab === 'quota') {
        return (
          <AccountQuotaTab
            detailView={detailView}
            windowUsageError={accountWindowUsageError}
            historyAvailable={requestHistoryAvailable}
            historyRefreshing={historyRefreshing}
            onRefreshHistory={() => void refreshAccountHistory(selectedRow)}
            onResetQuota={() => resetCodexQuotaForRow(selectedRow)}
            resetQuotaDisabled={
              !canResetCodexQuota(selectedRow) || resettingSelectedQuota || configurationSaving ||
              clearingSelectedCooldown
            }
            gatewayCooldown={gatewayCooldownEvidence?.quota && !gatewayCooldownEvidence.blocked ? {
                recoverAtMs: gatewayRecoveryAt > 0 ? gatewayRecoveryAt : undefined,
              } : undefined}
            clearCooldown={selectedCooldownTarget || clearingSelectedCooldown ? {
              onClick: () => void clearCodexCooldown(selectedRow),
              loading: clearingSelectedCooldown,
              disabledReason: cooldownDisabledReason,
              disabled: disableControls || featureAvailability.checking || resettingSelectedQuota ||
                Boolean(cooldownDisabledReason) || cooldownMutationBusy ||
                isManualQuotaRefreshing(selectedRow) || quotaRefreshing,
            } : undefined}
          />
        );
      }
      if (detailTab === 'config') {
        return (
          <AccountConfigurationTab
            row={selectedRow}
            disableControls={disableControls}
            editor={configurationEditor}
            onCopyText={copyTextWithNotification}
          />
        );
      }
      if (detailTab === 'models') {
        return (
          <AccountModelsTab
            key={`${selectedRow.selectionKey}:models`}
            row={selectedRow}
            disableControls={disableControls}
            fileName={getDisplayFileName(
              modelsTargetMatches ? modelsFileName || selectedRow.fileName : selectedRow.fileName
            )}
            fileType={
              modelsTargetMatches ? modelsFileType || selectedRow.provider : selectedRow.provider
            }
            loading={modelsTargetMatches ? modelsLoading : true}
            refreshing={modelsTargetMatches ? modelsRefreshing : false}
            error={modelsTargetMatches ? modelsError : null}
            models={modelsTargetMatches ? modelsList : []}
            modelDefinitions={modelsTargetMatches ? modelDefinitions : []}
            modelDefinitionsLoading={modelsTargetMatches ? modelDefinitionsLoading : true}
            modelDefinitionsError={modelsTargetMatches ? modelDefinitionsError : null}
            globalExcluded={oauthState.excluded}
            globalExcludedState={oauthState.excludedError}
            aliases={oauthState.modelAlias}
            editor={configurationEditor}
            onRefresh={() => void handleAccountModelsRefresh()}
            onManageGlobalRules={() => void changeActiveView('oauth')}
            onOpenAdvancedRules={() => void openAccountDetail(selectedRow, 'config')}
            onCopyText={copyTextWithNotification}
          />
        );
      }
      if (detailTab === 'diagnostics') {
        return (
          <AccountDiagnosticsTab
            row={selectedRow}
            detailView={detailView}
            inspectionLoading={inspectionLoading}
            candidatesLoading={accountActionCandidatesLoading}
            candidatesError={accountActionCandidatesError}
            events={rowEvents}
            eventsTotalCount={rowEventsTotalCount}
            eventsHasMore={detailEventsHasMore}
            eventsLoading={detailEventsLoading}
            eventsRefreshing={detailEventsRefreshing}
            eventsAppending={detailEventsAppending}
            eventsError={detailEventsError}
            eventsUnavailable={eventsUnavailable}
            nextBeforeMs={detailEventsNextBeforeMs}
            nextBeforeId={detailEventsNextBeforeId}
            onRefreshEvents={() => void refreshDetailEvents(selectedRow)}
            onLoadMoreEvents={(beforeMs, beforeId) =>
              void loadDetailEvents(selectedRow, {
                append: true,
                beforeMs,
                beforeId,
              })
            }
          />
        );
      }
      return (
        <AccountOverviewTab
          detailView={detailView}
          getHealthStatusClass={getHealthStatusClass}
          onSelectTab={(tab) => void openAccountDetail(selectedRow, tab)}
        />
      );
    };
    const selectedCredentialRefreshing =
      credentialRefreshing[getAuthFileSelectionKey(selectedRow.raw)] === true;
    const selectedQuotaRefreshing = isManualQuotaRefreshing(selectedRow);
    const drawerMoreItems: DropdownMenuItem[] = [
      {
        key: 'models',
        label: t('auth_files.models_button'),
        icon: <IconModelCluster size={15} />,
        onClick: () => {
          void openAccountDetail(selectedRow, 'models');
        },
        disabled: selectedRow.runtimeOnly && selectedRow.provider !== 'aistudio',
      },
      ...(selectedRow.provider === CODEX_CONFIG.type && !selectedRow.runtimeOnly
        ? [
            {
              key: 'refresh-credential',
              label: t('auth_files.credential_refresh_button'),
              icon: <IconRefreshCw size={15} />,
              onClick: () => {
                void handleCredentialRefresh(selectedRow.raw);
              },
              disabled: disableControls || configurationSaving || selectedCredentialRefreshing,
            } satisfies DropdownMenuItem,
          ]
        : []),
      {
        key: 'download',
        label: t('auth_files.download_button'),
        icon: <IconDownload size={15} />,
        onClick: () => void handleDownload(selectedRow.fileName),
        disabled: selectedRow.runtimeOnly,
      },
      ...(canResetCodexQuota(selectedRow)
        ? [
            {
              key: 'reset-codex-quota',
              label: t('codex_quota.reset_action_button'),
              icon: <IconRefreshCw size={15} />,
              onClick: () => resetCodexQuotaForRow(selectedRow),
              disabled: configurationSaving || resettingSelectedQuota,
            } satisfies DropdownMenuItem,
          ]
        : []),
      { key: 'drawer-danger-divider', type: 'divider' },
      {
        key: 'delete',
        label: t('auth_files.delete_button'),
        icon: <IconTrash2 size={15} />,
        onClick: () => void handleAccountDelete(selectedRow.raw),
        disabled:
          disableControls ||
          configurationSaving ||
          selectedRow.runtimeOnly ||
          deleting === selectedRow.fileName,
        tone: 'danger',
      },
    ];

    return (
      <Drawer
        key={selectedRow.selectionKey}
        open
        onClose={closeAccountDetail}
        onBeforeClose={confirmConfigurationDiscard}
        width="clamp(540px, 45vw, 720px)"
        className={styles.accountDetailDrawer}
        bodyRef={detailDrawerBodyRef}
        title={
          <div className={styles.drawerTitleIdentity}>
            <span
              className={styles.drawerProviderIcon}
              data-account-provider-icon={selectedRow.provider}
              aria-hidden="true"
            >
              {providerIcon ? <img src={providerIcon} alt="" /> : <IconKey size={24} />}
            </span>
            <div className={styles.drawerTitleStack}>
              <strong className={styles.drawerTitlePrimary} title={selectedRow.accountLabel}>
                {getDisplayAccount(selectedRow)}
              </strong>
              <span className={styles.drawerTitleMeta}>
                {getProviderLabel(selectedRow.provider, t)} ·{' '}
                <span title={detailView.identity.planPresentation?.fullLabel}>
                  {detailView.identity.planPresentation?.shortLabel ?? '-'}
                </span>{' '}
                ·{' '}
                <button
                  type="button"
                  className={styles.drawerFileNameCopy}
                  onClick={() => copyTextWithNotification(selectedRow.fileName)}
                  title={t('common.copy', { defaultValue: '点击复制' })}
                  aria-label={`${t('common.copy', { defaultValue: '点击复制' })} ${getDisplayFileName(selectedRow.fileName)}`}
                >
                  {getDisplayFileName(selectedRow.fileName)}
                  <IconCopy size={12} />
                </button>
              </span>
            </div>
          </div>
        }
        footer={
          <div className={styles.drawerActions}>
            {detailView.health.status === 'reauth' ? (
              <Button
                variant="primary"
                onClick={() => handleReauthAccount(selectedRow.raw)}
                disabled={disableControls || configurationSaving || selectedRow.runtimeOnly}
              >
                <IconShield size={16} />
                {t('accounts.recommend_action_reauth')}
              </Button>
            ) : null}
            {!selectedRow.runtimeOnly && isQuotaRefreshSupportedProvider(selectedRow.provider) ? (
              <Button
                variant="secondary"
                onClick={() => void refreshAccountQuota(selectedRow, 'detail')}
                loading={quotaRefreshing || selectedQuotaRefreshing}
                disabled={disableControls || selectedQuotaRefreshing || selectedRow.runtimeOnly}
              >
                {!quotaRefreshing && !selectedQuotaRefreshing ? <IconRefreshCw size={16} /> : null}
                {t('accounts.refresh_quota')}
              </Button>
            ) : null}
            <Button
              variant={selectedRow.disabled ? 'secondary' : 'danger'}
              onClick={() => handleBatchStatus(selectedRow.disabled, [selectedRow])}
              disabled={
                disableControls || configurationSaving || statusUpdating || selectedRow.runtimeOnly
              }
            >
              {selectedRow.disabled ? t('accounts.enable') : t('accounts.disable')}
            </Button>
            <DropdownMenu
              items={drawerMoreItems}
              ariaLabel={t('accounts.drawer_more_actions')}
              triggerTitle={t('accounts.drawer_more_actions')}
              triggerLabel={t('accounts.batch_more')}
              triggerIcon={<IconMoreVertical size={16} />}
              triggerClassName={styles.drawerMoreActions}
            />
          </div>
        }
      >
        <div className={styles.drawerBodyShell} data-detail-tab={detailTab}>
          {selectedRow.disabled ? (
            <div className={styles.drawerDisabledNotice} role="status">
              <span>
                {t('accounts.detail_disabled_notice_title', { defaultValue: '账号已禁用' })}
              </span>
              <p>
                {t('accounts.detail_disabled_notice_desc', {
                  defaultValue:
                    '此账号当前不接收业务请求，但仍可刷新额度和维护配置。点击底部“启用”按钮可恢复请求路由。',
                })}
              </p>
            </div>
          ) : null}
          <div
            className={styles.drawerTabs}
            role="tablist"
            aria-label={t('accounts.detail_tablist_label')}
          >
            {detailTabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                id={`accounts-detail-tab-${tab.id}`}
                aria-selected={detailTab === tab.id}
                aria-controls="accounts-detail-tab-panel"
                className={detailTab === tab.id ? styles.drawerTabActive : ''}
                onClick={() => void openAccountDetail(selectedRow, tab.id)}
              >
                {tab.label}
              </button>
            ))}
          </div>
          <div
            id="accounts-detail-tab-panel"
            className={styles.drawerTabPanel}
            role="tabpanel"
            aria-labelledby={`accounts-detail-tab-${detailTab}`}
          >
            {renderActiveDetail()}
          </div>
        </div>
      </Drawer>
    );
  };

  const renderAccountsOverview = () => (
    <>
      {hasLoaded ? <AccountMetricsGrid metrics={metrics} /> : null}
      {error ? <div className={styles.errorBox}>{error}</div> : null}
      {initialLoading ? (
        <div className={styles.loadingPanel}>
          <LoadingSpinner />
        </div>
      ) : hasLoaded ? (
        renderAccountCards()
      ) : null}
      {renderDetailDrawer()}
    </>
  );

  const renderHealthView = () => (
    <CredentialHealthInspectionWorkspace
      mode={healthMode}
      onModeChange={changeHealthMode}
      onSnapshotChange={handleInspectionSnapshotChange}
      onCredentialsChanged={handleInspectionCredentialsChanged}
      onCodexReauthStart={handleInspectionCodexReauthStart}
      onOpenCredential={handleOpenInspectionCredential}
    />
  );

  const renderOAuthPreviewRow = (row: (typeof oauthPreviewRows)[number]) => {
    const catalogLabel = row.catalogModels.length
      ? row.catalogModels
          .map((model) => (model.displayName ? `${model.id} (${model.displayName})` : model.id))
          .join(' · ')
      : t('accounts.oauth_preview_catalog_hidden');

    return (
      <div
        key={row.provider}
        className={styles.previewRow}
        data-oauth-preview-provider={row.provider}
        data-oauth-preview-status={row.effectiveStatus}
      >
        <div className={styles.previewRowHeader}>
          <strong>{getProviderLabel(row.provider, t)}</strong>
          <span className={styles.previewStatus}>
            {t(`accounts.oauth_preview_status_${row.effectiveStatus}`)}
          </span>
        </div>
        <dl className={styles.previewDetails}>
          <div>
            <dt>{t('accounts.oauth_preview_route_label')}</dt>
            <dd>
              {row.inputModel || '-'} → {row.upstreamModel || '-'}
            </dd>
          </div>
          <div>
            <dt>{t('accounts.oauth_preview_catalog_label')}</dt>
            <dd>{catalogLabel}</dd>
          </div>
          <div>
            <dt>{t('accounts.oauth_preview_response_label')}</dt>
            <dd>
              {row.responseModel || '-'} ·{' '}
              {t(
                row.forceMapping
                  ? 'accounts.oauth_preview_response_forced'
                  : 'accounts.oauth_preview_response_passthrough'
              )}
            </dd>
          </div>
        </dl>
        <small>
          {t(row.explanationKey, {
            model: row.upstreamModel || '-',
            pattern: row.matchedExclude || '-',
          })}
        </small>
      </div>
    );
  };

  const renderOAuthView = () => (
    <section className={styles.oauthGrid}>
      <div className={styles.oauthCardStack}>
        <OAuthExcludedCard
          disableControls={disableControls}
          loadState={oauthState.excludedError}
          hasLoaded={oauthState.excludedLoaded}
          excluded={oauthState.excluded}
          onRetry={loadOauthExcluded}
          onAdd={() => openOauthExcludedEditor()}
          onEdit={openOauthExcludedEditor}
          onDelete={oauthState.deleteExcluded}
        />
        <OAuthModelAliasCard
          disableControls={disableControls}
          viewMode={oauthViewMode}
          onViewModeChange={setOauthViewMode}
          onAdd={() => openOauthModelAliasEditor()}
          onEditProvider={openOauthModelAliasEditor}
          onDeleteProvider={oauthState.deleteModelAlias}
          loadState={oauthState.modelAliasError}
          hasLoaded={oauthState.modelAliasLoaded}
          modelAlias={oauthState.modelAlias}
          onRetry={loadOauthModelAlias}
          allProviderModels={oauthState.allProviderModels}
          onUpdate={oauthState.handleMappingUpdate}
          onDeleteLink={oauthState.handleDeleteLink}
          onToggleFork={oauthState.handleToggleFork}
          onRenameAlias={oauthState.handleRenameAlias}
          onDeleteAlias={oauthState.handleDeleteAlias}
        />
      </div>
      <aside className={styles.rulePanel}>
        <div className={styles.previewPanelHeader}>
          <h2>{t('accounts.oauth_preview_title')}</h2>
          <p className={styles.previewScope}>{t('accounts.oauth_preview_scope')}</p>
        </div>
        <div className={styles.previewControls}>
          <Input
            label={t('accounts.oauth_preview_input_label')}
            value={oauthPreviewModel}
            onChange={(event) => {
              setOauthPreviewModel(event.target.value);
              setOauthDirectExpanded(false);
            }}
            placeholder={t('accounts.oauth_preview_placeholder')}
            aria-label={t('accounts.oauth_preview_input_label')}
          />
          <div className={styles.previewProviderFilter}>
            <label id="oauth-preview-provider-label">
              {t('accounts.oauth_preview_provider_label')}
            </label>
            <Select
              id="oauth-preview-provider"
              value={oauthPreviewProvider}
              options={oauthPreviewProviderOptions}
              onChange={(value) => {
                setOauthPreviewProvider(value);
                setOauthDirectExpanded(false);
              }}
              ariaLabelledBy="oauth-preview-provider-label"
            />
          </div>
        </div>
        <div className={styles.previewList}>
          {oauthPreviewRows.length === 0 ? (
            <p className={styles.previewEmpty}>{t('accounts.oauth_preview_empty')}</p>
          ) : oauthAffectedPreviewRows.length === 0 && oauthDirectPreviewRows.length === 0 ? (
            <p className={styles.previewEmpty}>{t('accounts.oauth_preview_provider_empty')}</p>
          ) : (
            <>
              {oauthAffectedPreviewRows.map(renderOAuthPreviewRow)}
              {!oauthPreviewProvider && oauthDirectPreviewRows.length > 0 ? (
                <button
                  type="button"
                  className={styles.previewDirectSummary}
                  data-oauth-preview-direct-summary={oauthDirectPreviewRows.length}
                  aria-expanded={oauthDirectExpanded}
                  onClick={() => setOauthDirectExpanded((current) => !current)}
                >
                  <span>
                    {t('accounts.oauth_preview_direct_summary', {
                      count: oauthDirectPreviewRows.length,
                    })}
                  </span>
                  <span>
                    {t(
                      oauthDirectExpanded
                        ? 'accounts.oauth_preview_direct_collapse'
                        : 'accounts.oauth_preview_direct_expand'
                    )}
                  </span>
                </button>
              ) : null}
              {oauthPreviewProvider || oauthDirectExpanded
                ? oauthDirectPreviewRows.map(renderOAuthPreviewRow)
                : null}
            </>
          )}
        </div>
      </aside>
    </section>
  );

  const renderPageActions = () => (
    <div className={styles.headerActions}>
      <Button
        variant="secondary"
        size="sm"
        onClick={() => void refreshActiveWorkspace()}
        disabled={loading}
      >
        <IconRefreshCw size={15} />
        {t('common.refresh')}
      </Button>
      <Button
        variant="secondary"
        size="sm"
        onClick={() => setAuthJsonPasteOpen(true)}
        disabled={disableControls || authJsonPasteSaving}
        loading={authJsonPasteSaving}
      >
        {!authJsonPasteSaving ? <IconFileText size={15} /> : null}
        {t('auth_files.paste_button')}
      </Button>
      <Button
        variant="primary"
        size="sm"
        onClick={handleUploadClick}
        disabled={disableControls || uploading}
        loading={uploading}
      >
        {!uploading ? <IconPlus size={15} /> : null}
        {t('auth_files.upload_button')}
      </Button>
      <input
        ref={fileInputRef}
        type="file"
        accept=".json,application/json"
        multiple
        hidden
        onChange={(event) => void handleFileChange(event)}
      />
    </div>
  );

  const renderActiveView = () => {
    if (activeView === 'health') return renderHealthView();
    if (activeView === 'oauth') return renderOAuthView();
    return renderAccountsOverview();
  };

  return (
    <div className={styles.container} lang={i18n.language}>
      <section className={styles.controlsPanel}>
        <div className={styles.controlsTabsRow}>
          {renderViewTabs()}
          {renderPageActions()}
        </div>
      </section>
      {activeView === 'accounts' ? (
        <section className={styles.controlsFilterPanel}>{renderToolbar()}</section>
      ) : null}
      {renderActiveView()}
      {renderMobileFilterPanel()}
      {renderFloatingBatchActions()}
      <AuthJsonPasteModal
        open={authJsonPasteOpen}
        saving={authJsonPasteSaving}
        disabled={disableControls}
        onClose={() => {
          if (!authJsonPasteSaving) setAuthJsonPasteOpen(false);
        }}
        onSave={handleSavePastedAuthJson}
      />
      <OAuthExcludedEditorModal
        open={oauthExcludedEditorProvider !== null}
        provider={oauthExcludedEditorProvider ?? ''}
        files={files}
        excluded={oauthState.excluded}
        modelAlias={oauthState.modelAlias}
        requestScope={authFilesRequestScope}
        disabled={disableControls}
        unsupported={oauthState.excludedError === 'unsupported'}
        onClose={() => setOauthExcludedEditorProvider(null)}
        onSaved={reloadOauthRules}
      />
      <OAuthModelAliasEditorModal
        open={oauthModelAliasEditorProvider !== null}
        provider={oauthModelAliasEditorProvider ?? ''}
        files={files}
        excluded={oauthState.excluded}
        modelAlias={oauthState.modelAlias}
        requestScope={authFilesRequestScope}
        disabled={disableControls}
        unsupported={oauthState.modelAliasError === 'unsupported'}
        onClose={() => setOauthModelAliasEditorProvider(null)}
        onSaved={reloadOauthRules}
      />
      <Modal
        open={batchPriorityOpen}
        onClose={() => {
          if (!batchFieldsUpdating) setBatchPriorityOpen(false);
        }}
        closeDisabled={batchFieldsUpdating}
        title={t('accounts.batch_priority_title')}
        width={420}
        footer={
          <div className={styles.batchPriorityFooter}>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setBatchPriorityOpen(false)}
              disabled={batchFieldsUpdating}
            >
              {t('common.cancel')}
            </Button>
            <Button
              size="sm"
              onClick={() => void handleBatchPrioritySave()}
              disabled={disableControls || selectedRows.length === 0 || batchFieldsUpdating}
              loading={batchFieldsUpdating}
            >
              {t('common.confirm')}
            </Button>
          </div>
        }
      >
        <div className={styles.batchPriorityModal}>
          <Input
            label={t('accounts.priority_label')}
            placeholder={t('accounts.priority_placeholder')}
            hint={t('accounts.priority_hint')}
            value={batchPriorityValue}
            onChange={(event) => setBatchPriorityValue(event.target.value)}
            disabled={disableControls || batchFieldsUpdating}
            inputMode="numeric"
            autoFocus
            onKeyDown={(event) => {
              if (event.key !== 'Enter' || disableControls || batchFieldsUpdating) return;
              void handleBatchPrioritySave();
            }}
          />
        </div>
      </Modal>
      <CodexReauthDialog
        open={Boolean(codexReauthTarget)}
        target={codexReauthTarget}
        requestScope={authFilesRequestScope}
        onClose={() => {
          codexReauthBaselineRef.current = null;
          setCodexReauthTarget(null);
        }}
        onSuccess={handleCodexReauthSuccess}
      />
    </div>
  );
}
